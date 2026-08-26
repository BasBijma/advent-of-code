# Tribal Planner

Plans coordinated Tribal Wars attacks. Launches a dedicated Chrome, attaches
over CDP, and passively scrapes your villages + troops as you browse the game.
A local web UI lets you set a target, pick which troop types to send from which
villages, and get an ordered send schedule (in server time) so every attack
lands together.

The app is **read-only** in-game — it observes the DOM and reads the game's
public config endpoints. It never sends or clicks. All sending stays manual.

## Setup

```bash
npm install
```

## Run

```bash
npm run dev          # backend (http://localhost:4173) + frontend (http://localhost:5173)
```

Then:

1. A Chrome window opens (dedicated profile under `backend/.chrome-profile`).
2. In that window, go to your Tribal Wars world and log in.
3. Open the **Troops overview** (`Overview → Combined`, screen
   `overview_villages`) — the app scrapes villages, coords and home troops
   automatically on navigation.
4. Open the web UI at **http://localhost:5173**.
5. Enter a target (`500|500` or pick an own village), tick troop types per
   village, choose a landing time (or hit *Soonest*), and **Compute**.

## Config (env vars)

| Var                    | Default                  | Purpose                          |
| ---------------------- | ------------------------ | -------------------------------- |
| `PORT`                 | `4173`                   | Backend HTTP port                |
| `CDP_PORT`             | `9222`                   | Chrome remote-debugging port     |
| `CHROME_PATH`          | `/usr/bin/chromium`      | Browser executable               |
| `CHROME_USER_DATA_DIR` | `backend/.chrome-profile`| Dedicated browser profile        |
| `DB_PATH`              | `backend/tribal-planner.db` | SQLite file                   |

## Calibration (important)

Travel time is computed in one function: `travelSeconds()` in
`shared/src/index.ts`. Before trusting the schedule, calibrate it against the
in-game rally point: enter the target coords in-game, read TW's predicted travel
time for e.g. light cav and spears, and confirm the app matches. Adjust the one
formula if needed.

## Layout

- `shared/` — types + pure travel math used by both sides
- `backend/` — CDP manager, scraper, config fetcher, planner, Express API + SSE
- `frontend/` — React UI (status bar, target, village table, schedule)
