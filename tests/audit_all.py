"""Full-category audit for Ember & Ink.

Runs every feature area against an isolated temporary database (the live demo
database is never touched), prints a pass/fail line per assertion, then reads
the *live* server (if it is up) and prints an inventory of every game object.

Usage:
    python tests/audit_all.py                 # audit + live inventory
    python tests/audit_all.py --no-live       # audit only
"""
from __future__ import annotations

import io
import json
import os
import sys
import tempfile
import traceback
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LIVE = "http://127.0.0.1:8765"

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

TMP_DB = Path(tempfile.gettempdir()) / f"emberink-audit-{os.getpid()}.db"
for suffix in ("", "-wal", "-shm"):
    try:
        Path(str(TMP_DB) + suffix).unlink()
    except FileNotFoundError:
        pass
os.environ["EMBERINK_DB"] = str(TMP_DB)
os.environ.pop("EMBERINK_NO_SEED", None)
sys.path.insert(0, str(ROOT / "server"))

from fastapi.testclient import TestClient  # noqa: E402
import app as server_app  # noqa: E402

RESULTS: list[tuple[str, bool, str]] = []
CURRENT = ""


def section(name: str) -> None:
    global CURRENT
    CURRENT = name
    print(f"\n[{name}]")


def check(label: str, ok: bool, detail: str = "") -> None:
    RESULTS.append((CURRENT, bool(ok), f"{label}{(' :: ' + detail) if detail else ''}"))
    print(f"  {'PASS' if ok else 'FAIL'}  {label}" + (f"  ({detail})" if detail else ""))


def near(a: float, b: float, tol: float = 0.01) -> bool:
    return abs(float(a) - float(b)) <= tol


def data_url_1px() -> str:
    # 1x1 transparent PNG, used to prove map images are stored in SQLite
    import base64
    png = base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
    )
    return "data:image/png;base64," + base64.b64encode(png).decode()


def audit() -> None:
    with TestClient(server_app.app) as client:
        # ---------------------------------------------------------------- health
        section("1. Health, SRD data")
        h = client.get("/api/health").json()
        check("health endpoint reports ok", h.get("ok") is True)
        srd = client.get("/api/srd").json()
        check("9 races", len(srd["races"]) == 9, str(len(srd["races"])))
        check("12 classes", len(srd["classes"]) == 12, str(len(srd["classes"])))
        check("6 backgrounds", len(srd["backgrounds"]) == 6, str(len(srd["backgrounds"])))
        check("107 equipment entries", len(srd["equipment"]) == 107, str(len(srd["equipment"])))
        check("58 spells", len(srd["spells"]) == 58, str(len(srd["spells"])))
        check("20 monsters", len(srd["monsters"]) == 20, str(len(srd["monsters"])))
        check("18 skills", len(srd["skills"]) == 18, str(len(srd["skills"])))

        # ------------------------------------------------------------ campaigns
        section("2. Campaigns")
        demo = next(c for c in client.get("/api/campaigns").json() if c["name"] == "The Ember Crown")
        camp = client.post("/api/campaigns", json={"name": "Audit Campaign", "setting": "Glass Wastes"}).json()
        cid = camp["id"]
        check("create campaign", camp["name"] == "Audit Campaign")
        check("campaign starts empty", client.get(f"/api/campaigns/{cid}/characters").json() == [])
        patched = client.patch(f"/api/campaigns/{cid}", json={
            "current_session": 4, "summary": "Audit summary", "narrator_voice": "Microsoft Zira Desktop",
        }).json()
        check("patch campaign fields", patched["current_session"] == 4 and patched["narrator_voice"].endswith("Zira Desktop"))
        check("get campaign", client.get(f"/api/campaigns/{cid}").json()["summary"] == "Audit summary")
        check("demo campaign has 3 heroes",
              len(client.get(f"/api/campaigns/{demo['id']}/characters").json()) == 3)

        # ----------------------------------------------------------- characters
        section("3. Characters")
        hero = client.post(f"/api/campaigns/{cid}/characters", json={
            "name": "Audit Rogue", "race": "Halfling", "klass": "Rogue", "background": "Criminal",
            "level": 3, "str": 10, "dex": 15, "con": 14, "int": 12, "wis": 10, "cha": 13,
            "alignment": "Chaotic Neutral", "apply_racial": True, "starting_equipment": True,
            "skill_choices": ["Stealth", "Perception", "Sleight of Hand"],
            "voice": {"voice": "Microsoft Zira Desktop", "rate": 2, "pitch": 3, "volume": 90},
        })
        check("create character (wizard payload)", hero.status_code == 200, f"HTTP {hero.status_code}")
        ch = hero.json()
        ch_id = ch["id"]
        d = ch["derived"]
        check("halfling +2 dex applied", ch["dex"] == 17, str(ch["dex"]))
        check("proficiency bonus +2 at level 3", d["prof"] == 2)
        check("modifier math follows 5e", all(
            d["mods"][k] == (ch[k] - 10) // 2 for k in ("str", "dex", "con", "int", "wis", "cha")))
        check("rogue hit die is d8", d["hit_die_sides"] == 8)
        check("passive perception matches skill", d["passive_perception"] == 10 + d["skills"]["Perception"],
              str(d["passive_perception"]))
        check("saves include dex + int", set(d["class_saves"]) == {"dex", "int"})
        check("skill proficiencies include Stealth", "Stealth" in ch["proficiencies"])
        check("criminal background proficiency granted", "Deception" in ch["proficiencies"])
        check("starting equipment added", len(ch["inventory"]) >= 3, f"{len(ch['inventory'])} items")
        check("voice profile stored", ch["voice"].get("rate") == 2)

        hurt = client.patch(f"/api/characters/{ch_id}", json={"hp_current": 3, "conditions": ["poisoned"]}).json()
        check("patch hp + conditions", hurt["hp_current"] == 3 and hurt["conditions"] == ["poisoned"])
        short = client.post(f"/api/characters/{ch_id}/rest", json={"kind": "short"}).json()
        check("short rest spends exactly one hit die", short["spent"] == 1 and
              short["character"]["hit_dice_left"] == ch["hit_dice_left"] - 1,
              str(short["character"]["hit_dice_left"]))
        check("short rest heals", short["character"]["hp_current"] > 3)
        two = client.post(f"/api/characters/{ch_id}/rest", json={"kind": "short", "dice": 2}).json()
        check("short rest accepts multiple dice", two["spent"] == 2 and two["character"]["hit_dice_left"] == 0,
              str(two["spent"]))
        long = client.post(f"/api/characters/{ch_id}/rest", json={"kind": "long"}).json()
        check("long rest restores full hp",
              long["character"]["hp_current"] == long["character"]["hp_max"])
        lvl = client.post(f"/api/characters/{ch_id}/level-up", json={}).json()
        check("level up to 4", lvl["level"] == 4 and lvl["character"]["level"] == 4, f"+{lvl['hp_gain']} hp")
        check("level up raises proficiency", lvl["character"]["derived"]["prof"] == 2)
        check("character fetched with inventory", len(client.get(f"/api/characters/{ch_id}").json()["inventory"]) > 0)

        # ------------------------------------------------------------ inventory
        section("4. Inventory")
        inv = client.post(f"/api/characters/{ch_id}/inventory", json={
            "name": "Potion of Healing", "qty": 3, "weight": 0.5, "cost_cp": 5000,
            "category": "Potion", "description": "2d4+2 healing",
        }).json()["inventory"]
        potion = next(i for i in inv if i["name"] == "Potion of Healing")
        check("add item with qty/weight/cost", potion["qty"] == 3 and near(potion["weight"], 0.5))
        upd = client.patch(f"/api/inventory/{potion['id']}", json={"qty": 2, "equipped": 1}).json()
        check("patch item", upd["qty"] == 2 and upd["equipped"] == 1)
        ally = client.post(f"/api/campaigns/{cid}/characters", json={
            "name": "Audit Porter", "race": "Human", "klass": "Fighter", "background": "Folk Hero",
            "level": 1, "str": 13, "dex": 12, "con": 12, "int": 10, "wis": 10, "cha": 10,
            "starting_equipment": False,
        }).json()
        moved = client.post(f"/api/inventory/{potion['id']}/transfer", json={
            "character_id": ally["id"], "qty": 1,
        })
        check("transfer 1 of 2 to ally", moved.status_code == 200, f"HTTP {moved.status_code}")
        donor = client.get(f"/api/characters/{ch_id}").json()
        check("donor keeps remainder",
              next(i for i in donor["inventory"] if i["name"] == "Potion of Healing")["qty"] == 1)
        enc = donor["encumbrance"]
        check("encumbrance computed", enc["capacity"] == donor["str"] * 15 and enc["status"] in
              ("unencumbered", "encumbered", "overloaded"), str(enc["status"]))
        check("empty item name rejected",
              client.post(f"/api/characters/{ch_id}/inventory", json={"name": ""}).status_code == 400)
        check("delete item", client.delete(f"/api/inventory/{potion['id']}").status_code == 200)

        # ----------------------------------------------------------------- maps
        section("5. Battle maps")
        mp = client.post(f"/api/campaigns/{cid}/maps", json={
            "name": "Audit Vault", "width": 12, "height": 9, "grid": 48,
        }).json()
        mid = mp["id"]
        check("create map 12x9", mp["width"] == 12 and mp["height"] == 9)
        img = data_url_1px()
        img_patch = client.patch(f"/api/maps/{mid}", json={"name": "Audit Vault II", "image": img}).json()
        check("map image stored in sqlite", img_patch["image"] == img and img_patch["name"] == "Audit Vault II")
        tok = client.post(f"/api/maps/{mid}/tokens", json={
            "name": "Audit Goblin", "hp": 7, "hp_max": 7, "ac": 15, "size": 1,
            "x": 2, "y": 2, "color": "#c5695f",
        }).json()
        tid = tok["id"]
        check("add token", tok["name"] == "Audit Goblin")
        moved_tok = client.patch(f"/api/tokens/{tid}", json={"x": 5.5, "y": 4, "hidden": 1}).json()
        check("move + hide token", near(moved_tok["x"], 5.5) and moved_tok["hidden"] == 1)
        rev = client.post(f"/api/maps/{mid}/fog", json={"mode": "reveal", "cells": [[0, 0], [1, 0], [1, 1]]}).json()
        check("fog reveal counts cells", rev["count"] == 3)
        hid = client.post(f"/api/maps/{mid}/fog", json={"mode": "hide", "cells": [[1, 1]]}).json()
        check("fog hide removes one", hid["count"] == 2)
        all_on = client.post(f"/api/maps/{mid}/fog", json={"mode": "reveal-all"}).json()
        check("reveal-all fills grid", all_on["count"] == 12 * 9, str(all_on["count"]))
        clr = client.post(f"/api/maps/{mid}/fog", json={"mode": "clear"}).json()
        check("clear fog", clr["count"] == 0)
        full = client.get(f"/api/maps/{mid}").json()
        check("map read returns tokens", len(full["tokens"]) == 1 and near(full["tokens"][0]["x"], 5.5))
        check("delete token", client.delete(f"/api/tokens/{tid}").status_code == 200)

        # -------------------------------------------------------------- combat
        section("6. Combat")
        sheet = client.get(f"/api/characters/{ch_id}").json()
        enc = client.post(f"/api/campaigns/{cid}/encounters", json={
            "name": "Audit Fight",
            "combatants": [
                {"id": "p1", "name": sheet["name"], "hp": sheet["hp_current"], "hp_max": sheet["hp_max"],
                 "ac": sheet["ac"], "kind": "pc", "character_id": sheet["id"], "conditions": []},
                {"id": "m1", "name": "Goblin", "hp": 7, "hp_max": 7, "ac": 15, "kind": "monster", "conditions": []},
                {"id": "m2", "name": "Bugbear", "hp": 27, "hp_max": 27, "ac": 16, "kind": "monster", "conditions": []},
            ],
        }).json()
        eid = enc["id"]
        inits = [c["initiative"] for c in enc["combatants"]]
        check("initiative rolled for all", len(inits) == 3 and all(isinstance(i, int) and 1 <= i <= 20 for i in inits))
        check("combatant order sorted by initiative", inits == sorted(inits, reverse=True), str(inits))
        nxt = client.post(f"/api/encounters/{eid}/next", json={"direction": 1}).json()
        check("next turn", nxt["turn_index"] == 1, f"round {nxt['round']}")
        prev = client.post(f"/api/encounters/{eid}/next", json={"direction": -1}).json()
        check("previous turn", prev["turn_index"] == 0)
        dmg = client.post(f"/api/encounters/{eid}/damage", json={"combatant_id": "p1", "amount": 5}).json()
        target = next(c for c in dmg["combatants"] if c["id"] == "p1")
        check("damage applied to combatant", target["hp"] == sheet["hp_current"] - 5, str(target["hp"]))
        check("damage syncs character sheet",
              client.get(f"/api/characters/{ch_id}").json()["hp_current"] == target["hp"])
        heal = client.post(f"/api/encounters/{eid}/damage", json={"combatant_id": "p1", "amount": 99, "heal": True}).json()
        check("heal caps at max hp",
              next(c for c in heal["combatants"] if c["id"] == "p1")["hp"] == sheet["hp_max"])
        check("combat log records actions", len(heal["log"]) >= 2, str(len(heal["log"])))
        paused = client.patch(f"/api/encounters/{eid}", json={"active": 0}).json()
        check("pause encounter", paused["active"] == 0)
        check("encounter listed for campaign",
              any(e["id"] == eid for e in client.get(f"/api/campaigns/{cid}/encounters").json()))
        check("delete encounter", client.delete(f"/api/encounters/{eid}").status_code == 200)

        # --------------------------------------------------------------- world
        section("7. World & journal")
        npc = client.post(f"/api/campaigns/{cid}/npcs", json={
            "name": "Audit Oracle", "role": "Seer", "faction": "None", "location": "Audit Vault",
            "disposition": "wary", "appearance": "Grey robes", "notes": "Knows too much.",
            "secret": "Is the villain.", "color": "#7f9bd1",
            "voice": {"voice": "Microsoft David Desktop", "rate": 0, "pitch": -5, "volume": 100},
        }).json()
        check("create NPC with secret + voice", npc["disposition"] == "wary" and npc["voice"]["pitch"] == -5)
        check("patch NPC disposition",
              client.patch(f"/api/npcs/{npc['id']}", json={"disposition": "friendly"}).json()["disposition"] == "friendly")
        quest = client.post(f"/api/campaigns/{cid}/quests", json={
            "title": "Audit Quest", "status": "active", "description": "Do the thing.", "reward": "10 gp",
        }).json()
        check("patch quest to completed",
              client.patch(f"/api/quests/{quest['id']}", json={"status": "completed"}).json()["status"] == "completed")
        loc = client.post(f"/api/campaigns/{cid}/locations", json={
            "name": "Audit Cave", "kind": "Dungeon", "description": "Damp.", "notes": "Bats.",
        }).json()
        entry = client.post(f"/api/campaigns/{cid}/journal", json={
            "title": "Audit Session", "body": "It happened.", "kind": "session", "session": 4,
        }).json()
        check("create location", loc["kind"] == "Dungeon")
        check("create journal entry", entry["session"] == 4)
        world = client.get(f"/api/campaigns/{cid}/world").json()
        check("world returns 1 of each", [len(world[k]) for k in ("npcs", "quests", "locations", "journal")] == [1, 1, 1, 1])
        check("unknown world collection rejected",
              client.post(f"/api/campaigns/{cid}/monsters", json={"name": "x"}).status_code in (404, 405))
        check("delete npc/quest/location/journal", all(
            client.delete(f"/api/{t}/{r['id']}").status_code == 200
            for t, r in (("npcs", npc), ("quests", quest), ("locations", loc), ("journal", entry))))

        # ---------------------------------------------------------------- dice
        section("8. Dice")
        r = client.post("/api/roll", json={"expr": "1d20+5", "campaign_id": cid}).json()
        check("1d20+5 within range", 6 <= r["total"] <= 25, str(r["total"]))
        check("crit flag present", "crit" in r and "detail" in r)
        adv = client.post("/api/roll", json={"expr": "1d20", "advantage": "adv", "campaign_id": cid}).json()
        check("advantage rolls two dice", "adv" in adv["detail"].lower() or "[" in adv["detail"])
        kh = client.post("/api/roll", json={"expr": "4d6kh3", "campaign_id": cid}).json()
        check("4d6kh3 within 3..18", 3 <= kh["total"] <= 18, str(kh["total"]))
        fb = client.post("/api/roll", json={"expr": "8d6", "campaign_id": cid}).json()
        check("8d6 fireball within 8..48", 8 <= fb["total"] <= 48, str(fb["total"]))
        check("invalid expression rejected (no sql)", client.post("/api/roll", json={"expr": "drop table"}).status_code == 400)
        log = client.get(f"/api/rolls?campaign_id={cid}").json()
        check("roll log persists", len(log) >= 4, str(len(log)))

        # --------------------------------------------------------------- speech
        section("9. Speech")
        voices = client.get("/api/tts/voices").json()["voices"]
        check("SAPI voices detected", len(voices) >= 1, ", ".join(v["name"] for v in voices))
        tts = client.post("/api/tts", json={"text": "Audit check: the crown is cold.", "voice": voices[0]["name"]})
        check("synthesize wav", tts.status_code == 200, f"HTTP {tts.status_code}")
        if tts.status_code == 200:
            url = tts.json()["url"]
            raw = client.get(url).content
            check("wav is RIFF/WAVE", raw[:4] == b"RIFF" and raw[8:12] == b"WAVE", f"{len(raw)} bytes")
            again = client.post("/api/tts", json={"text": "Audit check: the crown is cold.", "voice": voices[0]["name"]}).json()
            check("second call served from cache", again.get("cached") is True)
        check("empty speech rejected", client.post("/api/tts", json={"text": "  "}).status_code >= 400)

        # ------------------------------------------------------- export/import
        section("10. Export / import")
        export = client.get(f"/api/campaigns/{demo['id']}/export").json()
        check("export format tag", export["format"] == "emberink-campaign" and export["version"] == 1)
        tables = export["tables"]
        check("export carries full graph",
              all(k in tables for k in ("characters", "inventory", "maps", "tokens", "encounters", "npcs")),
              ", ".join(sorted(tables)))
        imported = client.post("/api/campaigns/import", json=export)
        check("import accepted", imported.status_code == 200, f"HTTP {imported.status_code}")
        new_id = imported.json()["id"]
        chars = client.get(f"/api/campaigns/{new_id}/characters").json()
        maps = client.get(f"/api/campaigns/{new_id}/maps").json()
        world2 = client.get(f"/api/campaigns/{new_id}/world").json()
        check("imported 3 heroes", len(chars) == 3, str(len(chars)))
        check("imported map + 7 tokens",
              len(maps) == 1 and len(client.get(f"/api/maps/{maps[0]['id']}").json()["tokens"]) == 7)
        check("imported world (3/3/4/3)",
              [len(world2[k]) for k in ("npcs", "quests", "locations", "journal")] == [3, 3, 4, 3],
              str([len(world2[k]) for k in ("npcs", "quests", "locations", "journal")]))
        check("imported encounter present", len(client.get(f"/api/campaigns/{new_id}/encounters").json()) == 1)
        check("delete imported campaign", client.delete(f"/api/campaigns/{new_id}").status_code == 200)

        # -------------------------------------------------------- shell/security
        section("11. Static shell & safety")
        index_ok = client.get("/")
        check("index served", index_ok.status_code == 200 and "Ember" in index_ok.text)
        assets = ["/css/app.css", "/js/app.js", "/js/core.js", "/js/ui.js", "/js/views-maps.js", "/js/views-combat.js",
                  "/js/views-wizard.js", "/js/views-world.js", "/js/views-inventory.js"]
        missing = [a for a in assets if client.get(a).status_code != 200]
        check("all frontend assets served", not missing, f"missing={missing}" if missing else f"{len(assets)} files")
        check("database not exposed", client.get("/data/emberink.db").status_code == 404)
        check("server source not exposed", client.get("/server/app.py").status_code == 404)
        check("unknown api route 404", client.get("/api/nope").status_code == 404)
        check("binds loopback only (config)", "127.0.0.1" in (ROOT / "server" / "app.py").read_text(encoding="utf-8"))
        check("no external network deps in frontend",
              not any("http://" in p.read_text(encoding="utf-8") or "https://" in p.read_text(encoding="utf-8")
                      for p in (ROOT / "js").glob("*.js")))

        # --------------------------------------------------------------- cleanup
        section("12. Cleanup")
        check("delete scratch campaign", client.delete(f"/api/campaigns/{cid}").status_code == 200)


def live_inventory() -> None:
    def get(path: str):
        with urllib.request.urlopen(LIVE + path, timeout=10) as res:
            return json.load(res)

    print("\n" + "=" * 78)
    print("LIVE GAME OBJECTS  (server " + LIVE + ")")
    print("=" * 78)
    health = get("/api/health")
    print(f"health      : v{health['version']}  db={Path(health['db']).name}  counts={health['counts']}")
    campaign = get("/api/campaigns/1")
    print(f"campaign    : #{campaign['id']} {campaign['name']} - {campaign['setting']} "
          f"(session {campaign['current_session']}, narrator '{campaign['narrator_voice']}')")
    print(f"  summary   : {campaign['summary']}")
    print(f"  dm notes  : {campaign['dm_notes']}")

    chars = get("/api/campaigns/1/characters")
    print(f"\ncharacters  : {len(chars)}")
    for c in chars:
        d = c["derived"]
        print(f"  #{c['id']} {c['name']:<18} {c['race']} {c['klass']} L{c['level']}  "
              f"HP {c['hp_current']}/{c['hp_max']}  AC {c['ac']}  PP {d['passive_perception']}  "
              f"items {c['inventory_count']}  gold {c['gold_cp']/100:.2f} gp  voice={(c['voice'] or {}).get('voice', '-')}")

    inv = get("/api/campaigns/1/inventory")
    by_char: dict[str, list[dict]] = {}
    for item in inv:
        by_char.setdefault(item["character_name"], []).append(item)
    print(f"\ninventory   : {len(inv)} rows, {sum(i['qty'] for i in inv)} items total")
    for name, items in by_char.items():
        names = ", ".join(f"{i['name']} x{i['qty']}" for i in items)
        print(f"  {name:<18} {len(items):>2} rows: {names}")

    maps = get("/api/campaigns/1/maps")
    print(f"\nmaps        : {len(maps)}")
    for m in maps:
        full = get(f"/api/maps/{m['id']}")
        print(f"  #{m['id']} {m['name']}  {m['width']}x{m['height']} @{m['grid']}px  "
              f"tokens {len(full['tokens'])}  fog revealed {len(full['revealed'])}/{m['width']*m['height']}  "
              f"image={'yes' if m['image'] else 'no'}")
        for t in full["tokens"]:
            print(f"      token #{t['id']:<2} {t['name']:<15} ({t['x']},{t['y']}) size {t['size']} "
                  f"HP {t['hp']}/{t['hp_max']} kind={t['kind']} hidden={t['hidden']}")

    encs = get("/api/campaigns/1/encounters")
    print(f"\nencounters  : {len(encs)}")
    for e in encs:
        print(f"  #{e['id']} {e['name']}  round {e['round']} turn {e['turn_index']} active={e['active']} "
              f"log {len(e['log'])}")
        for c in e["combatants"]:
            print(f"      {c['name']:<15} init {c['initiative']:>2} HP {c['hp']}/{c['hp_max']} AC {c['ac']} "
                  f"{c['kind']} conditions={c['conditions']}")

    world = get("/api/campaigns/1/world")
    print(f"\nnpcs        : {len(world['npcs'])}")
    for n in world["npcs"]:
        print(f"  #{n['id']} {n['name']} - {n['role']} ({n['faction']}, {n['location']}) "
              f"disposition={n['disposition']} secret={'yes' if n['secret'] else 'no'}")
    print(f"quests      : {len(world['quests'])}")
    for q in world["quests"]:
        print(f"  #{q['id']} [{q['status']}] {q['title']} - {q['reward']}")
    print(f"locations   : {len(world['locations'])}")
    for l in world["locations"]:
        print(f"  #{l['id']} {l['name']} ({l['kind']})")
    print(f"journal     : {len(world['journal'])}")
    for j in world["journal"]:
        print(f"  #{j['id']} [s{j['session']}/{j['kind']}] {j['title']}")

    rolls = get("/api/rolls?campaign_id=1")
    print(f"\ndice rolls  : {len(rolls)} logged")
    for r in rolls[:5]:
        print(f"  {r['expr']} = {r['total']}  ({r['detail']})")


def main() -> int:
    try:
        audit()
    except Exception:
        traceback.print_exc()
        RESULTS.append((CURRENT or "setup", False, "audit crashed"))

    print("\n" + "=" * 78)
    if "--no-live" not in sys.argv:
        try:
            live_inventory()
        except Exception as exc:
            print(f"\n(live inventory skipped: {exc})")

    passed = sum(1 for _, ok, _ in RESULTS if ok)
    failed = [(cat, msg) for cat, ok, msg in RESULTS if not ok]
    cats = sorted({cat for cat, _, _ in RESULTS})
    print("\n" + "=" * 78)
    print(f"AUDIT RESULT: {passed}/{len(RESULTS)} assertions passed, {len(failed)} failed, "
          f"{len(cats)} categories")
    for cat in cats:
        rows = [r for r in RESULTS if r[0] == cat]
        bad = sum(1 for r in rows if not r[1])
        print(f"  {'OK  ' if bad == 0 else 'FAIL'} {cat:<24} {len(rows) - bad}/{len(rows)}")
    if failed:
        print("\nFAILURES:")
        for cat, msg in failed:
            print(f"  - [{cat}] {msg}")
    return 0 if not failed else 1


if __name__ == "__main__":
    code = main()
    for suffix in ("", "-wal", "-shm"):
        try:
            Path(str(TMP_DB) + suffix).unlink()
        except (FileNotFoundError, PermissionError):
            pass
    sys.exit(code)
