from calc import add, running_total


def test_running_total():
    assert running_total([1, 2, 3]) == 6


class TestAdd:
    def test_add(self):
        assert add(2, 3) == 5
