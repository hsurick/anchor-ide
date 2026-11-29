import pytest

from cart import apply_discount, cart_total, cheapest


def test_coupon_applies_to_one_item():
    items = [("apple", 0.5, 4), ("bread", 3.0, 1)]
    assert cart_total(items, {"item": "apple", "percent": 50}) == 4.0


def test_discount_over_100_is_rejected():
    with pytest.raises(ValueError):
        apply_discount(10, 150)


def test_cheapest_item():
    assert cheapest([("tea", 4.0, 1), ("milk", 1.2, 2), ("jam", 3.5, 1)]) == "milk"


def test_three_pens_cost_thirty_cents():
    # Fails: try to predict why before you look
    assert cart_total([("pen", 0.1, 3)]) == 0.3
