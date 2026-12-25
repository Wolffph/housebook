"""Data filter: what an AI may see of transactions.

Only the merchant name is visible, i.e. the first word of the transaction (“Penny” from “Penny, household items”).
Notes and payment reference never leave the Lambda. Categories with the flag “sensitive” (such as Health) are only
available as monthly totals, see schema.sensitive_categories.
"""

import re


def first_word(note: str) -> str:
    parts = re.split(r"[ ,]", (note or "").strip())
    return parts[0] if parts else ""


def visible_merchant(note: str) -> str:
    return first_word(note) or "unknown"
