from orders import biggest, load_orders, parse_line, retry, slugify

LINES = [
    "# a comment",
    "order 1",
    "apple, 0.5, 4",
    "bad line",
    "order 2",
    "pear, 1.25, 2",
    "melon, 3.0, 1",
]


def test_load_orders():
    orders = load_orders(LINES)
    assert [o.id for o in orders.values()] == [1, 2]
    assert orders[2].total == 5.5


def test_biggest():
    assert biggest(load_orders(LINES)) == 2


def test_parse_bad_line():
    assert parse_line("nope") is None


def test_retry_until_it_works():
    assert retry(lambda n: "ok" if n == 2 else None) == ("ok", 2)


def test_slugify():
    assert slugify("Hello World again !") == "hello-world-again"
