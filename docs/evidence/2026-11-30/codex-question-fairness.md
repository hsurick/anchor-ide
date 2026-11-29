The picker has some useful state questions, but it overuses repeated assignments and values that are hard to interpret without extra context.

1. **Make test setup visible before asking about state.** `stock.items` after the first `add` is `{'apple': 3}` because the `stock` fixture already added 3 apples in `conftest.py`. Show that fixture setup in the replay, or avoid asking about state that depends on hidden setup.

2. **Prefer questions about a meaningful decision or state change.** In `load_orders`, the `continue` for the comment, the `elif current is not None` path, and appending an item show useful control flow. Repeatedly asking for `next line -> 12` on `Stock.add`’s positive-quantity check adds little.

3. **Avoid asking the same kind of question repeatedly at one source line.** The factorial questions revisit the recursive return line several times, and stock tests repeat the same `add` questions. Choose a representative moment, or ask about a different concept on a later visit—such as the recursive call’s argument or the accumulated result.

4. **Label control-flow questions as “next executed line.”** For `parse_line("nope")`, execution jumps from the unpacking line to the `except` handler; for `retry`, a failed attempt loops back. “Next line” can sound like the next numbered source line, especially on exceptions and loop boundaries.

5. **Use exact float values only when floating-point behavior is the lesson.** `0.30000000000000004` is a valid result for three `0.1` pens, but the prompt gives no cue that binary floating-point precision is under examination. This is a good question if paired with “why does the `0.3` assertion fail?” Otherwise, avoid making exact `repr` output the surprise.

6. **Avoid questions about incidental internals unless the test exercises them meaningfully.** The `lambda` return of `2.0` inside `sorted` is difficult to locate from the displayed assignment line. Prefer asking which order is biggest, or what `ranked` contains after sorting.

7. **Include more varied behavior the tests actually cover.** The sample has little about generator yields (`low_stock`), exception handling (`parse_line` returning `None`), or the false coupon branch for bread. These would test iteration and branch understanding better than another assignment snapshot.

8. **Filter trivial, code-copied answers.** The `slugify` output and `fetch_price`’s `0.75` mostly follow directly from a join or a dictionary lookup. Keep those only when the question targets the transformation or lookup reasoning, rather than simply reproducing an obvious result.