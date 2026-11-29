import asyncio


class Stock:
    def __init__(self):
        self.items = {}
        self.history = []

    def add(self, name, qty):
        if qty <= 0:
            raise ValueError("qty must be positive")
        self.items[name] = self.items.get(name, 0) + qty
        self.history.append(("add", name, qty))
        return self.items[name]

    def total_value(self, prices):
        return sum(prices[name] * qty for name, qty in self.items.items())

    def low_stock(self, limit):
        for name, qty in sorted(self.items.items()):
            if qty < limit:
                yield name


def factorial(n):
    if n <= 1:
        return 1
    return n * factorial(n - 1)


async def fetch_price(name):
    await asyncio.sleep(0)
    return {"apple": 0.5, "pear": 0.75}.get(name, 1.0)


def busy(n):
    total = 0
    for i in range(n):
        total += i % 7
    return total
