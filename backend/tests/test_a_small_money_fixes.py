"""A12 smaller money fixes: amount schemas, FX fail-closed."""
import asyncio
import time
import unittest
from decimal import Decimal

from fastapi import HTTPException
from pydantic import ValidationError

from packages.common.src.schemas.wallet import (
    OnchainWithdrawRequest, RazorpayOrderRequest, WithdrawalRequest, validate_money_amount,
)
from services.gateway.src.services import razorpay_service


class AmountSchemaTests(unittest.TestCase):
    def test_rejects_non_finite_zero_negative_huge_and_too_precise(self):
        for bad in ("NaN", "Infinity", "-1", "0", "10000000.01", "1.123456789"):
            with self.assertRaises(ValidationError, msg=bad):
                WithdrawalRequest(amount=bad, method="x")
        with self.assertRaises(ValidationError):
            OnchainWithdrawRequest(network="eth", amount="NaN", destination_address="0x")
        with self.assertRaises(ValidationError):
            RazorpayOrderRequest(amount="-5")

    def test_accepts_normal_amounts(self):
        self.assertEqual(WithdrawalRequest(amount="10.5", method="x").amount, Decimal("10.5"))
        self.assertEqual(WithdrawalRequest(amount="10000000", method="x").amount, Decimal("10000000"))

    def test_form_validator(self):
        self.assertEqual(validate_money_amount("0", allow_zero=True), Decimal("0"))
        for bad in ("nan", "inf", "0", "-3", "abc", "10000001", "0.000000001"):
            with self.assertRaises(ValueError, msg=bad):
                validate_money_amount(bad)


class FxFailClosedTests(unittest.TestCase):
    def setUp(self):
        self._cache = dict(razorpay_service._fx_cache)
        self._client = razorpay_service.httpx.AsyncClient

    def tearDown(self):
        razorpay_service._fx_cache.update(self._cache)
        razorpay_service.httpx.AsyncClient = self._client

    def _broken_feed(self):
        class _C:
            def __init__(self, *a, **k):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *a):
                return False

            async def get(self, *a, **k):
                raise RuntimeError("feed down")
        razorpay_service.httpx.AsyncClient = _C

    def test_no_hardcoded_fallback(self):
        self._broken_feed()
        razorpay_service._fx_cache.update({"rate": 0.0, "fetched_at": 0.0})
        with self.assertRaises(HTTPException) as ctx:
            asyncio.run(razorpay_service.get_usd_to_inr_rate())
        self.assertEqual(ctx.exception.status_code, 503)

    def test_recent_cached_rate_still_used(self):
        self._broken_feed()
        razorpay_service._fx_cache.update({"rate": 84.0, "fetched_at": time.time() - 2 * 3600})
        self.assertEqual(asyncio.run(razorpay_service.get_usd_to_inr_rate()), Decimal("84.0"))

    def test_too_stale_cached_rate_refused(self):
        self._broken_feed()
        razorpay_service._fx_cache.update({"rate": 84.0, "fetched_at": time.time() - 48 * 3600})
        with self.assertRaises(HTTPException):
            asyncio.run(razorpay_service.get_usd_to_inr_rate())


if __name__ == "__main__":
    unittest.main()
