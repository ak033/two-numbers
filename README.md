# Two numbers

A playable lesson in how to think through Two Sum before writing any code.

Words fade in on a black screen and ask you to find two numbers that add up to a target: first among 5, then 10, 20 and 30. Checking every pair stops working, so you find a quicker way, say it in your own words, then write it in Python and run it.

## Run it

It is a static site with no build step. Serve the folder, because opening `index.html` directly blocks the Python runner:

    python3 -m http.server 8000

Then open http://localhost:8000.

## Files

| File | What it does |
|---|---|
| `index.html` | The page, its styles, and every scene in order (`SCENES`) |
| `worker.js` | Runs the player's code away from the page, so an endless loop can be stopped |
| `py/` | Python in the browser: [Pyodide](https://pyodide.org) 0.29.3 and its standard library |

`py/stdlib.json` is Pyodide's standard library kept as plain source, with modules this page does not need left out. `worker.js` turns it back into the zip that Pyodide expects.

Pyodide is licensed under the Mozilla Public License 2.0. Python's standard library is under the PSF License.
