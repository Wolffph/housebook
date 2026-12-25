#!/usr/bin/env python3
"""Invented demo data for the local preview: writes frontend/demo.json (stays local thanks to .gitignore).

All names and amounts are made up; the script reads no real data.
  python3 scripts/demo_data.py && make preview   # then http://localhost:8000/?demo
  python3 scripts/demo_data.py --today 2026-11-12 --out /tmp/demo.json   # fixed day, e.g. for tests
"""

import argparse
import datetime as dt
import json
import random
from pathlib import Path

random.seed(42)
ap = argparse.ArgumentParser(description="Write invented demo data")
ap.add_argument("--today", help="fixed day YYYY-MM-DD instead of today")
ap.add_argument("--out", type=Path, default=Path(__file__).resolve().parents[1] / "frontend/demo.json")
ARGS = ap.parse_args()

TODAY = dt.date.fromisoformat(ARGS.today) if ARGS.today else dt.date.today()
CUR = TODAY.strftime("%Y-%m")


def add_months(k, n):
    y, m = int(k[:4]), int(k[5:7]) - 1 + n
    return f"{y + m // 12}-{m % 12 + 1:02d}"


def day_of(k, d=31):
    """Day d in month k, at most the last day (rent on the 30th in February too)"""
    y, m = int(k[:4]), int(k[5:7])
    last = (dt.date(y + m // 12, m % 12 + 1, 1) - dt.timedelta(days=1)).day
    return f"{k}-{min(d, last):02d}"


def plan_of(a, frm=None):
    return {"stages": [{"from": frm or add_months(CUR, -14), "a": a}], "outliers": []}


cats_plan = {"lm": 420, "rc": 140, "hd": 70, "gk": 35, "mo": 160, "fh": 110, "ak": 120}
cats = [
    {"id": k, "name": n, "icon": k, "archived": False}
    for k, n in [
        ("lm", "Groceries"),
        ("rc", "Restaurants"),
        ("hd", "Household"),
        ("gk", "Health"),
        ("mo", "Transport"),
        ("fh", "Leisure"),
        ("ak", "Purchases"),
    ]
]
plans = {k: plan_of(v) for k, v in cats_plan.items()}
plans["fh"]["outliers"] = [{"m": add_months(CUR, 1), "a": 260, "note": "Christmas market & presents"}]
plans["ak"]["stages"].append({"from": add_months(CUR, 3), "a": 90})

salary = plan_of(3480)
salary["stages"].append({"from": add_months(CUR, 5), "a": 3620})
bonus = plan_of(0)
bonus["outliers"] = [{"m": add_months(CUR, 4), "a": 2400, "note": "Annual bonus"}]
other = plan_of(0)
other["outliers"] = [{"m": add_months(CUR, 1), "a": 180, "note": "Tax refund"}]
items = [
    {"id": "p_gehalt", "g": "in", "name": "Base salary", "plan": salary, "day": 28},
    {"id": "p_var", "g": "in", "name": "Variable pay", "plan": plan_of(0), "day": 28},
    {"id": "p_bonus", "g": "in", "name": "Bonus", "plan": bonus, "day": 28},
    {"id": "p_overtime", "g": "in", "name": "Overtime", "plan": plan_of(0), "day": 28},
    {"id": "p_sonst", "g": "in", "name": "Other income", "plan": other, "day": 15},
    {"id": "p_wohnen", "g": "fix", "name": "Housing", "plan": plan_of(980), "day": 1},
    {"id": "p_vers", "g": "fix", "name": "Insurance", "plan": plan_of(165), "day": 1},
    {"id": "p_abos", "g": "fix", "name": "Subscriptions & phone", "plan": plan_of(72), "day": 15},
    {"id": "p_urlaub", "g": "save", "name": "Holiday fund", "plan": plan_of(200), "day": 1, "pot": "urlaub"},
    {"id": "p_depot", "g": "save", "name": "Investment savings plan", "plan": plan_of(450), "day": 2, "pot": "depot"},
]
pots = [
    {"id": "urlaub", "name": "Holiday account", "icon": "case", "nw": False},
    {"id": "auto", "name": "Car account", "icon": "mo", "nw": False},
    {"id": "nk", "name": "Service charge reserve", "icon": "hd", "nw": True},
    {"id": "depot", "name": "Investments", "icon": "trend", "nw": True},
]

MERCHANTS = {
    "lm": [
        ("Rewe", 18, 75),
        ("Edeka", 12, 60),
        ("Aldi Süd", 15, 55),
        ("Lidl", 10, 45),
        ("Bakery", 3, 9),
        ("Farmers’ market", 8, 25),
    ],
    "rc": [("Pizzeria", 18, 42), ("Café", 4, 12), ("Sushi Bar", 22, 48), ("Lieferando", 16, 32)],
    "hd": [("dm Drogerie", 8, 30), ("IKEA", 25, 80), ("Rossmann", 6, 22)],
    "gk": [("Pharmacy", 6, 25)],
    "mo": [
        ("Aral petrol station", 45, 70),
        ("Shell petrol station", 40, 65),
        ("Deutsche Bahn", 19, 59),
        ("Car park", 3, 9),
    ],
    "fh": [("Cinema", 11, 26), ("Climbing gym", 12, 15), ("Thalia", 10, 28), ("Concert tickets", 35, 70)],
    "ak": [("Amazon", 15, 90), ("MediaMarkt", 30, 150), ("Decathlon", 20, 70)],
}
FREQ = {"lm": 11, "rc": 5, "hd": 3, "gk": 1, "mo": 4, "fh": 3, "ak": 2}
tx, n = [], 0
start = add_months(CUR, -6)
k = start
while k <= CUR:
    y, m = int(k[:4]), int(k[5:7])
    last = (dt.date(y + m // 12, m % 12 + 1, 1) - dt.timedelta(days=1)).day
    upto = TODAY.day if k == CUR else last
    for c, f in FREQ.items():
        cnt = round(f * upto / last * random.uniform(0.8, 1.2))
        for _ in range(cnt):
            name, lo, hi = random.choice(MERCHANTS[c])
            tx.append(
                {
                    "id": f"f{n:04d}",
                    "d": f"{k}-{random.randint(1, upto):02d}",
                    "a": round(random.uniform(lo, hi), 2),
                    "c": c,
                    "n": name,
                    "s": random.choice(["bank", "bank", "applepay", "manuell"]),
                }
            )
            n += 1
    for name, a, day in [("Streaming service", 12.99, 5), ("Music subscription", 10.99, 12)]:
        if f"{k}-{day:02d}" <= TODAY.isoformat():
            amt = 11.99 if (name == "Music subscription" and k == CUR) else a
            tx.append({"id": f"f{n:04d}", "d": f"{k}-{day:02d}", "a": amt, "c": "fh", "n": name, "s": "bank"})
            n += 1
    k = add_months(k, 1)
# Anomalies for the demo: double debit, unusually high amount
d1 = (TODAY - dt.timedelta(days=3)).isoformat()
d2 = (TODAY - dt.timedelta(days=2)).isoformat()
tx += [
    {"id": "fdup1", "d": d1, "a": 31.80, "c": "mo", "n": "Aral petrol station", "s": "bank"},
    {"id": "fdup2", "d": d2, "a": 31.80, "c": "mo", "n": "Aral petrol station", "s": "bank"},
    {
        "id": "fhigh",
        "d": (TODAY - dt.timedelta(days=1)).isoformat(),
        "a": 38.50,
        "c": "rc",
        "n": "Café",
        "s": "applepay",
    },
]
CURM = CUR
tx += [
    {
        "id": "b1",
        "d": day_of(add_months(CUR, -1), 30),
        "a": 820,
        "c": "p_wohnen",
        "k": "fix",
        "p": "p_wohnen",
        "v": "v_miete",
        "n": "Example Lettings",
        "s": "bank",
    },
    {
        "id": "b2",
        "d": f"{CURM}-01",
        "a": 48,
        "c": "p_wohnen",
        "k": "fix",
        "p": "p_wohnen",
        "v": "v_strom",
        "n": "City utilities",
        "s": "bank",
    },
    {
        "id": "b3",
        "d": f"{CURM}-03",
        "a": 22,
        "c": "p_abos",
        "k": "fix",
        "p": "p_abos",
        "v": "v_handy",
        "n": "Mobilfunk Plus",
        "s": "bank",
    },
    {
        "id": "b4",
        "d": f"{CURM}-01",
        "a": 95,
        "c": "p_hobby",
        "k": "fix",
        "p": "p_hobby",
        "v": "v_kurs",
        "n": "Music school",
        "s": "bank",
    },
    {
        "id": "b5",
        "d": f"{add_months(CUR, -1)}-28",
        "a": 3480,
        "c": "p_gehalt",
        "k": "in",
        "p": "p_gehalt",
        "v": "v_gehalt",
        "n": "Example AG",
        "s": "bank",
    },
    {"id": "b6", "d": f"{CURM}-04", "a": 45, "c": "mo", "n": "DB Vertrieb", "s": "bank"},
    {"id": "b7", "d": f"{CURM}-06", "a": -45, "c": "mo", "n": "Example AG", "s": "bank"},
]
# Three months with all item transactions, so that they are calculated from the bank; later months keep their plan.
# Insurance is €17 over plan every time (suggests updating the plan). The instalment of the middle month arrives on
# the 1st of the next one (weekend) and still counts for it.
for i, bm in enumerate([add_months(CUR, -5), add_months(CUR, -4), add_months(CUR, -3)]):
    rows = [
        (day_of(bm, 30), 820, "p_wohnen", "fix", "v_miete", "Example Lettings"),
        (f"{bm}-01", 48, "p_wohnen", "fix", "v_strom", "City utilities"),
        (f"{bm}-25", 39.99, "p_wohnen", "fix", "v_net", "Netzfunk"),
        (f"{bm}-01", 182, "p_vers", "fix", None, "Example Insurance"),
        (f"{bm}-03", 22, "p_abos", "fix", "v_handy", "Mobilfunk Plus"),
        (f"{bm}-05", 12.99, "p_abos", "fix", "v_stream", "Streaming service"),
        (f"{bm}-12", 10.99, "p_abos", "fix", "v_musik", "Music subscription"),
        (f"{bm}-01", 95, "p_hobby", "fix", "v_kurs", "Music school"),
        (f"{bm}-12", 24.99, "p_hobby", "fix", "v_gym", "Sports pass"),
        (f"{bm}-28", 3480, "p_gehalt", "in", "v_gehalt", "Example AG"),
    ]
    if i == 0:
        rows.append((f"{bm}-15", 55.08, "p_wohnen", "fix", "v_rf", "Broadcasting fee"))
    if i == 1:
        rows.append((f"{bm}-15", 60, "p_sonst", "in", None, "Example refund"))
    for j, (d, a, p, kk, v, nm) in enumerate(rows):
        t = {"id": f"bm{i}{j:02d}", "d": d, "a": a, "c": p, "k": kk, "p": p, "n": nm, "s": "bank"}
        if v:
            t["v"] = v
        tx.append(t)
        # Split salary: in August a payment of €3,630 arrived, fixed pay €3,480 as planned, the rest as Variable pay
        if i == 2 and v == "v_gehalt":
            t["ta"] = a + 150
            tx.append(
                {
                    "id": t["id"] + "-r",
                    "d": d,
                    "a": 150,
                    "c": "p_var",
                    "k": "in",
                    "p": "p_var",
                    "n": nm,
                    "s": "teil",
                    "of": t["id"],
                }
            )
    tx += [
        {
            "id": f"bm{i}k",
            "d": f"{add_months(bm, 1)}-01" if i == 1 else day_of(bm, 28),
            "a": 260,
            "c": "kredit",
            "k": "fix",
            "p": "kredit",
            "l": "l_auto",
            "n": "Autobank",
            "s": "bank",
        },
        {
            "id": f"bm{i}u",
            "d": f"{bm}-01",
            "a": 200,
            "c": "p_urlaub",
            "k": "umb",
            "pot": "urlaub",
            "p": "p_urlaub",
            "n": "Holiday",
            "s": "bank",
        },
        {
            "id": f"bm{i}d",
            "d": f"{bm}-02",
            "a": 450,
            "c": "p_depot",
            "k": "umb",
            "pot": "depot",
            "p": "p_depot",
            "n": "Investments",
            "s": "bank",
        },
    ]
Y1 = (TODAY - dt.timedelta(days=1)).isoformat()
T0 = TODAY.isoformat()
pending = [
    {
        "id": "pf1",
        "d": Y1,
        "a": 54.20,
        "c": "lm",
        "sub": "markt",
        "n": "Edeka Markt",
        "s": "bank",
        "k": "var",
        "dir": "out",
        "src": "historie",
    },
    {
        "id": "pf2",
        "d": T0,
        "a": 24.90,
        "c": "rc",
        "sub": "liefer",
        "n": "Lieferando",
        "s": "bank",
        "k": "var",
        "dir": "out",
        "src": "ki",
    },
    {
        "id": "pf3",
        "d": Y1,
        "a": 24.99,
        "c": "p_hobby",
        "p": "p_hobby",
        "v": "v_gym",
        "n": "Sports pass",
        "s": "bank",
        "k": "fix",
        "dir": "out",
        "src": "vertrag",
    },
    {
        "id": "pf4",
        "d": Y1,
        "a": 89.90,
        "c": "mo",
        "sub": "oev",
        "n": "DB Vertrieb",
        "s": "bank",
        "k": "var",
        "dir": "out",
        "src": "historie",
    },
    {
        "id": "pf5",
        "d": T0,
        "a": 150,
        "c": "umb",
        "n": "Max Example",
        "s": "bank",
        "k": "pot",
        "dir": "out",
        "src": "regel",
    },
    {
        "id": "pf6",
        "d": T0,
        "a": 120.5,
        "c": "",
        "n": "Example AG",
        "s": "bank",
        "k": "erst",
        "dir": "in",
        "src": "regel",
    },
    {"id": "pf7", "d": T0, "a": 12.40, "n": "New shop", "s": "bank", "k": "var", "dir": "out", "src": "offen"},
    {
        "id": "pf8",
        "d": T0,
        "a": 260,
        "c": "kredit",
        "l": "l_auto",
        "n": "Autobank",
        "s": "bank",
        "k": "kredit",
        "dir": "out",
        "src": "vertrag",
    },
]

# Pot movements and closed months
pot_tx, actual, bal = [], {}, 8400.0
k = start
while k < CUR:
    pot_tx += [
        {"id": f"qu{k}", "pot": "urlaub", "d": f"{k}-01", "a": 200, "n": "Savings instalment", "k": "template"},
        {"id": f"qd{k}", "pot": "depot", "d": f"{k}-02", "a": 450, "n": "Savings plan", "k": "template"},
        {"id": f"qn{k}", "pot": "nk", "d": f"{k}-03", "a": 40, "n": "Reserve", "k": "manuell"},
    ]
    bal += random.uniform(-120, 260)
    actual[k] = round(bal, 2)
    k = add_months(k, 1)
pot_tx += [
    {"id": "qa0", "pot": "auto", "d": f"{start}-10", "a": 1500, "n": "Opening amount", "k": "manuell"},
    {"id": "qu0", "pot": "urlaub", "d": f"{start}-10", "a": 900, "n": "Opening amount", "k": "manuell"},
    {"id": "qd0", "pot": "depot", "d": f"{start}-10", "a": 14800, "n": "Portfolio value", "k": "manuell"},
    {"id": "qn0", "pot": "nk", "d": f"{start}-10", "a": 600, "n": "Opening amount", "k": "manuell"},
    {"id": "qu9", "pot": "urlaub", "d": f"{add_months(CUR, -2)}-20", "a": -1250, "n": "Autumn holiday", "k": "manuell"},
]

nw_start = add_months(CUR, -18)
nw_vals, v = [], 14000
for _ in range(12):
    v += random.uniform(300, 1100)
    nw_vals.append(round(v))


# ---- Bank sync: contracts, subcategories, suggestions (all invented) ----
for c in cats:
    c["subs"] = {
        "lm": [
            {"id": "markt", "name": "Supermarket", "match": "rewe|edeka|aldi|lidl"},
            {"id": "baecker", "name": "Baker", "match": "bäcker|bakery"},
        ],
        "mo": [
            {"id": "tank", "name": "Fuel", "match": "aral|shell|tank"},
            {"id": "park", "name": "Parking & tolls", "match": "park"},
            {"id": "oev", "name": "Rail, public transport & sharing", "match": "bahn|db "},
        ],
        "rc": [
            {"id": "rest", "name": "Restaurant"},
            {"id": "cafe", "name": "Café & snacks", "match": "café|cafe|bakery"},
            {"id": "liefer", "name": "Delivery service", "match": "lieferando"},
        ],
    }.get(c["id"], [])
cats.insert(
    6,
    {
        "id": "kp",
        "name": "Clothing & care",
        "icon": "tag",
        "archived": False,
        "subs": [
            {"id": "kleid", "name": "Clothing"},
            {"id": "pflege", "name": "Personal care"},
            {"id": "friseur", "name": "Hairdresser", "match": "friseur|barber"},
        ],
    },
)
plans["kp"] = plan_of(100)
for x in items:
    if x["id"] == "p_wohnen":
        x["vertraege"] = [
            {
                "id": "v_miete",
                "name": "Rent",
                "a": 820,
                "day": 30,
                "every": 1,
                "anchor": "2025-12",
                "match": "example lettings",
            },
            {
                "id": "v_strom",
                "name": "Electricity",
                "a": 48,
                "day": 1,
                "every": 1,
                "anchor": "2026-01",
                "match": "city utilities",
            },
            {
                "id": "v_net",
                "name": "Internet",
                "a": 39.99,
                "day": 25,
                "every": 1,
                "anchor": "2026-01",
                "match": "netzfunk",
            },
            {
                "id": "v_rf",
                "name": "Broadcasting fee",
                "a": 55.08,
                "day": 15,
                "every": 3,
                "anchor": "2026-03",
                "match": "broadcasting",
            },
        ]
    if x["id"] == "p_abos":
        x["vertraege"] = [
            {
                "id": "v_handy",
                "name": "Mobile phone",
                "a": 22,
                "day": 3,
                "every": 1,
                "anchor": "2026-01",
                "match": "mobilfunk",
            },
            {
                "id": "v_stream",
                "name": "Streaming",
                "a": 12.99,
                "day": 5,
                "every": 1,
                "anchor": "2026-01",
                "occ": True,
                "match": "streaming service|filmkiste",
            },
            {
                "id": "v_musik",
                "name": "Music subscription",
                "a": 10.99,
                "day": 12,
                "every": 1,
                "anchor": "2026-01",
                "match": "music subscription",
            },
        ]
    if x["id"] == "p_gehalt":
        x["vertraege"] = [
            {
                "id": "v_gehalt",
                "name": "Salary",
                "day": 28,
                "every": 1,
                "anchor": "2026-01",
                "match": "example ag salary",
                "rest": "p_var",
            }
        ]
items.insert(
    8,
    {
        "id": "p_hobby",
        "g": "fix",
        "name": "Hobbies",
        "day": 1,
        "plan": plan_of(0),
        "vertraege": [
            {
                "id": "v_kurs",
                "name": "Guitar lessons",
                "a": 95,
                "day": 1,
                "every": 1,
                "anchor": "2026-01",
                "match": "music school",
            },
            {
                "id": "v_gym",
                "name": "Sports pass",
                "a": 24.99,
                "day": 12,
                "every": 1,
                "anchor": "2026-01",
                "match": "sports pass",
            },
        ],
    },
)
profile_extra = {"bank": {"own": ["max example"], "erstattung": "example ag ex-", "ignore": ["kleingeld plus"]}}

profile = {
    "cats": cats,
    "plans": plans,
    "posten": items,
    "loans": [
        {
            "id": "l_auto",
            "name": "Car loan",
            "bal": 6400,
            "asOf": add_months(CUR, -1),
            "rate": 260,
            "til": 245,
            "extras": [],
            "match": "autobank",
        }
    ],
    "pots": pots,
    "potTx": pot_tx,
    "rules": {},
    "actual": actual,
    "networth": {"start": nw_start, "values": nw_vals},
    "reserve": 5000,
    **profile_extra,
    "reviews": {
        add_months(CUR, -1): {
            "at": TODAY.isoformat(),
            "text": "Your October was **€85 under plan**, and the buffer rose to €620.\n"
            "- Groceries: €40 under plan, fewer shopping trips during the week\n"
            "- Restaurants: €35 over plan, mainly because of two evenings with friends\n"
            "- Transport: on plan, fuel a little cheaper than in September\n"
            "- Tip: raise Restaurants in the plan to €160, which fits the last three months",
        }
    },
}
bals = [
    {"d": f"{CUR}-{d:02d}", "total": round(9100 - d * 75 + random.uniform(-60, 60), 2)} for d in range(1, TODAY.day + 1)
]
sync = {
    "at": int(dt.datetime.combine(TODAY, dt.time(10, 0)).timestamp()) - 3600,
    "balances": {"Giro": bals[-1]["total"]},
    "valid_until": (TODAY + dt.timedelta(days=9)).isoformat(),
}
state = {"profile": profile, "version": 0, "tx": tx, "pending": pending, "sync": sync, "bal": bals}
ARGS.out.write_text(json.dumps(state, ensure_ascii=False))
print(len(tx), "transactions, invented")
