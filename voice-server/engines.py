"""Connects the call to a speech engine. Each engine is a separate program on this machine (see worker.py), so either can be replaced."""
import asyncio, os, subprocess, tempfile, wave
from pathlib import Path
import aiohttp
import numpy as np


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
VOICES = """$null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer,Windows.Media.SpeechSynthesis,ContentType=WindowsRuntime]
$all = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices
"""
SAY = VOICES + """Add-Type -AssemblyName System.Runtime.WindowsRuntime
$voice = $all | Where-Object { $_.Language -like "$env:SAY_LANG-*" } | Sort-Object { $_.Language -ne "$env:SAY_LANG-IN" } | Select-Object -First 1
if (-not $voice) { exit }
$s = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
$s.Voice = $voice
$wait = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
$task = $wait.MakeGenericMethod([Windows.Media.SpeechSynthesis.SpeechSynthesisStream]).Invoke($null, @($s.SynthesizeTextToStreamAsync($env:SAY_TEXT)))
$sound = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($task.GetAwaiter().GetResult())
$file = [System.IO.File]::Create($env:SAY_FILE); $sound.CopyTo($file); $file.Dispose()"""


async def powershell(script, **env):
    done = await asyncio.to_thread(subprocess.run, ["powershell", "-NoProfile", "-NonInteractive", "-Command", script], check=True, timeout=20,
                                   capture_output=True, env={**os.environ, **env})
    return done.stdout.decode("ascii", "ignore")


async def windows_languages():
    """The languages Windows can speak right now, for example {"en", "ta"}."""
    return {line.strip()[:2] for line in (await powershell(VOICES + "$all | ForEach-Object { $_.Language }")).splitlines() if line.strip()}


SPOKEN = {}  # the assistant says the same sentences on every call, so each is made once and kept in memory only


async def windows_voice(text, lang):
    """A voice installed in Windows, an Indian one if there is a choice. Free and offline, for trying the conversation only."""
    audio = SPOKEN.get((lang, text)) or await windows_sound(text, lang)
    if audio:
        SPOKEN[lang, text] = audio
        if len(SPOKEN) > 100:
            del SPOKEN[next(iter(SPOKEN))]
    for i in range(0, len(audio), 4800):
        yield audio[i:i + 4800]


async def windows_sound(text, lang):
    with tempfile.TemporaryDirectory() as folder:
        file = Path(folder) / "say.wav"
        await powershell(SAY, SAY_FILE=str(file), SAY_TEXT=text, SAY_LANG=lang)
        if not file.exists():
            return b""  # Windows has no voice for this language, so the words are only shown
        with wave.open(str(file)) as w:
            rate, sound = w.getframerate(), np.frombuffer(w.readframes(w.getnframes()), "<i2")
    loud = np.flatnonzero(np.abs(sound.astype(int)) > 200)
    sound = sound[:loud[-1] + rate // 10] if len(loud) else sound  # Windows adds a long silence at the end
    count = len(sound) * 24000 // rate
    return np.interp(np.arange(count) * rate / 24000, np.arange(len(sound)), sound).astype("<i2").tobytes()
