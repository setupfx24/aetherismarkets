"""Admin Users — listing & detail (split)."""
from ._helpers import *  # noqa: F401,F403
from ._helpers import _user_to_out, _account_to_out, _presence_logger, _redis_db0  # noqa: F401


async def list_users(
    page: int, per_page: int, search: str | None,
    status_filter: str | None, kyc_filter: str | None,
    group_id: str | None, db: AsyncSession,
    user_ids: list | None = None,
) -> dict:
    # Real-trader filter — kept IN SYNC with dashboard_service.total_users
    # so the dashboard tile and this page header never disagree. Exclude
    # every staff / white-label role, exclude the shared demo user, require
    # email-verified signups, and exclude soft-deleted rows (migration
    # 0083). Deleted users live on their own /users/deleted page.
    query = select(User).where(
        User.role.notin_(["admin", "super_admin", "employee", "manager", "support", "broker"]),
        User.is_demo == False,  # noqa: E712 — SQLAlchemy needs literal False
        User.email_verified.is_(True),
        User.deleted_at.is_(None),
    )

    # White-label pool scoping: a broker actor passes the explicit id list
    # of their own pool; None = platform admin, unscoped.
    if user_ids is not None:
        query = query.where(User.id.in_(user_ids))

    if search:
        term = f"%{search}%"
        query = query.where(
            or_(
                User.email.ilike(term),
                User.first_name.ilike(term),
                User.last_name.ilike(term),
                User.phone.ilike(term),
            )
        )
    if status_filter:
        # Sentinel: 'kill_switch' isn't a real users.status value — it's the
        # state where trading_blocked_until is set to a far-future date by the
        # Kill Switch admin action. Translate it to the correct column filter.
        if status_filter == "kill_switch":
            far_cutoff = datetime.utcnow() + timedelta(days=365)
            query = query.where(User.trading_blocked_until > far_cutoff)
        else:
            query = query.where(User.status == status_filter)
    if kyc_filter:
        query = query.where(User.kyc_status == kyc_filter)

    count_q = select(func.count()).select_from(query.subquery())
    total = (await db.execute(count_q)).scalar() or 0

    query = query.order_by(User.created_at.desc()).offset((page - 1) * per_page).limit(per_page)
    result = await db.execute(query)
    users = result.scalars().all()

    user_ids = [u.id for u in users]
    balance_map: dict = {}
    if user_ids:
        acc_q = await db.execute(
            select(
                TradingAccount.user_id,
                func.coalesce(func.sum(TradingAccount.balance), 0).label("total_balance"),
                func.coalesce(func.sum(TradingAccount.equity), 0).label("total_equity"),
            )
            .where(
                TradingAccount.user_id.in_(user_ids),
                TradingAccount.is_demo.is_(False),
            )
            .group_by(TradingAccount.user_id)
        )
        for row in acc_q.all():
            balance_map[row[0]] = {"balance": float(row[1]), "equity": float(row[2])}

    # Presence: one MGET for the visible page. Any non-null value at
    # presence:user:<id> means the user has hit an authenticated endpoint
    # in the last 120 seconds. Failures here just mean the column shows
    # "offline" for everyone — never breaks the list itself.
    online_ids: set[uuid.UUID] = set()
    if user_ids:
        try:
            keys = [f"presence:user:{uid}" for uid in user_ids]
            vals = await _redis_db0.mget(keys)
            for uid, v in zip(user_ids, vals):
                if v:
                    online_ids.add(uid)
        except Exception as e:
            _presence_logger.debug("presence MGET failed: %s", e)

    user_list = []
    for u in users:
        name = " ".join(filter(None, [u.first_name, u.last_name])) or u.email.split("@")[0]
        bals = balance_map.get(u.id, {"balance": 0.0, "equity": 0.0})
        main_wallet = float(u.main_wallet_balance or 0)
        # Balance/equity columns include the main wallet alongside trading accounts
        # so admins see the user's total funds at a glance.
        user_list.append({
            "id": str(u.id),
            "name": name,
            "email": u.email,
            "main_wallet_balance": main_wallet,
            "trading_balance": bals["balance"],
            "trading_equity": bals["equity"],
            "balance": bals["balance"] + main_wallet,
            "equity": bals["equity"] + main_wallet,
            "group": u.role or "user",
            "kyc_status": u.kyc_status or "pending",
            "status": u.status or "active",
            "is_online": u.id in online_ids,
        })

    pages = max(1, (total + per_page - 1) // per_page)
    return {
        "users": user_list,
        "total": total,
        "page": page,
        "pages": pages,
    }


async def get_user_detail(user_id: uuid.UUID, db: AsyncSession):
    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    accounts_q = await db.execute(
        select(TradingAccount).where(
            TradingAccount.user_id == user_id,
            TradingAccount.is_demo.is_(False),
        )
    )
    accounts = accounts_q.scalars().all()

    dep_q = await db.execute(
        select(func.coalesce(func.sum(Deposit.amount), 0)).where(
            Deposit.user_id == user_id,
            Deposit.status.in_(["approved", "auto_approved"]),
        )
    )
    total_deposit = float(dep_q.scalar() or 0)

    wd_q = await db.execute(
        select(func.coalesce(func.sum(Withdrawal.amount), 0)).where(
            Withdrawal.user_id == user_id,
            Withdrawal.status.in_(["approved", "completed"]),
        )
    )
    total_withdrawal = float(wd_q.scalar() or 0)

    account_ids = [a.id for a in accounts]
    total_trades = 0
    open_positions = 0
    if account_ids:
        trades_q = await db.execute(
            select(func.count(Order.id)).where(Order.account_id.in_(account_ids))
        )
        total_trades = trades_q.scalar() or 0

        pos_q = await db.execute(
            select(func.count(Position.id)).where(
                Position.account_id.in_(account_ids),
                Position.status == PositionStatus.OPEN.value,
            )
        )
        open_positions = pos_q.scalar() or 0

    return UserDetailOut(
        user=UserOut(**_user_to_out(user)),
        accounts=[TradingAccountOut(**_account_to_out(a)) for a in accounts],
        total_deposit=total_deposit,
        total_withdrawal=total_withdrawal,
        total_trades=total_trades,
        open_positions=open_positions,
    )



