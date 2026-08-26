"""
Tribal Wars precision auto-clicker using Chrome DevTools Protocol.

Setup:
  1. Quit Chrome completely (Cmd+Q).
  2. Relaunch with debugging enabled:
       "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --remote-debugging-port=9222 --user-data-dir="$HOME/chrome-debug-profile" --no-first-run --no-default-browser-check "--remote-allow-origins=*"
  3. Log in to Tribal Wars and open the command-confirm page.
  4. pip3 install websocket-client
  5. python3 autoclicker.py [arrival HH:MM:SS.mmm] [travel HH:MM:SS]

Timing model:
  The in-game clock (Timing.getCurrentServerTime) anchors the server's page
  timestamp at connectEnd, but the server actually stamps it mid-render — so the
  game clock runs AHEAD of the true server clock by an amount that changes with
  every page load (measured: 30-70ms). At startup we probe the server with a few
  page fetches; each brackets the true offset between hard bounds (the stamp was
  generated after the request arrived and before the response left), and the
  intersection pins the game clock's error. That correction is constant until the
  page navigates, so near-fire re-syncs only need the fast Timing sampling.

  The click is dispatched via CDP straight at the confirm button (auto-targeted,
  ~1ms — no mouse positioning needed), with a Quartz OS click at the cursor as
  fallback. Fire time anticipates one-way network latency (from the game's own
  latency samples) plus TRIM_MS for server-side processing.
"""

import gc
import json
import random
import statistics
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta
from email.utils import parsedate_to_datetime
from pathlib import Path
from websocket import create_connection

try:  # fallback OS click when no button is found on the page
    from Quartz import (
        CGEventCreate, CGEventCreateMouseEvent, CGEventGetLocation, CGEventPost,
        kCGEventLeftMouseDown, kCGEventLeftMouseUp, kCGHIDEventTap, kCGMouseButtonLeft,
    )
    HAVE_QUARTZ = True
except ImportError:
    HAVE_QUARTZ = False

DEBUG_PORT = 9222
TARGET_URL_SUBSTR = "tribalwars.nl"

# ms subtracted from fire time for server-side handling of the command POST
# before it timestamps the command, plus any fixed calibration bias. Default for
# the first run only: after every shot the real landing is read back from the
# command info page and a tuned value is persisted to STATE_FILE.
TRIM_MS = 0
STATE_FILE = Path.home() / ".tw_autoclicker.json"

SYNC_READINGS = 20        # Timing-clock samples per sync (lowest-RTT quartile median)
PROBE_COUNT = 8           # server probes for the game-clock correction
PROBE_SCREEN = "memo"     # cheap-to-render page = tight probe bracket
INPUT_DISPATCH_MS = 1.5   # measured CDP mousePressed processing time

# Cheap unauthenticated endpoint on the game backend (no CDN/marketing-server
# Date headers) used for the browser-independent Date-rollover cross-check.
DIRECT_CHECK_PATH = "/interface.php?func=get_config"


# ---------- CDP wrapper -------------------------------------------------------

class CDP:
    def __init__(self, ws_url):
        self.ws = create_connection(ws_url, timeout=10)
        self.msg_id = 0

    def call(self, method, params=None):
        self.msg_id += 1
        msg = {"id": self.msg_id, "method": method}
        if params:
            msg["params"] = params
        self.ws.send(json.dumps(msg))
        while True:
            resp = json.loads(self.ws.recv())
            if resp.get("id") == self.msg_id:
                if "error" in resp:
                    raise RuntimeError(f"CDP error on {method}: {resp['error']}")
                return resp.get("result", {})

    def eval(self, expr, await_promise=False):
        r = self.call("Runtime.evaluate", {
            "expression": expr, "returnByValue": True, "awaitPromise": await_promise,
        })
        if r["result"].get("subtype") == "error":
            raise RuntimeError(f"JS error: {r['result'].get('description')}")
        return r["result"].get("value")


def find_tab():
    with urllib.request.urlopen(f"http://localhost:{DEBUG_PORT}/json") as r:
        tabs = json.load(r)
    for tab in tabs:
        if tab.get("type") == "page" and TARGET_URL_SUBSTR in tab.get("url", ""):
            return tab
    raise RuntimeError(
        f"No tab matching {TARGET_URL_SUBSTR!r} on port {DEBUG_PORT}. "
        "Did you launch Chrome with --remote-debugging-port=9222 and open the game?"
    )


# ---------- Server time sync --------------------------------------------------

PROBE_JS = f"""
(async () => {{
    performance.clearResourceTimings();
    const resp = await fetch('/game.php?screen={PROBE_SCREEN}',
                             {{credentials: 'same-origin', cache: 'no-store'}});
    const html = await resp.text();
    const m = html.match(/Timing\\.init\\((\\d+(?:\\.\\d+)?)\\)/);
    const e = performance.getEntriesByType('resource')
                         .filter(x => x.name.includes('game.php')).pop();
    if (!m || !e) return null;
    const s = (Timing.latency.samples || []).slice().sort((a, b) => a - b);
    const ow = (s.length ? s[s.length >> 1] : 30) / 2;
    const stamp = Number(m[1]) * 1000;
    return {{lo: stamp - (performance.timeOrigin + e.responseStart - ow),
             hi: stamp - (performance.timeOrigin + e.requestStart + ow),
             ow: ow,
             timingPerf: Timing.getCurrentServerTime()
                         - (performance.timeOrigin + performance.now())}};
}})()
"""


class Calibration:
    """Rolling picture of how far the game clock runs ahead of the true server clock.

    Each probe fetches a game page and brackets the true server offset (in
    performance-clock coords) between [stamp at response-leave, stamp at
    request-arrive]; the intersection of recent brackets pins it down. Probes
    keep running through the countdown and age out after MAX_AGE_S, so the
    correction tracks clock drift during long waits.
    """
    MAX_AGE_S = 240

    def __init__(self):
        self.brackets = []  # (wall_time, lo, hi)
        self.one_way_ms = 15.0
        self._timing_perf = None

    def probe(self, cdp: CDP) -> bool:
        v = cdp.eval(PROBE_JS, await_promise=True)
        if not v:
            return False
        self.one_way_ms = v["ow"]
        self._timing_perf = v["timingPerf"]
        now = time.time()
        self.brackets = [b for b in self.brackets if now - b[0] < self.MAX_AGE_S]
        self.brackets.append((now, v["lo"], v["hi"]))
        if self._lo() >= self._hi():  # drifted apart — trust only the newest
            self.brackets = self.brackets[-3:]
        return True

    def _lo(self) -> float:
        return max(b[1] for b in self.brackets)

    def _hi(self) -> float:
        return min(b[2] for b in self.brackets)

    @property
    def correction_ms(self) -> float:
        """ms to ADD to Timing-based offsets. 0 until a probe has succeeded."""
        if not self.brackets or self._timing_perf is None:
            return 0.0
        return (self._lo() + self._hi()) / 2 - self._timing_perf

    @property
    def halfwidth_ms(self) -> float:
        if not self.brackets:
            return float("inf")
        return (self._hi() - self._lo()) / 2


def direct_server_offset(origin: str) -> tuple[float, float] | None:
    """Browser-independent server offset from the backend's Date header.

    The header has 1s resolution, so poll until it rolls over to the next
    second: the true server clock crossed X.000 between sending the previous
    request and receiving the current response, which brackets the offset to
    roughly ±(poll gap + RTT)/2. Returns (offset_s, uncertainty_ms) or None.
    """
    url = origin + DIRECT_CHECK_PATH
    prev_date = prev_sent = None
    for _ in range(30):
        req = urllib.request.Request(url, method="HEAD")
        sent = time.time()
        try:
            with urllib.request.urlopen(req, timeout=5) as resp:
                recv = time.time()
                server_dt = parsedate_to_datetime(resp.headers.get("Date"))
        except Exception:
            return None
        if prev_date is not None and server_dt > prev_date:
            lo = server_dt.timestamp() - recv
            hi = server_dt.timestamp() - prev_sent
            return (lo + hi) / 2, (hi - lo) / 2 * 1000
        prev_date, prev_sent = server_dt, sent
        time.sleep(0.04)
    return None


def get_server_offset(cdp: CDP, correction_ms: float = 0.0) -> float:
    """Return true_server_time - local_time (s): Timing clock, NTP-style sampled,
    plus the calibrated correction."""
    readings = []  # (offset_ms, rtt_ms)
    for _ in range(SYNC_READINGS):
        local_before = time.time() * 1000
        server_ms = cdp.eval("Timing.getCurrentServerTime()")
        local_after = time.time() * 1000
        readings.append((server_ms - (local_before + local_after) / 2,
                         local_after - local_before))
        time.sleep(0.005)
    best = sorted(readings, key=lambda r: r[1])[: max(1, len(readings) // 4)]
    offset_ms = statistics.median(o for o, _ in best) + correction_ms
    print(f"  Server offset: {offset_ms:+.1f}ms "
          f"(spread {max(o for o, _ in readings) - min(o for o, _ in readings):.1f}ms)")
    return offset_ms / 1000.0


# ---------- Page readers ------------------------------------------------------

def get_travel_time(cdp: CDP) -> str | None:
    """Read the 'Duur:' (duration) row from the command-confirm form. None if not found."""
    return cdp.eval("""
        (() => {
            const form = document.getElementById('command-data-form');
            if (!form) return null;
            const labels = ['duur', 'duration', 'runtime', 'laufzeit', 'durée', 'tempo'];
            for (const tr of form.querySelectorAll('table.vis tr')) {
                const cells = tr.querySelectorAll('td');
                if (cells.length >= 2) {
                    const label = cells[0].textContent.trim().toLowerCase().replace(/:$/, '');
                    if (labels.some(l => label.startsWith(l))) return cells[1].textContent.trim();
                }
            }
            return null;
        })()
    """)


def get_button_center(cdp: CDP) -> dict | None:
    """Find the confirm/send button, scroll it into view, return its viewport center."""
    return cdp.eval("""
        (() => {
            const sels = ['#troop_confirm_submit', '#troop_confirm_go',
                          '#command-data-form input[type=submit]',
                          '#command-data-form button[type=submit]'];
            for (const s of sels) {
                const el = document.querySelector(s);
                if (el && el.offsetParent !== null) {
                    el.scrollIntoView({block: 'center', behavior: 'instant'});
                    const r = el.getBoundingClientRect();
                    return {x: r.left + r.width / 2, y: r.top + r.height / 2,
                            label: (el.value || el.textContent || s).trim()};
                }
            }
            return null;
        })()
    """)


def prepare_cdp_click(cdp: CDP, x: float, y: float) -> list[str]:
    """Pre-serialize the press+release CDP messages so firing is just two ws sends."""
    msgs = []
    for mtype in ("mousePressed", "mouseReleased"):
        cdp.msg_id += 1
        msgs.append(json.dumps({
            "id": cdp.msg_id, "method": "Input.dispatchMouseEvent",
            "params": {"type": mtype, "x": x, "y": y, "button": "left", "clickCount": 1},
        }))
    return msgs


# ---------- Landing feedback (auto-tunes TRIM_MS from real results) -----------

def load_state() -> dict:
    try:
        return json.loads(STATE_FILE.read_text())
    except Exception:
        return {}


def save_state(state: dict) -> None:
    try:
        STATE_FILE.write_text(json.dumps(state))
    except Exception:
        pass


def list_command_ids(cdp: CDP) -> set[int]:
    """Outgoing-command ids at this tab's village rally point (survives village switches)."""
    ids = cdp.eval("""
        (async () => {
            const r = await fetch(`/game.php?village=${game_data.village.id}&screen=place`,
                                  {credentials: 'same-origin', cache: 'no-store'});
            const h = await r.text();
            return [...new Set([...h.matchAll(/screen=info_command&[^"']*?id=(\\d+)/g)].map(m => Number(m[1])))];
        })()
    """, await_promise=True)
    return set(ids or [])


def read_command_arrival(cdp: CDP, cmd_id: int) -> datetime | None:
    """Server-registered arrival (ms precision) from the command info page."""
    v = cdp.eval("""
        (async () => {
            const r = await fetch(`/game.php?village=${game_data.village.id}&screen=info_command&id=%d&type=own`,
                                  {credentials: 'same-origin', cache: 'no-store'});
            const h = (await r.text()).replace(/<[^>]+>/g, '');
            const dateMs = /(\\d{2})\\.(\\d{2})\\.(\\d{2})\\s*(\\d{1,2}):(\\d{2}):(\\d{2})[.:]\\s*(\\d{3})/;
            const m = h.match(new RegExp('Aankomst[\\\\s\\\\S]{0,40}?' + dateMs.source)) || h.match(dateMs);
            return m ? m.slice(1, 8).map(Number) : null;
        })()
    """ % cmd_id, await_promise=True)
    if not v:
        return None
    d, mo, y, h, mi, s, ms = v
    return datetime(2000 + y, mo, d, h, mi, s, ms * 1000)


def report_landing(cdp: CDP, pre_ids: set[int], requested_arrival: datetime, trim_ms: float) -> None:
    """Read back where the shot actually landed and tune TRIM_MS for the next run."""
    try:
        time.sleep(2.5)  # let the command register and the page settle
        new_ids = list_command_ids(cdp) - pre_ids
        if not new_ids:
            print("  Landing check: no new command found — was the click on a confirm button?")
            return
        arrival = read_command_arrival(cdp, max(new_ids))
        if arrival is None:
            print("  Landing check: couldn't parse the arrival time.")
            return
        err_ms = (arrival - requested_arrival).total_seconds() * 1000
        print(f"  LANDED {arrival.strftime('%H:%M:%S.%f')[:-3]} vs requested "
              f"{requested_arrival.strftime('%H:%M:%S.%f')[:-3]}: {err_ms:+.0f}ms")
        if abs(err_ms) > 500:
            print("  Landing off by >500ms — not auto-tuning (wrong command matched?).")
            return
        # Each landing pins the ideal trim exactly; median over recent shots
        # gives one-shot convergence plus robustness against a noisy landing.
        state = load_state()
        history = (state.get("history") or [])[-7:] + [round(trim_ms + err_ms, 1)]
        new_trim = min(max(statistics.median(history[-5:]), -100.0), 100.0)
        save_state({**state, "trim_ms": round(new_trim, 1), "history": history})
        print(f"  TRIM_MS auto-tuned {trim_ms:.1f} -> {new_trim:.1f} "
              f"(median of {min(len(history), 5)} landings, saved for next run)")
    except Exception as e:
        print(f"  Landing check failed: {e}")


# ---------- Input parsing -----------------------------------------------------

def parse_arrival(text: str, reference: datetime) -> datetime:
    text = text.strip()
    for fmt in ("%H:%M:%S.%f", "%H:%M:%S", "%H:%M"):
        try:
            t = datetime.strptime(text, fmt).time()
        except ValueError:
            continue
        target = reference.replace(
            hour=t.hour, minute=t.minute, second=t.second, microsecond=t.microsecond
        )
        if target <= reference:
            target += timedelta(days=1)
        return target
    raise ValueError(f"Could not parse arrival time: {text!r}. Use HH:MM:SS.mmm")


def parse_travel(text: str) -> timedelta:
    parts = text.strip().split(":")
    if len(parts) == 2:
        parts = ["0"] + parts
    if len(parts) != 3:
        raise ValueError(f"Could not parse travel time: {text!r}. Use HH:MM:SS")
    try:
        h, m, s = (int(p) for p in parts)
    except ValueError:
        raise ValueError(f"Could not parse travel time: {text!r}. Use HH:MM:SS")
    return timedelta(hours=h, minutes=m, seconds=s)


# ---------- Main --------------------------------------------------------------

def main():
    tab = find_tab()
    print(f"Connected to tab: {tab.get('title', '?')}")
    cdp = CDP(tab["webSocketDebuggerUrl"])
    if not cdp.eval("typeof Timing !== 'undefined' && !!Timing.getCurrentServerTime"):
        raise RuntimeError("Timing object not found — is this a game page?")

    cal = Calibration()
    print(f"Calibrating game clock against server ({PROBE_COUNT} probes)...")
    for _ in range(PROBE_COUNT):
        cal.probe(cdp)
        time.sleep(0.15)
    if cal.halfwidth_ms == float("inf"):
        print("  WARNING: calibration failed — using the game clock uncorrected.")
    else:
        print(f"  Game clock ahead by {-cal.correction_ms:+.1f}ms — corrected (±{cal.halfwidth_ms:.1f}ms).")
    offset = get_server_offset(cdp, cal.correction_ms)

    # Independent cross-check straight against the game backend (no browser,
    # no Timing clock). Coarser (±poll gap + RTT), so it never overrides a
    # healthy calibration — but it catches a broken one, and replaces the
    # offset entirely when calibration failed (game clock runs 30-70ms ahead).
    origin = "{0.scheme}://{0.netloc}".format(urllib.parse.urlsplit(tab["url"]))
    direct_correction_ms = None
    direct = direct_server_offset(origin)
    if direct:
        direct_off, direct_unc = direct
        delta_ms = (offset - direct_off) * 1000
        print(f"  Direct backend Date-rollover: offset {direct_off * 1000:+.1f}ms "
              f"(±{direct_unc:.0f}ms), browser sync differs {delta_ms:+.1f}ms")
        if cal.halfwidth_ms == float("inf"):
            print("  Using the direct backend offset (calibration failed).")
            # Remember how far the raw Timing sync sat from the direct offset,
            # so the near-fire re-sync can reapply it as a correction.
            direct_correction_ms = (direct_off - offset) * 1000
            offset = direct_off
        elif abs(delta_ms) > direct_unc + cal.halfwidth_ms + 25:
            print("  WARNING: browser and direct syncs disagree beyond tolerance — "
                  "keeping the browser sync, but double-check this shot's landing.")
    else:
        print("  Direct backend check unavailable (no Date rollover seen).")
    server_now = datetime.fromtimestamp(time.time() + offset)
    print(f"  Server time now: {server_now.strftime('%H:%M:%S.%f')[:-3]}")

    arrival_text = sys.argv[1] if len(sys.argv) >= 2 else input(
        "Gewenste aankomsttijd (server)? (HH:MM:SS.mmm) "
    )
    if len(sys.argv) >= 3:
        travel_text = sys.argv[2]
    else:
        travel_text = get_travel_time(cdp)
        if travel_text:
            print(f"  Auto-read travel time (Duur): {travel_text}")
        else:
            print("  Couldn't auto-read travel time — open the command-confirm page first.")
            travel_text = input("Reistijd? (HH:MM:SS) ")

    arrival_server = parse_arrival(arrival_text, server_now)
    travel = parse_travel(travel_text)
    target_server = arrival_server - travel
    if target_server <= server_now:
        target_server += timedelta(days=1)
        arrival_server += timedelta(days=1)

    button = get_button_center(cdp)
    if button:
        print(f"  Auto-targeting button {button['label']!r} at viewport "
              f"({button['x']:.0f}, {button['y']:.0f}) — no need to position the mouse.")
    elif HAVE_QUARTZ:
        print("No confirm button found — position the mouse over the button; it clicks at the cursor.")
    else:
        raise RuntimeError("No confirm button found and no Quartz fallback available.")

    trim_ms = load_state().get("trim_ms", TRIM_MS)
    print(f"  TRIM_MS: {trim_ms:.1f} ({'tuned from earlier landings' if 'trim_ms' in load_state() else 'default'})")
    pre_ids = list_command_ids(cdp)

    anticipation_ms = cal.one_way_ms + INPUT_DISPATCH_MS + trim_ms
    fire_at_ts = target_server.timestamp() - offset - anticipation_ms / 1000.0
    print(
        f"Arrival {arrival_server.strftime('%H:%M:%S.%f')[:-3]}  - travel {travel}  "
        f"= click {target_server.strftime('%H:%M:%S.%f')[:-3]} (server), "
        f"anticipating {anticipation_ms:.1f}ms (±{cal.halfwidth_ms:.0f}ms cal), "
        f"firing in {fire_at_ts - time.time():.3f}s"
    )

    # Countdown until re-sync point, with calibration probes spread randomly
    # across the wait (denser near fire) so the correction stays fresh.
    next_probe_ts = time.time() + random.uniform(10, 30)
    while True:
        remaining = fire_at_ts - time.time()
        if remaining <= 1.4:
            break
        if time.time() >= next_probe_ts and remaining > 5:
            if cal.probe(cdp):
                print(f"\r  probe: game-clock correction {cal.correction_ms:+.1f}ms "
                      f"(±{cal.halfwidth_ms:.1f}ms, {len(cal.brackets)} brackets)")
            next_probe_ts = time.time() + (
                random.uniform(8, 20) if remaining < 90 else random.uniform(25, 70)
            )
        print(f"\rT-minus {remaining:7.2f}s ", end="", flush=True)
        time.sleep(min(0.2, max(remaining - 1.4, 0.01)))
    print()

    # Final probe doubles as a connection pre-warm: guarantees the HTTPS
    # connection to the game server is hot for the command POST (no cold
    # TCP/TLS setup) and refreshes the calibration one last time. Guarded —
    # a failed probe must never cost the shot.
    try:
        cal.probe(cdp)
    except Exception:
        pass
    # Re-sync (fast Timing sampling; the freshest calibration still applies),
    # then prepare the click so only the dispatch happens at fire time. If
    # calibration never recovered, fall back to the direct-check correction.
    if cal.halfwidth_ms == float("inf") and direct_correction_ms is not None:
        correction_ms = direct_correction_ms
    else:
        correction_ms = cal.correction_ms
    offset = get_server_offset(cdp, correction_ms)
    anticipation_ms = cal.one_way_ms + INPUT_DISPATCH_MS + trim_ms
    fire_at_ts = target_server.timestamp() - offset - anticipation_ms / 1000.0
    if button:
        button = get_button_center(cdp) or button  # re-read: page may have scrolled
        click_msgs = prepare_cdp_click(cdp, button["x"], button["y"])
    else:
        pos = CGEventGetLocation(CGEventCreate(None))
        mouse_down = CGEventCreateMouseEvent(None, kCGEventLeftMouseDown, pos, kCGMouseButtonLeft)
        mouse_up = CGEventCreateMouseEvent(None, kCGEventLeftMouseUp, pos, kCGMouseButtonLeft)
    print(f"  Re-locked: clicking in {fire_at_ts - time.time():.3f}s")

    gc.disable()  # no GC pause during the final stretch
    while time.time() < fire_at_ts - 0.05:
        time.sleep(0.001)
    while time.time() < fire_at_ts:  # busy-wait for sub-ms precision
        pass

    t_fire = time.time()
    if button:
        for msg in click_msgs:
            cdp.ws.send(msg)
    else:
        CGEventPost(kCGHIDEventTap, mouse_down)
        CGEventPost(kCGHIDEventTap, mouse_up)
    t_done = time.time()
    gc.enable()

    if button:  # confirm the browser accepted both input events (post-click, timing-neutral)
        for _ in range(2):
            resp = json.loads(cdp.ws.recv())
            if resp.get("error"):
                print(f"  WARNING: click dispatch failed: {resp['error']}")

    click_server = datetime.fromtimestamp(t_fire + offset)
    print(
        f"Clicked at server {click_server.strftime('%H:%M:%S.%f')[:-3]}  "
        f"(fire err {(t_fire - fire_at_ts) * 1000:+.2f}ms, dispatch {(t_done - t_fire) * 1000:.2f}ms, "
        f"anticipation {anticipation_ms:.1f}ms)"
    )
    report_landing(cdp, pre_ids, arrival_server, trim_ms)


if __name__ == "__main__":
    main()
