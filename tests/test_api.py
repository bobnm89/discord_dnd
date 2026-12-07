"""End-to-end tests for the Ember & Ink local API.

Run:  python -m unittest discover -s tests -v
"""
from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TMP_DB = Path(tempfile.gettempdir()) / f"emberink-test-{os.getpid()}.db"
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


class EmberInkTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(server_app.app)
        cls.client.__enter__()
        campaign = cls.client.post("/api/campaigns", json={
            "name": "API Test Campaign", "setting": "Test Marches",
            "summary": "A campaign created by the test suite.",
        })
        assert campaign.status_code == 200, campaign.text
        cls.campaign_id = campaign.json()["id"]

        character = cls.client.post(f"/api/campaigns/{cls.campaign_id}/characters", json={
            "name": "Testa Vane", "race": "Human", "klass": "Fighter", "background": "Soldier",
            "level": 3, "str": 15, "dex": 13, "con": 14, "int": 10, "wis": 12, "cha": 8,
            "alignment": "Neutral Good", "apply_racial": True,
            "skill_choices": ["Athletics", "Perception"], "starting_equipment": True,
        })
        assert character.status_code == 200, character.text
        cls.character_id = character.json()["id"]

        map_res = cls.client.post(f"/api/campaigns/{cls.campaign_id}/maps", json={
            "name": "Test Vault", "width": 10, "height": 8,
        })
        assert map_res.status_code == 200, map_res.text
        cls.map_id = map_res.json()["id"]

    @classmethod
    def tearDownClass(cls):
        cls.client.__exit__(None, None, None)
        for suffix in ("", "-wal", "-shm"):
            try:
                Path(str(TMP_DB) + suffix).unlink()
            except (FileNotFoundError, PermissionError):
                pass

    def test_01_health_and_srd(self):
        res = self.client.get("/api/health")
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertTrue(data["ok"])
        self.assertGreaterEqual(data["srd"]["classes"], 12)
        self.assertGreaterEqual(data["srd"]["equipment"], 50)
        srd = self.client.get("/api/srd").json()
        self.assertEqual(len(srd["races"]), 9)
        self.assertIn("Perception", srd["skills"])
        self.assertTrue(any(m["name"] == "Goblin" for m in srd["monsters"]))

    def test_02_demo_seed_is_playable(self):
        campaigns = self.client.get("/api/campaigns").json()
        demo = next((c for c in campaigns if c["name"] == "The Ember Crown"), None)
        self.assertIsNotNone(demo)
        chars = self.client.get(f"/api/campaigns/{demo['id']}/characters").json()
        self.assertEqual(len(chars), 3)
        self.assertTrue(all(c["derived"]["passive_perception"] >= 10 for c in chars))
        maps = self.client.get(f"/api/campaigns/{demo['id']}/maps").json()
        self.assertGreaterEqual(len(maps), 1)
        full = self.client.get(f"/api/maps/{maps[0]['id']}").json()
        self.assertGreaterEqual(len(full["tokens"]), 7)
        self.assertTrue(len(full["revealed"]) > 0)

    def test_03_character_creation_math_and_equipment(self):
        ch = self.client.get(f"/api/characters/{self.character_id}").json()
        self.assertEqual(ch["str"], 16)  # 15 + human +1
        self.assertEqual(ch["level"], 3)
        self.assertEqual(ch["hp_max"], 10 + 2 + 2 * (5 + 1 + 2))
        self.assertGreater(ch["ac"], 10)
        self.assertGreaterEqual(len(ch["inventory"]), 3)
        self.assertIn("Athletics", ch["proficiencies"])
        self.assertIn("Intimidation", ch["proficiencies"])  # Soldier background
        self.assertGreaterEqual(len(ch["features"]), 2)
        self.assertIsInstance(ch["voice"], dict)
        self.assertEqual(ch["derived"]["prof"], 2)

    def test_04_character_mutations_rest_and_level(self):
        res = self.client.patch(f"/api/characters/{self.character_id}", json={"hp_current": 5})
        self.assertEqual(res.status_code, 200)
        rest = self.client.post(f"/api/characters/{self.character_id}/rest", json={"kind": "long"}).json()
        self.assertEqual(rest["character"]["hp_current"], rest["character"]["hp_max"])
        level = self.client.post(f"/api/characters/{self.character_id}/level-up", json={}).json()
        self.assertEqual(level["level"], 4)
        self.assertGreater(level["hp_gain"], 0)
        self.assertEqual(level["character"]["level"], 4)

    def test_05_inventory_crud_transfer_and_encumbrance(self):
        add = self.client.post(f"/api/characters/{self.character_id}/inventory", json={
            "name": "Potion of Healing", "qty": 3, "equipped": False,
        })
        self.assertEqual(add.status_code, 200)
        items = add.json()["inventory"]
        potion = next(i for i in items if i["name"] == "Potion of Healing")
        self.assertEqual(potion["qty"], 3)
        patched = self.client.patch(f"/api/inventory/{potion['id']}", json={"equipped": 1})
        self.assertEqual(patched.status_code, 200)
        second = self.client.post(f"/api/campaigns/{self.campaign_id}/characters", json={
            "name": "Mule Keeper", "race": "Halfling", "klass": "Rogue", "background": "Criminal",
            "level": 1, "str": 10, "dex": 15, "con": 12, "int": 10, "wis": 10, "cha": 12,
            "starting_equipment": False,
        }).json()
        moved = self.client.post(f"/api/inventory/{potion['id']}/transfer", json={
            "character_id": second["id"], "qty": 1,
        })
        self.assertEqual(moved.status_code, 200)
        donor = self.client.get(f"/api/characters/{self.character_id}").json()
        self.assertEqual(next(i for i in donor["inventory"] if i["name"] == "Potion of Healing")["qty"], 2)
        self.assertIn("encumbrance", donor)
        bad = self.client.post(f"/api/characters/{self.character_id}/inventory", json={"name": ""})
        self.assertEqual(bad.status_code, 400)

    def test_06_map_tokens_fog_and_distance_data(self):
        token = self.client.post(f"/api/maps/{self.map_id}/tokens", json={
            "name": "Test Goblin", "hp": 7, "hp_max": 7, "size": 1, "x": 2, "y": 2,
            "color": "#c5695f",
        })
        self.assertEqual(token.status_code, 200)
        tid = token.json()["id"]
        moved = self.client.patch(f"/api/tokens/{tid}", json={"x": 4.5, "y": 3})
        self.assertEqual(moved.status_code, 200)
        fog = self.client.post(f"/api/maps/{self.map_id}/fog", json={
            "mode": "reveal", "cells": [[0, 0], [1, 0], [1, 1]],
        }).json()
        self.assertEqual(fog["count"], 3)
        hidden = self.client.post(f"/api/maps/{self.map_id}/fog", json={"mode": "hide", "cells": [[1, 1]]}).json()
        self.assertEqual(hidden["count"], 2)
        full = self.client.get(f"/api/maps/{self.map_id}").json()
        self.assertEqual(len(full["tokens"]), 1)
        self.assertEqual(full["tokens"][0]["x"], 4.5)
        cleared = self.client.post(f"/api/maps/{self.map_id}/fog", json={"mode": "clear"}).json()
        self.assertEqual(cleared["count"], 0)

    def test_07_encounter_lifecycle_and_hp_sync(self):
        ch = self.client.get(f"/api/characters/{self.character_id}").json()
        enc = self.client.post(f"/api/campaigns/{self.campaign_id}/encounters", json={
            "name": "Test Fight",
            "combatants": [
                {"id": "p1", "name": ch["name"], "hp": ch["hp_current"], "hp_max": ch["hp_max"],
                 "ac": ch["ac"], "kind": "pc", "character_id": ch["id"], "conditions": []},
                {"id": "m1", "name": "Goblin", "hp": 7, "hp_max": 7, "ac": 15, "kind": "monster",
                 "character_id": None, "conditions": []},
            ],
        }).json()
        self.assertEqual(len(enc["combatants"]), 2)
        self.assertTrue(all("initiative" in c for c in enc["combatants"]))
        enc_id = enc["id"]
        nxt = self.client.post(f"/api/encounters/{enc_id}/next", json={"direction": 1}).json()
        self.assertIn("current", nxt)
        hurt = self.client.post(f"/api/encounters/{enc_id}/damage", json={
            "combatant_id": "p1", "amount": 4,
        }).json()
        target = next(c for c in hurt["combatants"] if c["id"] == "p1")
        self.assertEqual(target["hp"], ch["hp_current"] - 4)
        sheet = self.client.get(f"/api/characters/{self.character_id}").json()
        self.assertEqual(sheet["hp_current"], target["hp"])
        healed = self.client.post(f"/api/encounters/{enc_id}/damage", json={
            "combatant_id": "p1", "amount": 4, "heal": True,
        }).json()
        self.assertEqual(next(c for c in healed["combatants"] if c["id"] == "p1")["hp"], ch["hp_current"])
        self.assertGreaterEqual(len(healed["log"]), 2)
        self.assertEqual(self.client.delete(f"/api/encounters/{enc_id}").status_code, 200)

    def test_08_dice_rules(self):
        r = self.client.post("/api/roll", json={"expr": "1d20+5", "campaign_id": self.campaign_id})
        self.assertEqual(r.status_code, 200)
        data = r.json()
        self.assertGreaterEqual(data["total"], 6)
        self.assertLessEqual(data["total"], 25)
        self.assertIn("crit", data)
        bad = self.client.post("/api/roll", json={"expr": "drop table"})
        self.assertEqual(bad.status_code, 400)
        keep = self.client.post("/api/roll", json={"expr": "4d6kh3"}).json()
        self.assertGreaterEqual(keep["total"], 3)
        self.assertLessEqual(keep["total"], 18)
        adv = self.client.post("/api/roll", json={"expr": "1d20", "advantage": "adv"}).json()
        self.assertIn("adv", adv["detail"])
        log = self.client.get(f"/api/rolls?campaign_id={self.campaign_id}").json()
        self.assertGreaterEqual(len(log), 1)

    def test_09_world_crud(self):
        npc = self.client.post(f"/api/campaigns/{self.campaign_id}/npcs", json={
            "name": "Test Oracle", "role": "Seer", "disposition": "wary",
            "notes": "Knows too much.", "secret": "Is the villain.",
            "voice": {"voice": "Microsoft Zira Desktop", "rate": 1, "pitch": 5, "volume": 100},
        })
        self.assertEqual(npc.status_code, 200)
        npc_id = npc.json()["id"]
        patched = self.client.patch(f"/api/npcs/{npc_id}", json={"disposition": "friendly"})
        self.assertEqual(patched.json()["disposition"], "friendly")
        quest = self.client.post(f"/api/campaigns/{self.campaign_id}/quests", json={
            "title": "Test Quest", "status": "active", "description": "Do the thing.",
        }).json()
        self.assertEqual(self.client.patch(f"/api/quests/{quest['id']}", json={"status": "completed"}).status_code, 200)
        loc = self.client.post(f"/api/campaigns/{self.campaign_id}/locations", json={
            "name": "Test Cave", "kind": "Dungeon",
        }).json()
        journal = self.client.post(f"/api/campaigns/{self.campaign_id}/journal", json={
            "title": "Test Session", "body": "It happened.", "kind": "session", "session": 1,
        }).json()
        world = self.client.get(f"/api/campaigns/{self.campaign_id}/world").json()
        self.assertTrue(any(x["id"] == npc_id for x in world["npcs"]))
        self.assertTrue(any(x["id"] == quest["id"] for x in world["quests"]))
        self.assertTrue(any(x["id"] == loc["id"] for x in world["locations"]))
        self.assertTrue(any(x["id"] == journal["id"] for x in world["journal"]))

    def test_10_export_import_round_trip(self):
        export = self.client.get(f"/api/campaigns/{self.campaign_id}/export")
        self.assertEqual(export.status_code, 200)
        payload = export.json()
        self.assertEqual(payload["format"], "emberink-campaign")
        imported = self.client.post("/api/campaigns/import", json=payload)
        self.assertEqual(imported.status_code, 200)
        new_id = imported.json()["id"]
        chars = self.client.get(f"/api/campaigns/{new_id}/characters").json()
        self.assertEqual(len(chars), 2)
        maps = self.client.get(f"/api/campaigns/{new_id}/maps").json()
        self.assertEqual(len(maps), 1)
        full = self.client.get(f"/api/maps/{maps[0]['id']}").json()
        self.assertEqual(len(full["tokens"]), 1)
        self.assertEqual(self.client.delete(f"/api/campaigns/{new_id}").status_code, 200)

    def test_11_static_shell(self):
        index = self.client.get("/")
        self.assertEqual(index.status_code, 200)
        self.assertIn("Ember &amp; Ink", index.text)
        for asset in ("/js/app.js", "/js/core.js", "/css/app.css"):
            res = self.client.get(asset)
            self.assertEqual(res.status_code, 200, asset)
        self.assertEqual(self.client.get("/data/emberink.db").status_code, 404)
        self.assertEqual(self.client.get("/server/app.py").status_code, 404)

    def test_12_speech_voices(self):
        res = self.client.get("/api/tts/voices")
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertIn("voices", data)
        self.assertGreaterEqual(len(data["voices"]), 1)
        names = [v["name"] for v in data["voices"]]
        self.assertTrue(any("David" in n or "Zira" in n for n in names), names)


if __name__ == "__main__":
    unittest.main(verbosity=2)
