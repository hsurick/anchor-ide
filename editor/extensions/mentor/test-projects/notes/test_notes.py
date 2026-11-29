import pytest
from notes import depth, home_name, save, wrap


@pytest.fixture
def folder(tmp_path):
    made = tmp_path / "notes"
    made.mkdir()
    yield made
    for f in made.iterdir():
        f.unlink()


def test_save(folder):
    assert save(folder / "a.txt", "hello") == 5


def test_home_name(monkeypatch):
    monkeypatch.setenv("USER_NAME", "ada lovelace")
    assert home_name() == "Ada Lovelace"


def test_deep_recursion():
    assert depth(300) == 300


def test_broken_repr():
    assert len(wrap(1)) == 2


class TestCounter:
    def setup_method(self):
        self.count = 0

    def test_counts(self):
        self.count += 2
        assert self.count == 2
