import json
import pathlib
import subprocess
import sys

HERE = pathlib.Path(__file__).parent


def test_records_values_from_project_code_only(tmp_path):
    out = tmp_path / "trace.jsonl"
    subprocess.run(
        [sys.executable, HERE / "record.py", out, "test_calc.py::test_running_total"],
        cwd=HERE.parent / "sample",
        check=True,
    )
    steps = [json.loads(line) for line in out.read_text().splitlines()]

    totals = [s["locals"]["total"] for s in steps if s["func"] == "running_total" and "total" in s["locals"]]
    # values before each line runs: (for, +=) per item, final for-check, return line, return event
    assert totals == ["0", "0", "1", "1", "3", "3", "6", "6", "6"]
    returns = [s for s in steps if s["event"] == "return" and s["func"] == "running_total"]
    assert returns[0]["locals"]["return"] == "6"
    assert all("site-packages" not in s["file"] for s in steps)
    # the call into running_total is nested one level under the test and points back at its call site
    inner = returns[0]
    assert inner["depth"] == 1 and inner["def_line"] == 5
    assert inner["caller"]["file"].endswith("test_calc.py") and inner["caller"]["line"] == 5
    assert len({s["frame"] for s in steps}) == 5  # the test, running_total, and three calls to add
    # a call made from the same file points back at the line that made it
    first_add = next(s for s in steps if s["func"] == "add")
    assert first_add["depth"] == 2 and first_add["caller"] == {"file": inner["file"], "line": 8}
    assert not any(k.startswith("@") for s in steps for k in s["locals"])


def record(tmp_path, source, test, env=None):
    (tmp_path / "proj").mkdir(parents=True, exist_ok=True)
    (tmp_path / "proj" / "test_x.py").write_text(source)
    out = tmp_path / "trace.jsonl"
    subprocess.run([sys.executable, HERE / "record.py", out, f"test_x.py::{test}"], cwd=tmp_path / "proj", env=env)
    return [json.loads(line) for line in out.read_text().splitlines()]


SOURCE = '''
def divide(a, b):
    return a / b

def countdown(n):
    while n:
        yield n
        n -= 1

def test_raises():
    try:
        divide(1, 0)
    except ZeroDivisionError:
        pass

def test_generator():
    assert list(countdown(2)) == [2, 1]

def test_big():
    big = list(range(5000))
    assert len(big) == 5000
'''


def both_engines():
    import os
    return [None, {**os.environ, "MENTOR_SETTRACE": "1"}]


def test_exception_leaving_a_call_is_recorded(tmp_path):
    for i, env in enumerate(both_engines()):
        steps = record(tmp_path / str(i), SOURCE, "test_raises", env)
        end = next(s for s in steps if s["func"] == "divide" and s["event"] == "return")
        assert end["raised"] == "ZeroDivisionError: division by zero", env
        assert "return" not in end["locals"]


def test_each_generator_resume_is_its_own_call(tmp_path):
    for i, env in enumerate(both_engines()):
        steps = record(tmp_path / str(i), SOURCE, "test_generator", env)
        yields = [(s["locals"]["return"], s.get("yielded", False)) for s in steps if s["func"] == "countdown" and s["event"] == "return"]
        assert yields == [("2", True), ("1", True), ("None", False)], env


def test_big_values_are_cut_short(tmp_path):
    steps = record(tmp_path, SOURCE, "test_big")
    big = [s["locals"]["big"] for s in steps if "big" in s["locals"]][0]
    assert big.startswith("[0, 1, 2,") and len(big) <= 120


def test_worker_threads_are_recorded(tmp_path):
    source = '''
from concurrent.futures import ThreadPoolExecutor

def square(x):
    return x * x

def test_threads():
    with ThreadPoolExecutor(1) as pool:
        assert pool.submit(square, 3).result() == 9
'''
    for i, env in enumerate(both_engines()):
        steps = record(tmp_path / str(i), source, "test_threads", env)
        assert [s["locals"]["return"] for s in steps if s["func"] == "square" and s["event"] == "return"] == ["9"], env


def test_agent_edit_hook_notes_the_file_and_never_fails(tmp_path):
    hook = HERE / "agent_edit_hook.py"
    event = {"tool_name": "Edit", "tool_input": {"file_path": "calc.py"}, "cwd": str(tmp_path)}
    done = subprocess.run([sys.executable, hook], input=json.dumps(event), text=True, cwd=tmp_path)
    assert done.returncode == 0
    note = json.loads((tmp_path / ".mentor" / "agent-edits.jsonl").read_text())
    assert note["file"] == str(tmp_path / "calc.py") and note["tool"] == "Edit"
    assert (tmp_path / ".mentor" / ".gitignore").read_text().endswith("*\n")
    assert subprocess.run([sys.executable, hook], input="not json", text=True, cwd=tmp_path).returncode == 0


def test_agent_edit_hook_keeps_an_existing_gitignore_and_adds_its_log(tmp_path):
    (tmp_path / ".mentor").mkdir()
    (tmp_path / ".mentor" / ".gitignore").write_text("notes.txt")
    event = {"tool_name": "Write", "tool_input": {"file_path": str(tmp_path / "a.py")}, "cwd": str(tmp_path)}
    subprocess.run([sys.executable, HERE / "agent_edit_hook.py"], input=json.dumps(event), text=True, cwd=tmp_path)
    assert (tmp_path / ".mentor" / ".gitignore").read_text().split() == ["notes.txt", "agent-edits.jsonl"]


def test_methods_show_the_object_they_change_without_memory_addresses(tmp_path):
    source = """
class Box:
    def __init__(self):
        self.items = []

    def put(self, x):
        self.items.append(x)
        return len(self.items)

def test_box():
    assert Box().put(7) == 1
"""
    for i, env in enumerate(both_engines()):
        steps = record(tmp_path / str(i), source, "test_box", env)
        put = [s for s in steps if s["func"] == "put"]
        assert [s["locals"]["self.items"] for s in put] == ["[]", "[7]", "[7]"], env
        assert put[0]["locals"]["self"] == "<test_x.Box object>", env
        assert [s["locals"]["return"] for s in steps if s["func"] == "test_box" and s["event"] == "return"] == ["None"]


def test_agent_edit_hook_never_writes_through_a_linked_mentor_folder(tmp_path):
    elsewhere = tmp_path / "elsewhere"
    elsewhere.mkdir()
    project = tmp_path / "project"
    project.mkdir()
    (project / ".mentor").symlink_to(elsewhere)
    event = {"tool_name": "Edit", "tool_input": {"file_path": "a.py"}, "cwd": str(project)}
    done = subprocess.run([sys.executable, HERE / "agent_edit_hook.py"], input=json.dumps(event), text=True, cwd=project)
    assert done.returncode == 0 and list(elsewhere.iterdir()) == []


def test_coverage_in_addopts_does_not_empty_the_recording(tmp_path):
    import importlib.util
    import pytest as _pytest

    if not importlib.util.find_spec("pytest_cov"):
        _pytest.skip("pytest-cov is not installed in this Python")
    source = "def add(a, b):\n    return a + b\n\ndef test_add():\n    assert add(1, 2) == 3\n"
    for i, env in enumerate(both_engines()):
        (tmp_path / str(i) / "proj").mkdir(parents=True)
        (tmp_path / str(i) / "proj" / "pyproject.toml").write_text('[tool.pytest.ini_options]\naddopts = "--cov=."\n')
        steps = record(tmp_path / str(i), source, "test_add", env)
        assert [s["func"] for s in steps if s["event"] == "return"] == ["add", "test_add"], env


def test_xdist_in_addopts_still_records(tmp_path):
    import importlib.util
    import pytest as _pytest

    if not importlib.util.find_spec("xdist"):
        _pytest.skip("pytest-xdist is not installed in this Python")
    source = "def add(a, b):\n    return a + b\n\ndef test_add():\n    assert add(1, 2) == 3\n"
    (tmp_path / "proj").mkdir()
    (tmp_path / "proj" / "pyproject.toml").write_text('[tool.pytest.ini_options]\naddopts = "-n 2"\n')
    steps = record(tmp_path, source, "test_add")
    assert [s["func"] for s in steps if s["event"] == "return"] == ["add", "test_add"]


def test_an_await_is_a_pause_not_a_return(tmp_path):
    source = """
import asyncio

async def fetch(n):
    await asyncio.sleep(0)
    return n * 2

def test_fetch():
    assert asyncio.run(fetch(21)) == 42
"""
    for i, env in enumerate(both_engines()):
        steps = record(tmp_path / str(i), source, "test_fetch", env)
        ends = [("await" if s.get("awaiting") else s["locals"].get("return")) for s in steps if s["func"] == "fetch" and s["event"] == "return"]
        assert ends == ["await", "42"], env


def test_a_switched_off_plugin_does_not_stop_recording(tmp_path):
    import importlib.util
    import pytest as _pytest

    if not importlib.util.find_spec("pytest_cov"):
        _pytest.skip("pytest-cov is not installed in this Python")
    source = "def add(a, b):\n    return a + b\n\ndef test_add():\n    assert add(1, 2) == 3\n"
    (tmp_path / "proj").mkdir()
    (tmp_path / "proj" / "pyproject.toml").write_text('[tool.pytest.ini_options]\naddopts = "-p no:pytest_cov -p no:xdist"\n')
    steps = record(tmp_path, source, "test_add")
    assert [s["func"] for s in steps if s["event"] == "return"] == ["add", "test_add"]


def test_steps_are_saved_when_the_run_is_stopped(tmp_path):
    import signal
    import time

    (tmp_path / "proj").mkdir()
    (tmp_path / "proj" / "test_x.py").write_text("import time\n\ndef slow(n):\n    total = 0\n    for i in range(n):\n        total += i\n        time.sleep(0.01)\n    return total\n\ndef test_slow():\n    assert slow(10000) > 0\n")
    out = tmp_path / "trace.jsonl"
    child = subprocess.Popen([sys.executable, HERE / "record.py", out, "test_x.py::test_slow"], cwd=tmp_path / "proj", stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(2)
    child.send_signal(signal.SIGTERM)
    child.wait(timeout=10)
    steps = [json.loads(line) for line in out.read_text().splitlines()]
    assert len(steps) > 10 and any(s["func"] == "slow" for s in steps)


def test_names_that_share_an_object_are_marked_the_same(tmp_path):
    source = """
def add_item(cart, item):
    same = cart
    same.append(item)
    other = list(cart)
    return len(cart)

def test_cart():
    assert add_item([1], 2) == 2
"""
    for i, env in enumerate(both_engines()):
        steps = record(tmp_path / str(i), source, "test_cart", env)
        last = [s for s in steps if s["func"] == "add_item"][-1]
        refs = last["refs"]
        assert refs["cart"] == refs["same"] and refs["cart"].startswith("list#"), env
        assert refs["other"] != refs["cart"] and "item" not in refs, env
        assert last["locals"]["cart"] == "[1, 2]", env
