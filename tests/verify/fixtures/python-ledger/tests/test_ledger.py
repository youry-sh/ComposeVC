from ledger import apply_interest


def test_interest_happy_path():
    assert apply_interest(100.0, 0.1) == 110.00000000000001
