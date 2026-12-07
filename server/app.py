"""Ember & Ink — local D&D campaign console API.

Runs entirely on this PC: FastAPI + SQLite + Windows SAPI speech.
Start with:  python server/app.py    (or run.ps1)
"""
from __future__ import annotations

import json
import random
import sys
from pathlib import Path
from typing import Any
from urllib.parse import quote

from fastapi import Body, FastAPI, HTTPException, Query
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

SERVER_DIR = Path(__file__).resolve().parent
BASE_DIR = SERVER_DIR.parent
sys.path.insert(0, str(SERVER_DIR))

import db  # noqa: E402
import rules  # noqa: E402
import srd  # noqa: E402
import tts  # noqa: E402

APP_VERSION = "1.0.0"
app = FastAPI(title="Ember & Ink", version=APP_VERSION)

JSON_COLUMNS = {
    "characters": ["proficiencies", "expertise", "features", "spells", "conditions", "voice"],
    "maps": ["revealed"],
    "tokens": ["conditions"],
    "encounters": ["combatants", "log"],
    "npcs": ["voice"],
}


# --------------------------------------------------------------------------- helpers
def now() -> str:
    return db.utcnow()


def fetch_or_404(conn, table: str, row_id: int, id_col: str = "id") -> dict:
    row = conn.execute(f"SELECT * FROM {table} WHERE {id_col}=?", (row_id,)).fetchone()
    if row is None:
        raise HTTPException(404, f"{table[:-1].title()} {row_id} not found")
    return dict(row)


def decode(table: str, row: dict | None) -> dict | None:
    if row is None:
        return None
    for col in JSON_COLUMNS.get(table, []):
        default = {} if col == "voice" else []
        db.json_field(row, col, default)
    return row


def encode_payload(data: dict, table: str) -> dict:
    out = dict(data)
    for col in JSON_COLUMNS.get(table, []):
        if col in out and not isinstance(out[col], str):
            out[col] = json.dumps(out[col])
    return out


def update_row(conn, table: str, row_id: int, data: dict, allowed: set[str]) -> dict:
    clean = {k: v for k, v in data.items() if k in allowed}
    if not clean:
        raise HTTPException(400, "No valid fields to update")
    clean = encode_payload(clean, table)
    if "updated_at" in allowed:
        clean["updated_at"] = now()
    sets = ", ".join(f"{k}=?" for k in clean)
    conn.execute(f"UPDATE {table} SET {sets} WHERE id=?", (*clean.values(), row_id))
    conn.commit()
    return decode(table, fetch_or_404(conn, table, row_id))


def find_ref(items: list[dict], name: str) -> dict | None:
    target = (name or "").strip().lower()
    for item in items:
        if item["name"].lower() == target:
            return item
    return None


def character_derived(ch: dict) -> dict:
    klass = find_ref(srd.CLASSES, ch.get("klass", ""))
    race = find_ref(srd.RACES, ch.get("race", ""))
    d = rules.derived(ch, srd.SKILLS, klass.get("saves") if klass else None)
    d["class_saves"] = klass.get("saves") if klass else []
    d["spell_ability"] = klass.get("spell_ability") if klass else None
    d["hit_die_sides"] = int(klass["hit_die"]) if klass else rules.hit_die_sides(ch.get("hit_dice", "1d8"), ch.get("klass", ""), srd.CLASSES)
    d["race_speed"] = race.get("speed", 30) if race else ch.get("speed", 30)
    d["xp_next"] = rules.xp_for_level(min(20, int(ch.get("level", 1)) + 1))
    return d


def serialize_character(conn, ch: dict, with_inventory: bool = False) -> dict:
    ch = decode("characters", ch)
    ch["derived"] = character_derived(ch)
    inv = db.rows_to_list(conn.execute(
        "SELECT * FROM inventory WHERE character_id=? ORDER BY category, name", (ch["id"],)
    ).fetchall())
    total_weight = sum(float(i["weight"] or 0) * int(i["qty"] or 1) for i in inv)
    ch["encumbrance"] = rules.encumbrance(total_weight, int(ch.get("str", 10)))
    ch["inventory_count"] = len(inv)
    if with_inventory:
        ch["inventory"] = inv
    return ch


def recalc_ac(conn, ch_id: int) -> None:
    ch = decode("characters", fetch_or_404(conn, "characters", ch_id))
    inv = db.rows_to_list(conn.execute("SELECT * FROM inventory WHERE character_id=?", (ch_id,)).fetchall())
    ac = rules.auto_ac(ch, inv, srd.EQUIPMENT)
    conn.execute("UPDATE characters SET ac=?, updated_at=? WHERE id=?", (ac, now(), ch_id))
    conn.commit()


def add_inventory_item(conn, campaign_id: int, character_id: int, name: str, qty: int = 1,
                       weight: float | None = None, cost_cp: int | None = None,
                       category: str | None = None, description: str | None = None,
                       equipped: int = 0, container: str = "") -> dict:
    meta = find_ref(srd.EQUIPMENT, name) or {}
    conn.execute(
        "INSERT INTO inventory(campaign_id, character_id, name, qty, weight, cost_cp, category,"
        " description, equipped, attuned, container, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
        (
            campaign_id, character_id, meta.get("name", name), max(1, int(qty)),
            float(weight if weight is not None else meta.get("weight", 0)),
            int(cost_cp if cost_cp is not None else meta.get("cost_cp", 0)),
            category or meta.get("category", "Gear"),
            description if description is not None else meta.get("desc", ""),
            int(bool(equipped)), 0, container or "", now(),
        ),
    )
    return meta


def starting_loadout(conn, campaign_id: int, character_id: int, klass: dict | None, background: dict | None) -> None:
    seen: set[str] = set()
    for name in (klass or {}).get("starting_equipment", []):
        if name in seen:
            continue
        seen.add(name)
        meta = add_inventory_item(conn, campaign_id, character_id, name, 1)
        if meta.get("category") in ("Armor", "Shield") or meta.get("category") == "Weapon":
            conn.execute("UPDATE inventory SET equipped=1 WHERE character_id=? AND name=?",
                         (character_id, meta.get("name", name)))
    for name in (background or {}).get("equipment", []):
        if name in seen:
            continue
        seen.add(name)
        add_inventory_item(conn, campaign_id, character_id, name, 1)
    conn.commit()


# --------------------------------------------------------------------------- meta
@app.get("/api/health")
def health():
    with db.connect() as conn:
        counts = {
            "campaigns": conn.execute("SELECT COUNT(*) FROM campaigns").fetchone()[0],
            "characters": conn.execute("SELECT COUNT(*) FROM characters").fetchone()[0],
            "maps": conn.execute("SELECT COUNT(*) FROM maps").fetchone()[0],
            "tokens": conn.execute("SELECT COUNT(*) FROM tokens").fetchone()[0],
        }
    return {
        "ok": True, "app": "Ember & Ink", "version": APP_VERSION,
        "db": str(db.DB_PATH), "counts": counts,
        "voices": tts.list_voices(), "srd": {
            "races": len(srd.RACES), "classes": len(srd.CLASSES), "backgrounds": len(srd.BACKGROUNDS),
            "equipment": len(srd.EQUIPMENT), "spells": len(srd.SPELLS), "monsters": len(srd.MONSTERS),
        },
    }


@app.get("/api/srd")
def get_srd():
    return {
        "abilities": srd.ABILITIES, "ability_names": srd.ABILITY_NAMES, "skills": srd.SKILLS,
        "races": srd.RACES, "classes": srd.CLASSES, "backgrounds": srd.BACKGROUNDS,
        "equipment": srd.EQUIPMENT, "spells": srd.SPELLS, "monsters": srd.MONSTERS,
        "conditions": srd.CONDITIONS,
        "standard_array": rules.STANDARD_ARRAY,
        "point_buy_costs": rules.POINT_BUY_COST,
        "xp_thresholds": rules.XP_THRESHOLDS,
    }


@app.get("/api/tts/voices")
def tts_voices():
    return {"voices": tts.list_voices(), "engine": "Windows SAPI (offline)"}


@app.post("/api/tts")
def synthesize_voice(payload: dict = Body(...)):
    text = str(payload.get("text", ""))
    try:
        result = tts.synthesize(
            text,
            voice=str(payload.get("voice", "")),
            rate=int(payload.get("rate", 0) or 0),
            pitch=int(payload.get("pitch", 0) or 0),
            volume=int(payload.get("volume", 100) or 100),
        )
        return result
    except Exception as exc:  # browser speechSynthesis is the fallback
        raise HTTPException(503, f"Local speech unavailable: {exc}")


@app.post("/api/roll")
def roll_dice(payload: dict = Body(...)):
    expr = str(payload.get("expr", "1d20"))
    advantage = payload.get("advantage")
    campaign_id = payload.get("campaign_id")
    try:
        result = rules.roll_expression(expr, advantage)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    if campaign_id:
        with db.connect() as conn:
            conn.execute(
                "INSERT INTO rolls(campaign_id, expr, total, detail, created_at) VALUES (?,?,?,?,?)",
                (campaign_id, result["expr"], result["total"], result["detail"], now()),
            )
            conn.commit()
    return result


@app.get("/api/rolls")
def recent_rolls(campaign_id: int | None = None, limit: int = 20):
    with db.connect() as conn:
        if campaign_id:
            rows = conn.execute("SELECT * FROM rolls WHERE campaign_id=? ORDER BY id DESC LIMIT ?",
                                (campaign_id, min(limit, 100))).fetchall()
        else:
            rows = conn.execute("SELECT * FROM rolls ORDER BY id DESC LIMIT ?", (min(limit, 100),)).fetchall()
    return db.rows_to_list(rows)


# --------------------------------------------------------------------------- campaigns
@app.get("/api/campaigns")
def list_campaigns():
    with db.connect() as conn:
        rows = conn.execute(
            "SELECT c.*, (SELECT COUNT(*) FROM characters WHERE campaign_id=c.id AND is_npc=0) AS party_size,"
            " (SELECT COUNT(*) FROM quests WHERE campaign_id=c.id AND status='active') AS active_quests"
            " FROM campaigns c ORDER BY c.updated_at DESC"
        ).fetchall()
    return db.rows_to_list(rows)


@app.post("/api/campaigns")
def create_campaign(payload: dict = Body(...)):
    name = str(payload.get("name", "")).strip()
    if not name:
        raise HTTPException(400, "Campaign name is required")
    with db.connect() as conn:
        cur = conn.execute(
            "INSERT INTO campaigns(name, setting, summary, dm_notes, narrator_voice, current_session, created_at, updated_at)"
            " VALUES (?,?,?,?,?,?,?,?)",
            (name, payload.get("setting", ""), payload.get("summary", ""), payload.get("dm_notes", ""),
             payload.get("narrator_voice", ""), int(payload.get("current_session", 1) or 1), now(), now()),
        )
        conn.commit()
        return decode("campaigns", fetch_or_404(conn, "campaigns", cur.lastrowid))


@app.get("/api/campaigns/{campaign_id}")
def get_campaign(campaign_id: int):
    with db.connect() as conn:
        camp = decode("campaigns", fetch_or_404(conn, "campaigns", campaign_id))
        camp["counts"] = {
            "characters": conn.execute("SELECT COUNT(*) FROM characters WHERE campaign_id=? AND is_npc=0", (campaign_id,)).fetchone()[0],
            "npcs": conn.execute("SELECT COUNT(*) FROM npcs WHERE campaign_id=?", (campaign_id,)).fetchone()[0],
            "maps": conn.execute("SELECT COUNT(*) FROM maps WHERE campaign_id=?", (campaign_id,)).fetchone()[0],
            "quests": conn.execute("SELECT COUNT(*) FROM quests WHERE campaign_id=?", (campaign_id,)).fetchone()[0],
        }
        return camp


@app.patch("/api/campaigns/{campaign_id}")
def patch_campaign(campaign_id: int, payload: dict = Body(...)):
    with db.connect() as conn:
        fetch_or_404(conn, "campaigns", campaign_id)
        allowed = {"name", "setting", "summary", "dm_notes", "narrator_voice", "current_session", "updated_at"}
        return update_row(conn, "campaigns", campaign_id, payload, allowed)


@app.delete("/api/campaigns/{campaign_id}")
def delete_campaign(campaign_id: int):
    with db.connect() as conn:
        fetch_or_404(conn, "campaigns", campaign_id)
        conn.execute("DELETE FROM campaigns WHERE id=?", (campaign_id,))
        conn.commit()
    return {"deleted": campaign_id}


@app.get("/api/campaigns/{campaign_id}/export")
def export_campaign(campaign_id: int):
    tables = ["characters", "inventory", "maps", "tokens", "encounters", "npcs", "quests", "locations", "journal"]
    with db.connect() as conn:
        camp = decode("campaigns", fetch_or_404(conn, "campaigns", campaign_id))
        data: dict[str, Any] = {"format": "emberink-campaign", "version": 1, "campaign": camp, "tables": {}}
        for table in tables:
            if table == "tokens":
                rows = conn.execute(
                    "SELECT t.* FROM tokens t JOIN maps m ON m.id=t.map_id WHERE m.campaign_id=?", (campaign_id,)
                ).fetchall()
            else:
                rows = conn.execute(f"SELECT * FROM {table} WHERE campaign_id=?", (campaign_id,)).fetchall()
            data["tables"][table] = [decode(table, dict(r)) for r in rows]
    return JSONResponse(data, headers={"Content-Disposition": f'attachment; filename="{quote(camp["name"])}.json"'})


@app.post("/api/campaigns/import")
def import_campaign(payload: dict = Body(...)):
    if payload.get("format") != "emberink-campaign":
        raise HTTPException(400, "Not an Ember & Ink campaign file")
    camp = payload.get("campaign") or {}
    tables = payload.get("tables") or {}
    now_s = now()
    with db.connect() as conn:
        cur = conn.execute(
            "INSERT INTO campaigns(name, setting, summary, dm_notes, narrator_voice, current_session, created_at, updated_at)"
            " VALUES (?,?,?,?,?,?,?,?)",
            (camp.get("name", "Imported campaign") + " (import)", camp.get("setting", ""), camp.get("summary", ""),
             camp.get("dm_notes", ""), camp.get("narrator_voice", ""), int(camp.get("current_session", 1) or 1), now_s, now_s),
        )
        new_campaign = cur.lastrowid

        def insert_copy(table: str, row: dict, remap: dict) -> int:
            row = dict(row)
            row.pop("id", None)
            if table != "tokens":
                row["campaign_id"] = new_campaign
            for key, mapping in remap.items():
                if key in row and row[key] in mapping:
                    row[key] = mapping[row[key]]
            row = encode_payload(row, table)
            cols = ", ".join(row)
            marks = ", ".join("?" for _ in row)
            return conn.execute(f"INSERT INTO {table}({cols}) VALUES ({marks})", tuple(row.values())).lastrowid

        char_map: dict[int, int] = {}
        for row in tables.get("characters", []):
            char_map[row["id"]] = insert_copy("characters", row, {})
        map_map: dict[int, int] = {}
        for row in tables.get("maps", []):
            map_map[row["id"]] = insert_copy("maps", row, {})
        for row in tables.get("inventory", []):
            insert_copy("inventory", row, {"character_id": char_map})
        for row in tables.get("tokens", []):
            insert_copy("tokens", row, {"map_id": map_map, "character_id": char_map})
        for table in ("npcs", "quests", "locations", "journal"):
            for row in tables.get(table, []):
                insert_copy(table, row, {})
        for row in tables.get("encounters", []):
            row = dict(row)
            combatants = row.get("combatants")
            if isinstance(combatants, str):
                try:
                    combatants = json.loads(combatants)
                except ValueError:
                    combatants = []
            for c in combatants or []:
                if c.get("character_id") in char_map:
                    c["character_id"] = char_map[c["character_id"]]
            row["combatants"] = combatants
            insert_copy("encounters", row, {})
        conn.commit()
        return decode("campaigns", fetch_or_404(conn, "campaigns", new_campaign))


# --------------------------------------------------------------------------- characters
@app.get("/api/campaigns/{campaign_id}/characters")
def list_characters(campaign_id: int, include_npc: bool = False):
    with db.connect() as conn:
        sql = "SELECT * FROM characters WHERE campaign_id=?"
        if not include_npc:
            sql += " AND is_npc=0"
        rows = conn.execute(sql + " ORDER BY name", (campaign_id,)).fetchall()
        return [serialize_character(conn, dict(r)) for r in rows]


@app.get("/api/characters/{character_id}")
def get_character(character_id: int):
    with db.connect() as conn:
        ch = fetch_or_404(conn, "characters", character_id)
        return serialize_character(conn, ch, with_inventory=True)


def apply_creation_defaults(data: dict) -> dict:
    race = find_ref(srd.RACES, data.get("race", "")) or {}
    subrace = next((s for s in race.get("subraces", []) if s["name"] == data.get("subrace")), None)
    klass = find_ref(srd.CLASSES, data.get("klass", ""))
    background = find_ref(srd.BACKGROUNDS, data.get("background", ""))
    level = max(1, min(20, int(data.get("level", 1) or 1)))

    if data.get("apply_racial", True):
        for ability, bonus in (race.get("ability_bonuses") or {}).items():
            if ability in srd.ABILITIES:
                data[ability] = int(data.get(ability, 10)) + int(bonus)
        if subrace:
            for ability, bonus in (subrace.get("ability_bonuses") or {}).items():
                if ability in srd.ABILITIES:
                    data[ability] = int(data.get(ability, 10)) + int(bonus)
    for ability in srd.ABILITIES:
        data[ability] = max(1, min(30, int(data.get(ability, 10) or 10)))

    con_mod = rules.ability_mod(data["con"])
    sides = int(klass["hit_die"]) if klass else 8
    if not data.get("hp_max"):
        data["hp_max"] = max(1, sides + con_mod + (level - 1) * (sides // 2 + 1 + con_mod))
    data["hp_max"] = max(1, int(data["hp_max"]))
    if not data.get("hp_current"):
        data["hp_current"] = data["hp_max"]
    data["level"] = level
    data["hit_dice"] = f"{level}d{sides}"
    data.setdefault("hit_dice_left", level)
    data["speed"] = int(data.get("speed") or race.get("speed") or 30)
    if not data.get("ac"):
        data["ac"] = 10 + rules.ability_mod(data["dex"])
    if not data.get("proficiencies"):
        prof = list((background or {}).get("skills", []))
        for choice in (data.get("skill_choices") or [])[: int((klass or {}).get("num_skills", 2))]:
            if choice not in prof:
                prof.append(choice)
        data["proficiencies"] = prof
    if not data.get("features"):
        data["features"] = rules.class_features_at((klass or {}).get("name", ""), level, srd.CLASSES)
    data.setdefault("color", "#b08d4f")
    data.setdefault("alignment", "")
    data.setdefault("notes", "")
    data.setdefault("appearance", "")
    data.setdefault("gold_cp", int((klass or {}).get("starting_gold_cp", 0)) + int((background or {}).get("gold_cp", 0)))
    data.setdefault("voice", {"voice": "", "rate": 0, "pitch": 0, "volume": 100})
    data.setdefault("is_npc", 0)
    return data


@app.post("/api/campaigns/{campaign_id}/characters")
def create_character(campaign_id: int, payload: dict = Body(...)):
    if not str(payload.get("name", "")).strip():
        raise HTTPException(400, "Character name is required")
    if not payload.get("race"):
        raise HTTPException(400, "Race is required")
    if not payload.get("klass"):
        raise HTTPException(400, "Class is required")
    with db.connect() as conn:
        fetch_or_404(conn, "campaigns", campaign_id)
        data = apply_creation_defaults(dict(payload))
        columns = [
            "campaign_id", "name", "is_npc", "race", "subrace", "klass", "subclass", "background", "alignment",
            "level", "xp", "str", "dex", "con", "int", "wis", "cha", "hp_current", "hp_max", "temp_hp",
            "ac", "speed", "hit_dice", "hit_dice_left", "proficiencies", "expertise", "features", "spells",
            "conditions", "notes", "appearance", "color", "voice", "gold_cp",
        ]
        row = {k: data.get(k, 0 if k in ("xp", "temp_hp") else "") for k in columns}
        row["campaign_id"] = campaign_id
        row["name"] = str(data["name"]).strip()
        row["created_at"] = now()
        row["updated_at"] = now()
        row = encode_payload(row, "characters")
        cols = ", ".join(row)
        marks = ", ".join("?" for _ in row)
        cur = conn.execute(f"INSERT INTO characters({cols}) VALUES ({marks})", tuple(row.values()))
        ch_id = cur.lastrowid
        if payload.get("starting_equipment", True):
            klass = find_ref(srd.CLASSES, data.get("klass", ""))
            background = find_ref(srd.BACKGROUNDS, data.get("background", ""))
            starting_loadout(conn, campaign_id, ch_id, klass, background)
        conn.commit()
        recalc_ac(conn, ch_id)
        return serialize_character(conn, fetch_or_404(conn, "characters", ch_id), with_inventory=True)


@app.patch("/api/characters/{character_id}")
def patch_character(character_id: int, payload: dict = Body(...)):
    allowed = {
        "name", "is_npc", "race", "subrace", "klass", "subclass", "background", "alignment", "level", "xp",
        "str", "dex", "con", "int", "wis", "cha", "hp_current", "hp_max", "temp_hp", "ac", "speed",
        "hit_dice", "hit_dice_left", "proficiencies", "expertise", "features", "spells", "conditions",
        "notes", "appearance", "color", "voice", "gold_cp", "updated_at",
    }
    with db.connect() as conn:
        fetch_or_404(conn, "characters", character_id)
        result = update_row(conn, "characters", character_id, payload, allowed)
        if any(k in payload for k in ("dex", "str", "con", "wis", "klass")):
            recalc_ac(conn, character_id)
            result = decode("characters", fetch_or_404(conn, "characters", character_id))
        return serialize_character(conn, result, with_inventory=True)


@app.post("/api/characters/{character_id}/level-up")
def character_level_up(character_id: int):
    with db.connect() as conn:
        ch = decode("characters", fetch_or_404(conn, "characters", character_id))
        if int(ch.get("level", 1)) >= 20:
            raise HTTPException(400, "Already level 20")
        result = rules.level_up(ch, srd.CLASSES)
        payload = {
            "level": ch["level"], "xp": ch["xp"], "hp_max": ch["hp_max"], "hp_current": ch["hp_current"],
            "hit_dice": ch["hit_dice"], "hit_dice_left": ch["hit_dice_left"],
            "features": ch["features"], "updated_at": now(),
        }
        update_row(conn, "characters", character_id, payload, set(payload))
        result["character"] = serialize_character(conn, fetch_or_404(conn, "characters", character_id), True)
        return result


@app.post("/api/characters/{character_id}/rest")
def character_rest(character_id: int, payload: dict = Body(default={})):
    kind = str(payload.get("kind", "long"))
    if kind not in ("short", "long"):
        raise HTTPException(400, "kind must be short or long")
    dice = max(1, min(20, int(payload.get("dice", 1) or 1)))
    with db.connect() as conn:
        ch = decode("characters", fetch_or_404(conn, "characters", character_id))
        d = character_derived(ch)
        result = rules.rest(ch, kind, d["hit_die_sides"], dice)
        update_row(conn, "characters", character_id, {
            "hp_current": ch["hp_current"], "temp_hp": ch["temp_hp"],
            "hit_dice_left": ch["hit_dice_left"], "updated_at": now(),
        }, {"hp_current", "temp_hp", "hit_dice_left", "updated_at"})
        result["character"] = serialize_character(conn, fetch_or_404(conn, "characters", character_id))
        return result


@app.delete("/api/characters/{character_id}")
def delete_character(character_id: int):
    with db.connect() as conn:
        fetch_or_404(conn, "characters", character_id)
        conn.execute("DELETE FROM characters WHERE id=?", (character_id,))
        conn.commit()
    return {"deleted": character_id}


# --------------------------------------------------------------------------- inventory
@app.get("/api/campaigns/{campaign_id}/inventory")
def campaign_inventory(campaign_id: int):
    with db.connect() as conn:
        rows = conn.execute(
            "SELECT i.*, c.name AS character_name FROM inventory i JOIN characters c ON c.id=i.character_id"
            " WHERE i.campaign_id=? ORDER BY c.name, i.category, i.name", (campaign_id,)
        ).fetchall()
    return db.rows_to_list(rows)


@app.post("/api/characters/{character_id}/inventory")
def add_item(character_id: int, payload: dict = Body(...)):
    name = str(payload.get("name", "")).strip()
    if not name:
        raise HTTPException(400, "Item name is required")
    with db.connect() as conn:
        ch = fetch_or_404(conn, "characters", character_id)
        add_inventory_item(
            conn, ch["campaign_id"], character_id, name,
            qty=int(payload.get("qty", 1) or 1),
            weight=payload.get("weight"),
            cost_cp=payload.get("cost_cp") if "cost_cp" in payload else int(float(payload.get("cost_gp", 0) or 0) * 100),
            category=payload.get("category"),
            description=payload.get("description"),
            equipped=1 if payload.get("equipped") else 0,
            container=payload.get("container", ""),
        )
        conn.commit()
        recalc_ac(conn, character_id)
        return serialize_character(conn, fetch_or_404(conn, "characters", character_id), True)


@app.patch("/api/inventory/{item_id}")
def patch_item(item_id: int, payload: dict = Body(...)):
    allowed = {"name", "qty", "weight", "cost_cp", "category", "description", "equipped", "attuned", "container"}
    with db.connect() as conn:
        item = fetch_or_404(conn, "inventory", item_id)
        if "qty" in payload and int(payload["qty"]) <= 0:
            conn.execute("DELETE FROM inventory WHERE id=?", (item_id,))
            conn.commit()
            recalc_ac(conn, item["character_id"])
            return {"deleted": item_id}
        result = update_row(conn, "inventory", item_id, payload, allowed)
        recalc_ac(conn, item["character_id"])
        return result


@app.delete("/api/inventory/{item_id}")
def delete_item(item_id: int):
    with db.connect() as conn:
        item = fetch_or_404(conn, "inventory", item_id)
        conn.execute("DELETE FROM inventory WHERE id=?", (item_id,))
        conn.commit()
        recalc_ac(conn, item["character_id"])
    return {"deleted": item_id}


@app.post("/api/inventory/{item_id}/transfer")
def transfer_item(item_id: int, payload: dict = Body(...)):
    target = int(payload.get("character_id", 0) or 0)
    qty = max(1, int(payload.get("qty", 1) or 1))
    with db.connect() as conn:
        item = fetch_or_404(conn, "inventory", item_id)
        target_ch = fetch_or_404(conn, "characters", target)
        if target_ch["campaign_id"] != item["campaign_id"]:
            raise HTTPException(400, "Characters are in different campaigns")
        if qty >= int(item["qty"]):
            conn.execute("UPDATE inventory SET character_id=?, equipped=0 WHERE id=?", (target, item_id))
        else:
            conn.execute("UPDATE inventory SET qty=qty-? WHERE id=?", (qty, item_id))
            add_inventory_item(conn, item["campaign_id"], target, item["name"], qty, item["weight"],
                               item["cost_cp"], item["category"], item["description"], 0, item["container"])
        conn.commit()
        recalc_ac(conn, item["character_id"])
        recalc_ac(conn, target)
        return {"transferred": qty, "to": target}


# --------------------------------------------------------------------------- maps
@app.get("/api/campaigns/{campaign_id}/maps")
def list_maps(campaign_id: int):
    with db.connect() as conn:
        rows = conn.execute(
            "SELECT m.*, (SELECT COUNT(*) FROM tokens WHERE map_id=m.id) AS token_count FROM maps m"
            " WHERE m.campaign_id=? ORDER BY m.id", (campaign_id,)
        ).fetchall()
        return [decode("maps", dict(r)) for r in rows]


@app.post("/api/campaigns/{campaign_id}/maps")
def create_map(campaign_id: int, payload: dict = Body(...)):
    name = str(payload.get("name", "")).strip()
    if not name:
        raise HTTPException(400, "Map name is required")
    with db.connect() as conn:
        fetch_or_404(conn, "campaigns", campaign_id)
        cur = conn.execute(
            "INSERT INTO maps(campaign_id, name, width, height, grid, image, fog_on, revealed, notes, created_at, updated_at)"
            " VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            (campaign_id, name, max(4, int(payload.get("width", 24) or 24)), max(4, int(payload.get("height", 18) or 18)),
             max(16, int(payload.get("grid", 44) or 44)), payload.get("image", ""),
             1 if payload.get("fog_on", True) else 0, "[]", payload.get("notes", ""), now(), now()),
        )
        conn.commit()
        return decode("maps", fetch_or_404(conn, "maps", cur.lastrowid))


@app.get("/api/maps/{map_id}")
def get_map(map_id: int):
    with db.connect() as conn:
        m = decode("maps", fetch_or_404(conn, "maps", map_id))
        tokens = conn.execute("SELECT * FROM tokens WHERE map_id=? ORDER BY id", (map_id,)).fetchall()
        m["tokens"] = [decode("tokens", dict(t)) for t in tokens]
        return m


@app.patch("/api/maps/{map_id}")
def patch_map(map_id: int, payload: dict = Body(...)):
    allowed = {"name", "width", "height", "grid", "image", "fog_on", "revealed", "notes", "updated_at"}
    with db.connect() as conn:
        fetch_or_404(conn, "maps", map_id)
        return update_row(conn, "maps", map_id, payload, allowed)


@app.delete("/api/maps/{map_id}")
def delete_map(map_id: int):
    with db.connect() as conn:
        fetch_or_404(conn, "maps", map_id)
        conn.execute("DELETE FROM maps WHERE id=?", (map_id,))
        conn.commit()
    return {"deleted": map_id}


@app.post("/api/maps/{map_id}/tokens")
def add_token(map_id: int, payload: dict = Body(...)):
    with db.connect() as conn:
        m = fetch_or_404(conn, "maps", map_id)
        name = str(payload.get("name", "")).strip() or "Token"
        size = float(payload.get("size", 1) or 1)
        x = max(0.0, min(float(m["width"]) - size, float(payload.get("x", 0) or 0)))
        y = max(0.0, min(float(m["height"]) - size, float(payload.get("y", 0) or 0)))
        cur = conn.execute(
            "INSERT INTO tokens(map_id, character_id, name, x, y, size, color, icon, hp, hp_max, conditions, hidden, kind)"
            " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (map_id, payload.get("character_id"), name, x, y, size, payload.get("color", "#b08d4f"),
             payload.get("icon", name[:1].upper()), int(payload.get("hp", 0) or 0), int(payload.get("hp_max", 0) or 0),
             "[]", 1 if payload.get("hidden") else 0, payload.get("kind", "pc")),
        )
        conn.commit()
        return decode("tokens", fetch_or_404(conn, "tokens", cur.lastrowid))


@app.patch("/api/tokens/{token_id}")
def patch_token(token_id: int, payload: dict = Body(...)):
    allowed = {"character_id", "name", "x", "y", "size", "color", "icon", "hp", "hp_max", "conditions", "hidden", "kind"}
    with db.connect() as conn:
        fetch_or_404(conn, "tokens", token_id)
        return update_row(conn, "tokens", token_id, payload, allowed)


@app.delete("/api/tokens/{token_id}")
def delete_token(token_id: int):
    with db.connect() as conn:
        fetch_or_404(conn, "tokens", token_id)
        conn.execute("DELETE FROM tokens WHERE id=?", (token_id,))
        conn.commit()
    return {"deleted": token_id}


@app.post("/api/maps/{map_id}/fog")
def fog(map_id: int, payload: dict = Body(...)):
    mode = str(payload.get("mode", "reveal"))
    cells = payload.get("cells") or []
    with db.connect() as conn:
        m = decode("maps", fetch_or_404(conn, "maps", map_id))
        current = set(tuple(c) for c in (m.get("revealed") or []))
        if mode == "clear":
            current = set()
        elif mode == "hide":
            for c in cells:
                current.discard((int(c[0]), int(c[1])))
        elif mode == "reveal-all":
            current = {(x, y) for y in range(int(m["height"])) for x in range(int(m["width"]))}
        else:
            for c in cells:
                current.add((int(c[0]), int(c[1])))
        revealed = sorted(current)
        conn.execute("UPDATE maps SET revealed=?, updated_at=? WHERE id=?",
                     (json.dumps(revealed), now(), map_id))
        conn.commit()
        return {"map_id": map_id, "revealed": revealed, "count": len(revealed)}


# --------------------------------------------------------------------------- encounters
def initiative_for(combatant: dict) -> int:
    bonus = int(combatant.get("initiative_bonus", combatant.get("dex_mod", 0)) or 0)
    return rules.roll_die(20) + bonus


@app.get("/api/campaigns/{campaign_id}/encounters")
def list_encounters(campaign_id: int):
    with db.connect() as conn:
        rows = conn.execute("SELECT * FROM encounters WHERE campaign_id=? ORDER BY active DESC, id DESC",
                            (campaign_id,)).fetchall()
    return [decode("encounters", dict(r)) for r in rows]


@app.post("/api/campaigns/{campaign_id}/encounters")
def create_encounter(campaign_id: int, payload: dict = Body(...)):
    combatants = payload.get("combatants") or []
    for c in combatants:
        c.setdefault("id", f"c{random.randint(100000, 999999)}")
        c.setdefault("conditions", [])
        if "initiative" not in c:
            c["initiative"] = initiative_for(c)
    combatants.sort(key=lambda c: int(c.get("initiative", 0)), reverse=True)
    with db.connect() as conn:
        fetch_or_404(conn, "campaigns", campaign_id)
        cur = conn.execute(
            "INSERT INTO encounters(campaign_id, name, round, turn_index, active, combatants, log, created_at, updated_at)"
            " VALUES (?,?,?,?,?,?,?,?,?)",
            (campaign_id, payload.get("name", "New encounter"), 1, 0, 1 if payload.get("active", True) else 0,
             json.dumps(combatants), json.dumps([]), now(), now()),
        )
        conn.commit()
        return decode("encounters", fetch_or_404(conn, "encounters", cur.lastrowid))


@app.patch("/api/encounters/{encounter_id}")
def patch_encounter(encounter_id: int, payload: dict = Body(...)):
    allowed = {"name", "round", "turn_index", "active", "combatants", "log", "updated_at"}
    with db.connect() as conn:
        fetch_or_404(conn, "encounters", encounter_id)
        return update_row(conn, "encounters", encounter_id, payload, allowed)


@app.post("/api/encounters/{encounter_id}/next")
def next_turn(encounter_id: int, payload: dict = Body(default={})):
    direction = 1 if int(payload.get("direction", 1)) >= 0 else -1
    with db.connect() as conn:
        enc = decode("encounters", fetch_or_404(conn, "encounters", encounter_id))
        combatants = enc["combatants"] or []
        if not combatants:
            raise HTTPException(400, "Encounter has no combatants")
        turn = int(enc["turn_index"]) + direction
        round_no = int(enc["round"])
        if turn >= len(combatants):
            turn = 0
            round_no += 1
        elif turn < 0:
            turn = len(combatants) - 1
            round_no = max(1, round_no - 1)
        update_row(conn, "encounters", encounter_id, {"turn_index": turn, "round": round_no, "updated_at": now()},
                   {"turn_index", "round", "updated_at"})
        enc = decode("encounters", fetch_or_404(conn, "encounters", encounter_id))
        enc["current"] = combatants[turn] if combatants else None
        return enc


@app.post("/api/encounters/{encounter_id}/damage")
def damage_combatant(encounter_id: int, payload: dict = Body(...)):
    cid = str(payload.get("combatant_id", ""))
    amount = int(payload.get("amount", 0) or 0)
    heal = bool(payload.get("heal"))
    with db.connect() as conn:
        enc = decode("encounters", fetch_or_404(conn, "encounters", encounter_id))
        combatants = enc["combatants"] or []
        target = next((c for c in combatants if str(c.get("id")) == cid), None)
        if target is None:
            raise HTTPException(404, "Combatant not found")
        if heal:
            target["hp"] = min(int(target.get("hp_max", 0)), int(target.get("hp", 0)) + amount)
            text = f"{target['name']} healed {amount} HP"
        else:
            target["hp"] = int(target.get("hp", 0)) - amount
            text = f"{target['name']} took {amount} damage"
        if target.get("character_id"):
            conn.execute("UPDATE characters SET hp_current=?, updated_at=? WHERE id=?",
                         (max(0, int(target["hp"])), now(), target["character_id"]))
        log = (enc.get("log") or []) + [{"at": now(), "text": text, "round": enc.get("round", 1)}]
        log = log[-80:]
        update_row(conn, "encounters", encounter_id,
                   {"combatants": combatants, "log": log, "updated_at": now()},
                   {"combatants", "log", "updated_at"})
        return decode("encounters", fetch_or_404(conn, "encounters", encounter_id))


@app.delete("/api/encounters/{encounter_id}")
def delete_encounter(encounter_id: int):
    with db.connect() as conn:
        fetch_or_404(conn, "encounters", encounter_id)
        conn.execute("DELETE FROM encounters WHERE id=?", (encounter_id,))
        conn.commit()
    return {"deleted": encounter_id}


# --------------------------------------------------------------------------- world
WORLD_TABLES = {
    "npcs": {"name", "role", "faction", "location", "disposition", "appearance", "notes", "secret", "voice", "color"},
    "quests": {"title", "status", "description", "reward", "notes"},
    "locations": {"name", "kind", "description", "notes"},
    "journal": {"title", "body", "kind", "session"},
}


@app.get("/api/campaigns/{campaign_id}/world")
def get_world(campaign_id: int):
    with db.connect() as conn:
        out = {}
        for table in WORLD_TABLES:
            order = "id DESC" if table == "journal" else "id"
            rows = conn.execute(f"SELECT * FROM {table} WHERE campaign_id=? ORDER BY {order}", (campaign_id,)).fetchall()
            out[table] = [decode(table, dict(r)) for r in rows]
        return out


@app.post("/api/campaigns/{campaign_id}/{table}")
def create_world_row(campaign_id: int, table: str, payload: dict = Body(...)):
    if table not in WORLD_TABLES:
        raise HTTPException(404, "Unknown world collection")
    required = {"npcs": "name", "quests": "title", "locations": "name", "journal": "title"}[table]
    if not str(payload.get(required, "")).strip():
        raise HTTPException(400, f"{required.title()} is required")
    with db.connect() as conn:
        fetch_or_404(conn, "campaigns", campaign_id)
        row = {k: v for k, v in payload.items() if k in WORLD_TABLES[table]}
        row["campaign_id"] = campaign_id
        if table in ("quests", "journal"):
            row["created_at"] = now()
        row = encode_payload(row, table)
        cols = ", ".join(row)
        marks = ", ".join("?" for _ in row)
        cur = conn.execute(f"INSERT INTO {table}({cols}) VALUES ({marks})", tuple(row.values()))
        conn.commit()
        return decode(table, fetch_or_404(conn, table, cur.lastrowid))


@app.patch("/api/{table}/{row_id}")
def patch_world_row(table: str, row_id: int, payload: dict = Body(...)):
    if table not in WORLD_TABLES:
        raise HTTPException(404, "Unknown world collection")
    with db.connect() as conn:
        fetch_or_404(conn, table, row_id)
        return update_row(conn, table, row_id, payload, WORLD_TABLES[table])


@app.delete("/api/{table}/{row_id}")
def delete_world_row(table: str, row_id: int):
    if table not in WORLD_TABLES:
        raise HTTPException(404, "Unknown world collection")
    with db.connect() as conn:
        fetch_or_404(conn, table, row_id)
        conn.execute(f"DELETE FROM {table} WHERE id=?", (row_id,))
        conn.commit()
    return {"deleted": row_id}


# --------------------------------------------------------------------------- static
ALLOWED_STATIC = {"/", "/index.html", "/favicon.ico"}


@app.get("/{path:path}")
def static_files(path: str):
    if path.startswith("api/"):
        raise HTTPException(404, "Not found")
    if path.startswith("audio/"):
        candidate = (BASE_DIR / path).resolve()
        if candidate.parent == (BASE_DIR / "audio").resolve() and candidate.suffix == ".wav":
            if candidate.exists():
                return FileResponse(candidate, media_type="audio/wav")
        raise HTTPException(404, "Audio not found")
    candidate = (BASE_DIR / path).resolve()
    allowed_roots = [(BASE_DIR / "css").resolve(), (BASE_DIR / "js").resolve()]
    if path in ("", "index.html") or any(candidate.is_relative_to(root) for root in allowed_roots):
        if candidate.is_dir():
            candidate = candidate / "index.html"
        if candidate.exists() and candidate.is_file():
            return FileResponse(candidate)
    raise HTTPException(404, "Not found")


@app.on_event("startup")
def startup() -> None:
    db.init_db()
    tts.cleanup()


if __name__ == "__main__":
    import os
    import uvicorn

    db.init_db()
    port = int(os.environ.get("EMBERINK_PORT", "8765"))
    print(f"\n  Ember & Ink running at http://127.0.0.1:{port}\n")
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="info")
