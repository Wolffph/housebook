"""Prepare and assign bank transactions. Pure functions, so they can be tested without AWS.

A transaction from Enable Banking becomes a suggestion (PENDING). Order of assignment (values of k and src: see the
constants in stored):
  1. “always ignore”            -> no suggestion
  2. loan (loan.match)          -> loan
  3. expense refund             -> refund
  4. contract of an item        -> fixed cost, income or saving
  5. transfer to yourself       -> pot (transfer)
  6. otherwise: category from rule or history (rule or history), without a match later the AI (open)
The payment reference is only used for recognition here and is not stored; the merchant name is stored.
"""

import hashlib
import json
import re
from datetime import date

from . import model, privacy, stored
from .stored import Profile, Tx

# Payment providers behind which the actual merchant appears in the payment reference (“merchant/town/…”)
ACQUIRERS = ("first data", "payone", "adyen", "stripe", "concardis", "nexi", "worldline", "sumup", "computop", "mollie")
PREFIXES = re.compile(
    r"^(visa|mastercard|maestro|girocard|ec|lastschrift|kartenzahlung|gc re)\s+|^(nya|nvn|sq|sumup|ztl|pp)\s*\*\s*",
    re.I,
)
LEGAL = re.compile(
    r"\b(gmbh(\s*&\s*co\.?\s*kg)?|ag|kg|se|e\.\s?k\.?|e\.\s?v\.?|ug|ltd\.?|llc|b\.v\.|n\.v\.|s\.?a\.?r\.?l\.?|s\.c\.a\.?|inc\.?|co\.?|"
    r"u\.\s*co\.?|sagt danke|deutschland|germany|europe|payments?|distribution|international|filiale)\b.*$",
    re.I,
)


def normalize_spaces(s: str) -> str:
    return re.sub(r"\s+", " ", (s or "").strip())


# Merchants that debit under a different name from the familiar one
ALIASES = {"takeaway": "Lieferando"}


def _title(s: str) -> str:
    """Make ALL CAPS readable; abbreviations of up to three letters (DB, DM, OBI) stay."""

    def word(w):
        if s != s.upper() or (len(w) <= 3 and w.isalpha()):
            return w
        return "-".join(x.capitalize() for x in w.split("-"))

    return " ".join(word(w) for w in s.split())


def clean_merchant(name: str, remittance: str = "") -> str:
    """Readable merchant name from counterparty and payment reference."""
    name, rem = normalize_spaces(name), normalize_spaces(remittance)
    low = name.lower()
    if "paypal" in low:
        m = re.search(r"ihr einkauf bei\s+(.+?)(?:\s+mandat|\s+referenz|$)", rem, re.I) or re.search(
            r"/\.\s*([^/,]+?),\s*ihr einkauf", rem, re.I
        )
        name = m.group(1) if m and m.group(1).strip(" .,") else "PayPal"
    elif low.startswith(ACQUIRERS) and "/" in rem:
        name = rem.split("/")[0]
    for k, v in ALIASES.items():
        if k in name.lower():
            return v
    cash = re.match(r"^bargeldauszahlung\s+(?:visa\s+card\s+)?", name, re.I)
    if cash:
        return ("Bargeld " + _title(name[cash.end() :]))[:60]
    name = PREFIXES.sub("", name)
    name = re.sub(r"\s+-\s+eine marke der .*$", "", name, flags=re.I)
    name = re.sub(r"\s+\d[\d\s]*$", "", name)  # Branch numbers at the end
    short = LEGAL.sub("", name).strip(" .,-*")
    name = short if len(short) >= 2 else name
    return _title(normalize_spaces(name))[:60] or "Unknown"


def merchant_key(merchant: str) -> str:
    """Key for rules and history: the first word, lower case. Same logic as merchantOf in the app."""
    return privacy.first_word(merchant).lower()


def matches_keywords(pattern: str, haystack: str) -> bool:
    """pattern: alternatives separated by | or comma; within one alternative all words must occur."""
    for alternative in re.split(r"[|,]", pattern or ""):
        words = alternative.lower().split()
        if words and all(w in haystack for w in words):
            return True
    return False


def amount_fits(expected: float | None, actual: float) -> bool:
    if not expected:
        return True
    return abs(actual - float(expected)) <= max(float(expected) * 0.2, 5)


def parse_transaction(entry: dict) -> dict:
    """Enable Banking transaction into a slim format: direction, amount, counterparty, reference."""
    credit = entry.get("credit_debit_indicator") == "CRDT"
    party = (entry.get("debtor") if credit else entry.get("creditor")) or {}
    remittance = " ".join(entry.get("remittance_information") or [])
    amount = abs(float(entry["transaction_amount"]["amount"]))
    d = entry.get("booking_date") or entry.get("value_date") or date.today().isoformat()
    name = normalize_spaces(party.get("name") or "") or remittance
    fallback = hashlib.sha256(f"{d}|{amount}|{name}|{remittance}".encode()).hexdigest()[:24]
    ref = entry.get("entry_reference") or entry.get("transaction_id") or fallback
    return {
        "dir": "in" if credit else "out",
        "a": round(amount, 2),
        "d": d,
        "party": name,
        "rem": remittance,
        "ref": str(ref),
    }


def category_history(profile: Profile, tx: list[Tx]) -> dict[str, tuple[str, str]]:
    """Merchant -> (category, subcategory): own rules first, otherwise the most frequent choice for variable
    transactions.
    """
    counts = {}
    for t in tx:
        if t.get("k") or t.get("from") or t["a"] <= 0:
            continue
        m = merchant_key(t.get("n", ""))
        if m:
            per_merchant = counts.setdefault(m, {})
            key = (t["c"], t.get("sub") or "")
            per_merchant[key] = per_merchant.get(key, 0) + 1
    out = {m: max(c, key=c.get) for m, c in counts.items()}
    for m, category in (profile.get("rules") or {}).items():
        previous = out.get(m.lower())
        out[m.lower()] = (category, previous[1] if previous and previous[0] == category else "")
    return out


def subcategory_for(profile: Profile, category_id: str, haystack: str) -> str:
    for c in profile.get("cats", []):
        if c["id"] == category_id:
            for sub in c.get("subs") or []:
                if sub.get("match") and matches_keywords(sub["match"], haystack):
                    return sub["id"]
    return ""


def matches_word_starts(pattern: str, name: str) -> bool:
    """Like matches_keywords, but only at the start of a word in the merchant name: “friseur” matches “Friseur Clear”,
    “eis” does not match “Reisebüro”.
    """
    words = re.split(r"[\s.,/&*+-]+", (name or "").lower())
    for alternative in re.split(r"[|,]", pattern or ""):
        need = alternative.lower().split()
        if need and all(any(w.startswith(n) for w in words) for n in need):
            return True
    return False


def subcategory_by_merchant(profile: Profile, merchant: str) -> tuple[str, str]:
    """Category and subcategory from the keywords of the subcategories, using the merchant name only."""
    for c in model.active_categories(profile):
        for sub in c.get("subs") or []:
            if sub.get("match") and matches_word_starts(sub["match"], merchant):
                return c["id"], sub["id"]
    return "", ""


def _match_contract(raw: dict, profile: Profile, haystack: str, month: str) -> tuple[dict, dict] | None:
    """The budget item and contract whose keywords (and amount) fit a payment best."""
    groups = (stored.INCOME,) if raw["dir"] == "in" else (stored.FIXED, stored.SAVING)
    items = {p["id"]: p for p in profile.get("items", [])}

    def has_rest_target(item, contract):
        target = items.get(contract.get("rest")) if contract.get("rest") else None
        return bool(target) and target.get("g") == stored.INCOME and target["id"] != item["id"]

    candidates = []
    for item in profile.get("items", []):
        if item["g"] not in groups:
            continue
        for contract in item.get("contracts") or []:
            keywords = contract.get("match")
            if not keywords or not matches_keywords(keywords, haystack):
                continue
            # Split salary (“fixed pay as planned, rest as …”, rest = a different income item): no amount check, the
            # rest goes to another item. If keywords are equally specific, a contract with a fitting amount wins (e.g.
            # a fixed allowance), then this one, e.g. over a second contract for the rest item.
            rest = has_rest_target(item, contract)
            # expected amount in the month of the payment, with a later stage (e.g. after a pay rise)
            expected = contract.get("a")
            if expected:
                expected = model.contract_amount(item, contract, model.assign_month({"d": raw["d"]}, contract))
            if not (rest or amount_fits(expected, raw["a"])):
                continue
            specificity = max(len(alternative.split()) for alternative in re.split(r"[|,]", keywords))
            amount_hit = bool(contract.get("a")) and amount_fits(expected, raw["a"])
            rank = (specificity, amount_hit, rest, model.is_due(contract, month))
            candidates.append((rank, item, contract))
    if not candidates:
        return None
    _, item, contract = max(candidates, key=lambda c: c[0])
    return item, contract


def classify(raw: dict, profile: Profile, history: dict, month: str | None = None) -> Tx | None:
    """A parsed transaction (see parse_transaction) -> suggestion or None (ignore)."""
    bank_settings = profile.get("bank") or {}
    merchant = clean_merchant(raw["party"], raw["rem"])
    haystack = f"{raw['party']} {raw['rem']} {merchant}".lower()
    base = {
        "id": hashlib.sha256(raw["ref"].encode()).hexdigest()[:20],
        "ref": raw["ref"],
        "d": raw["d"],
        "a": raw["a"],
        "n": merchant,
        "dir": raw["dir"],
        "s": stored.BANK,
    }

    if any(matches_keywords(p, haystack) for p in bank_settings.get("ignore") or []):
        return None
    if raw["dir"] == "out":
        for loan in profile.get("loans", []):
            if loan.get("match") and matches_keywords(loan["match"], haystack):
                return {**base, "k": stored.LOAN, "l": loan["id"], "c": stored.LOAN_ITEM, "src": stored.CONTRACT}

    refund = bank_settings.get("refundMatch")
    if raw["dir"] == "in" and refund and matches_keywords(refund, haystack):
        return {**base, "k": stored.REFUND, "c": "", "src": stored.RULE}  # you choose the category (or several)

    match = _match_contract(raw, profile, haystack, month or raw["d"][:7])
    if match:
        item, contract = match
        out = {**base, "k": item["g"], "p": item["id"], "v": contract["id"], "c": item["id"], "src": stored.CONTRACT}
        if item["g"] == stored.SAVING and item.get("pot"):
            out["pot"] = item["pot"]
        return out

    if any(matches_keywords(o, raw["party"].lower()) for o in bank_settings.get("own") or []):
        return {**base, "k": stored.POT, "c": stored.TRANSFER, "src": stored.RULE}

    key = merchant_key(merchant)
    category, sub = history.get(key, ("", ""))
    if category:
        rules = {m.lower() for m in (profile.get("rules") or {})}
        origin = stored.RULE if key in rules else stored.HISTORY
        sub = (
            subcategory_for(profile, category, merchant.lower()) or sub or subcategory_for(profile, category, haystack)
        )
    else:
        category, sub = subcategory_by_merchant(profile, merchant)
        origin = stored.RULE if category else stored.OPEN
    kind = stored.VARIABLE if raw["dir"] == "out" else stored.CREDIT
    return {**base, "k": kind, "c": category, "sub": sub, "src": origin}


# ---------- AI suggestion for merchants without rule and history ----------
AI_PROMPT = """You assign bank transactions of a private household budget in Germany to its categories.
You only see merchant name, amount, direction and, if available, how the user has booked this merchant so far.

Categories (id: name, followed by subcategories as id=name). The subcategories show what belongs in a category:
{cats}
{examples}
Rules:
- For every expense choose exactly one category id from the list and, if one fits, a subcategory id of that category.
- Supermarkets and bakeries are Groceries; bars, cafés, snack bars and delivery services Restaurants; petrol stations,
  parking, rail, local transport, scooters, flights Transport; drugstores, DIY and furniture stores
  Household; fashion and cosmetics Clothing & Care; pharmacies and doctors Health; electronics and online shopping
  Purchases; cash and payments to private individuals Cash & Other – in each case only if these categories exist.
- “previous” is the user’s choice; adopt it unless it obviously does not fit.
- For incoming money: the category the refund belongs to (e.g. a return to the merchant), otherwise "".
The category names may be in German. Answer in English, only with JSON, a list in the order of the transactions:
[{{"i": 0, "c": "<id>", "sub": "<id or empty>"}}]"""


def build_ai_request(items: list[Tx], profile: Profile, history: dict | None = None) -> tuple[str, list[dict]]:
    """System prompt and data for the model: merchant, amount, direction and how it was booked before."""
    categories = model.active_categories(profile)
    names = {c["id"]: c["name"] for c in categories}
    lines = []
    for c in categories:
        subs = ", ".join(s["id"] + "=" + s["name"] for s in c.get("subs") or [])
        lines.append(f"{c['id']}: {c['name']}" + (f" ({subs})" if subs else ""))
    history = {m: c for m, c in (history or {}).items() if c[0] in names}
    booked = "\n".join(f"{m}: {names[c[0]]}" for m, c in list(history.items())[:40])
    examples = f"\nThis is how the user has booked so far (merchant: category):\n{booked}\n" if booked else ""
    data = []
    for i, p in enumerate(items):
        row = {
            "i": i,
            "merchant": p["n"],
            "amount": p["a"],
            "direction": "incoming" if p.get("dir") == "in" else "outgoing",
        }
        before = history.get(merchant_key(p["n"]))
        if before:
            row["previous"] = names[before[0]]
        data.append(row)
    return AI_PROMPT.format(cats="\n".join(lines), examples=examples), data


def apply_ai_answer(items: list[Tx], text: str, profile: Profile) -> int:
    """Apply the AI response to the suggestions; only valid categories. Returns the number of matches."""
    found = re.search(r"\[.*\]", text or "", re.S)
    try:
        answers = json.loads(found.group(0)) if found else []
    except json.JSONDecodeError:
        return 0
    categories = {c["id"]: {s["id"] for s in c.get("subs") or []} for c in model.active_categories(profile)}
    n = 0
    for answer in answers if isinstance(answers, list) else []:
        try:
            suggestion, category = items[int(answer.get("i"))], str(answer.get("c") or "")
        except (TypeError, ValueError, IndexError, AttributeError):
            continue
        if category in categories:
            suggestion["c"], suggestion["src"] = category, stored.AI
            sub = str(answer.get("sub") or "")
            suggestion["sub"] = sub if sub in categories[category] else suggestion.get("sub", "")
            n += 1
    return n
