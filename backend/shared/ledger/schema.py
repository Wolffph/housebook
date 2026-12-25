"""Version of the profile and conversions between versions.

Rules (expand/contract):
- A new field is added first and filled in on read (upgrade). Only when no old app writes any more may an old field
  be dropped.
- Backend and app know SCHEMA. The backend rejects profiles of an older version (HTTP 426), so that an old, still
  cached app cannot overwrite new fields. The app then reloads itself.
- The same steps are in frontend/js/core/migrations.js (migrateProfile); a test checks that both calculate the same.
"""

import copy

from .stored import Profile

# The upgrade steps work on the stored format (German keys), before a profile is decoded

SCHEMA = 5

# Up to version 1, Health was hard-wired as sensitive
_SENSITIVE_V1 = {"gk"}


def _v2(p: dict):
    """Category flag sens: single transactions are only available to AI and Claude as a monthly total."""
    for c in p.get("cats") or []:
        if "sens" not in c:
            c["sens"] = c.get("id") in _SENSITIVE_V1


def _v3(p: dict):
    """Outlook (pension, company pension, exit): empty until the person fills it in. The old scenario calculator (scen)
    is dropped.
    """
    if not isinstance(p.get("ausblick"), dict):
        p["ausblick"] = {}
    p.pop("scen", None)


def _v4(p: dict):
    """The wealth calculator is gone for now; its inputs (ausblick) are dropped."""
    p.pop("ausblick", None)


def _month_before(k: str) -> str:
    y, m = int(k[:4]), int(k[5:7]) - 2
    return f"{y + m // 12}-{m % 12 + 1:02d}"


def shift_previous_month_contracts(item: dict, mark: bool = True) -> bool:
    """Convert an item’s previous-month contracts (prev) to “counts in the month the payment goes out”; like prevItems
    in the app (also on structure import). Per contract: prev removed, a day below 15 meant the 30th, anchor, end
    and skip one month earlier; mark sets wasPrev. If all (non-occasional) contracts had prev, the plan’s stages and
    one-offs also move one month earlier. Returns whether the item had such a contract.
    """
    contracts = item.get("vertraege") or []
    regular = [v for v in contracts if not v.get("occ")]
    all_previous = bool(regular) and all(v.get("prev") for v in regular)
    found = False
    for v in contracts:
        if not v.pop("prev", None):
            continue
        found = True
        try:
            day = int(float(v.get("day") or 1))
        except (TypeError, ValueError):
            day = 1
        if day < 15:
            v["day"] = 30
        if v.get("anchor"):
            v["anchor"] = _month_before(v["anchor"])
        if v.get("end"):
            v["end"] = _month_before(v["end"])
        if v.get("skip"):
            v["skip"] = [_month_before(k) for k in v["skip"]]
        if mark:
            v["wasPrev"] = True
    plan = item.get("plan")
    if all_previous and isinstance(plan, dict):
        for stage in plan.get("stages") or []:
            if stage.get("from"):
                stage["from"] = _month_before(stage["from"])
        for one_off in plan.get("outliers") or []:
            if one_off.get("m"):
                one_off["m"] = _month_before(one_off["m"])
    return found


def _v5(p: dict):
    """Every payment counts in the month it goes out. The switch prev (“debited in the previous month”) is dropped
    (shift_previous_month_contracts); rent on 30 Nov is therefore a November payment. wasPrev tells the app that it
    still has to shift fixed months (for) of the transactions and of transfers into pots (potTx); only it knows both.
    Until then the backend shifts for itself when calculating (model.fixed_month); it does not use potTx.for.
    """
    for item in p.get("posten") or []:
        shift_previous_month_contracts(item)


STEPS = {2: _v2, 3: _v3, 4: _v4, 5: _v5}


def upgrade(profile: Profile | None) -> Profile | None:
    """Raise a stored profile to SCHEMA without changing the original."""
    if profile is None:
        return None
    p = copy.deepcopy(profile)
    have = int(p.get("schema") or 1)
    for version in range(have + 1, SCHEMA + 1):
        STEPS[version](p)
    p["schema"] = max(have, SCHEMA)
    return p


def sensitive_categories(profile: Profile) -> set[str]:
    """Ids of the categories that leave the Lambda only as a total; works on stored and decoded profiles."""
    cats = profile.get("cats") or []
    if int(profile.get("schema") or 1) < 2:  # no flag yet: the default of the upgrade applies
        return {c["id"] for c in cats if c.get("sens", c.get("id") in _SENSITIVE_V1)}
    return {c["id"] for c in cats if c.get("sens")}
