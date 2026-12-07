"""Dice, character math and small 5e rules helpers."""
from __future__ import annotations

import random
import re
from typing import Any

DICE_RE = re.compile(r"(\d*)d(\d+)(?:(kh|kl)(\d+))?", re.I)
FLAT_RE = re.compile(r"^[+-]?\d+$")

XP_THRESHOLDS = [0, 300, 900, 2700, 6500, 14000, 23000, 34000, 48000, 64000, 85000, 100000,
                 120000, 140000, 165000, 195000, 225000, 265000, 305000, 355000]

PROF_BY_LEVEL = [0, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 6, 6, 6, 6]

SPELL_SLOTS = {
    1: [2, 0, 0, 0, 0], 2: [3, 0, 0, 0, 0], 3: [4, 2, 0, 0, 0], 4: [4, 3, 0, 0, 0],
    5: [4, 3, 2, 0, 0], 6: [4, 3, 3, 0, 0], 7: [4, 3, 3, 1, 0], 8: [4, 3, 3, 2, 0],
    9: [4, 3, 3, 3, 1], 10: [4, 3, 3, 3, 2],
}

STANDARD_ARRAY = [15, 14, 13, 12, 10, 8]
POINT_BUY_COST = {8: 0, 9: 1, 10: 2, 11: 3, 12: 4, 13: 5, 14: 7, 15: 9}


def ability_mod(score: int) -> int:
    return (int(score) - 10) // 2


def prof_bonus(level: int) -> int:
    level = max(1, min(20, int(level)))
    return PROF_BY_LEVEL[level]


def xp_for_level(level: int) -> int:
    level = max(1, min(20, int(level)))
    return XP_THRESHOLDS[level - 1]


def level_from_xp(xp: int) -> int:
    level = 1
    for i, threshold in enumerate(XP_THRESHOLDS, start=1):
        if xp >= threshold:
            level = i
    return level


def roll_die(sides: int, rng: random.Random | None = None) -> int:
    return (rng or random).randint(1, sides)


def roll_expression(expr: str, advantage: str | None = None, rng: random.Random | None = None) -> dict[str, Any]:
    """Roll a standard expression such as 2d6+3, 1d20+5, 4d6kh3 or 1d8-1.

    advantage/disadvantage ('adv'/'dis') only affects the first d20 term.
    """
    rng = rng or random
    expr = (expr or "1d20").strip().lower().replace(" ", "")
    if not expr:
        expr = "1d20"
    if not re.fullmatch(r"[0-9d+\-kh l]+", expr):
        raise ValueError(f"Unsupported dice expression: {expr}")

    # split into signed terms
    terms = re.findall(r"[+-]?[^+-]+", expr)
    all_dice: list[int] = []
    total = 0
    parts: list[str] = []
    crit = False
    crit_fail = False
    first_d20_done = False

    for term in terms:
        sign = -1 if term.startswith("-") else 1
        body = term.lstrip("+-")
        if not body:
            continue
        if FLAT_RE.match(body):
            total += sign * int(body)
            parts.append(f"{'+' if sign > 0 else '−'}{abs(int(body))}")
            continue
        m = DICE_RE.fullmatch(body)
        if not m:
            raise ValueError(f"Unsupported dice term: {term}")
        count = int(m.group(1) or 1)
        sides = int(m.group(2))
        keep_mode = (m.group(3) or "").lower()
        keep_n = int(m.group(4) or count)
        if count < 1 or count > 100 or sides < 2 or sides > 1000:
            raise ValueError("Dice out of range (1-100 dice, 2-1000 sides)")
        rolls = [roll_die(sides, rng) for _ in range(count)]

        if sides == 20 and not first_d20_done:
            first_d20_done = True
            if advantage in ("adv", "advantage") and count == 1:
                rolls.append(roll_die(20, rng))
                rolls.sort(reverse=True)
                total_roll = rolls[0]
                parts.append(f"d20 [{rolls[0]}, {rolls[1]}] adv")
                rolls = [total_roll]
            elif advantage in ("dis", "disadvantage") and count == 1:
                rolls.append(roll_die(20, rng))
                rolls.sort()
                total_roll = rolls[0]
                parts.append(f"d20 [{rolls[0]}, {rolls[1]}] dis")
                rolls = [total_roll]
            if rolls and rolls[0] == 20:
                crit = True
            if rolls and rolls[0] == 1:
                crit_fail = True

        kept = rolls
        if keep_mode == "kh":
            kept = sorted(rolls, reverse=True)[:keep_n]
        elif keep_mode == "kl":
            kept = sorted(rolls)[:keep_n]

        subtotal = sum(kept) * sign
        total += subtotal
        all_dice.extend(rolls)
        if keep_mode:
            parts.append(f"{'+' if sign > 0 else '−'}{count}d{sides}{keep_mode}{keep_n} {kept} = {abs(subtotal)}")
        else:
            detail = ", ".join(str(r) for r in rolls)
            parts.append(f"{'+' if sign > 0 else '−'}{count}d{sides} [{detail}]")
    
    detail = " ".join(parts) if parts else expr
    return {
        "expr": expr,
        "total": total,
        "detail": detail,
        "dice": all_dice,
        "crit": crit,
        "crit_fail": crit_fail,
    }


def skill_mod(character: dict, skill: str, skills_map: dict[str, str]) -> int:
    ability = skills_map.get(skill, "dex")
    mod = ability_mod(character.get(ability, 10))
    prof = character.get("proficiencies") or []
    expertise = character.get("expertise") or []
    pb = prof_bonus(character.get("level", 1))
    if skill in expertise:
        mod += pb * 2
    elif skill in prof:
        mod += pb
    return mod


def save_mod(character: dict, ability: str, class_saves: list[str] | None = None) -> int:
    mod = ability_mod(character.get(ability, 10))
    if class_saves and ability in class_saves:
        mod += prof_bonus(character.get("level", 1))
    return mod


def passive_perception(character: dict, skills_map: dict[str, str]) -> int:
    return 10 + skill_mod(character, "Perception", skills_map)


def spell_dc(character: dict, spell_ability: str | None = None) -> int:
    ability = spell_ability or "int"
    return 8 + prof_bonus(character.get("level", 1)) + ability_mod(character.get(ability, 10))


def spell_attack(character: dict, spell_ability: str | None = None) -> int:
    ability = spell_ability or "int"
    return prof_bonus(character.get("level", 1)) + ability_mod(character.get(ability, 10))


def auto_ac(character: dict, inventory: list[dict], equipment: list[dict]) -> int:
    """Best-effort AC from equipped armor/shield; falls back to unarmored defense."""
    dex = ability_mod(character.get("dex", 10))
    con = ability_mod(character.get("con", 10))
    wis = ability_mod(character.get("wis", 10))
    catalog = {e["name"]: e for e in equipment}
    ac = 10 + dex
    shield = 0
    for item in inventory:
        if not item.get("equipped"):
            continue
        meta = catalog.get(item.get("name", ""), {})
        category = meta.get("category", item.get("category", ""))
        if category == "Shield":
            shield = max(shield, int(meta.get("ac", 2)))
        elif category == "Armor":
            base = int(meta.get("ac", 10))
            armor_type = meta.get("armor_type", "light")
            if armor_type == "light":
                ac = max(ac, base + dex)
            elif armor_type == "medium":
                ac = max(ac, base + min(dex, 2))
            else:
                ac = max(ac, base)
    klass = (character.get("klass") or "").lower()
    if not any(
        (catalog.get(i.get("name", ""), {}).get("category") in ("Armor", "Shield"))
        for i in inventory if i.get("equipped")
    ):
        if klass == "barbarian":
            ac = 10 + dex + con
        elif klass == "monk":
            ac = 10 + dex + wis
    return ac + shield


def derived(character: dict, skills_map: dict[str, str], class_saves: list[str] | None = None) -> dict:
    ch = character
    pb = prof_bonus(ch.get("level", 1))
    mods = {a: ability_mod(ch.get(a, 10)) for a in ("str", "dex", "con", "int", "wis", "cha")}
    skills = {s: skill_mod(ch, s, skills_map) for s in skills_map}
    saves = {a: save_mod(ch, a, class_saves) for a in ("str", "dex", "con", "int", "wis", "cha")}
    return {
        "mods": mods,
        "prof": pb,
        "skills": skills,
        "saves": saves,
        "passive_perception": 10 + skills.get("Perception", 0),
        "initiative": mods["dex"],
    }


def average_hp_gain(hit_die: int, con_mod: int) -> int:
    return max(1, hit_die // 2 + 1 + con_mod)


def hit_die_sides(hit_dice: str, klass: str, classes: list[dict]) -> int:
    if hit_dice:
        m = re.search(r"d(\d+)", hit_dice)
        if m:
            return int(m.group(1))
    for c in classes:
        if c["name"].lower() == (klass or "").lower():
            return int(c["hit_die"])
    return 8


def class_features_at(klass: str, level: int, classes: list[dict]) -> list[dict]:
    for c in classes:
        if c["name"].lower() == (klass or "").lower():
            return [f for f in c.get("features", []) if int(f.get("level", 1)) <= level]
    return []


def level_up(character: dict, classes: list[dict]) -> dict:
    old_level = int(character.get("level", 1))
    new_level = min(20, old_level + 1)
    klass = next((c for c in classes if c["name"].lower() == (character.get("klass") or "").lower()), None)
    sides = int(klass["hit_die"]) if klass else 8
    gain = average_hp_gain(sides, ability_mod(character.get("con", 10)))
    character["level"] = new_level
    character["xp"] = max(int(character.get("xp", 0)), xp_for_level(new_level))
    character["hp_max"] = int(character.get("hp_max", 1)) + gain
    character["hp_current"] = int(character.get("hp_current", 0)) + gain
    character["hit_dice"] = f"{new_level}d{sides}"
    character["hit_dice_left"] = int(character.get("hit_dice_left", old_level)) + 1
    if klass:
        character["features"] = class_features_at(klass["name"], new_level, classes)
    return {
        "level": new_level,
        "hp_gain": gain,
        "hp_max": character["hp_max"],
        "hit_die": f"d{sides}",
        "prof": prof_bonus(new_level),
        "features": character.get("features", []),
    }


def rest(character: dict, kind: str, hit_die_sides: int, dice: int = 1) -> dict:
    con = ability_mod(character.get("con", 10))
    if kind == "long":
        character["hp_current"] = int(character.get("hp_max", 1))
        character["temp_hp"] = 0
        character["hit_dice_left"] = max(1, int(character.get("level", 1)) // 2)
        return {"kind": "long", "hp_current": character["hp_current"], "hit_dice_left": character["hit_dice_left"]}
    # short rest: spend the requested number of hit dice (default one), never more than are left
    left = int(character.get("hit_dice_left", 0))
    spent = max(0, min(int(dice), left))
    healed = 0
    for _ in range(spent):
        healed += roll_die(hit_die_sides) + con
    healed = max(0, healed)
    character["hp_current"] = min(int(character.get("hp_max", 1)), int(character.get("hp_current", 1)) + healed)
    character["hit_dice_left"] = left - spent
    return {"kind": "short", "healed": healed, "spent": spent,
            "hit_dice_left": character["hit_dice_left"], "hp_current": character["hp_current"]}


def encumbrance(total_weight: float, strength: int) -> dict:
    capacity = strength * 15
    push = strength * 30
    if total_weight > push:
        status = "immobile"
    elif total_weight > capacity:
        status = "heavily encumbered"
    elif total_weight > strength * 10:
        status = "encumbered"
    else:
        status = "unencumbered"
    return {"weight": round(total_weight, 2), "capacity": capacity, "push": push, "status": status}


def roll_stats(method: str = "standard", rng: random.Random | None = None) -> list[int]:
    rng = rng or random
    if method == "roll":
        stats = []
        for _ in range(6):
            dice = sorted((roll_die(6, rng) for _ in range(4)), reverse=True)[:3]
            stats.append(sum(dice))
        return stats
    return list(STANDARD_ARRAY)


def point_buy_valid(scores: list[int]) -> bool:
    if len(scores) != 6 or any(s < 8 or s > 15 for s in scores):
        return False
    return sum(POINT_BUY_COST.get(s, 99) for s in scores) <= 27
