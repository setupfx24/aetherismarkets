"""Admin Users — fund & credit operations (split)."""
from ._helpers import *  # noqa: F401,F403
from ._helpers import _assert_can_target  # noqa: F401


async def add_fund(
    user_id: uuid.UUID, body: FundRequest,
    admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    """Add funds to user's MAIN WALLET. User must transfer to trading account manually."""
    from packages.common.src.notify import create_notification

    amt = Decimal(str(body.amount))

    user_result = await db.execute(
        select(User).where(User.id == user_id).with_for_update()
        .execution_options(populate_existing=True)
    )
    user_row = user_result.scalar_one_or_none()
    if not user_row:
        raise HTTPException(status_code=404, detail="User not found")
    await _assert_can_target(db, admin_id, user_row)  # H-ADMIN-2

    old_balance = user_row.main_wallet_balance or Decimal("0")
    user_row.main_wallet_balance = old_balance + amt

    txn = Transaction(
        user_id=user_id,
        account_id=None,  # Main wallet — no trading account
        type="adjustment",
        amount=amt,
        balance_after=user_row.main_wallet_balance,
        description=body.description or "Admin fund addition to main wallet",
        created_by=admin_id,
    )
    db.add(txn)

    # Record it as a deposit too. Every deposit figure in the platform reads
    # the deposits table — the dashboard's Deposits Today and revenue chart,
    # the analytics totals, the user's total_deposit on their detail page, and
    # the trader's own deposit total. Admin-credited funds wrote ONLY a
    # Transaction, so money that had genuinely entered the platform was
    # missing from all five, and a day of nothing but admin credits reported
    # Deposits Today: 0.
    #
    # method='admin' keeps it distinguishable from money a client actually
    # sent, so reporting can separate the two whenever it needs to. Approved
    # on the spot because the balance has already moved — there is nothing
    # left to review.
    now = datetime.utcnow()
    db.add(Deposit(
        user_id=user_id,
        account_id=None,
        amount=amt,
        method="admin",
        status="approved",
        approved_by=admin_id,
        approved_at=now,
    ))

    await write_audit_log(
        db, admin_id, "add_fund", "user", user_id,
        old_values={"main_wallet_balance": old_balance},
        new_values={"main_wallet_balance": user_row.main_wallet_balance, "amount_added": amt},
        ip_address=ip_address,
    )
    await create_notification(
        db,
        user_id,
        title="Funds Added",
        message=(
            f"${amt:,.2f} has been added to your main wallet. "
            "You can now transfer it to your trading account from the Wallet page."
        ),
        notif_type="deposit",
        action_url="/wallet",
        commit=False,
    )
    await db.commit()
    return {
        "message": "Fund added to main wallet successfully",
        "new_main_wallet_balance": float(user_row.main_wallet_balance),
    }


async def deduct_fund(
    user_id: uuid.UUID, body: FundRequest,
    admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    """Deduct funds. `body.source` controls where the deduction comes from:
       - "main_wallet":    deduct only from the user's main wallet (error if short).
       - "trading_account": deduct only from body.account_id (error if short).
       - None (legacy):    try main wallet first, fall back to body.account_id."""
    amt = Decimal(str(body.amount))
    source = (getattr(body, "source", None) or "").strip().lower() or None

    # Load user (locked to prevent concurrent debits racing each other)
    user_result = await db.execute(
        select(User).where(User.id == user_id).with_for_update()
        .execution_options(populate_existing=True)
    )
    user_row = user_result.scalar_one_or_none()
    if not user_row:
        raise HTTPException(status_code=404, detail="User not found")
    await _assert_can_target(db, admin_id, user_row)  # H-ADMIN-2

    main_bal = user_row.main_wallet_balance or Decimal("0")

    # Explicit trading-account source skips the main-wallet branch entirely.
    if source == "trading_account":
        if not getattr(body, "account_id", None):
            raise HTTPException(status_code=400, detail="account_id is required when source=trading_account")
        # Jump straight to the trading-account deduction block below.
        main_bal_check = Decimal("-1")  # force skip main-wallet branch
    elif source == "main_wallet":
        # Never fall back — error if main wallet is insufficient.
        if main_bal < amt:
            raise HTTPException(
                status_code=400,
                detail=f"Insufficient main wallet balance (${float(main_bal):.2f}).",
            )
        main_bal_check = main_bal
    else:
        main_bal_check = main_bal

    if source != "trading_account" and main_bal_check >= amt:
        # Deduct from main wallet
        user_row.main_wallet_balance = main_bal - amt
        txn = Transaction(
            user_id=user_id,
            account_id=None,
            type="adjustment",
            amount=-amt,
            balance_after=user_row.main_wallet_balance,
            description=body.description or "Admin fund deduction from main wallet",
            created_by=admin_id,
        )
        db.add(txn)
        # Mirror of add_fund: an admin debit is money leaving, so it belongs in
        # withdrawals. Recording only the credit side would inflate every net
        # figure on the platform — deposits would rise on admin action while
        # admin debits stayed invisible.
        db.add(Withdrawal(
            user_id=user_id,
            account_id=None,
            amount=amt,
            method="admin",
            status="completed",
            approved_by=admin_id,
            approved_at=datetime.utcnow(),
        ))
        await write_audit_log(
            db, admin_id, "deduct_fund", "user", user_id,
            old_values={"main_wallet_balance": main_bal},
            new_values={"main_wallet_balance": user_row.main_wallet_balance, "amount_deducted": amt},
            ip_address=ip_address,
        )
        await db.commit()
        return {
            "message": "Fund deducted from main wallet successfully",
            "new_main_wallet_balance": float(user_row.main_wallet_balance),
        }

    # Fallback: deduct from trading account if account_id is provided
    if not getattr(body, "account_id", None):
        raise HTTPException(
            status_code=400,
            detail=f"Insufficient main wallet balance (${float(main_bal):.2f}). Provide a trading account ID to deduct from trading account.",
        )

    # Lock the trading account BEFORE the balance check. Without the
    # lock two concurrent deduct_fund() calls both read the same
    # `account.balance`, both pass the sufficiency check, and both
    # subtract — losing one of the two deductions (effectively a free
    # admin debit for the user). Lock order: User (above) → TradingAccount.
    account_result = await db.execute(
        select(TradingAccount).where(
            TradingAccount.id == uuid.UUID(body.account_id),
            TradingAccount.user_id == user_id,
        ).with_for_update().execution_options(populate_existing=True)
    )
    account = account_result.scalar_one_or_none()
    if not account:
        raise HTTPException(status_code=404, detail="Trading account not found")

    old_balance = account.balance or Decimal("0")
    if old_balance < amt:
        raise HTTPException(
            status_code=400,
            detail=f"Insufficient balance in both main wallet (${float(main_bal):.2f}) and trading account (${float(old_balance):.2f})",
        )

    account.balance = old_balance - amt
    account.equity = account.balance + (account.credit or Decimal("0"))
    account.free_margin = account.equity - (account.margin_used or Decimal("0"))

    txn = Transaction(
        user_id=user_id,
        account_id=account.id,
        type="adjustment",
        amount=-amt,
        balance_after=account.balance,
        description=body.description or "Admin fund deduction from trading account",
        created_by=admin_id,
    )
    db.add(txn)
    # Mirror of add_fund: an admin debit is money leaving, so it belongs in
    # withdrawals. Recording only the credit side would inflate every net
    # figure on the platform — deposits would rise on admin action while
    # admin debits stayed invisible.
    db.add(Withdrawal(
        user_id=user_id,
        account_id=account.id,
        amount=amt,
        method="admin",
        status="completed",
        approved_by=admin_id,
        approved_at=datetime.utcnow(),
    ))
    await write_audit_log(
        db, admin_id, "deduct_fund", "trading_account", account.id,
        old_values={"balance": old_balance},
        new_values={"balance": account.balance, "amount_deducted": amt},
        ip_address=ip_address,
    )
    await db.commit()
    return {"message": "Fund deducted from trading account successfully", "new_balance": float(account.balance)}


async def give_credit(
    user_id: uuid.UUID, body: CreditRequest,
    admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    # Lock the account row — concurrent give_credit() calls on the same
    # account both read `account.credit=0`, both compute `0 + amount`,
    # both write the same final value. Without the lock the second
    # admin's credit silently vanishes.
    account_result = await db.execute(
        select(TradingAccount).where(
            TradingAccount.id == uuid.UUID(body.account_id),
            TradingAccount.user_id == user_id,
        ).with_for_update().execution_options(populate_existing=True)
    )
    account = account_result.scalar_one_or_none()
    if not account:
        raise HTTPException(status_code=404, detail="Trading account not found")
    target = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    await _assert_can_target(db, admin_id, target)  # H-ADMIN-2

    amt = Decimal(str(body.amount))
    old_credit = Decimal(str(account.credit or 0))
    account.credit = old_credit + amt
    account.equity = (account.balance or Decimal("0")) + account.credit

    txn = Transaction(
        user_id=user_id,
        account_id=account.id,
        type="credit",
        amount=amt,
        balance_after=account.balance,
        description=body.description or "Admin credit addition",
        created_by=admin_id,
    )
    db.add(txn)

    await write_audit_log(
        db, admin_id, "give_credit", "trading_account", account.id,
        old_values={"credit": old_credit},
        new_values={"credit": account.credit, "amount": amt},
        ip_address=ip_address,
    )
    await db.commit()
    return {"message": "Credit added successfully", "new_credit": float(account.credit)}


async def take_credit(
    user_id: uuid.UUID, body: CreditRequest,
    admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    # Lock — same reasoning as give_credit, plus the sufficiency check
    # must be inside the lock or two concurrent takers can both pass
    # `old_credit < amt` and double-debit.
    account_result = await db.execute(
        select(TradingAccount).where(
            TradingAccount.id == uuid.UUID(body.account_id),
            TradingAccount.user_id == user_id,
        ).with_for_update().execution_options(populate_existing=True)
    )
    account = account_result.scalar_one_or_none()
    if not account:
        raise HTTPException(status_code=404, detail="Trading account not found")
    target = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    await _assert_can_target(db, admin_id, target)  # H-ADMIN-2

    amt = Decimal(str(body.amount))
    old_credit = Decimal(str(account.credit or 0))
    if old_credit < amt:
        raise HTTPException(status_code=400, detail="Insufficient credit")

    account.credit = old_credit - amt
    account.equity = (account.balance or Decimal("0")) + account.credit

    txn = Transaction(
        user_id=user_id,
        account_id=account.id,
        type="credit",
        amount=-amt,
        balance_after=account.balance,
        description=body.description or "Admin credit removal",
        created_by=admin_id,
    )
    db.add(txn)

    await write_audit_log(
        db, admin_id, "take_credit", "trading_account", account.id,
        old_values={"credit": old_credit},
        new_values={"credit": account.credit, "amount_removed": amt},
        ip_address=ip_address,
    )
    await db.commit()
    return {"message": "Credit removed successfully", "new_credit": float(account.credit)}



