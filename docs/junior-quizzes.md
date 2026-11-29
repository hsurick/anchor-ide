# Quizzes for the junior sessions

For [junior-sessions.md](junior-sessions.md). Print the questions for each project on their own page; keep the answer keys apart. No tools while answering. Score each question 0, 1 (partly) or 2 (fully). Every answer was checked by running the code on 2026-11-30.

## Orders (`editor/extensions/mentor/test-projects/orders/orders.py`)

1. What does `parse_line("pear, 1.25, 2, extra")` return?
2. What does `load_orders(["apple, 1, 1", "order 3", "kiwi, 0.5, 2"])` return? What happens to the apple line?
3. What does `retry(lambda n: None)` return?
4. In `load_orders`, which line runs after line 28 (`if not raw or raw.startswith("#"):`) when `raw` is an empty string?
5. Someone changes the last line of `biggest` to `return ranked[-1].id if ranked else None`. With the orders from the test file (`LINES`), what does it return now, and why?

### Answer key (Orders)

1. `None`. `split(",")` gives four parts, unpacking into three names raises `ValueError`, and the `except` returns `None`.
2. `{3: Order(id=3, items=[('kiwi', 0.5, 2)], status='new')}`. The apple line comes before any `order` line, so `current` is still `None` and the line is skipped.
3. `(None, 3)`: it tries three times, never gets a result, and returns how many tries it made.
4. Line 29 (`continue`), then back to the loop.
5. `1`. `sorted(..., reverse=True)` puts the biggest total first (order 2, total 5.5), so `[-1]` is the smallest (order 1, total 2.0).

## Shapes (`editor/extensions/mentor/test-projects/shapes/shapes.py`)

1. What does `Rect(2, 5).describe()` return?
2. What do `Node(5).find(7)` and `Node(1, [Node(2)]).find(2).value` return?
3. `tick = make_counter(3, step=-1)`. What do the first two calls to `tick()` return?
4. `first_negative([1, 2, 3])`: which line runs after line 69 (`while index < len(numbers):`) once `index` is 3, and what does the function return?
5. In a subclass, `describe` is written as `return f"{self.name} with area {self.area:.1f}"`, with `area` a normal method. What happens when it's called?

### Answer key (Shapes)

1. `'rect with area 10.0'`.
2. `None`, then `2`. `find` checks the node itself, then each child in turn, and returns `None` when nothing matches.
3. `2`, then `1`. `tick` keeps `count` between calls (`nonlocal`) and adds `step` each time.
4. Line 74 (`return None`, the loop's `else:`), because the loop ended without `break`. It returns `None`.
5. A `TypeError` ("unsupported format string passed to method.__format__"): `self.area` without `()` is the method itself, not a number.
