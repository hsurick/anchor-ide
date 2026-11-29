from dataclasses import dataclass, field


@dataclass
class Order:
    id: int
    items: list = field(default_factory=list)
    status: str = "new"

    @property
    def total(self):
        return sum(price * qty for _, price, qty in self.items)


def parse_line(line):
    try:
        name, price, qty = line.split(",")
        return name.strip(), float(price), int(qty)
    except ValueError:
        return None


def load_orders(lines):
    orders = {}
    current = None
    for raw in lines:
        raw = raw.strip()
        if not raw or raw.startswith("#"):
            continue
        if raw.startswith("order "):
            current = Order(int(raw.split()[1]))
            orders[current.id] = current
        elif current is not None:
            item = parse_line(raw)
            if item:
                current.items.append(item)
    return orders


def biggest(orders):
    ranked = sorted(orders.values(), key=lambda o: o.total, reverse=True)
    return ranked[0].id if ranked else None


def retry(fn, attempts=3):
    tries = 0
    while tries < attempts:
        tries += 1
        result = fn(tries)
        if result is not None:
            return result, tries
    return None, tries


def slugify(title):
    words = [w.lower() for w in title.split() if w.isalnum()]
    return "-".join(words)
