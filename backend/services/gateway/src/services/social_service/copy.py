"""Social Trading Service — Leaderboard, copy trading, MAM/PAMM, followers."""
from decimal import Decimal
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession

from packages.common.src.models import (
    MasterAccount, InvestorAllocation, TradingAccount, User, AllocationCopyType, Transaction,
    AccountGroup,
)
from packages.common.src.row_locks import lock_user, lock_account
from packages.common.src.money_guards import assert_not_managed_pool, spendable_main_wallet
from packages.common.src.trading_guards import copy_subaccount_leverage, is_platform_copy_subaccount

from ._helpers import _allocation_trade_counts, _display_name, _gen_investor_account_number, _lock_user_allocation, _mask_email, _pool_value_with_floating, _unwind_copy_allocation


async def start_copy(
    master_id: UUID, account_id: UUID | None, amount: Decimal,
    max_drawdown_pct: Decimal | None, max_lot_override: Decimal | None,
    user_id: UUID, db: AsyncSession,
) -> dict:
    """Follower starts copying a master — auto-approved.

    Two destination modes:
      • account_id=None  → create a fresh CF trading account, debit
                           the follower's main wallet by `amount` and
                           seed the new account with that balance.
      • account_id=<id>  → reuse the follower's existing live account
                           as the copy destination. No main wallet
                           debit; the amount is recorded as the
                           allocation tag only. The account's own
                           equity drives lot sizing.
    """
    master_result = await db.execute(
        select(MasterAccount).where(
            MasterAccount.id == master_id, MasterAccount.status == "approved"
        )
    )
    master = master_result.scalar_one_or_none()
    if not master:
        raise HTTPException(status_code=404, detail="Provider not found")

    if master.user_id == user_id:
        raise HTTPException(
            status_code=400,
            detail="You cannot copy your own master account",
        )

    if master.master_type in ("pamm", "mamm"):
        raise HTTPException(
            status_code=400,
            detail="This manager runs a pooled account. Invest from the MAM/PAMM tab instead.",
        )

    if amount < master.min_investment:
        raise HTTPException(status_code=400, detail=f"Minimum investment is {master.min_investment}")

    investor_count = await db.execute(
        select(func.count()).select_from(InvestorAllocation).where(
            InvestorAllocation.master_id == master.id,
            InvestorAllocation.status == "active",
        )
    )
    if investor_count.scalar() >= master.max_investors:
        raise HTTPException(status_code=400, detail="Provider has reached maximum investors")

    # C-TRADE-4 / H-TRADE-1: lock the user row (canonical: user before account)
    # so two concurrent subscriptions can't both spend the same wallet balance.
    user = await lock_user(db, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    existing = await db.execute(
        select(InvestorAllocation).where(
            InvestorAllocation.master_id == master_id,
            InvestorAllocation.investor_user_id == user_id,
            InvestorAllocation.status.in_(["active", "pending"]),
        )
    )
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="Already copying this provider")

    investor_account: TradingAccount
    if account_id is not None:
        # ── Existing-account path ──
        # Lock the account (after the user — canonical order) before checking
        # its balance against the allocation.
        acc = await lock_account(db, account_id)
        if not acc or acc.user_id != user_id:
            raise HTTPException(status_code=400, detail="Account not found or not yours")
        if acc.is_demo:
            raise HTTPException(status_code=400, detail="Demo accounts can't host copy-trade subscriptions")
        if acc.is_active is False:
            raise HTTPException(status_code=400, detail="That account is not active")
        # A copy sub-account of another subscription, or a PAMM/MAM pool
        # holding investor capital, can never be a copy destination.
        if is_platform_copy_subaccount(acc):
            raise HTTPException(status_code=400, detail="Copy-trading accounts can't host another subscription")
        await assert_not_managed_pool(db, acc.id)
        if master.account_id and acc.id == master.account_id:
            raise HTTPException(status_code=400, detail="You can't copy a master into the master's own account")
        # Another allocation already using the same destination would
        # double-mirror the same trades into one account — block it.
        dup_q = await db.execute(
            select(InvestorAllocation.id).where(
                InvestorAllocation.investor_account_id == account_id,
                InvestorAllocation.status.in_(["active", "pending"]),
            )
        )
        if dup_q.scalar_one_or_none():
            raise HTTPException(status_code=400, detail="This account is already used by another copy subscription")
        acc_balance = acc.balance or Decimal("0")
        if acc_balance < amount:
            raise HTTPException(status_code=400, detail=f"Account balance ${acc_balance} is below allocation ${amount}")
        investor_account = acc
    else:
        # ── New-account path (legacy default) ──
        wallet_bal = user.main_wallet_balance or Decimal("0")
        # A5: only the spendable main wallet (balance - un-released bonus).
        spendable = await spendable_main_wallet(db, user)
        if spendable < amount:
            raise HTTPException(status_code=400, detail=f"Insufficient wallet balance (available: {spendable})")
        # Attach a real account group so spread/commission/min-lot resolution
        # and the account-summary UI work. Without it the account_group FK is
        # NULL and downstream group lookups fall back to defaults. Best-effort:
        # if the Standard group is missing we still create the account (the
        # copy engine drives trades, not a manual order pipeline).
        std_grp_q = await db.execute(
            select(AccountGroup).where(
                AccountGroup.name == "Standard",
                AccountGroup.is_demo == False,  # noqa: E712
                AccountGroup.is_active == True,  # noqa: E712
            ).limit(1)
        )
        std_grp = std_grp_q.scalar_one_or_none()
        investor_account = TradingAccount(
            user_id=user_id,
            account_group_id=std_grp.id if std_grp else None,
            account_number=_gen_investor_account_number("signal"),
            balance=amount,
            equity=amount,
            free_margin=amount,
            margin_used=Decimal("0"),
            # B3: KYC-capped leverage (fallback 1:50), never a blanket 1:500.
            leverage=copy_subaccount_leverage(user, std_grp),
            currency="USD",
            is_demo=False,
            is_active=True,
        )
        db.add(investor_account)
        await db.flush()

        user.main_wallet_balance = wallet_bal - amount
        db.add(Transaction(
            user_id=user_id, account_id=investor_account.id,
            type="withdrawal", amount=-amount,
            description=f"Copy trading investment → account {investor_account.account_number}",
        ))

    allocation = InvestorAllocation(
        master_id=master_id,
        investor_user_id=user_id,
        investor_account_id=investor_account.id,
        copy_type=AllocationCopyType.SIGNAL.value,
        allocation_amount=amount,
        max_drawdown_pct=max_drawdown_pct,
        max_lot_override=max_lot_override,
        status="active",
    )
    db.add(allocation)
    master.followers_count = (master.followers_count or 0) + 1
    await db.commit()
    await db.refresh(allocation)

    message = (
        f"Now copying — using existing account {investor_account.account_number} (${amount} allocation)"
        if account_id is not None
        else f"Now copying — account {investor_account.account_number} funded with ${amount}"
    )
    return {
        "id": str(allocation.id), "master_id": str(master_id),
        "investor_account": investor_account.account_number,
        "amount": float(amount),
        "copy_type": allocation.copy_type, "status": allocation.status,
        "wallet_balance": float(user.main_wallet_balance or 0),
        "message": message,
        "created_at": allocation.created_at.isoformat() if allocation.created_at else None,
    }


async def approve_follow_request(
    allocation_id: UUID, action: str, user_id: UUID, db: AsyncSession,
) -> dict:
    """Master approves or rejects a pending follow request.

    On approve: creates investor account, deducts follower wallet, credits master pool.
    On reject: marks allocation as rejected.
    """
    if action not in ("approve", "reject"):
        raise HTTPException(status_code=400, detail="Action must be 'approve' or 'reject'")

    # Verify the caller is the master
    alloc_result = await db.execute(
        select(InvestorAllocation, MasterAccount)
        .join(MasterAccount, InvestorAllocation.master_id == MasterAccount.id)
        .where(InvestorAllocation.id == allocation_id)
    )
    row = alloc_result.one_or_none()
    if not row:
        raise HTTPException(status_code=404, detail="Allocation not found")
    allocation, master = row

    if master.user_id != user_id:
        raise HTTPException(status_code=403, detail="Only the master can approve or reject followers")

    if allocation.status != "pending":
        raise HTTPException(status_code=400, detail=f"Allocation is already '{allocation.status}'")

    if action == "reject":
        allocation.status = "rejected"
        await db.commit()
        return {"id": str(allocation.id), "status": "rejected", "message": "Follow request rejected"}

    # ── Approve: create account, move funds ──────────────────────────
    # Lock the investor's user row (the debit is from THEIR main wallet), then
    # re-read the allocation under the lock so a double-approve can't debit
    # twice.
    investor_user = await lock_user(db, allocation.investor_user_id)
    if not investor_user:
        raise HTTPException(status_code=404, detail="Investor user not found")
    allocation = (await db.execute(
        select(InvestorAllocation).where(InvestorAllocation.id == allocation_id)
        .with_for_update().execution_options(populate_existing=True)
    )).scalar_one_or_none()
    if not allocation or allocation.status != "pending":
        raise HTTPException(status_code=400, detail="Allocation is no longer pending")

    amount = allocation.allocation_amount or Decimal("0")
    wallet_bal = investor_user.main_wallet_balance or Decimal("0")
    # A5: only the investor's spendable main wallet (balance - un-released bonus).
    spendable = await spendable_main_wallet(db, investor_user)
    if spendable < amount:
        raise HTTPException(
            status_code=400,
            detail=f"Investor has insufficient balance ({spendable}). Request amount: {amount}",
        )

    std_grp = (await db.execute(
        select(AccountGroup).where(
            AccountGroup.name == "Standard",
            AccountGroup.is_demo == False,  # noqa: E712
            AccountGroup.is_active == True,  # noqa: E712
        ).limit(1)
    )).scalar_one_or_none()

    # Create dedicated investor trading account
    investor_account = TradingAccount(
        user_id=allocation.investor_user_id,
        account_group_id=std_grp.id if std_grp else None,
        account_number=_gen_investor_account_number("signal"),
        balance=amount,
        equity=amount,
        free_margin=amount,
        margin_used=Decimal("0"),
        leverage=copy_subaccount_leverage(investor_user, std_grp),
        currency="USD",
        is_demo=False,
        is_active=True,
    )
    db.add(investor_account)
    await db.flush()

    # Deduct from follower wallet — funds land in follower's own CF account only.
    # Do NOT credit master's pool: signal/copy trade mirrors trades on the follower's
    # account using follower's own equity. Master funds their CT account separately.
    investor_user.main_wallet_balance = wallet_bal - amount
    db.add(Transaction(
        user_id=allocation.investor_user_id, account_id=investor_account.id,
        type="withdrawal", amount=-amount,
        description=f"Copy trading investment → account {investor_account.account_number}",
    ))

    # Activate allocation
    allocation.investor_account_id = investor_account.id
    allocation.status = "active"
    master.followers_count = (master.followers_count or 0) + 1
    await db.commit()

    return {
        "id": str(allocation.id),
        "status": "active",
        "investor_account": investor_account.account_number,
        "amount": float(amount),
        "message": "Follower approved — account created and funded",
    }


async def list_follow_requests(user_id: UUID, db: AsyncSession) -> dict:
    """Master lists all pending follow requests for their signal provider account."""
    master_result = await db.execute(
        select(MasterAccount).where(
            MasterAccount.user_id == user_id,
            MasterAccount.status.in_(["approved", "active"]),
        )
    )
    masters = master_result.scalars().all()
    if not masters:
        return {"items": [], "total": 0}

    master_ids = [m.id for m in masters]

    alloc_result = await db.execute(
        select(InvestorAllocation, User.first_name, User.last_name, User.email)
        .join(User, InvestorAllocation.investor_user_id == User.id)
        .where(
            InvestorAllocation.master_id.in_(master_ids),
            InvestorAllocation.status == "pending",
        )
        .order_by(InvestorAllocation.created_at.desc())
    )
    rows = alloc_result.all()

    items = []
    for alloc, first_name, last_name, email in rows:
        items.append({
            "id": str(alloc.id),
            "master_id": str(alloc.master_id),
            "investor_user_id": str(alloc.investor_user_id),
            "investor_name": _display_name(first_name, last_name, email),
            "investor_email": _mask_email(email),
            "amount": float(alloc.allocation_amount),
            "copy_type": alloc.copy_type or "signal",
            "created_at": alloc.created_at.isoformat() if alloc.created_at else None,
        })

    return {"items": items, "total": len(items)}


async def my_copies(user_id: UUID, db: AsyncSession) -> dict:
    result = await db.execute(
        select(InvestorAllocation, MasterAccount, User.first_name, User.last_name)
        .join(MasterAccount, InvestorAllocation.master_id == MasterAccount.id)
        .join(User, MasterAccount.user_id == User.id)
        .where(
            InvestorAllocation.investor_user_id == user_id,
            InvestorAllocation.status.in_(["active", "pending"]),
        )
        .order_by(InvestorAllocation.created_at.desc())
    )
    rows = result.all()

    items = []
    for alloc, master, first_name, last_name in rows:
        ctype = (alloc.copy_type or "signal").lower()
        open_count, closed_count = await _allocation_trade_counts(alloc, master, ctype, db)
        items.append({
            "id": str(alloc.id), "master_id": str(master.id),
            "provider_name": f"{first_name or ''} {last_name or ''}".strip(),
            "allocation_amount": float(alloc.allocation_amount),
            "total_profit": float(alloc.total_profit),
            "total_return_pct": float(master.total_return_pct),
            "copy_type": alloc.copy_type or "signal",
            "status": alloc.status,
            "open_trades": open_count,
            "closed_trades": closed_count,
            "total_trades": open_count + closed_count,
            "created_at": alloc.created_at.isoformat() if alloc.created_at else None,
        })
    return {"items": items, "total": len(items)}


async def stop_copy(allocation_id: UUID, user_id: UUID, db: AsyncSession) -> dict:
    user, allocation = await _lock_user_allocation(db, allocation_id, user_id)
    if not allocation:
        raise HTTPException(status_code=404, detail="Copy subscription not found")
    if allocation.status != "active":
        raise HTTPException(status_code=400, detail="Subscription already inactive")
    # PAMM / MAM investments have their own withdrawal (NAV redemption / MAM
    # unwind). Routing a PAMM allocation through stop_copy refunded the cost
    # basis while the money stayed in the pool.
    if (getattr(allocation, "copy_type", None) or "signal").lower() in ("pamm", "mam"):
        raise HTTPException(
            status_code=400,
            detail="This is a managed (PAMM/MAM) investment — use Withdraw instead.",
        )

    out = await _unwind_copy_allocation(
        db, user, allocation,
        close_reason="copy_stopped", final_status="stopped",
        description="Copy trading withdrawal (capital + P&L)",
    )
    return {
        "message": "Copy trading stopped — funds returned to wallet",
        "allocation_id": str(allocation_id),
        "positions_closed": out["positions_closed"],
        "returned_to_wallet": out["returned_to_wallet"],
        "total_pnl": out["total_pnl"],
        "wallet_balance": out["wallet_balance"],
    }


async def withdraw_managed_account(
    allocation_id: UUID, user_id: UUID, db: AsyncSession,
) -> dict:
    """Withdraw from a PAMM/MAM managed account.

    - PAMM: redeem the allocation's units at the current NAV from the pool.
    - MAM: unwind exactly like stop_copy (refund the sub-account's real cash
      once, zero + deactivate it, never touch the master pool).
    """
    # Unlocked peek to learn the copy type / master (the PAMM path must lock
    # BOTH users in ascending id order before the pool account).
    peek = (await db.execute(
        select(InvestorAllocation).where(
            InvestorAllocation.id == allocation_id,
            InvestorAllocation.investor_user_id == user_id,
        )
    )).scalar_one_or_none()
    if not peek:
        raise HTTPException(status_code=404, detail="Investment not found")
    if peek.copy_type not in ("pamm", "mam"):
        raise HTTPException(status_code=400, detail="Use 'Stop Copy' for signal subscriptions")

    if peek.copy_type == "mam":
        user, allocation = await _lock_user_allocation(db, allocation_id, user_id)
        if not allocation:
            raise HTTPException(status_code=404, detail="Investment not found")
        if allocation.status != "active":
            raise HTTPException(status_code=400, detail="Investment is already inactive")
        out = await _unwind_copy_allocation(
            db, user, allocation,
            close_reason="managed_withdrawal", final_status="withdrawn",
            description="Withdrawal from MAM (capital + P&L)",
        )
        return {
            "message": "Withdrawal complete — funds returned to wallet",
            "allocation_id": str(allocation_id),
            **out,
        }

    # ─── PAMM withdrawal ────────────────────────────────────────────────
    # Pooled-fund model: investor has no sub-account. Their share of the
    # master's pool = units × NAV. Deduct that cash from the pool, credit the
    # investor wallet, pay the performance fee on any profit to the master.
    master = (await db.execute(
        select(MasterAccount).where(MasterAccount.id == peek.master_id)
    )).scalar_one_or_none()
    if not master or not master.account_id:
        raise HTTPException(status_code=500, detail="Master pool account missing")

    # Lock order: users ascending (investor + master), then the pool account.
    locked_users: dict = {}
    for uid in sorted({u for u in (user_id, master.user_id) if u is not None}, key=str):
        locked_users[uid] = await lock_user(db, uid)
    user = locked_users.get(user_id)
    master_user = locked_users.get(master.user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    allocation = (await db.execute(
        select(InvestorAllocation).where(
            InvestorAllocation.id == allocation_id,
            InvestorAllocation.investor_user_id == user_id,
        ).with_for_update().execution_options(populate_existing=True)
    )).scalar_one_or_none()
    if not allocation:
        raise HTTPException(status_code=404, detail="Investment not found")
    if allocation.status != "active":
        raise HTTPException(status_code=400, detail="Investment is already inactive")

    pool_account = await lock_account(db, master.account_id)
    if not pool_account:
        raise HTTPException(status_code=500, detail="Master pool account missing")

    total_units_q = await db.execute(
        select(func.coalesce(func.sum(InvestorAllocation.units), 0)).where(
            InvestorAllocation.master_id == allocation.master_id,
            InvestorAllocation.status == "active",
            InvestorAllocation.copy_type == "pamm",
        )
    )
    total_units = Decimal(str(total_units_q.scalar() or 0))
    my_units = allocation.units or Decimal("0")
    alloc_amt = allocation.allocation_amount or Decimal("0")  # cost basis
    # H-TRADE-2: value the pool at equity (balance + floating P&L of open
    # positions), not bare balance, so the redeem NAV is fair.
    pool_balance = await _pool_value_with_floating(db, pool_account)

    # Investor share = their units valued at the current NAV. Redeeming the
    # full share removes exactly units × NAV, so the remaining holders' NAV is
    # unchanged.
    if total_units <= 0 or my_units <= 0:
        share_value = Decimal("0")
    else:
        share_value = (pool_balance * my_units) / total_units
    # Never pay out more settled cash than the pool actually holds.
    pool_cash = pool_account.balance or Decimal("0")
    if share_value > pool_cash:
        share_value = pool_cash if pool_cash > 0 else Decimal("0")

    gross_profit = share_value - alloc_amt  # realised P&L vs cost basis
    perf_fee = Decimal("0")
    if gross_profit > 0 and master.performance_fee_pct:
        perf_fee = gross_profit * (master.performance_fee_pct or Decimal("0")) / Decimal("100")

    return_amount = share_value - perf_fee
    if return_amount < 0:
        return_amount = Decimal("0")

    # The FULL share leaves the pool; the performance fee is paid to the
    # master's own wallet (it must not linger in the pool and inflate NAV).
    pool_account.balance = pool_cash - share_value
    pool_account.equity = pool_account.balance + (pool_account.credit or Decimal("0"))
    pool_account.free_margin = pool_account.equity - (pool_account.margin_used or Decimal("0"))

    user.main_wallet_balance = (user.main_wallet_balance or Decimal("0")) + return_amount
    db.add(Transaction(
        user_id=user_id, account_id=None, type="deposit",
        amount=return_amount,
        balance_after=user.main_wallet_balance,
        description=f"Withdrawal from PAMM pool (share: ${float(share_value):.2f}, fee: ${float(perf_fee):.2f})",
    ))

    if perf_fee > 0:
        if master_user:
            master_user.main_wallet_balance = (master_user.main_wallet_balance or Decimal("0")) + perf_fee
            db.add(Transaction(
                user_id=master.user_id, account_id=None, type="performance_fee",
                amount=perf_fee,
                balance_after=master_user.main_wallet_balance,
                description=f"PAMM performance fee from investor withdrawal (${float(perf_fee):.2f})",
            ))
        master.total_fee_earned = (master.total_fee_earned or Decimal("0")) + perf_fee

    allocation.status = "withdrawn"
    allocation.units = Decimal("0")
    allocation.total_profit = gross_profit - perf_fee
    if master.followers_count and master.followers_count > 0:
        master.followers_count -= 1

    await db.commit()
    return {
        "message": "PAMM withdrawal complete — funds returned to wallet",
        "allocation_id": str(allocation_id),
        "positions_closed": 0,
        "share_value": float(share_value),
        "performance_fee": float(perf_fee),
        "returned_to_wallet": float(return_amount),
        "total_pnl": float(gross_profit),
        "total_profit": float(allocation.total_profit),
        "wallet_balance": float(user.main_wallet_balance),
    }

