from shapes import Circle, Node, Rect, first_negative, make_counter


def test_describe_square():
    assert Rect.square(3).describe() == "rect with area 9.0"


def test_tree_total_and_find():
    tree = Node(1, [Node(2, [Node(4)]), Node(3)])
    assert tree.total() == 10
    assert tree.find(4).value == 4


def test_counter():
    tick = make_counter(10, step=5)
    tick()
    assert tick() == 20


def test_first_negative():
    assert first_negative([3, 1, -2, 5]) == 2


def test_circle():
    assert round(Circle(1).area(), 2) == 3.14
