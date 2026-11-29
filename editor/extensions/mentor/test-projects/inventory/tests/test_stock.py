import asyncio

import pytest
from inventory.stock import Stock, busy, factorial, fetch_price


def test_add_more(stock):
    assert stock.add("apple", 2) == 5


def test_total_value(stock):
    stock.add("pear", 4)
    assert stock.total_value({"apple": 0.5, "pear": 0.75}) == 4.5


def test_low_stock(stock):
    stock.add("pear", 10)
    assert list(stock.low_stock(5)) == ["apple"]


@pytest.mark.parametrize("n,expected", [(1, 1), (4, 24)])
def test_factorial(n, expected):
    assert factorial(n) == expected


def test_async_price():
    assert asyncio.run(fetch_price("pear")) == 0.75


def test_busy():
    assert busy(50000) > 0
