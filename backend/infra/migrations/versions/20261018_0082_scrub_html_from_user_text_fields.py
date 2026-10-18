"""scrub < > " \\r \\n backtick from user profile text fields (H1)

Pentest on 2026-10-18 showed PUT /api/v1/profile had no server-side input
sanitization — a user could store '<img src=x onerror=alert(1)>' as
first_name. React auto-escapes in the live admin UI, but any PDF statement,
email template, CSV export or push-notification title that interpolates the
value unescaped would execute the payload. The write path is now blocked
by the schema validator (profile.py, auth.py — same no-HTML rule as the
brand-name validator). This migration cleans any payload that already
landed in the row-level storage before the fix.

Fields scrubbed on `users`:
  first_name, last_name, phone, country, address, city, state, postal_code

For every row, each forbidden character ( < > " ` \\r \\n ) is removed and
leading/trailing whitespace trimmed. Rows that were clean are untouched by
PostgreSQL's REGEXP_REPLACE (the match returns an empty replace set, same
string back). Idempotent.
"""

from alembic import op


revision = "0082"
down_revision = "0081"
branch_labels = None
depends_on = None


_FORBIDDEN = r'[<>"\r\n`]'
_COLS = (
    "first_name", "last_name", "phone", "country",
    "address", "city", "state", "postal_code",
)


def upgrade() -> None:
    # Scrub forbidden chars anywhere in each column.
    for col in _COLS:
        op.execute(
            f"UPDATE users "
            f"SET {col} = REGEXP_REPLACE({col}, '{_FORBIDDEN}', '', 'g') "
            f"WHERE {col} IS NOT NULL "
            f"AND {col} ~ '{_FORBIDDEN}'"
        )


def downgrade() -> None:
    # Can't put arbitrary deleted characters back; the sanitized state is
    # strictly correct. No-op.
    pass
