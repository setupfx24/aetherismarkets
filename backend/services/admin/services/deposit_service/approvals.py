"""Admin Deposits — approve/reject deposits & withdrawals, mark paid (split)."""
from ._helpers import *  # noqa: F401,F403
from ._helpers import (_esc, _normalize_payout_ref, _deposit_to_out, _withdrawal_to_out, _cpa_min_deposit, _approvable_deposit_status, _uploads_root, _safe_upload_path, _serve)  # noqa: F401


async def approve_deposit(
    deposit_id: uuid.UUID, admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    # Lock the deposit row so two admins clicking "approve" at the same
    # moment can't both flip pending → approved and credit twice. The
    # status guard below then makes the second one fail cleanly.
    result = await db.execute(
        for_update(select(Deposit).where(Deposit.id == deposit_id))
    )
    deposit = result.scalar_one_or_none()
    if not deposit:
        raise HTTPException(status_code=404, detail="Deposit not found")
    if not _approvable_deposit_status(deposit):
        if (deposit.method or "") in GATEWAY_DEPOSIT_METHODS and deposit.status == "pending":
            raise HTTPException(
                status_code=400,
                detail=(
                    "This deposit is settled by its payment provider; it can only be "
                    "approved manually once it is in manual review."
                ),
            )
        raise HTTPException(status_code=400, detail="Deposit is not pending")
    amount = Decimal(str(deposit.amount or 0))
    if amount <= 0:
        raise HTTPException(status_code=400, detail="Deposit amount must be greater than zero")

    deposit.status = "approved"
    deposit.approved_by = admin_id
    deposit.approved_at = datetime.utcnow()

    # Lock the user row too — concurrent transactions touching
    # main_wallet_balance must serialise to avoid lost-update writes.
    user_q = await db.execute(
        for_update(select(User).where(User.id == deposit.user_id))
    )
    user_row = user_q.scalar_one_or_none()
    if not user_row:
        raise HTTPException(status_code=400, detail="User not found for deposit")

    # Credit target: honor the deposit row's tagged account_id first
    # (user explicitly picked "Wallet Account" at submit time). Else
    # fall back to wallet-bound account (auto-route). Else main_wallet.
    wallet_acc = None
    if getattr(deposit, "account_id", None):
        tagged_q = await db.execute(
            for_update(select(TradingAccount).where(
                TradingAccount.id == deposit.account_id,
                TradingAccount.user_id == deposit.user_id,
                TradingAccount.is_active.is_(True),
            ).limit(1))
        )
        wallet_acc = tagged_q.scalar_one_or_none()
    if wallet_acc is None:
        wallet_acc_q = await db.execute(
            for_update(select(TradingAccount).where(
                TradingAccount.user_id == deposit.user_id,
                TradingAccount.is_wallet_account.is_(True),
                TradingAccount.is_active.is_(True),
            ).limit(1))
        )
        wallet_acc = wallet_acc_q.scalar_one_or_none()

    # A1: the credit claims ledger key deposit:{id}; a replay is a no-op.
    if wallet_acc is not None:
        credited = await credit_trading_account(
            db, wallet_acc, amount,
            user_id=deposit.user_id,
            idempotency_key=f"deposit:{deposit.id}",
            type="deposit",
            reference_id=deposit.id,
            description=f"Deposit to wallet account - {deposit.method or 'manual'}",
            created_by=admin_id,
        )
    else:
        credited = await credit_main_wallet(
            db, user_row, amount,
            idempotency_key=f"deposit:{deposit.id}",
            type="deposit",
            reference_id=deposit.id,
            description=f"Deposit to main wallet - {deposit.method or 'manual'}",
            created_by=admin_id,
        )
    if not credited:
        raise HTTPException(status_code=409, detail="This deposit has already been credited")

    # CPA to the referring IB, if their plan carries one. This is the only
    # trigger for it: the commission engine was previously only ever called
    # from the fill path, so IBCommissionPlan.cpa_per_deposit could be set in
    # admin and would never pay anything. Charged once per referred trader,
    # and (A12) only for a deposit of at least IB_CPA_MIN_DEPOSIT_USD.
    # Best-effort — a CPA problem must never block crediting a deposit.
    if amount >= _cpa_min_deposit():
        try:
            from packages.common.src.ib_commission import distribute_ib_cpa
            await distribute_ib_cpa(db, deposit.user_id, amount)
        except Exception as _cpa_exc:
            logger.error("IB CPA accrual failed for deposit %s: %s", deposit.id, _cpa_exc)

    # H-MONEY-2 / A4: the single, dedup-guarded bonus implementation (one
    # grant per offer per user, recorded as an outstanding UserBonus so it
    # stays non-withdrawable until released). The inline copy that used to
    # live here granted every offer on every approved deposit and never
    # recorded a UserBonus row.
    applied_bonuses = await apply_deposit_bonus(db, user_row, deposit)
    bonus_msg = "".join(
        f" + ${float(a):.2f} bonus ({n})" for n, a in applied_bonuses
    )

    await write_audit_log(
        db, admin_id, "approve_deposit", "deposit", deposit_id,
        # str() preserves the Decimal precisely in JSONB — float() can
        # introduce a few ULPs of drift on edge values which becomes a
        # records-vs-bank-statement diff during reconciliation.
        new_values={"amount": str(deposit.amount), "status": "approved"},
        ip_address=ip_address,
    )
    await create_notification(
        db,
        deposit.user_id,
        title="Deposit approved",
        message=(
            f"Your deposit of ${float(deposit.amount):,.2f} was approved and added to your "
            f"{'wallet account' if wallet_acc is not None else 'main wallet'}.{bonus_msg}"
        ),
        notif_type="deposit",
        action_url="/wallet",
        commit=False,
    )
    await db.commit()
    # Email — fire-and-forget after commit so SMTP latency doesn't delay the
    # admin's response and a delivery failure can't roll back the approval.
    try:
        from packages.common.src.smtp_mail import (
            send_email, smtp_configured, fire_and_forget,
        )
        from packages.common.src.email_templates import (
            render_deposit_confirmed, render_bonus_credited,
        )
        from packages.common.src.config import get_settings as _get_settings
        await apply_email_brand(db, user_row)
        if smtp_configured() and user_row.email:
            app_url = (_get_settings().TRADER_APP_URL or "https://trade.swisscresta.com")
            subject, html, text = render_deposit_confirmed(
                first_name=user_row.first_name,
                amount=deposit.amount,
                currency="USD",
                method=deposit.method or "Manual",
                reference=str(deposit.id),
                new_balance=user_row.main_wallet_balance,
                trader_app_url=app_url,
            )
            fire_and_forget(send_email(user_row.email, subject, html, text=text))
            for offer_name, bonus_amount in applied_bonuses:
                bsubject, bhtml, btext = render_bonus_credited(
                    first_name=user_row.first_name,
                    bonus_amount=bonus_amount,
                    bonus_label=offer_name,
                    currency="USD",
                    new_bonus_balance=user_row.main_wallet_balance,
                    trader_app_url=app_url,
                )
                fire_and_forget(send_email(user_row.email, bsubject, bhtml, text=btext))
    except Exception as _e:
        logger.warning("deposit email failed: %s", _e)
    return {"message": f"Deposit approved successfully{bonus_msg}"}


async def reject_deposit(
    deposit_id: uuid.UUID, reason: str | None,
    admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    # Phase 3: lock the row like approve_deposit does, so a reject can't race a
    # concurrent approve/auto-approve (both passing the pending check).
    result = await db.execute(
        for_update(select(Deposit).where(Deposit.id == deposit_id))
    )
    deposit = result.scalar_one_or_none()
    if not deposit:
        raise HTTPException(status_code=404, detail="Deposit not found")
    # A10: a gateway deposit parked in manual_review can be rejected too.
    if deposit.status not in ("pending", "manual_review"):
        raise HTTPException(status_code=400, detail="Deposit is not pending")

    deposit.status = "rejected"
    deposit.rejection_reason = reason
    deposit.approved_by = admin_id
    deposit.approved_at = datetime.utcnow()

    await write_audit_log(
        db, admin_id, "reject_deposit", "deposit", deposit_id,
        new_values={"status": "rejected", "reason": reason},
        ip_address=ip_address,
    )
    reason_str = (reason or "").strip()
    extra = f" Reason: {reason_str}" if reason_str else ""
    await create_notification(
        db,
        deposit.user_id,
        title="Deposit not approved",
        message=f"Your deposit request of ${float(deposit.amount):,.2f} was not approved.{extra}",
        notif_type="deposit",
        action_url="/wallet",
        commit=False,
    )
    await db.commit()
    return {"message": "Deposit rejected"}


async def approve_withdrawal(
    withdrawal_id: uuid.UUID, admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    # Withdrawal row is locked so two admins racing on the same row see
    # "not pending" on the second click; the user row + account row are
    # then locked so balance reads are consistent with the debit.
    result = await db.execute(
        for_update(select(Withdrawal).where(Withdrawal.id == withdrawal_id))
    )
    withdrawal = result.scalar_one_or_none()
    if not withdrawal:
        raise HTTPException(status_code=404, detail="Withdrawal not found")
    if withdrawal.status != "pending":
        raise HTTPException(status_code=400, detail="Withdrawal is not pending")

    # wallet_connect withdrawals already debited main_wallet_balance at
    # request time (see onchain_withdraw_service.create_onchain_withdrawal),
    # so approving them must NOT debit again. We still write the ledger
    # row here at approval time so the audit trail shows the admin action.
    already_debited = (withdrawal.method or "") == "wallet_connect"

    if withdrawal.account_id:
        acc_q = await db.execute(
            for_update(select(TradingAccount).where(TradingAccount.id == withdrawal.account_id))
        )
        account = acc_q.scalar_one_or_none()
        if account is None and not already_debited:
            # Never approve a payout that can't be debited from its source.
            raise HTTPException(status_code=400, detail="Withdrawal source account not found")
        if account:
            if not already_debited:
                # B1: a managed (PAMM/MAM) pool holds investor capital.
                await assert_not_managed_pool(db, account.id)
                # C-MONEY-3: withdrawable = balance − margin_used (capped by
                # free_margin), NOT the raw balance — otherwise an admin approval
                # could pull out funds collateralising open positions and push the
                # account into a margin deficit. Same rule as the user-facing
                # withdrawal paths (account row is locked above, so this is
                # consistent with the debit).
                avail = available_to_withdraw(
                    "trading",
                    balance=account.balance,
                    margin_used=account.margin_used,
                    free_margin=account.free_margin,
                )
                if avail < withdrawal.amount:
                    raise HTTPException(
                        status_code=400,
                        detail="Insufficient withdrawable balance — funds backing open positions cannot be withdrawn",
                    )
                account.balance = (account.balance or Decimal("0")) - withdrawal.amount
                account.equity = account.balance + (account.credit or Decimal("0"))
                account.free_margin = account.equity - (account.margin_used or Decimal("0"))

            txn = Transaction(
                user_id=withdrawal.user_id,
                account_id=account.id,
                type="withdrawal",
                amount=-withdrawal.amount,
                balance_after=account.balance,
                reference_id=withdrawal.id,
                description=f"Withdrawal approved - {withdrawal.method or 'manual'}",
                created_by=admin_id,
                idempotency_key=f"withdrawal:{withdrawal.id}",  # A1 backstop
            )
            db.add(txn)
    else:
        uw = await db.execute(
            for_update(select(User).where(User.id == withdrawal.user_id))
        )
        user_row = uw.scalar_one_or_none()
        if not user_row:
            raise HTTPException(status_code=400, detail="User not found")
        if not already_debited:
            main_bal = user_row.main_wallet_balance or Decimal("0")
            # A5: an approval may only pay out the spendable balance
            # (main - outstanding bonus), never un-released bonus credit.
            if await spendable_main_wallet(db, user_row) < withdrawal.amount:
                raise HTTPException(
                    status_code=400,
                    detail="Insufficient main wallet balance (bonus credit is not withdrawable)",
                )
            user_row.main_wallet_balance = main_bal - withdrawal.amount
        db.add(
            Transaction(
                user_id=withdrawal.user_id,
                account_id=None,
                type="withdrawal",
                amount=-withdrawal.amount,
                balance_after=user_row.main_wallet_balance,
                reference_id=withdrawal.id,
                description=f"Withdrawal approved (main wallet) - {withdrawal.method or 'manual'}",
                created_by=admin_id,
                idempotency_key=f"withdrawal:{withdrawal.id}",  # A1 backstop
            )
        )

    withdrawal.status = "approved"
    withdrawal.approved_by = admin_id
    withdrawal.approved_at = datetime.utcnow()

    await write_audit_log(
        db, admin_id, "approve_withdrawal", "withdrawal", withdrawal_id,
        new_values={"amount": str(withdrawal.amount), "status": "approved"},
        ip_address=ip_address,
    )
    await create_notification(
        db,
        withdrawal.user_id,
        title="Withdrawal approved",
        message=(
            f"Your withdrawal of ${float(withdrawal.amount):,.2f} via "
            f"{withdrawal.method or 'manual'} has been approved and will be processed."
        ),
        notif_type="withdrawal",
        action_url="/wallet",
        commit=False,
    )
    await db.commit()
    # Approval email — fire-and-forget.
    try:
        from packages.common.src.smtp_mail import (
            send_email, smtp_configured, fire_and_forget,
        )
        from packages.common.src.email_templates import render_withdrawal_approved
        from packages.common.src.config import get_settings as _gs
        u = (await db.execute(select(User).where(User.id == withdrawal.user_id))).scalar_one_or_none()
        if smtp_configured() and u and u.email:
            destination_str: str | None = None
            if withdrawal.crypto_address:
                ca = str(withdrawal.crypto_address)
                destination_str = f"{ca[:6]}…{ca[-4:]}" if len(ca) > 12 else ca
            elif withdrawal.bank_details and isinstance(withdrawal.bank_details, dict):
                acct = withdrawal.bank_details.get("account_number") or ""
                if acct:
                    destination_str = f"Bank ****{str(acct)[-4:]}"
            await apply_email_brand(db, u)
            subject, html, text = render_withdrawal_approved(
                first_name=u.first_name,
                amount=withdrawal.amount,
                currency="USD",
                method=withdrawal.method or "Manual",
                destination=destination_str,
                request_id=str(withdrawal.id),
                trader_app_url=(_gs().TRADER_APP_URL or "https://trade.swisscresta.com"),
            )
            fire_and_forget(send_email(u.email, subject, html, text=text))
    except Exception as _e:
        import logging as _logging
        _logging.getLogger("admin.withdraw").warning("withdrawal approve email failed: %s", _e)
    return {"message": "Withdrawal approved successfully"}


async def reject_withdrawal(
    withdrawal_id: uuid.UUID, reason: str | None,
    admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    # Row-lock so the refund branch (below) is safe against a concurrent
    # approve on the same row.
    result = await db.execute(
        for_update(select(Withdrawal).where(Withdrawal.id == withdrawal_id))
    )
    withdrawal = result.scalar_one_or_none()
    if not withdrawal:
        raise HTTPException(status_code=404, detail="Withdrawal not found")
    if withdrawal.status != "pending":
        raise HTTPException(status_code=400, detail="Withdrawal is not pending")

    # wallet_connect withdrawals had funds debited at REQUEST time so
    # we must refund here. All other methods debit at approve, so a
    # still-pending row never moved money — nothing to refund.
    #
    # Refund destination follows the source: if the withdrawal was
    # tagged with `account_id` (wallet-bound source) re-credit that
    # account. Otherwise refund the user's main_wallet_balance
    # (legacy behaviour).
    if (withdrawal.method or "") == "wallet_connect":
        if withdrawal.account_id:
            acc_q = await db.execute(
                for_update(select(TradingAccount).where(
                    TradingAccount.id == withdrawal.account_id
                ))
            )
            acc = acc_q.scalar_one_or_none()
            if acc is not None:
                amt = Decimal(str(withdrawal.amount))
                acc.balance = (acc.balance or Decimal("0")) + amt
                acc.equity = (acc.equity or Decimal("0")) + amt
                acc.free_margin = (acc.free_margin or Decimal("0")) + amt
                db.add(
                    Transaction(
                        user_id=withdrawal.user_id,
                        account_id=acc.id,
                        type="withdrawal_refund",
                        amount=amt,
                        balance_after=acc.balance,
                        reference_id=withdrawal.id,
                        description="Withdrawal rejected — wallet account refunded",
                        created_by=admin_id,
                        idempotency_key=f"withdrawal_refund:{withdrawal.id}",
                    )
                )
        else:
            uw = await db.execute(
                for_update(select(User).where(User.id == withdrawal.user_id))
            )
            user_row = uw.scalar_one_or_none()
            if user_row:
                user_row.main_wallet_balance = (
                    Decimal(str(user_row.main_wallet_balance or 0)) + Decimal(str(withdrawal.amount))
                )
                db.add(
                    Transaction(
                        user_id=withdrawal.user_id,
                        account_id=None,
                        type="withdrawal_refund",
                        amount=Decimal(str(withdrawal.amount)),
                        balance_after=user_row.main_wallet_balance,
                        reference_id=withdrawal.id,
                        description="Withdrawal rejected — main wallet refunded",
                        created_by=admin_id,
                        idempotency_key=f"withdrawal_refund:{withdrawal.id}",
                    )
                )

    withdrawal.status = "rejected"
    withdrawal.rejection_reason = reason
    withdrawal.approved_by = admin_id
    withdrawal.approved_at = datetime.utcnow()

    await write_audit_log(
        db, admin_id, "reject_withdrawal", "withdrawal", withdrawal_id,
        new_values={"status": "rejected", "reason": reason},
        ip_address=ip_address,
    )
    reason_str = (reason or "").strip()
    extra = f" Reason: {reason_str}" if reason_str else ""
    await create_notification(
        db,
        withdrawal.user_id,
        title="Withdrawal not approved",
        message=f"Your withdrawal request of ${float(withdrawal.amount):,.2f} was not approved.{extra}",
        notif_type="withdrawal",
        action_url="/wallet",
        commit=False,
    )
    await db.commit()
    # Rejection email — fire-and-forget.
    try:
        from packages.common.src.smtp_mail import (
            send_email, smtp_configured, fire_and_forget,
        )
        from packages.common.src.email_templates import render_withdrawal_rejected
        from packages.common.src.config import get_settings as _gs
        u = (await db.execute(select(User).where(User.id == withdrawal.user_id))).scalar_one_or_none()
        if smtp_configured() and u and u.email:
            await apply_email_brand(db, u)
            subject, html, text = render_withdrawal_rejected(
                first_name=u.first_name,
                amount=withdrawal.amount,
                currency="USD",
                reason=reason_str or None,
                request_id=str(withdrawal.id),
                trader_app_url=(_gs().TRADER_APP_URL or "https://trade.swisscresta.com"),
            )
            fire_and_forget(send_email(u.email, subject, html, text=text))
    except Exception as _e:
        import logging as _logging
        _logging.getLogger("admin.withdraw").warning("withdrawal reject email failed: %s", _e)
    return {"message": "Withdrawal rejected"}


async def mark_withdrawal_paid(
    withdrawal_id: uuid.UUID,
    tx_hash: str,
    notes: str | None,
    admin_id: uuid.UUID,
    ip_address: str | None,
    db: AsyncSession,
) -> dict:
    """Record an off-platform payout. Admin calls this after they have
    actually sent the funds (signed an on-chain tx, made a bank
    transfer, etc.) and pastes the tx hash / reference.

    The Withdrawal row must already be in status='approved' (balance
    debited). This flips status to 'paid' and stamps crypto_tx_hash +
    completed_at so the user sees an explorer-linkable hash in their
    transaction history.
    """
    # A11: canonical (trimmed, lower-case) hash, unique across withdrawals.
    tx_hash = _normalize_payout_ref(tx_hash)
    if not tx_hash:
        raise HTTPException(status_code=400, detail="tx_hash is required")
    if len(tx_hash) > 200:
        raise HTTPException(status_code=400, detail="tx_hash is too long")

    result = await db.execute(
        for_update(select(Withdrawal).where(Withdrawal.id == withdrawal_id))
    )
    withdrawal = result.scalar_one_or_none()
    if not withdrawal:
        raise HTTPException(status_code=404, detail="Withdrawal not found")
    if withdrawal.status != "approved":
        raise HTTPException(
            status_code=400,
            detail=f"Withdrawal must be 'approved' before marking paid (current: {withdrawal.status})",
        )

    reused = (await db.execute(
        select(Withdrawal.id).where(
            func.lower(Withdrawal.crypto_tx_hash) == tx_hash,
            Withdrawal.id != withdrawal.id,
        ).limit(1)
    )).first()
    if reused is not None:
        raise HTTPException(
            status_code=409,
            detail="This transaction hash is already recorded on another withdrawal",
        )

    withdrawal.crypto_tx_hash = tx_hash
    withdrawal.status = "paid"
    withdrawal.completed_at = datetime.utcnow()

    await write_audit_log(
        db, admin_id, "mark_withdrawal_paid", "withdrawal", withdrawal_id,
        new_values={"tx_hash": tx_hash, "status": "paid", "notes": notes or ""},
        ip_address=ip_address,
    )

    await create_notification(
        db,
        withdrawal.user_id,
        title="Withdrawal paid",
        message=(
            f"Your withdrawal of ${float(withdrawal.amount):,.2f} has been sent. "
            f"Reference: {tx_hash}"
        ),
        notif_type="withdrawal",
        action_url="/wallet",
        commit=False,
    )
    try:
        await db.commit()
    except IntegrityError:
        # uq_withdrawals_tx_hash caught a concurrent re-use of the hash.
        await db.rollback()
        raise HTTPException(
            status_code=409,
            detail="This transaction hash is already recorded on another withdrawal",
        )

    # Payout email — fire-and-forget. Falls back to a plain email if no
    # dedicated template exists for paid withdrawals yet.
    try:
        from packages.common.src.smtp_mail import (
            send_email, smtp_configured, fire_and_forget,
        )
        u = (await db.execute(select(User).where(User.id == withdrawal.user_id))).scalar_one_or_none()
        if smtp_configured() and u and u.email:
            subject = f"Your withdrawal of ${float(withdrawal.amount):,.2f} has been paid"
            html = (
                f"<p>Hi {_esc(u.first_name or 'Trader')},</p>"
                f"<p>Your withdrawal request has been processed and the funds have been sent.</p>"
                f"<ul>"
                f"<li><strong>Amount:</strong> ${float(withdrawal.amount):,.2f}</li>"
                f"<li><strong>Method:</strong> {_esc(withdrawal.method or 'manual')}</li>"
                f"<li><strong>Reference / TX:</strong> {_esc(tx_hash)}</li>"
                f"</ul>"
                f"<p>If you don't see the funds within the expected confirmation window, "
                f"contact support and quote request ID {withdrawal.id}.</p>"
            )
            text = (
                f"Your withdrawal of ${float(withdrawal.amount):,.2f} has been sent.\n"
                f"Reference / TX: {tx_hash}\n"
                f"Request ID: {withdrawal.id}\n"
            )
            fire_and_forget(send_email(u.email, subject, html, text=text))
    except Exception as _e:
        import logging as _logging
        _logging.getLogger("admin.withdraw").warning("withdrawal paid email failed: %s", _e)

    return {"message": "Withdrawal marked as paid", "tx_hash": tx_hash}



