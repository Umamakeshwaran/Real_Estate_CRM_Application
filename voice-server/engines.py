"""Connects the call to a speech engine. Each engine is a separate program on this machine (see worker.py), so either can be replaced."""
import asyncio, os, subprocess, tempfile, wave
from pathlib import Path
import aiohttp


def ears(session, url):
    async def hear(audio, lang):
        async with session.post(f"{url}/hear", params={"lang": lang}, data=audio, timeout=aiohttp.ClientTimeout(total=20)) as r:
            r.raise_for_status()
            return (await r.json())["text"]
    return hear


def voice(session, url):
    async def speak(text, lang):
        async with session.post(f"{url}/speak", json={"text": text, "lang": lang}, timeout=aiohttp.ClientTimeout(total=60, sock_read=10)) as r:
            r.raise_for_status()
            rest = b""
            async for chunk in r.content.iter_chunked(4800):
                chunk = rest + chunk
                rest = chunk[len(chunk) - len(chunk) % 2:]
                if len(chunk) > 1:
                    yield chunk[:len(chunk) - len(chunk) % 2]
    return speak


# The text goes in through the environment, never into the command, so nothing in it can run.
SAPI = """Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$f = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(24000, 'Sixteen', 'Mono')
$s.SetOutputToWaveFile($env:SAY_FILE, $f); $s.Speak($env:SAY_TEXT); $s.Dispose()"""


async def windows_voice(text, lang):
    """The English voice built into Windows. Free and offline, for trying the conversation only."""
    if lang != "en":
        return
    with tempfile.TemporaryDirectory() as folder:
        file = Path(folder) / "say.wav"
        await asyncio.to_thread(subprocess.run, ["powershell", "-NoProfile", "-NonInteractive", "-Command", SAPI], check=True, timeout=20,
                                capture_output=True, env={**os.environ, "SAY_FILE": str(file), "SAY_TEXT": text})
        with wave.open(str(file)) as w:
            audio = w.readframes(w.getnframes())
    for i in range(0, len(audio), 4800):
        yield audio[i:i + 4800]
