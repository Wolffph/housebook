"""The stored format and its translation: stored data never changes, code speaks English.

Profiles, transactions and suggestions in DynamoDB (and in export files and device caches) were written with German
keys and short codes. Rewriting them would put real data at risk, so the format stays. Profile keys are renamed when
a profile is loaded for computation (decode_profile); everything that is written or returned to the app stays in the
stored format. Codes inside transactions are used through the named constants below.
"""

from typing import Any

Profile = dict[str, Any]
Tx = dict[str, Any]

# ---------- Codes ----------

# Kind of a transaction or suggestion (k); FIXED, INCOME and SAVING are also the groups of budget items (g)
FIXED = "fix"
INCOME = "in"
TRANSFER = "umb"
UNASSIGNED = "al"
IGNORED = "ign"
VARIABLE = "var"
CREDIT = "gut"
SAVING = "save"
LOAN = "kredit"
POT = "pot"
REFUND = "erst"
KINDS = frozenset({FIXED, INCOME, TRANSFER, UNASSIGNED, IGNORED, VARIABLE, CREDIT, SAVING, LOAN, POT, REFUND})

# Source of a transaction (s)
MANUAL = "manuell"
BANK = "bank"
APPLE_PAY = "applepay"
PART = "teil"
SOURCES = frozenset({MANUAL, BANK, APPLE_PAY, PART})

# Origin of an assignment (src)
CONTRACT = "vertrag"
RULE = "regel"
HISTORY = "historie"
AI = "ki"
OPEN = "offen"
ORIGINS = frozenset({CONTRACT, RULE, HISTORY, AI, OPEN})

# Value of p and c for loan instalments
LOAN_ITEM = "kredit"

# ---------- Profile keys ----------

_DECODED_NAMES = {
    "posten": "items",
    "vertraege": "contracts",
    "vormerk": "upcoming",
    "einrichtung": "setup",
    "aboFlags": "subscriptionFlags",
    "kauf": "purchases",
    "jetzt": "paidNow",
    "erstattung": "refundMatch",
}
_STORED_NAMES = {new: old for old, new in _DECODED_NAMES.items()}

# Maps whose keys are made by the user (merchants, months, ids): those keys are data and are never renamed
_USER_KEYED = frozenset({"rules", "dismissed", "actual", "reviews", "aboFlags", "subscriptionFlags", "anomOk"})

# Top-level keys that only a decoded profile has
_DECODED_ONLY = frozenset(_STORED_NAMES) & {"items", "upcoming", "setup", "subscriptionFlags"}


def _rename(value: Any, names: dict[str, str]) -> Any:
    if isinstance(value, list):
        return [_rename(x, names) for x in value]
    if not isinstance(value, dict):
        return value
    out = {}
    for key, inner in value.items():
        if key in _USER_KEYED and isinstance(inner, dict):
            renamed = {k: _rename(v, names) for k, v in inner.items()}
        else:
            renamed = _rename(inner, names)
        out[names.get(key, key)] = renamed
    return out


def decode_profile(profile: Profile) -> Profile:
    """Stored format to the English keys used by the calculation; a new object, the original stays."""
    return _rename(profile, _DECODED_NAMES)


def encode_profile(profile: Profile) -> Profile:
    """Back to the stored format."""
    return _rename(profile, _STORED_NAMES)


def is_decoded(profile: Profile) -> bool:
    """Guard for writes: a decoded profile must never reach the database."""
    return not _DECODED_ONLY.isdisjoint(profile)
