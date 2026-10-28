"""Admin Social Trading Service — master requests, masters CRUD."""
import secrets
import uuid
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession

from packages.common.src.models import (
    User, MasterAccount, TradingAccount, InvestorAllocation,
    CopyTrade, TradeHistory, Transaction, Position,
)
from dependencies import write_audit_log
from packages.common.src.admin_fees import credit_admin_fee
from packages.common.src.row_locks import for_update, lock_account, lock_user



def _generate_pool_account_number(prefix: str = "PM") -> str:
    return f"{prefix}{secrets.randbelow(90000000) + 10000000}"



