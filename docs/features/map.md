# Familiarity map

**What the user sees:** **Mentor: Open the Familiarity Map** (also in Ask's "Show me the map", and the Guide panel's title bar). It shows the codebase's areas as boxes, with lines for which area uses which, laid out left to right in the order code flows. Each area is colored **new to you**, **seen it**, **getting there** or **know it well**. Hovering says why ("1 walkthrough here, 3 of 4 answers right, no code written here yet, last visit 2 days ago"). "You are here" marks the open file's area. Clicking an area lists its files, colored the same way. The right side shows how much of the codebase you know, a **suggested next** area with a **Start Walkthrough** button, and recent changes in color. Files you have earned a color on get a small mark in the Explorer.

**How color is earned:** from what you have shown, never from opening files.
- A walkthrough stop counts a little, and tours alone never reach green.
- An answer counts more when it is right: a prediction checked against a recording, or an AI's read of a free-text answer.
- Writing a function yourself counts most.

Knowledge cools: anything you showed counts half after 45 days. Ask uses the open file's area to decide how much to explain.

**Private:** the log is `.mentor/familiarity.jsonl` in the project, ignored by git and never written through a link. Replay predictions already saved in `.mentor/records` count too.

**How it is built:** areas come from folders (a wrapper like `src/` is looked through), and lines from imports in Python, TypeScript and JavaScript, plus `use` and `mod` in Rust. Nothing is run and no AI is used, so the map is instant and the same every time.

**How to check:** unit tests in `src/test/product.test.ts` (scoring, cooling, areas, imports, layout); the smoke test reads the map after a tour. Screenshot: `docs/evidence/2026-11-30/map.png`.

**Where the code is:** `src/familiarity.ts` (pure), `src/map.ts` (view, Explorer marks), `media/map.js`, `media/map.css`.
