"""A withdrawal from a pot and the credit on the current account are the same movement and count once (invented
amounts).
"""

import pytest
from ledger import model

WITHDRAWAL = {"id": "q1", "pot": "urlaub", "d": "2026-12-09", "a": -640, "n": "Transfer", "k": "transfer", "giro": True}
CREDIT = {"id": "t1", "d": "2026-12-10", "a": -640, "c": "hd", "n": "Own account", "s": "bank"}


def end(tx, pot_tx, month="2026-12"):
    """Balance at the end of the month. December and January are over budget (€1,000 spending each, no plan), so that a
    refund raises the balance; under budget it counts as free budget. Without tx and pot_tx: 1000 in December, 0 in
    January.
    """
    tx = tx + [{"id": f"big{m}", "d": f"{m}-02", "a": 1000, "c": "hd", "n": "Shop"} for m in ("2026-12", "2027-01")]
    prof = {
        "cats": [{"id": "hd", "name": "Household"}],
        "plans": {},
        "loans": [],
        "items": [],
        "potTx": pot_tx,
        "actual": {"2026-11": 2000},
    }
    return model.Balances(prof, tx, current="2026-12").end(month)


def test_withdrawal_and_credit_count_once():
    assert end([], [WITHDRAWAL]) == 1640
    assert end([CREDIT], []) == 1640
    assert end([CREDIT], [WITHDRAWAL]) == 1640
    # also across the turn of the month: the transaction counts in its month, the withdrawal not again
    assert end([{**CREDIT, "d": "2027-01-02"}], [{**WITHDRAWAL, "d": "2026-12-30"}]) == 1000
    assert end([{**CREDIT, "d": "2027-01-02"}], [{**WITHDRAWAL, "d": "2026-12-30"}], "2027-01") == 640


@pytest.mark.parametrize(
    "tx, expected",
    [
        ({**CREDIT, "a": -639}, 2279),  # different amount
        ({**CREDIT, "d": "2026-12-16"}, 2280),  # more than five days apart
        ({**CREDIT, "a": 640}, 1000),  # spending, not a credit
        ({**CREDIT, "k": "umb", "c": "umb", "a": 640}, 1640),  # confirmed as a transfer: counts in the pot only
    ],
)
def test_only_the_matching_credit(tx, expected):
    assert end([tx], [WITHDRAWAL]) == expected


def test_each_credit_cancels_only_one_withdrawal():
    assert end([CREDIT], [WITHDRAWAL, {**WITHDRAWAL, "id": "q2"}]) == 1640 + 640
    # a withdrawal with its own bank transaction (txId) is not double; a refund of the same size stays
    transfer = {"id": "t0", "d": "2026-12-09", "a": 640, "c": "umb", "k": "umb", "n": "Own account", "s": "bank"}
    assert end([transfer, CREDIT], [{**WITHDRAWAL, "txId": "t0"}]) == 1000 + 640 + 640


def test_split_credit_counts_with_the_whole_receipt():
    rest = {**CREDIT, "a": -600, "ta": -640}
    part = {"id": "t1-t1", "d": "2026-12-10", "a": -40, "c": "hd", "n": "Part", "s": "teil", "of": "t1"}
    assert end([rest, part], [WITHDRAWAL]) == 1640
    # fully distributed: the bank transaction itself is then €0
    assert end([{**rest, "a": 0}, {**part, "a": -640}], [WITHDRAWAL]) == 1640


def withdrawals(*amounts, d="2026-12-10"):
    return [{**WITHDRAWAL, "id": f"g{i}", "pot": f"pot{i}", "d": d, "a": -a} for i, a in enumerate(amounts)]


def test_one_credit_from_several_pots():
    """Two pots emptied, the money came in one bank transfer."""
    assert end([], withdrawals(400, 240)) == 1640
    assert end([CREDIT], withdrawals(400, 240)) == 1640
    assert end([CREDIT], withdrawals(400, 140, 100)) == 1640
    # cent amounts: 0.1 + 0.2 must not fail because of rounding
    assert end([{**CREDIT, "a": -0.3}], withdrawals(0.1, 0.2)) == pytest.approx(1000.3)
    # another withdrawal next to it counts normally
    assert end([CREDIT], withdrawals(400, 240, 75)) == 1640 + 75


def test_several_pots_only_with_a_matching_sum():
    assert end([CREDIT], withdrawals(400, 200)) == 1640 + 600
    assert end([CREDIT], withdrawals(400, 240, d="2026-12-16")) == 1640 + 640
    # the single withdrawal of the same amount wins, the other two remain
    assert end([CREDIT], [WITHDRAWAL, *withdrawals(400, 240)]) == 1640 + 640
    # each withdrawal for one credit only
    two = [CREDIT, {**CREDIT, "id": "t2"}]
    assert model.pot_transfers({"potTx": withdrawals(400, 240)}, two, "2026-12") == 0
    assert model.pot_transfers({"potTx": withdrawals(400, 240, 400, 240, 400)}, two, "2026-12") == 400
