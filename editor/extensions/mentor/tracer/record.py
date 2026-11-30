"""Record one pytest test as JSON lines: one step per line executed in the project's own code.

Usage (cwd = project root):  python record.py OUT.jsonl NODE_ID
Each step: {"file", "line", "func", "event": "line"|"return", "locals": {name: repr},
"frame": id of this function call, "depth": nesting among recorded calls, "def_line": where the function starts,
"caller": {"file", "line"} of the recorded call site, if any}.
A "return" step has locals["return"], or "raised": "ErrorType: message" when the call ended in an exception,
and "yielded": true when a generator handed out a value (and will carry on later),
or "awaiting": true when a coroutine paused at an `await` (it carries on later; nothing was returned).
In methods, the attributes of `self` are recorded too, as "self.name" (up to 12), so changes to an object show.
"line" steps show variable values *before* that line runs, like a debugger.
"""
import dis
import json
import os
import re
import reprlib
import sys

CO_GENERATOR, CO_COROUTINE, CO_ITERABLE_COROUTINE, CO_ASYNC_GENERATOR = 0x20, 0x80, 0x100, 0x200
# shortcut: an async generator's yields and awaits both count as pauses; telling them apart needs the bytecode
MAX_STEPS = 20_000  # shortcut: hard cap keeps trace files small; make configurable if real tests hit it
MAX_REPR = 120

# Bounded repr: a 3,000-item list is summarised as "[1, 2, 3, ...]" without building the whole string first
_repr = reprlib.Repr()
_repr.maxlevel, _repr.maxlist, _repr.maxtuple, _repr.maxset, _repr.maxdict = 3, 10, 10, 10, 10
_repr.maxstring, _repr.maxother, _repr.maxlong = MAX_REPR, MAX_REPR, 60


_ADDRESS = re.compile(r" at 0x[0-9a-fA-F]+>")


def safe_repr(value):
    try:
        text = _repr.repr(value)
    except Exception as e:  # user objects can have broken __repr__
        text = f"<repr failed: {type(e).__name__}>"
    # Memory addresses change every run and mean nothing to a reader: "<Stock object at 0x10a>" becomes "<Stock object>"
    text = _ADDRESS.sub(">", text)
    return text if len(text) <= MAX_REPR else text[: MAX_REPR - 1] + "…"


def finished(frame):
    """True if the frame's last instruction was a real return, not a pause at a yield or an await."""
    try:
        return dis.opname[frame.f_code.co_code[frame.f_lasti]] in ("RETURN_VALUE", "RETURN_CONST")
    except IndexError:
        return True


# Values with an identity worth drawing: two names can hold the same one, and changing it shows through both
_PLAIN = (int, float, complex, str, bytes, bool, type(None), tuple, frozenset, range)


def shared_kind(value):
    """The type name of a value that lives on the heap as one shared object (a list, a dict, an instance), or None."""
    if isinstance(value, _PLAIN) or callable(value) or isinstance(value, type) or type(value).__name__ == "module":
        return None
    return type(value).__name__


def frame_refs(frame, ids, kept):
    """For each name holding a shared object: "list#2". Same number, same object. `ids` numbers objects per run."""
    refs = {}
    me = frame.f_locals.get("self")
    items = [(k, v) for k, v in frame.f_locals.items() if not k.startswith("@")]
    attributes = getattr(me, "__dict__", None) if me is not None else None
    if isinstance(attributes, dict):
        items += [(f"self.{k}", v) for k, v in list(attributes.items())[:12]]
    for name, value in items:
        kind = shared_kind(value)
        if kind is None:
            continue
        number = ids.get(id(value))
        if number is None:
            number = len(ids) + 1
            ids[id(value)] = number
            if len(kept) < 5000:
                kept.append(value)  # kept alive so its id isn't reused by another object
        refs[name] = f"{kind}#{number}"
    return refs


def frame_values(frame):
    # pytest's assertion rewriting adds "@py_assert" locals; hide them.
    values = {k: safe_repr(v) for k, v in frame.f_locals.items() if not k.startswith("@")}
    me = frame.f_locals.get("self")
    attributes = getattr(me, "__dict__", None) if me is not None else None
    if isinstance(attributes, dict):
        for k, v in list(attributes.items())[:12]:
            values[f"self.{k}"] = safe_repr(v)
    return values


class Recorder:
    def __init__(self):
        self.root = os.path.realpath(os.getcwd()) + os.sep
        self.me = os.path.realpath(__file__)
        self.steps = []
        self.frames = {}  # live frame -> (call id, depth, caller)
        self.calls = 0
        self._wanted = {}
        self.ids = {}
        self.kept = []
        self._paths = {}

    @property
    def full(self):
        return len(self.steps) >= MAX_STEPS

    def wanted(self, code):
        # Project code only: skip libraries, this tracer, and code that runs on import.
        # Module and class bodies are the only code objects without CO_OPTIMIZED (0x1).
        if not code.co_flags & 0x1:
            return False
        f = code.co_filename
        if f not in self._wanted:
            p = os.path.realpath(f)
            # isfile: pseudo-names like "<frozen importlib>" would otherwise resolve to a path under root
            self._wanted[f] = os.path.isfile(p) and p.startswith(self.root) and "site-packages" not in p and p != self.me
        return self._wanted[f]

    def path(self, code):
        f = code.co_filename
        if f not in self._paths:
            self._paths[f] = os.path.realpath(f)
        return self._paths[f]

    def enter(self, frame):
        if frame in self.frames:
            return
        self.calls += 1
        back = frame.f_back
        parent = self.frames.get(back)
        caller = {"file": self.path(back.f_code), "line": back.f_lineno} if parent else None
        self.frames[frame] = (self.calls, parent[1] + 1 if parent else 0, caller)

    def step(self, frame, event, line=None, returned=None, raised=None, yielded=False, awaiting=False):
        if self.full or frame not in self.frames:
            return
        local_vars = frame_values(frame)
        refs = frame_refs(frame, self.ids, self.kept)
        call_id, depth, caller = self.frames[frame]
        step = {
            "file": self.path(frame.f_code),
            "line": line or frame.f_lineno,
            "func": frame.f_code.co_name,
            "event": event,
            "locals": local_vars,
            "frame": call_id,
            "depth": depth,
            "def_line": frame.f_code.co_firstlineno,
            "caller": caller,
        }
        if refs:
            step["refs"] = refs
        if event == "return":
            if raised is not None:
                step["raised"] = f"{type(raised).__name__}: {raised}"[:MAX_REPR]
            elif awaiting:
                step["awaiting"] = True
            else:
                local_vars["return"] = safe_repr(returned)  # "return" can't be a variable name, so no clash
                if yielded:
                    step["yielded"] = True
            del self.frames[frame]
        self.steps.append(step)

    def leave(self, frame):
        self.frames.pop(frame, None)


def trace_with_monitoring(rec, run):
    """Python 3.12+: events only fire for project code, so libraries run at almost full speed."""
    mon = sys.monitoring
    E = mon.events
    tool = next(i for i in range(6) if mon.get_tool(i) is None)
    mon.use_tool_id(tool, "code-mentor")
    traced = set()
    LOCAL = E.LINE | E.PY_RETURN | E.PY_YIELD

    def stop_all():
        mon.set_events(tool, 0)
        for code in traced:
            mon.set_local_events(tool, code, 0)

    def on_start(code, offset):
        if not rec.wanted(code):
            return mon.DISABLE
        if rec.full:
            return mon.DISABLE
        if code not in traced:
            traced.add(code)
            mon.set_local_events(tool, code, LOCAL)
        rec.enter(sys._getframe(1))

    def on_line(code, line):
        if rec.full:
            stop_all()
            return mon.DISABLE
        rec.step(sys._getframe(1), "line", line=line)

    def on_return(code, offset, value):
        rec.step(sys._getframe(1), "return", returned=value)

    def on_unwind(code, offset, exc):
        frame = sys._getframe(1)
        if frame in rec.frames:
            rec.step(frame, "return", raised=exc)

    mon.register_callback(tool, E.PY_START, on_start)
    mon.register_callback(tool, E.PY_RESUME, on_start)  # a generator picking up again counts as a new call
    mon.register_callback(tool, E.LINE, on_line)
    mon.register_callback(tool, E.PY_RETURN, on_return)
    def on_yield(code, offset, value):
        # A coroutine "yields" when it pauses at an await; a generator yields a value
        coroutine = code.co_flags & (CO_COROUTINE | CO_ITERABLE_COROUTINE | CO_ASYNC_GENERATOR)
        rec.step(sys._getframe(1), "return", returned=value, yielded=not coroutine, awaiting=bool(coroutine))

    mon.register_callback(tool, E.PY_YIELD, on_yield)
    mon.register_callback(tool, E.PY_UNWIND, on_unwind)
    mon.set_events(tool, E.PY_START | E.PY_RESUME | E.PY_UNWIND)
    try:
        return run()
    finally:
        stop_all()
        for event in (E.PY_START, E.PY_RESUME, E.LINE, E.PY_RETURN, E.PY_YIELD, E.PY_UNWIND):
            mon.register_callback(tool, event, None)
        mon.free_tool_id(tool)


def trace_with_settrace(rec, run):
    """Older Pythons: slower, because the trace function is called for every call, library code included.
    shortcut: an exception that passes through a `finally` block is recorded as a plain return; Python 3.12+ gets it right.
    """
    pending = {}  # frame -> exception raised in it, reported if the frame exits without handling it

    def local_trace(frame, event, arg):
        if rec.full:
            return None
        if event == "line":
            pending.pop(frame, None)
            rec.step(frame, "line")
        elif event == "exception":
            pending[frame] = arg[1]
        elif event == "return":
            raised = pending.pop(frame, None)
            # settrace reports a return of None both for "return None" and for an exception leaving the frame,
            # and calls a pause (a yield, or an await in a coroutine) a "return" too: the last instruction tells them apart
            paused = frame.f_code.co_flags & (CO_GENERATOR | CO_COROUTINE | CO_ITERABLE_COROUTINE | CO_ASYNC_GENERATOR) and raised is None and not finished(frame)
            coroutine = frame.f_code.co_flags & (CO_COROUTINE | CO_ITERABLE_COROUTINE | CO_ASYNC_GENERATOR)
            rec.step(frame, "return", returned=arg, raised=raised if arg is None and not paused else None,
                     yielded=bool(paused and not coroutine), awaiting=bool(paused and coroutine))
        return local_trace

    def global_trace(frame, event, arg):
        if rec.full or not rec.wanted(frame.f_code):
            return None
        rec.enter(frame)
        return local_trace

    import threading

    sys.settrace(global_trace)
    threading.settrace(global_trace)  # project code run in worker threads
    try:
        return run()
    finally:
        sys.settrace(None)
        threading.settrace(None)


def main():
    out_path, node_id = sys.argv[1], sys.argv[2]
    rec = Recorder()
    import pytest

    args = ["-q", "-p", "no:cacheprovider", node_id]
    extra = []
    import importlib.util

    if importlib.util.find_spec("pytest_cov"):
        # Coverage installs its own tracer, which replaces ours on Pythons before 3.12; a replay doesn't need it
        extra.append("--no-cov")
    if importlib.util.find_spec("xdist"):
        # pytest-xdist (addopts "-n auto") runs tests in worker processes the recorder can't see: run here instead
        extra += ["-n", "0"]

    def run():
        code = pytest.main(args + extra)
        if extra and int(code) == 4:
            # A usage error: the plugin is installed but switched off for this project, so its option is unknown
            code = pytest.main(args)
        return code

    import signal

    # Stopped for taking too long (the editor sends SIGTERM): still save the steps recorded so far
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    use_monitoring = hasattr(sys, "monitoring") and not os.environ.get("MENTOR_SETTRACE")
    try:
        code = (trace_with_monitoring if use_monitoring else trace_with_settrace)(rec, run)
    finally:
        with open(out_path, "w") as f:
            for step in rec.steps:
                f.write(json.dumps(step) + "\n")
    if rec.full:
        print(f"mentor: trace truncated at {MAX_STEPS} steps", file=sys.stderr)
    sys.exit(code)


if __name__ == "__main__":
    main()
