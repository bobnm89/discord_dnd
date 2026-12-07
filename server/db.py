"""SQLite storage for Ember & Ink. Standard library only."""
from __future__ import annotations

import json
import os
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DB_PATH = Path(os.environ.get("EMBERINK_DB", BASE_DIR / "data" / "emberink.db"))
AUDIO_DIR = BASE_DIR / "audio"


def utcnow() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn


SCHEMA = """
CREATE TABLE IF NOT EXISTS campaigns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    setting TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    dm_notes TEXT NOT NULL DEFAULT '',
    narrator_voice TEXT NOT NULL DEFAULT '',
    current_session INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS characters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    is_npc INTEGER NOT NULL DEFAULT 0,
    race TEXT NOT NULL DEFAULT '',
    subrace TEXT NOT NULL DEFAULT '',
    klass TEXT NOT NULL DEFAULT '',
    subclass TEXT NOT NULL DEFAULT '',
    background TEXT NOT NULL DEFAULT '',
    alignment TEXT NOT NULL DEFAULT '',
    level INTEGER NOT NULL DEFAULT 1,
    xp INTEGER NOT NULL DEFAULT 0,
    str INTEGER NOT NULL DEFAULT 10,
    dex INTEGER NOT NULL DEFAULT 10,
    con INTEGER NOT NULL DEFAULT 10,
    int INTEGER NOT NULL DEFAULT 10,
    wis INTEGER NOT NULL DEFAULT 10,
    cha INTEGER NOT NULL DEFAULT 10,
    hp_current INTEGER NOT NULL DEFAULT 1,
    hp_max INTEGER NOT NULL DEFAULT 1,
    temp_hp INTEGER NOT NULL DEFAULT 0,
    ac INTEGER NOT NULL DEFAULT 10,
    speed INTEGER NOT NULL DEFAULT 30,
    hit_dice TEXT NOT NULL DEFAULT '1d8',
    hit_dice_left INTEGER NOT NULL DEFAULT 1,
    proficiencies TEXT NOT NULL DEFAULT '[]',
    expertise TEXT NOT NULL DEFAULT '[]',
    features TEXT NOT NULL DEFAULT '[]',
    spells TEXT NOT NULL DEFAULT '[]',
    conditions TEXT NOT NULL DEFAULT '[]',
    notes TEXT NOT NULL DEFAULT '',
    appearance TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT '#b08d4f',
    voice TEXT NOT NULL DEFAULT '{}',
    gold_cp INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS inventory (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    qty INTEGER NOT NULL DEFAULT 1,
    weight REAL NOT NULL DEFAULT 0,
    cost_cp INTEGER NOT NULL DEFAULT 0,
    category TEXT NOT NULL DEFAULT 'Gear',
    description TEXT NOT NULL DEFAULT '',
    equipped INTEGER NOT NULL DEFAULT 0,
    attuned INTEGER NOT NULL DEFAULT 0,
    container TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS maps (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    width INTEGER NOT NULL DEFAULT 24,
    height INTEGER NOT NULL DEFAULT 18,
    grid INTEGER NOT NULL DEFAULT 40,
    image TEXT NOT NULL DEFAULT '',
    fog_on INTEGER NOT NULL DEFAULT 1,
    revealed TEXT NOT NULL DEFAULT '[]',
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tokens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    map_id INTEGER NOT NULL REFERENCES maps(id) ON DELETE CASCADE,
    character_id INTEGER REFERENCES characters(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    x REAL NOT NULL DEFAULT 1,
    y REAL NOT NULL DEFAULT 1,
    size REAL NOT NULL DEFAULT 1,
    color TEXT NOT NULL DEFAULT '#b08d4f',
    icon TEXT NOT NULL DEFAULT '',
    hp INTEGER NOT NULL DEFAULT 0,
    hp_max INTEGER NOT NULL DEFAULT 0,
    conditions TEXT NOT NULL DEFAULT '[]',
    hidden INTEGER NOT NULL DEFAULT 0,
    kind TEXT NOT NULL DEFAULT 'pc'
);

CREATE TABLE IF NOT EXISTS encounters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    round INTEGER NOT NULL DEFAULT 1,
    turn_index INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 0,
    combatants TEXT NOT NULL DEFAULT '[]',
    log TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS npcs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT '',
    faction TEXT NOT NULL DEFAULT '',
    location TEXT NOT NULL DEFAULT '',
    disposition TEXT NOT NULL DEFAULT 'neutral',
    appearance TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    secret TEXT NOT NULL DEFAULT '',
    voice TEXT NOT NULL DEFAULT '{}',
    color TEXT NOT NULL DEFAULT '#6f95c9'
);

CREATE TABLE IF NOT EXISTS quests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    description TEXT NOT NULL DEFAULT '',
    reward TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS locations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'Site',
    description TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS journal (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'note',
    session INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rolls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER REFERENCES campaigns(id) ON DELETE CASCADE,
    expr TEXT NOT NULL,
    total INTEGER NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_char_campaign ON characters(campaign_id);
CREATE INDEX IF NOT EXISTS idx_inv_character ON inventory(character_id);
CREATE INDEX IF NOT EXISTS idx_maps_campaign ON maps(campaign_id);
CREATE INDEX IF NOT EXISTS idx_tokens_map ON tokens(map_id);
CREATE INDEX IF NOT EXISTS idx_journal_campaign ON journal(campaign_id);
CREATE INDEX IF NOT EXISTS idx_rolls_campaign ON rolls(campaign_id);
"""


def init_db() -> None:
    with connect() as conn:
        conn.executescript(SCHEMA)
        conn.commit()
        count = conn.execute("SELECT COUNT(*) FROM campaigns").fetchone()[0]
        if count == 0 and not os.environ.get("EMBERINK_NO_SEED"):
            seed_demo(conn)


def row_to_dict(row: sqlite3.Row | None) -> dict | None:
    return dict(row) if row is not None else None


def rows_to_list(rows) -> list[dict]:
    return [dict(r) for r in rows]


def json_field(obj: dict, key: str, default):
    """Decode a JSON text column in a row dict in place."""
    if not obj:
        return obj
    raw = obj.get(key)
    if isinstance(raw, str) and raw != "":
        try:
            obj[key] = json.loads(raw)
        except (ValueError, TypeError):
            obj[key] = default
    elif raw is None or raw == "":
        obj[key] = default
    return obj


def decode_character(ch: dict | None) -> dict | None:
    if not ch:
        return ch
    for key, default in (
        ("proficiencies", []), ("expertise", []), ("features", []),
        ("spells", []), ("conditions", []), ("voice", {}),
    ):
        json_field(ch, key, default)
    return ch


def seed_demo(conn: sqlite3.Connection) -> None:
    """A ready-to-play demo campaign so the console is never an empty shell."""
    now = utcnow()
    cur = conn.execute(
        "INSERT INTO campaigns(name, setting, summary, dm_notes, narrator_voice, current_session, created_at, updated_at)"
        " VALUES (?,?,?,?,?,?,?,?)",
        (
            "The Ember Crown",
            "The Ashen Marches",
            "A dying ember of an empire, a crown that never cools, and three adventurers "
            "who were in the wrong tavern at the right time.",
            "The crown is a phylactery. Sister Maela knows more than she admits. "
            "The Hollow Knight can be reasoned with once unmasked.",
            "Microsoft David Desktop",
            3,
            now, now,
        ),
    )
    campaign_id = cur.lastrowid

    chars = [
        dict(
            name="Rowan Ashford", race="Human", klass="Fighter", subclass="Champion",
            background="Soldier", alignment="Lawful Neutral", level=3, xp=900,
            str=16, dex=13, con=15, int=10, wis=12, cha=8,
            hp_current=26, hp_max=28, ac=18, speed=30, hit_dice="3d10", hit_dice_left=3,
            proficiencies=["Athletics", "Intimidation", "Perception", "Survival"],
            features=[
                {"level": 1, "name": "Second Wind", "desc": "Regain 1d10 + fighter level hit points as a bonus action once per rest."},
                {"level": 1, "name": "Fighting Style: Defense", "desc": "+1 AC while wearing armor."},
                {"level": 2, "name": "Action Surge", "desc": "Take one additional action on your turn once per rest."},
                {"level": 3, "name": "Improved Critical", "desc": "Weapon attacks crit on a 19 or 20."},
            ],
            notes="Carries his fallen squad's insignia. Distrusts magic he cannot see.",
            appearance="Broad-shouldered, close-cropped grey-streaked hair, old burn scar along the jaw.",
            color="#b08d4f", gold_cp=12000,
            voice=json.dumps({"voice": "Microsoft David Desktop", "rate": -1, "pitch": -12, "volume": 100}),
            is_npc=0,
        ),
        dict(
            name="Lyra Moonwhisper", race="Elf", subrace="High Elf", klass="Wizard", subclass="Evocation",
            background="Sage", alignment="Chaotic Good", level=3, xp=900,
            str=8, dex=14, con=13, int=17, wis=12, cha=10,
            hp_current=17, hp_max=17, ac=12, speed=30, hit_dice="3d6", hit_dice_left=3,
            proficiencies=["Arcana", "History", "Insight", "Investigation"],
            features=[
                {"level": 1, "name": "Arcane Recovery", "desc": "Recover spell slots on a short rest once per day."},
                {"level": 2, "name": "Sculpt Spells", "desc": "Allies automatically succeed on saves against your evocation spells."},
                {"level": 1, "name": "Spellcasting", "desc": "Intelligence is your spellcasting ability. Spell save DC 13."},
            ],
            spells=["Fire Bolt", "Mage Hand", "Prestidigitation", "Magic Missile", "Shield", "Burning Hands", "Misty Step", "Web"],
            notes="Exiled junior archivist of the Cinder Library. The crown's script matches a book she was forbidden to read.",
            appearance="Silver hair in a tight braid, ink-stained fingers, spectacles pushed up into her hair.",
            color="#6f95c9", gold_cp=3500,
            voice=json.dumps({"voice": "Microsoft Zira Desktop", "rate": 1, "pitch": 8, "volume": 100}),
            is_npc=0,
        ),
        dict(
            name="Pip Quickfoot", race="Halfling", subrace="Lightfoot", klass="Rogue", subclass="Thief",
            background="Criminal", alignment="Chaotic Neutral", level=3, xp=900,
            str=9, dex=17, con=14, int=12, wis=11, cha=13,
            hp_current=21, hp_max=21, ac=14, speed=25, hit_dice="3d8", hit_dice_left=3,
            proficiencies=["Acrobatics", "Deception", "Sleight of Hand", "Stealth", "Perception"],
            expertise=["Stealth", "Sleight of Hand"],
            features=[
                {"level": 1, "name": "Sneak Attack", "desc": "Deal an extra 2d6 damage once per turn when you have advantage or an ally is adjacent."},
                {"level": 1, "name": "Cunning Action", "desc": "Dash, Disengage, or Hide as a bonus action."},
                {"level": 3, "name": "Fast Hands", "desc": "Use Sleight of Hand, thieves' tools, or Use an Object as a bonus action."},
            ],
            notes="Owes money to Kael the Ashmonger. Has a map of the keep tattooed on the inside of his forearm.",
            appearance="Barefoot, patchwork coat, a grin that arrives before he does.",
            color="#6fae7c", gold_cp=2200,
            voice=json.dumps({"voice": "Microsoft Zira Desktop", "rate": 4, "pitch": 22, "volume": 100}),
            is_npc=0,
        ),
    ]
    ids = {}
    for ch in chars:
        ch = dict(ch)
        for key in ("proficiencies", "expertise", "features", "spells", "conditions"):
            if key in ch and not isinstance(ch[key], str):
                ch[key] = json.dumps(ch[key])
        ch.update(campaign_id=campaign_id, created_at=now, updated_at=now)
        cols = ", ".join(ch.keys())
        marks = ", ".join("?" for _ in ch)
        cur = conn.execute(f"INSERT INTO characters({cols}) VALUES ({marks})", tuple(ch.values()))
        ids[ch["name"]] = cur.lastrowid

    inv = [
        ("Rowan Ashford", "Longsword", 1, 3, 1500, "Weapon", "1d8 slashing, versatile (1d10).", 1, 0, ""),
        ("Rowan Ashford", "Shield", 1, 6, 1000, "Shield", "+2 AC.", 1, 0, ""),
        ("Rowan Ashford", "Chain Mail", 1, 55, 7500, "Armor", "AC 16. Strength 13 required. Stealth disadvantage.", 1, 0, ""),
        ("Rowan Ashford", "Explorer's Pack", 1, 59, 1000, "Pack", "Backpack, bedroll, mess kit, tinderbox, torches, rations, waterskin, rope.", 0, 0, ""),
        ("Rowan Ashford", "Potion of Healing", 2, 0.5, 5000, "Potion", "Regain 2d4 + 2 hit points.", 0, 0, "Belt pouch"),
        ("Lyra Moonwhisper", "Spellbook", 1, 3, 5000, "Gear", "Her arcane notes and prepared formulae.", 1, 0, ""),
        ("Lyra Moonwhisper", "Component Pouch", 1, 2, 2500, "Focus", "Material components for wizard spells.", 1, 0, ""),
        ("Lyra Moonwhisper", "Dagger", 1, 1, 200, "Weapon", "1d4 piercing, finesse, light, thrown (20/60).", 1, 0, ""),
        ("Lyra Moonwhisper", "Potion of Healing", 1, 0.5, 5000, "Potion", "Regain 2d4 + 2 hit points.", 0, 0, ""),
        ("Lyra Moonwhisper", "Scholar's Pack", 1, 10, 4000, "Pack", "Backpack, book of lore, ink, pen, parchment, sand, knife.", 0, 0, ""),
        ("Pip Quickfoot", "Shortsword", 1, 2, 1000, "Weapon", "1d6 piercing, finesse, light.", 1, 0, ""),
        ("Pip Quickfoot", "Shortbow", 1, 2, 2500, "Weapon", "1d6 piercing, ammunition (80/320), two-handed.", 1, 0, ""),
        ("Pip Quickfoot", "Leather Armor", 1, 10, 1000, "Armor", "AC 11 + Dex modifier.", 1, 0, ""),
        ("Pip Quickfoot", "Thieves' Tools", 1, 1, 2500, "Tool", "Pick locks and disarm traps.", 1, 0, ""),
        ("Pip Quickfoot", "Burglar's Pack", 1, 45, 1600, "Pack", "Backpack, ball bearings, string, bell, candles, crowbar, hammer, pitons, lantern, oil, rations, tinderbox, waterskin, rope.", 0, 0, ""),
        ("Pip Quickfoot", "Arrow", 20, 0.05, 5, "Gear", "Ammunition for the shortbow.", 0, 0, "Quiver"),
    ]
    for name, item, qty, weight, cost, cat, desc, equipped, attuned, container in inv:
        conn.execute(
            "INSERT INTO inventory(campaign_id, character_id, name, qty, weight, cost_cp, category, description, equipped, attuned, container, created_at)"
            " VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
            (campaign_id, ids[name], item, qty, weight, cost, cat, desc, equipped, attuned, container, now),
        )

    map_cur = conn.execute(
        "INSERT INTO maps(campaign_id, name, width, height, grid, image, fog_on, revealed, notes, created_at, updated_at)"
        " VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        (
            campaign_id, "Ashen Keep — Courtyard", 24, 18, 44, "", 1,
            json.dumps([[c, r] for r in range(11, 17) for c in range(3, 10)]),
            "The party entered through the collapsed east wall. Goblins hold the well.",
            now, now,
        ),
    )
    map_id = map_cur.lastrowid
    tokens = [
        (ids["Rowan Ashford"], "Rowan", 8, 13, 1, "#b08d4f", "R", 26, 28, 0, "pc"),
        (ids["Lyra Moonwhisper"], "Lyra", 7, 14, 1, "#6f95c9", "L", 17, 17, 0, "pc"),
        (ids["Pip Quickfoot"], "Pip", 9, 14, 1, "#6fae7c", "P", 21, 21, 0, "pc"),
        (None, "Goblin Archer", 15, 7, 1, "#c5695f", "G", 7, 7, 0, "monster"),
        (None, "Goblin Archer", 17, 9, 1, "#c5695f", "G", 7, 7, 1, "monster"),
        (None, "Goblin Boss", 19, 6, 1, "#a486c9", "B", 21, 21, 0, "monster"),
        (None, "Bugbear", 14, 5, 1.5, "#c5695f", "U", 27, 27, 0, "monster"),
    ]
    for character_id, name, x, y, size, color, icon, hp, hp_max, hidden, kind in tokens:
        conn.execute(
            "INSERT INTO tokens(map_id, character_id, name, x, y, size, color, icon, hp, hp_max, hidden, kind)"
            " VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
            (map_id, character_id, name, x, y, size, color, icon, hp, hp_max, hidden, kind),
        )

    npcs = [
        ("Sister Maela", "Keeper of the Ember Chapel", "The Ember Church", "Emberfall Village", "friendly",
         "Weathered, soot-stained robes; kind eyes that never quite meet yours.",
         "Will shelter the party and heal them once, but asks them to recover the crown before the new moon.",
         "She was the one who forged the crown's first binding — and she remembers the name inside it.",
         "Microsoft Zira Desktop", "#d8b56a"),
        ("Kael the Ashmonger", "Merchant of relics and debts", "The Ashen Market", "Emberfall Village", "neutral",
         "Tall, stooped, draped in a coat of sewn-together pockets.",
         "Trades in salvage from the keep. Sells potions at a markup and buys anything that glows.",
         "He is paying the goblins to keep the keep sealed; the crown is collateral for a debt older than the village.",
         "Microsoft David Desktop", "#a486c9"),
        ("The Hollow Knight", "Warden of the Ashen Keep", "None", "Ashen Keep", "hostile",
         "Empty plate armor that moves with a sound like wind through a chimney.",
         "Commands the goblin warband. Speaks in the voices of the dead.",
         "It is Sir Aldric, the last king's champion, bound to the crown and desperate to be released.",
         "Microsoft David Desktop", "#c5695f"),
    ]
    for n in npcs:
        conn.execute(
            "INSERT INTO npcs(campaign_id, name, role, faction, location, disposition, appearance, notes, secret, voice, color)"
            " VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            (campaign_id, *n),
        )

    quests = [
        ("The Ember Crown", "active", "Recover the Ember Crown from the Ashen Keep before the new moon.",
         "300 gp and the chapel's favor", "The crown whispers to whoever carries it. Do not wear it."),
        ("Beneath the Keep", "active", "Find the sealed stair beneath the courtyard well.",
         "The late king's archive", "Lyra believes the stair matches a symbol in her forbidden book."),
        ("The Missing Goats", "completed", "Recover Farmer Bell's goats from the Whispering Wood.",
         "15 gp and a wheel of cheese", "The goats were fine. Something else was in the wood."),
    ]
    for q in quests:
        conn.execute(
            "INSERT INTO quests(campaign_id, title, status, description, reward, notes, created_at)"
            " VALUES (?,?,?,?,?,?,?)",
            (campaign_id, *q, now),
        )

    locations = [
        ("Emberfall Village", "Settlement", "A soot-stained village built around a chapel that never lets its fire die.", "The party's base of operations. Maela's chapel is here."),
        ("The Ashen Keep", "Dungeon", "A collapsed fortress half-swallowed by blackthorn. The well in the courtyard breathes warm air.", "Goblin warband on the upper floors. The sealed stair lies beneath the well."),
        ("Whispering Wood", "Wilderness", "Pale birches that repeat overheard secrets in the wind.", "Pip's tattooed map shows a trail through the wood that avoids the keep's east watch."),
        ("The Cinder Library", "Ruins", "A burned archive suspended in a pocket of quiet air.", "Lyra's former home. The forbidden book is still missing."),
    ]
    for loc in locations:
        conn.execute(
            "INSERT INTO locations(campaign_id, name, kind, description, notes) VALUES (?,?,?,?,?)",
            (campaign_id, *loc),
        )

    journal = [
        ("Session 1 — The tavern and the ash", "A stranger in grey paid for our drinks, then dissolved into cinders. "
         "In the ash we found a brass token stamped with a crown. Maela went pale when she saw it.", "session", 1),
        ("Session 2 — East wall", "We climbed the collapsed east wall at dusk. Goblins hold the courtyard well. "
         "Pip picked the watch post lock; Lyra copied a sigil from the wall. Rowan took a spear to the ribs and pretended not to.", "session", 2),
        ("Prep — the well", "The stair beneath the well is warded with a riddle in Old Cinder script. "
         "If the party speaks the name 'Aldric', the ward will open — and the Hollow Knight will hear it.", "prep", 3),
    ]
    for title, body, kind, session in journal:
        conn.execute(
            "INSERT INTO journal(campaign_id, title, body, kind, session, created_at) VALUES (?,?,?,?,?,?)",
            (campaign_id, title, body, kind, session, now),
        )

    conn.execute(
        "INSERT INTO encounters(campaign_id, name, round, turn_index, active, combatants, log, created_at, updated_at)"
        " VALUES (?,?,?,?,?,?,?,?,?)",
        (
            campaign_id, "Courtyard Goblins", 1, 0, 0,
            json.dumps([
                {"id": "c1", "name": "Rowan", "initiative": 18, "hp": 26, "hp_max": 28, "ac": 18, "kind": "pc", "character_id": ids["Rowan Ashford"], "conditions": []},
                {"id": "c2", "name": "Lyra", "initiative": 14, "hp": 17, "hp_max": 17, "ac": 12, "kind": "pc", "character_id": ids["Lyra Moonwhisper"], "conditions": []},
                {"id": "c3", "name": "Pip", "initiative": 21, "hp": 21, "hp_max": 21, "ac": 14, "kind": "pc", "character_id": ids["Pip Quickfoot"], "conditions": []},
                {"id": "c4", "name": "Goblin Archer", "initiative": 12, "hp": 7, "hp_max": 7, "ac": 15, "kind": "monster", "character_id": None, "conditions": []},
                {"id": "c5", "name": "Goblin Boss", "initiative": 9, "hp": 21, "hp_max": 21, "ac": 17, "kind": "monster", "character_id": None, "conditions": []},
            ]),
            json.dumps([]), now, now,
        ),
    )
    conn.commit()
