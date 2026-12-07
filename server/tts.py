"""Offline character speech using the Windows SAPI voices already on this PC.

Falls back cleanly: if synthesis fails, the API returns an error and the browser
uses its built-in speechSynthesis voices instead.
"""
from __future__ import annotations

import hashlib
import html
import json
import subprocess
import tempfile
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
AUDIO_DIR = BASE_DIR / "audio"
SCRIPT = Path(__file__).resolve().parent / "tts_gen.ps1"
POWERSHELL = "powershell"

_voice_cache: list[dict] | None = None


def _run_ps(args: list[str], timeout: int = 60) -> subprocess.CompletedProcess:
    return subprocess.run(
        [POWERSHELL, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", *args],
        capture_output=True, text=True, timeout=timeout,
    )


def list_voices(force: bool = False) -> list[dict]:
    global _voice_cache
    if _voice_cache is not None and not force:
        return _voice_cache
    cmd = (
        "Add-Type -AssemblyName System.Speech; "
        "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; "
        "$s.GetInstalledVoices() | ForEach-Object { $_.VoiceInfo } | "
        "Select-Object Name,Culture,Gender,Age | ConvertTo-Json -Compress"
    )
    try:
        proc = _run_ps(["-Command", cmd], timeout=25)
        raw = (proc.stdout or "").strip()
        if not raw:
            raise RuntimeError(proc.stderr.strip() or "no voices returned")
        data = json.loads(raw)
        if isinstance(data, dict):
            data = [data]
        voices = []
        for v in data:
            culture = v.get("Culture") or {}
            if isinstance(culture, dict):
                culture = culture.get("Name", "en-US")
            voices.append({
                "name": v.get("Name", ""),
                "culture": str(culture),
                "gender": v.get("Gender", ""),
                "age": v.get("Age", ""),
            })
        _voice_cache = voices
    except Exception:
        _voice_cache = []
    return _voice_cache


def synthesize(text: str, voice: str = "", rate: int = 0, pitch: int = 0, volume: int = 100) -> dict:
    text = (text or "").strip()
    if not text:
        raise ValueError("Nothing to speak")
    if len(text) > 4000:
        text = text[:4000]
    rate = max(-10, min(10, int(rate)))
    pitch = max(-50, min(50, int(pitch)))
    volume = max(0, min(100, int(volume)))

    key = hashlib.sha1(f"{text}|{voice}|{rate}|{pitch}|{volume}".encode("utf-8")).hexdigest()[:20]
    AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    out = AUDIO_DIR / f"voice-{key}.wav"
    if out.exists() and out.stat().st_size > 1000:
        return {"url": f"/audio/{out.name}", "cached": True, "voice": voice}

    escaped = html.escape(text)
    ssml = (
        "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'>"
        f"<prosody rate='{rate * 10:+d}%' pitch='{pitch:+d}%' volume='{volume}'>"
        f"{escaped}</prosody></speak>"
    )
    with tempfile.TemporaryDirectory(prefix="emberink-tts-") as tmp:
        ssml_path = Path(tmp) / "speech.ssml"
        ssml_path.write_text(ssml, encoding="utf-8")
        proc = _run_ps([
            "-File", str(SCRIPT),
            "-SsmlPath", str(ssml_path),
            "-OutPath", str(out),
            "-Voice", voice or "",
            "-Rate", str(rate),
        ], timeout=90)
    if proc.returncode != 0 or not out.exists() or out.stat().st_size < 1000:
        detail = (proc.stderr or proc.stdout or "").strip()
        raise RuntimeError(f"Windows speech synthesis failed: {detail[:400]}")
    return {"url": f"/audio/{out.name}", "cached": False, "voice": voice}


def cleanup(max_files: int = 400) -> None:
    if not AUDIO_DIR.exists():
        return
    files = sorted(AUDIO_DIR.glob("voice-*.wav"), key=lambda p: p.stat().st_mtime, reverse=True)
    for old in files[max_files:]:
        try:
            old.unlink()
        except OSError:
            pass
