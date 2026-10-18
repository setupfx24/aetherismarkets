"""Profile + change-password schemas (POST /profile/...)."""
import re

from pydantic import BaseModel, Field, field_validator

from ..password_policy import validate_password_strength


# H1 (pentest 2026-10-18): the admin UI, PDF statements, email templates and
# push notifications all interpolate first_name / last_name / city / etc. A
# user storing '<img src=x onerror=alert(1)>' as a name lands that payload in
# every one of those sinks. React auto-escapes in the live admin UI, but a
# single `dangerouslySetInnerHTML` or a server-rendered export template is
# all it takes to execute. Reject the ASCII characters that have no business
# in a human name/address field; let unicode letters through for international
# users.
_PROFILE_FORBIDDEN = re.compile(r'[<>"\r\n`]')


def _reject_html_chars(label: str, value: str | None) -> str | None:
    """Pydantic validator helper used by every free-text profile field below."""
    if value is None:
        return None
    s = str(value)
    if _PROFILE_FORBIDDEN.search(s):
        raise ValueError(f'{label} must not contain < > " ` or line breaks')
    return s


class UpdateProfileRequest(BaseModel):
    """All fields optional — clients send only what they're changing."""
    first_name: str | None = Field(None, max_length=100)
    last_name: str | None = Field(None, max_length=100)
    phone: str | None = Field(None, max_length=20)
    country: str | None = Field(None, max_length=100)
    address: str | None = Field(None, max_length=500)
    city: str | None = Field(None, max_length=100)
    state: str | None = Field(None, max_length=100)
    postal_code: str | None = Field(None, max_length=20)
    avatar: str | None = None  # preset-avatar JSON or photo data-URI/URL
    language: str | None = Field(None, max_length=10)
    theme: str | None = Field(None, pattern="^(light|dark)$")
    date_of_birth: str | None = None
    # Self-declared Islamic preference. When true, the account picker
    # hides non-swap-free groups and the overnight fee engine skips
    # this user's leveraged positions (Trading_Mechanism.docx —
    # Islamic accounts).
    is_islamic: bool | None = None

    @field_validator("first_name", "last_name", "country",
                     "address", "city", "state", "postal_code")
    @classmethod
    def _no_html(cls, v: str | None, info) -> str | None:
        return _reject_html_chars(info.field_name.replace("_", " ").title(), v)

    @field_validator("phone")
    @classmethod
    def _phone_shape(cls, v: str | None) -> str | None:
        # Phone also rejected: carriage return / linebreaks + angle brackets.
        return _reject_html_chars("Phone", v)


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(min_length=1)
    new_password: str = Field(min_length=8, max_length=128)

    @field_validator("new_password")
    @classmethod
    def _strong_password(cls, v: str) -> str:
        return validate_password_strength(v)
