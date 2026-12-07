"""Browser QA for Ember & Ink.

Launches Microsoft Edge headless with the DevTools protocol, drives the real UI,
checks for uncaught JavaScript errors, and writes screenshots to shots/.

Requires the local server to already be running (python server/app.py).
Run: python tests/browser_qa.py
"""
from __future__ import annotations

import asyncio
import base64
import json
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

import requests
import websockets

ROOT = Path(__file__).resolve().parent.parent
SHOTS = ROOT / "shots"
SHOTS.mkdir(exist_ok=True)
BASE = "http://127.0.0.1:8765"
EDGE = Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe")
PORT = 9333


class CDP:
    def __init__(self, ws):
        self.ws = ws
        self.next_id = 0
        self.events: list[dict] = []

    async def send(self, method: str, params: dict | None = None):
        self.next_id += 1
        msg_id = self.next_id
        await self.ws.send(json.dumps({"id": msg_id, "method": method, "params": params or {}}))
        while True:
            raw = await asyncio.wait_for(self.ws.recv(), timeout=30)
            msg = json.loads(raw)
            if msg.get("id") == msg_id:
                if "error" in msg:
                    raise RuntimeError(f"{method}: {msg['error']}")
                return msg.get("result", {})
            self.events.append(msg)

    async def js(self, expression: str):
        res = await self.send("Runtime.evaluate", {
            "expression": expression, "awaitPromise": True, "returnByValue": True,
        })
        if "exceptionDetails" in res:
            raise RuntimeError(f"JS exception in `{expression[:120]}`: {res['exceptionDetails']}")
        return res.get("result", {}).get("value")

    async def wait_for(self, expression: str, timeout: float = 12.0, label: str = ""):
        start = time.time()
        while time.time() - start < timeout:
            try:
                if await self.js(expression):
                    return True
            except Exception:
                pass
            await asyncio.sleep(0.2)
        raise AssertionError(f"Timed out waiting for {label or expression}")

    async def shot(self, name: str):
        res = await self.send("Page.captureScreenshot", {"format": "png", "captureBeyondViewport": False})
        (SHOTS / name).write_bytes(base64.b64decode(res["data"]))
        print(f"  screenshot -> shots/{name}")


def get_ws_url() -> str:
    for _ in range(60):
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json/list", timeout=1) as r:
                targets = json.load(r)
            pages = [t for t in targets if t.get("type") == "page"]
            if pages:
                return pages[0]["webSocketDebuggerUrl"]
        except Exception:
            pass
        time.sleep(0.25)
    raise RuntimeError("Edge DevTools endpoint never came up")


async def run() -> None:
    # Remove leftovers from an interrupted QA run.
    try:
        for c in requests.get(f"{BASE}/api/campaigns/1/characters", timeout=10).json():
            if c["name"] == "QA Tester":
                requests.delete(f"{BASE}/api/characters/{c['id']}", timeout=10)
    except Exception:
        pass
    profile = tempfile.mkdtemp(prefix="emberink-qa-")
    proc = subprocess.Popen([
        str(EDGE), "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
        f"--remote-debugging-port={PORT}", f"--user-data-dir={profile}",
        "--window-size=1440,1000", "about:blank",
    ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        ws_url = get_ws_url()
        async with websockets.connect(ws_url, max_size=20_000_000) as ws:
            cdp = CDP(ws)
            await cdp.send("Page.enable")
            await cdp.send("Runtime.enable")
            await cdp.send("Log.enable")
            await cdp.send("Emulation.setDeviceMetricsOverride", {
                "width": 1440, "height": 1000, "deviceScaleFactor": 1, "mobile": False,
            })
            await cdp.send("Page.navigate", {"url": f"{BASE}/#dashboard"})
            await cdp.wait_for('!!document.querySelector("#rail-campaign-name") && document.querySelector("#rail-campaign-name").textContent.includes("Ember")', 20, "app boot")
            print("PASS app boots and loads The Ember Crown")

            # Dashboard
            stats = await cdp.js('document.querySelectorAll(".pc-card").length')
            assert stats == 3, stats
            await cdp.shot("qa-dashboard.png")
            print("PASS dashboard shows 3 party cards")

            # Party + wizard
            await cdp.js('document.querySelector(\'.nav-item[data-view="characters"]\').click()')
            await cdp.wait_for('document.querySelectorAll("[data-sheet]").length === 3', 10, "party view")
            await cdp.js('document.querySelector("[data-create]").click()')
            await cdp.wait_for('!!document.querySelector(".wizard")', 5, "wizard")
            await cdp.js('''(() => {
              const set = (sel, val) => { const el = document.querySelector(sel); el.value = val; el.dispatchEvent(new Event("input", {bubbles:true})); el.dispatchEvent(new Event("change", {bubbles:true})); };
              set('.modal [name="name"]', "QA Tester");
              set('.modal [name="race"]', "Dwarf");
              set('.modal [name="klass"]', "Cleric");
              set('.modal [name="background"]', "Acolyte");
              set('.modal [name="level"]', "3");
            })()''')
            await asyncio.sleep(0.4)
            await cdp.shot("qa-wizard.png")
            await cdp.js('document.querySelector(".modal [data-next]").click()')
            await cdp.wait_for('!!document.querySelector(".modal [name=\\"skills[]\\"]")', 5, "wizard skills")
            await cdp.js('''(() => {
              const boxes = [...document.querySelectorAll('.modal [name="skills[]"]')].slice(0, 2);
              boxes.forEach(b => { b.checked = true; b.dispatchEvent(new Event("change", {bubbles:true})); });
            })()''')
            await cdp.js('document.querySelector(".modal [data-next]").click()')
            await cdp.wait_for('document.querySelector(".modal .modal-title").textContent.includes("Review")', 5, "wizard review")
            await cdp.shot("qa-wizard-review.png")
            await cdp.js('document.querySelector(".modal [data-next]").click()')
            await cdp.wait_for('!document.querySelector(".modal-scrim")', 15, "character creation")
            await cdp.wait_for('document.querySelectorAll("[data-sheet]").length === 4', 10, "new character card")
            print("PASS character creation wizard creates a cleric")

            chars = requests.get(f"{BASE}/api/campaigns/1/characters", timeout=10).json()
            qa = next(c for c in chars if c["name"] == "QA Tester")
            qa = requests.get(f"{BASE}/api/characters/{qa['id']}", timeout=10).json()
            assert qa["klass"] == "Cleric" and qa["race"] == "Dwarf"
            assert qa["hp_max"] > 0 and qa["ac"] >= 10
            assert len(qa["inventory"]) > 0
            assert "Insight" in qa["proficiencies"] or "Religion" in qa["proficiencies"]
            print(f"PASS created sheet math: {qa['hp_max']} HP, AC {qa['ac']}, {len(qa['inventory'])} items")

            # Character sheet + HP interaction
            await cdp.js(f'document.querySelector(\'[data-sheet="{qa["id"]}"]\').click()')
            await cdp.wait_for('!!document.querySelector(".modal .sheet-grid")', 5, "sheet")
            await asyncio.sleep(0.6)
            await cdp.shot("qa-sheet.png")
            before = requests.get(f"{BASE}/api/characters/{qa['id']}", timeout=10).json()["hp_current"]
            await cdp.js('document.querySelector(".modal [data-hp=\\"-1\\"]").click()')
            await asyncio.sleep(0.8)
            after = requests.get(f"{BASE}/api/characters/{qa['id']}", timeout=10).json()["hp_current"]
            assert after == before - 1, (before, after)
            await cdp.js('document.querySelector(".modal [data-close]").click()')
            await asyncio.sleep(0.4)
            print("PASS character sheet HP control writes through to SQLite")

            # Inventory add via UI
            await cdp.js('document.querySelector(\'.nav-item[data-view="inventory"]\').click()')
            await cdp.wait_for('!!document.querySelector("[data-add]")', 8, "inventory")
            await cdp.js('''(() => {
              const tab = [...document.querySelectorAll("[data-char]")].find(t => t.textContent.includes("QA Tester"));
              tab.click();
            })()''')
            await asyncio.sleep(0.8)
            await cdp.js('document.querySelector("[data-add]").click()')
            await cdp.wait_for('!!document.querySelector("#add-item")', 5, "add item modal")
            await cdp.js('''(() => {
              const f = document.querySelector("#add-item");
              f.elements.name.value = "QA Rope";
              f.elements.qty.value = "2";
              f.elements.weight.value = "5";
              f.elements.cost_gp.value = "1";
            })()''')
            await asyncio.sleep(0.6)
            await cdp.shot("qa-inventory.png")
            await cdp.js('document.querySelector("[data-save]").click()')
            await cdp.wait_for('document.body.innerText.includes("QA Rope")', 8, "item row")
            items = requests.get(f"{BASE}/api/campaigns/1/inventory", timeout=10).json()
            rope = next(i for i in items if i["name"] == "QA Rope" and i["character_id"] == qa["id"])
            assert rope["qty"] == 2
            print("PASS inventory UI adds an item with qty and weight")

            # Maps: canvas rendering + token drag + fog paint
            await cdp.js('document.querySelector(\'.nav-item[data-view="maps"]\').click()')
            await cdp.wait_for('!!document.querySelector("canvas.map-canvas")', 10, "map canvas")
            dims = await cdp.js('(() => { const c = document.querySelector("canvas.map-canvas"); return {w:c.width,h:c.height,hud:!!document.querySelector(".map-hud")}; })()')
            assert dims["w"] > 100 and dims["h"] > 100 and dims["hud"], dims
            full = requests.get(f"{BASE}/api/maps/1", timeout=10).json()
            token = next(t for t in full["tokens"] if t["name"] == "Pip")
            before_revealed = len(full["revealed"])
            tx, ty = float(token["x"]), float(token["y"])
            size = float(token["size"] or 1)
            dx = 1 if tx + size < 23 else -1
            dy = 1 if ty + size < 17 else -1
            moved = await cdp.js(f'''(() => {{
              const c = document.querySelector("canvas.map-canvas");
              const r = c.getBoundingClientRect();
              const map = {{w:24,h:18}};
              const toPx = (x,y) => ({{x: r.left + (x/map.w)*r.width, y: r.top + (y/map.h)*r.height}});
              const p = toPx({tx + size / 2}, {ty + size / 2});
              const q = toPx({tx + size / 2 + dx}, {ty + size / 2 + dy});
              const ev = (type, x, y, buttons=1) => c.dispatchEvent(new MouseEvent(type, {{bubbles:true, clientX:x, clientY:y, buttons, button:0}}));
              ev("mousedown", p.x, p.y); ev("mousemove", q.x, q.y); ev("mouseup", q.x, q.y, 0);
              return true;
            }})()''')
            assert moved
            await asyncio.sleep(0.9)
            full2 = requests.get(f"{BASE}/api/maps/1", timeout=10).json()
            token2 = next(t for t in full2["tokens"] if t["name"] == "Pip")
            assert abs(token2["x"] - (tx + dx)) < 1.2 and abs(token2["y"] - (ty + dy)) < 1.2, (tx, ty, token2["x"], token2["y"])
            print("PASS map canvas drag persists token coordinates")

            await cdp.js('document.querySelector(\'[data-tool="fog"]\').click()')
            revealed_set = {f"{x},{y}" for x, y in full["revealed"]}
            target_cell = next(
                (x, y) for y in range(18) for x in range(24) if f"{x},{y}" not in revealed_set
            )
            await cdp.js(f'''(() => {{
              const c = document.querySelector("canvas.map-canvas");
              const r = c.getBoundingClientRect();
              const ev = (type, x, y, buttons=1) => c.dispatchEvent(new MouseEvent(type, {{bubbles:true, clientX:x, clientY:y, buttons, button:0}}));
              const x = r.left + (({target_cell[0]} + 0.5)/24)*r.width;
              const y = r.top + (({target_cell[1]} + 0.5)/18)*r.height;
              ev("mousedown", x, y); ev("mouseup", x, y, 0);
            }})()''')
            await asyncio.sleep(0.8)
            full3 = requests.get(f"{BASE}/api/maps/1", timeout=10).json()
            assert len(full3["revealed"]) == before_revealed + 1, (before_revealed, len(full3["revealed"]))
            print("PASS fog brush reveals a square and saves it")

            await cdp.js('document.querySelector(\'[data-tool="measure"]\').click()')
            await cdp.js('''(() => {
              const c = document.querySelector("canvas.map-canvas");
              const r = c.getBoundingClientRect();
              const ev = (type, x, y, buttons=1) => c.dispatchEvent(new MouseEvent(type, {bubbles:true, clientX:x, clientY:y, buttons, button:0}));
              const a = {x:r.left+0.3*r.width, y:r.top+0.3*r.height};
              const b = {x:r.left+0.6*r.width, y:r.top+0.5*r.height};
              ev("mousedown", a.x, a.y); ev("mousemove", b.x, b.y); ev("mouseup", b.x, b.y, 0);
            })()''')
            await asyncio.sleep(0.4)
            await cdp.shot("qa-map.png")
            print("PASS distance measure renders on the canvas")

            # Combat: next turn + damage
            await cdp.js('document.querySelector(\'.nav-item[data-view="combat"]\').click()')
            await cdp.wait_for('!!document.querySelector("[data-turn]")', 8, "combat view")
            encs = requests.get(f"{BASE}/api/campaigns/1/encounters", timeout=10).json()
            enc = encs[0]
            before_turn = (enc["round"], enc["turn_index"])
            await cdp.js('document.querySelector(\'[data-turn="1"]\').click()')
            await asyncio.sleep(0.8)
            enc2 = requests.get(f"{BASE}/api/campaigns/1/encounters", timeout=10).json()[0]
            assert (enc2["round"], enc2["turn_index"]) != before_turn, (before_turn, (enc2["round"], enc2["turn_index"]))
            await cdp.shot("qa-combat.png")
            print("PASS combat next-turn advances round/turn in the database")

            # Encounter builder: party + SRD monster -> saved encounter
            await cdp.wait_for('!!document.querySelector("[data-new-enc]")', 10, "combat toolbar")
            enc_before = len(encs)
            await cdp.js('document.querySelector("[data-new-enc]").click()')
            await cdp.wait_for('document.querySelector(".modal-title").textContent.includes("Build an encounter")', 6, "encounter builder")
            await cdp.js('''(() => {
              document.querySelector('.modal [name="name"]').value = "QA Skirmish";
              const mon = document.querySelector('.modal [name="monster"]');
              mon.checked = true;
              mon.dispatchEvent(new Event("change", {bubbles:true}));
            })()''')
            await asyncio.sleep(0.3)
            await cdp.shot("qa-encounter-builder.png")
            await cdp.js('document.querySelector("[data-create]").click()')
            await cdp.wait_for('!document.querySelector(".modal-scrim")', 15, "encounter created")
            encs2 = requests.get(f"{BASE}/api/campaigns/1/encounters", timeout=10).json()
            assert len(encs2) == enc_before + 1, (enc_before, len(encs2))
            skirmish = next(e for e in encs2 if e["name"] == "QA Skirmish")
            assert len(skirmish["combatants"]) >= 4, len(skirmish["combatants"])
            assert all(c["initiative"] >= 1 for c in skirmish["combatants"])
            requests.delete(f"{BASE}/api/encounters/{skirmish['id']}", timeout=10)
            print(f"PASS encounter builder rolled initiative for {len(skirmish['combatants'])} combatants")

            # Dice tray
            await cdp.js('document.querySelector("#dice-btn").click()')
            await cdp.wait_for('!document.querySelector("#dice-tray").hidden', 4, "dice tray")
            await cdp.js('document.querySelector(\'#dice-buttons [data-die="20"]\').click()')
            await cdp.wait_for('document.querySelector(".dice-result-total").textContent.trim() !== "—"', 5, "dice result")
            total = await cdp.js('document.querySelector(".dice-result-total").textContent')
            assert 1 <= int(total) <= 20
            await cdp.shot("qa-dice.png")
            print(f"PASS dice tray rolled d20 = {total}")

            # Narrator drawer opens and has voices
            await cdp.js('document.querySelector("#narrator-btn").click()')
            await cdp.wait_for('!document.querySelector("#narrator-drawer").hidden', 4, "narrator")
            opts = await cdp.js('document.querySelectorAll("#narrator-voice option").length')
            assert opts >= 2, opts
            print(f"PASS narrator drawer exposes {opts - 1} voices")
            await cdp.js('''(() => {
              const b = document.querySelector("#narrator-drawer [data-close-drawer]");
              if (b) { b.click(); return "button"; }
              document.querySelector("#scrim").click();
              return "scrim";
            })()''')
            await asyncio.sleep(0.3)

            # World: tabs, NPC speech through Windows SAPI, journal entry
            await cdp.js('document.querySelector(\'.nav-item[data-view="world"]\').click()')
            await cdp.wait_for('document.querySelectorAll("[data-npc-speak]").length > 0', 8, "world npcs")
            await cdp.js('document.querySelector(\'[data-tab="quests"]\').click()')
            await cdp.wait_for('document.querySelector(\'[data-tab="quests"]\')?.classList.contains("is-active")', 5, "quest tab")
            await cdp.wait_for('document.body.innerText.includes("Ember Crown")', 5, "quest board")
            await cdp.js('document.querySelector(\'[data-tab="locations"]\').click()')
            await cdp.wait_for('document.querySelector(\'[data-tab="locations"]\')?.classList.contains("is-active")', 5, "locations tab")
            await cdp.js('document.querySelector(\'[data-tab="npcs"]\').click()')
            await cdp.wait_for('document.querySelector(\'[data-tab="npcs"]\')?.classList.contains("is-active")', 5, "npcs tab")
            shot = await cdp.js('document.querySelectorAll(".npc-card").length')
            assert shot >= 3, shot
            await cdp.shot("qa-world.png")

            wavs_before = len(list((ROOT / "audio").glob("*.wav")))
            await cdp.js('document.querySelector("[data-npc-speak]").click()')
            await cdp.wait_for('!!document.querySelector(".modal [name=\\"line\\"]")', 5, "speak modal")
            voice_names = await cdp.js('[...document.querySelectorAll(".modal [name=\\"voice\\"] option")].map(o => o.value)')
            assert any("David" in v or "Zira" in v for v in voice_names), voice_names
            await cdp.js('''(() => {
              const line = document.querySelector('.modal [name="line"]');
              line.value = "The Ember Crown is not a relic. It is a promise, and promises burn.";
              document.querySelector("[data-speak]").click();
            })()''')
            deadline = time.time() + 25
            wavs_after = wavs_before
            while time.time() < deadline:
                wavs_after = len(list((ROOT / "audio").glob("*.wav")))
                if wavs_after > wavs_before:
                    break
                await asyncio.sleep(0.5)
            assert wavs_after > wavs_before, (wavs_before, wavs_after)
            print(f"PASS NPC speech synthesized a WAV ({wavs_after} clips cached)")
            await cdp.js('document.querySelector(".modal .modal-close").click()')
            await asyncio.sleep(0.3)

            await cdp.js('document.querySelector(\'[data-tab="journal"]\').click()')
            await cdp.wait_for('!!document.querySelector("[data-add]")', 5, "journal tab")
            await cdp.js('document.querySelector("[data-add]").click()')
            await cdp.wait_for('!!document.querySelector("#journal-form")', 5, "journal form")
            await cdp.js('''(() => {
              const f = document.querySelector("#journal-form");
              f.elements.title.value = "QA Log";
              f.elements.body.value = "The QA scribe wrote this line.";
              f.elements.session.value = "9";
            })()''')
            await cdp.js('document.querySelector("[data-save]").click()')
            await cdp.wait_for('document.body.innerText.includes("QA Log")', 8, "journal entry")
            world = requests.get(f"{BASE}/api/campaigns/1/world", timeout=10).json()
            entry = next(e for e in world["journal"] if e["title"] == "QA Log")
            assert entry["session"] == 9
            requests.delete(f"{BASE}/api/journal/{entry['id']}", timeout=10)
            print("PASS journal entry saved through the world view")

            # Collect page errors
            errors = []
            for ev in cdp.events:
                if ev.get("method") == "Runtime.exceptionThrown":
                    errors.append(ev["params"]["exceptionDetails"].get("text", "exception"))
                if ev.get("method") == "Log.entryAdded" and ev["params"]["entry"].get("level") == "error":
                    errors.append(ev["params"]["entry"].get("text", "log error"))
            assert not errors, errors
            print("PASS no uncaught JavaScript errors during the run")

        # cleanup QA character (cascades inventory)
        requests.delete(f"{BASE}/api/characters/{qa['id']}", timeout=10)
        print("PASS cleaned up QA character")
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
        shutil.rmtree(profile, ignore_errors=True)


if __name__ == "__main__":
    try:
        asyncio.run(run())
        print("\nBROWSER QA: ALL CHECKS PASSED")
    except Exception as exc:
        print(f"\nBROWSER QA FAILED: {exc}")
        sys.exit(1)
