"""A shopping cart, as an AI agent might write it. Replay its tests to check you understand it."""


def apply_discount(price, percent):
    if percent < 0 or percent > 100:
        raise ValueError(f"discount must be 0-100%, got {percent}")
    return round(price * (1 - percent / 100), 2)


def cart_total(items, coupon=None):
    total = 0
    for name, price, quantity in items:
        line = price * quantity
        if coupon and coupon["item"] == name:
            line = apply_discount(line, coupon["percent"])
        total += line
    return total


def cheapest(items):
    best = None
    for name, price, _ in items:
        if best is None or price < best[1]:
            best = (name, price)
    return best[0] if best else None
