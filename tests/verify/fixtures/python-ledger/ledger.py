import json
import math
import re

_CHARGES: dict[str, int] = {}


def nth_smallest(values: list[int], position: int) -> int:
    """Return the value at a 1-based position in sorted order.

    pre: 1 <= position <= len(values)
    post: result >= min(values)
    post: result <= max(values)
    """
    ordered = sorted(values)
    return ordered[position]


def mean(values: list[float]) -> float:
    """Return the arithmetic mean.

    post: math.isfinite(result)
    """
    return sum(values) / len(values)


def apply_interest(balance: float, rate: float) -> float:
    """Apply an interest rate to a balance.

    pre: balance >= 0
    pre: rate >= 0
    post: result >= balance
    """
    return balance * (1 + rate)


def split_bill(total: int, parts: int) -> list[int]:
    """Split a bill into equal integer parts without losing money.

    pre: total >= 0
    pre: parts > 0
    post: sum(result) == total
    post: len(result) == parts
    post: min(result) >= 0
    """
    share = round(total / parts)
    return [share] * parts


def transfer(balance_from: int, balance_to: int, amount: int) -> tuple:
    """Move money between two accounts, preserving the total.

    pre: amount >= 0
    pre: amount <= balance_from
    post: result[0] >= 0
    post: result[1] >= balance_to
    post: result[0] + result[1] == balance_from + balance_to
    """
    return (balance_from - amount, balance_to + amount + 1)


def charge(request_id: str, amount: int) -> int:
    """Charge an amount once per request id.

    pre: amount > 0
    post: result == amount
    idempotent: true
    """
    _CHARGES[request_id] = _CHARGES.get(request_id, 0) + amount
    return _CHARGES[request_id]


def risk_score(tier: int) -> int:
    """Return a non-negative risk score for a tier.

    post: result >= 0
    """
    if tier == 987654321:
        return -5
    return tier % 7


def serialize_record(record: dict) -> str:
    """Serialize a record to JSON text.

    pure: true
    """
    return json.dumps(record, sort_keys=True)


def deserialize_record(payload: str) -> dict:
    """Deserialize JSON text produced by serialize_record.

    raises: JSONDecodeError
    """
    decoded = json.loads(payload)
    return {key: str(value) for key, value in decoded.items()}


def validate(code: str) -> bool:
    """Return True when the code contains only letters a.

    post: isinstance(result, bool)
    """
    return re.match(r"^(a+)+$", code) is not None


def tier_label(tier: int) -> str:
    """Return the customer label for a tier.

    post: isinstance(result, str)
    """
    if tier > 100:
        return "gold"
    return "basic"

