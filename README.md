# Ember & Ink

A local, offline D&D 5e campaign console. Everything runs on this PC: no accounts, no cloud, no API keys. Character creation, inventory, battle maps with fog of war, initiative/combat, world notes, campaign journal, dice, and spoken character voices via the Windows speech engine.

## Quick start

Double-click **`start.bat`** (or run **`run.ps1`** in PowerShell).

It starts the local server at <http://127.0.0.1:8765> and opens your browser. Press `Ctrl+C` in the console to stop it.

Requirements: Python 3.10+ with the packages already on this machine (`fastapi`, `uvicorn`). No npm, no build step, no internet.

The first launch creates `data/emberink.db` and seeds a ready-to-play demo campaign, **The Ember Crown**, with three level-3 heroes, a fogged courtyard map, goblins, NPCs, quests, and journal entries. Delete a campaign from the campaign menu to start fresh; new campaigns begin empty (or with the demo if you tick the seed box).

## What is in it

| Area | What you can do |
| --- | --- |
| **Party** | Guided creation wizard (race, subrace, class, background, level, abilities, skills, voice), auto HP/AC/proficiency/features/spells/starting gear. Character sheets with click-to-toggle skill proficiency, HP controls, conditions, rests, level-up, features, spells, editing. |
| **Inventory** | Per-character packs, catalog of 107 SRD items or custom entries, quantity, weight, cost, equipped/attuned, container, coin, encumbrance bar, item transfer between characters. |
| **Maps** | Multiple maps per campaign, square grid, uploaded map images (stored in SQLite), tokens for party/custom monsters, drag to move, HP rings, hidden tokens, fog-of-war painting, reveal/reset, 5-ft distance measure, live persistence. |
| **Combat** | Encounter builder from the party and 20 SRD monsters, automatic initiative, round/turn tracker, damage/heal with character-sheet HP sync, conditions, combat log, pause/resume/end. |
| **World** | NPCs with dispositions, public notes and DM secrets; quest board with statuses; locations; campaign journal. Every NPC and PC has a voice profile. |
| **Speech** | Per-character Windows SAPI voice, rate, pitch, and volume. Narrator drawer with campaign default voice. Generates cached WAV files through PowerShell `System.Speech`; falls back to the browser's `speechSynthesis` if needed. |
| **Campaigns** | Multiple campaigns, session counter, DM notes, JSON export/import (full graph: characters, inventory, maps, tokens, encounters, world), delete. |
| **Dice** | d4–d100 tray, arbitrary expressions (`2d6+3`, `4d6kh3`), advantage/disadvantage, crit detection, persisted roll log. |

## Speech

Voices come from Windows. The machine currently exposes **Microsoft David Desktop** and **Microsoft Zira Desktop**; both appear in each character's Voice panel. The server synthesizes to `audio/voice-*.wav` and the browser plays it, so speech works even in browsers without good local voices. If synthesis fails, the UI automatically uses the browser's built-in voices. The cache is capped at 400 clips.

To hear a character: open their sheet → **Speak**, or use the speaker button on their card / the NPC card. The narrator drawer is in the top bar (keyboard `N`); the dice tray is `D`.

## Architecture

```
index.html            shell + icon sprite (existing design, extended)
css/app.css           dark tabletop theme, responsive
js/api.js             fetch wrapper
js/ui.js              DOM helpers, modal, toasts, dice labels, speech engine
js/core.js            state, loading, router, shell, campaign menu, journal
js/views-*.js         dashboard, characters, wizard, inventory, maps, combat, world
server/app.py         FastAPI routes + static serving
server/db.py          SQLite schema, helpers, demo seed
server/rules.py       dice parser, 5e math, rests, level-up, encumbrance
server/srd.py         offline SRD reference data (9 races, 12 classes, 107 items, 58 spells, 20 monsters)
server/tts.py         Windows SAPI bridge + WAV cache
server/tts_gen.ps1    System.Speech PowerShell worker
tests/test_api.py     12 end-to-end API tests
```

- Database: `data/emberink.db` (SQLite, WAL). Back it up by copying the file; or use **Campaign menu → Export**.
- Uploaded map images live inside the database as data URLs.
- The server binds to `127.0.0.1` only. There is no authentication because nothing is exposed to the network.
- Port can be changed with `EMBERINK_PORT`; database with `EMBERINK_DB`.

## Tests

```powershell
cd C:\Users\bobnm\Projects\dnd
python -m unittest discover -s tests -v
```

The suite creates a throwaway database, then covers health/SRD, demo seed, character math, level-up/rests, inventory/transfer/encumbrance, tokens/fog, encounter HP sync, dice rules, world CRUD, export/import, static assets, and speech voice discovery.

## API sketch

`GET /api/health`, `GET /api/srd`, `GET/POST /api/campaigns`, `PATCH/DELETE /api/campaigns/{id}`, `GET /api/campaigns/{id}/export`, `POST /api/campaigns/import`,
characters CRUD + `/level-up` + `/rest`, inventory CRUD + `/transfer`, maps/tokens/fog, encounters + `/next` + `/damage`, world collections (`npcs`, `quests`, `locations`, `journal`), `POST /api/roll`, `GET /api/tts/voices`, `POST /api/tts`.

Interactive docs: <http://127.0.0.1:8765/docs> while the server runs.
