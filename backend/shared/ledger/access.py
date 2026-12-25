"""Who may use this backend? Exactly one person: the one with OWNER_SUB.

Everyone has their own backend. API Gateway only lets through tokens with the matching scope; this check is the
second layer behind it. If OWNER_SUB is missing, it rejects everything (better locked than open).
"""

import os


class ForeignRequest(Exception):
    """Request does not belong to this backend."""


def caller(event: dict) -> str:
    """sub from the verified token, only if it is the person of this backend."""
    try:
        sub = event["requestContext"]["authorizer"]["jwt"]["claims"]["sub"]
    except (KeyError, TypeError):
        raise ForeignRequest("not signed in") from None
    owner = os.environ.get("OWNER_SUB", "")
    if not owner or sub != owner:
        raise ForeignRequest("wrong backend")
    return sub
