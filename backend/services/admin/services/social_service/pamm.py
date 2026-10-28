"""Admin Social — PAMM analytics & profit distribution (split)."""
from ._helpers import *  # noqa: F401,F403


async def pamm_analytics(db: AsyncSession) -> dict:
    pamm_result = await db.execute(
        select(MasterAccount, User)
        .join(User, MasterAccount.user_id == User.id)
        .where(MasterAccount.status == "approved", MasterAccount.master_type == "pamm")
        .order_by(MasterAccount.created_at.desc())
    )
    pamm_rows = pamm_result.all()

    mam_result = await db.execute(
        select(MasterAccount, User)
        .join(User, MasterAccount.user_id == User.id)
        .where(MasterAccount.status == "approved", MasterAccount.master_type == "mamm")
        .order_by(MasterAccount.created_at.desc())
    )
    mam_rows = mam_result.all()

    # Sum all admin platform commissions (type=admin_commission from credit_admin_fee)
    fee_result = await db.execute(
        select(func.coalesce(func.sum(Transaction.amount), 0)).where(
            Transaction.type == "admin_commission",
        )
    )
    admin_fee_revenue = float(fee_result.scalar() or 0)

    pamm_pools = []
    total_pamm_capital = 0.0
    for master, manager in pamm_rows:
        inv_q = await db.execute(
            select(
                func.count().label("count"),
                func.coalesce(func.sum(InvestorAllocation.allocation_amount), 0).label("aum"),
            ).where(InvestorAllocation.master_id == master.id, InvestorAllocation.status == "active")
        )
        inv = inv_q.one()
        aum = float(inv.aum)
        total_pamm_capital += aum
        pamm_pools.append({
            "id": str(master.id),
            "manager_name": f"{manager.first_name or ''} {manager.last_name or ''}".strip() or manager.email,
            "aum": round(aum, 2),
            "active_investors": inv.count,
            "total_return_pct": float(master.total_return_pct or 0),
            "performance_fee_pct": float(master.performance_fee_pct or 0),
            "admin_commission_pct": float(master.admin_commission_pct or 0),
        })

    mam_managers = []
    total_mam_capital = 0.0
    for master, manager in mam_rows:
        inv_q = await db.execute(
            select(
                func.count().label("count"),
                func.coalesce(func.sum(InvestorAllocation.allocation_amount), 0).label("aum"),
            ).where(InvestorAllocation.master_id == master.id, InvestorAllocation.status == "active")
        )
        inv = inv_q.one()
        aum = float(inv.aum)
        total_mam_capital += aum
        trade_q = await db.execute(
            select(func.count(TradeHistory.id)).where(TradeHistory.account_id == master.account_id)
        )
        trades_count = trade_q.scalar() or 0
        mam_managers.append({
            "id": str(master.id),
            "manager_name": f"{manager.first_name or ''} {manager.last_name or ''}".strip() or manager.email,
            "aum": round(aum, 2),
            "active_investors": inv.count,
            "trades_count": trades_count,
            "performance_fee_pct": float(master.performance_fee_pct or 0),
        })

    return {
        "summary": {
            "total_pamm_pools": len(pamm_pools),
            "total_mam_managers": len(mam_managers),
            "total_investor_capital": round(total_pamm_capital + total_mam_capital, 2),
            "admin_fee_revenue": round(admin_fee_revenue, 2),
        },
        "pamm_pools": pamm_pools,
        "mam_managers": mam_managers,
    }


async def distribute_pamm_profit(
    master_id: uuid.UUID,
    admin_id: uuid.UUID,
    ip_address: str | None,
    db: AsyncSession,
) -> dict:
    """Pay each ACTIVE allocation its not-yet-paid share of the pool's
    realised P&L, minus the performance fee.

    A12 (locking): the MasterAccount row is locked first so two concurrent
    distributions serialise (the second sees the updated total_profit), then
    every user involved (investors + the master) in ascending id, then every
    trading account (investor accounts + the pool) in ascending id — the
    canonical user → accounts order. All money math is Decimal."""
    master_result = await db.execute(
        for_update(select(MasterAccount).where(
            MasterAccount.id == master_id,
            MasterAccount.master_type == "pamm",
            MasterAccount.status == "approved",
        ))
    )
    master = master_result.scalar_one_or_none()
    if not master:
        raise HTTPException(status_code=404, detail="PAMM pool not found or not approved")

    master_pnl_result = await db.execute(
        select(func.coalesce(func.sum(TradeHistory.profit), 0)).where(
            TradeHistory.account_id == master.account_id
        )
    )
    master_total_pnl = Decimal(str(master_pnl_result.scalar() or 0))
    if master_total_pnl <= 0:
        raise HTTPException(status_code=400, detail="No profit to distribute")

    # Only ACTIVE allocations take part (withdrawn / stopped ones were settled
    # when they left the pool).
    alloc_result = await db.execute(
        select(InvestorAllocation, TradingAccount)
        .join(TradingAccount, InvestorAllocation.investor_account_id == TradingAccount.id)
        .where(InvestorAllocation.master_id == master_id, InvestorAllocation.status == "active")
    )
    allocations = alloc_result.all()
    if not allocations:
        raise HTTPException(status_code=400, detail="No active investors in this pool")

    total_pool = sum(
        (Decimal(str(alloc.allocation_amount or 0)) for alloc, _ in allocations), Decimal("0"),
    )
    if total_pool <= 0:
        raise HTTPException(status_code=400, detail="No capital in pool")

    # ── Canonical lock order: users ascending, then accounts ascending ──
    user_ids = {alloc.investor_user_id for alloc, _ in allocations if alloc.investor_user_id}
    if master.user_id:
        user_ids.add(master.user_id)
    for uid in sorted(user_ids, key=lambda x: uuid.UUID(str(x))):
        await lock_user(db, uid)
    account_ids = {alloc.investor_account_id for alloc, _ in allocations if alloc.investor_account_id}
    if master.account_id:
        account_ids.add(master.account_id)
    locked_accounts: dict = {}
    for aid in sorted(account_ids, key=lambda x: uuid.UUID(str(x))):
        locked_accounts[aid] = await lock_account(db, aid)

    q8 = Decimal("0.00000001")
    perf_fee_pct = Decimal(str(master.performance_fee_pct or 0))
    admin_commission_pct = Decimal(str(master.admin_commission_pct or 0))

    distributions = []
    total_perf_fee = Decimal("0")
    total_admin_fee = Decimal("0")

    for alloc, _unlocked_account in allocations:
        share = Decimal(str(alloc.allocation_amount or 0)) / total_pool
        gross_due = master_total_pnl * share
        already_paid = Decimal(str(alloc.total_profit or 0))
        new_gross = gross_due - already_paid

        if new_gross <= 0:
            continue

        perf_fee = (new_gross * perf_fee_pct / Decimal("100")).quantize(q8)
        admin_fee = (perf_fee * admin_commission_pct / Decimal("100")).quantize(q8)
        net_profit = (new_gross - perf_fee).quantize(q8)

        # Credit the LOCKED investor row, never the unlocked join row.
        investor_account = locked_accounts.get(alloc.investor_account_id)
        if investor_account is None:
            continue
        investor_account.balance = (investor_account.balance or Decimal("0")) + net_profit
        investor_account.equity = investor_account.balance + (investor_account.credit or Decimal("0"))
        alloc.total_profit = (alloc.total_profit or Decimal("0")) + net_profit

        db.add(Transaction(
            user_id=alloc.investor_user_id,
            account_id=alloc.investor_account_id,
            type="performance_fee",
            amount=net_profit,
            balance_after=investor_account.balance,
            description=f"PAMM profit distribution — {(share * 100):.2f}% share",
            created_by=admin_id,
        ))

        total_perf_fee += perf_fee
        total_admin_fee += admin_fee
        distributions.append({
            "allocation_id": str(alloc.id),
            "investor_user_id": str(alloc.investor_user_id),
            "share_pct": round(float(share * 100), 2),
            "gross_profit": round(float(new_gross), 2),
            "performance_fee": round(float(perf_fee), 2),
            "net_profit": round(float(net_profit), 2),
        })

    master_cut = total_perf_fee - total_admin_fee
    if master_cut > 0:
        master_acct = locked_accounts.get(master.account_id)
        if master_acct:
            master_acct.balance = (master_acct.balance or Decimal("0")) + master_cut
            master_acct.equity = master_acct.balance + (master_acct.credit or Decimal("0"))
            master_acct.free_margin = master_acct.equity - (master_acct.margin_used or Decimal("0"))
            db.add(Transaction(
                # Was `type='ib_commission'` — see migration 0078 note in
                # the copy_engine fix. PAMM manager fees belong in
                # performance_fee, not ib_commission.
                user_id=master.user_id,
                account_id=master.account_id,
                type="performance_fee",
                amount=master_cut,
                balance_after=master_acct.balance,
                description="PAMM manager performance fee earnings",
                created_by=admin_id,
            ))

        # Track master's total fee earned
        master.total_fee_earned = (master.total_fee_earned or Decimal("0")) + master_cut

    # Credit admin platform fee
    if total_admin_fee > 0:
        await credit_admin_fee(
            db, total_admin_fee,
            description=f"Platform commission from PAMM profit distribution (master {master_id})",
        )

    total_net = sum(d["net_profit"] for d in distributions)
    await write_audit_log(
        db, admin_id, "distribute_pamm_profit", "master_account", master_id,
        new_values={
            "distributions_count": len(distributions),
            "total_distributed": round(total_net, 2),
            "total_performance_fees": round(float(total_perf_fee), 2),
        },
        ip_address=ip_address,
    )
    await db.commit()

    return {
        "message": f"Distributed profit to {len(distributions)} investor(s)",
        "total_distributed": round(total_net, 2),
        "total_performance_fees": round(float(total_perf_fee), 2),
        "total_admin_fees": round(float(total_admin_fee), 2),
        "distributions": distributions,
    }



