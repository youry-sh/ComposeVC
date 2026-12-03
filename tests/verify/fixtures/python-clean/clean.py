def floor_div(a: int, b: int) -> int:
    """Return a divided by b rounded down.

    pre: b > 0
    post: result * b <= a
    post: result * b > a - b
    """
    return a // b


def is_positive(value: int) -> bool:
    """Return True when value is greater than zero.

    post: result == (value > 0)
    """
    return value > 0
