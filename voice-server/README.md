# Uyron voice server

Holds the spoken conversation: it listens, asks the CRM what to say, and speaks the answer. It runs on your own machine and sends nothing to outside AI services.

## Try it now, free

```
py -m pip install aiohttp numpy
npm run voice:demo
```

Open http://127.0.0.1:8100 and press **Answer**. This uses a temporary CRM with made-up clients. Your own CRM is not touched and no phone rings.

On this kind of computer you **type** the client's words. English replies are spoken in the voice built into Windows; Tamil and Hindi replies appear as text.

### Speak instead of typing, in English

A one-time free download of about 584 MB, then it works offline. From this folder, in PowerShell:

```
py -m venv .venv-ears
.venv-ears\Scripts\python -m pip install --only-binary :all: faster-whisper==1.2.1 aiohttp==3.14.5 numpy==2.6.0
.venv-ears\Scripts\hf download Systran/faster-whisper-small.en --revision d1d751a5f8271d482d14ca55d9e2deeebbae577f --local-dir models/whisper-small.en
```

`npm run voice:demo` then uses it by itself. Allow the microphone when the browser asks. Tamil and Hindi calls are still typed: hearing and speaking them needs the graphics card described in the [plan](../docs/AI_CALLING_PLAN.md).

Measured on a laptop with an Intel i7-6820HQ, using computer-made American voices and 18 sentences, each once clean and once in noisy phone quality:

| | Result |
|---|---|
| Key words right | 32 of 36. All four misses were area names (Velachery, Sholinganallur) |
| Time to understand one sentence | About 0.7 seconds |
| Pause before a reply | About 1.8 seconds, including 0.6 seconds to be sure the client has finished |
| Silence and steady noise | No invented words |

12 of the 18 sentences were also used to choose the settings, so expect real results to be lower. **Indian accents have not been measured.** List your own areas in the `EARS_AREAS` setting to help it spell them.

## What works

| | State |
|---|---|
| Opening line saying it is automated, always heard in full | Tested |
| Questions, site visit read back and booked, summary, lead status, next follow-up | Tested in English, Tamil and Hindi with typed words |
| "Stop" and "agent" | Tested |
| Client interrupts, stays silent, hangs up, or is not understood | Tested with made-up sound |
| Voice server or CRM link fails during a call | Tested. The client's sales agent gets an urgent call-back task |
| English speech recognition on an ordinary computer | Tested with a computer-made voice, up to a booked visit. **Not tested with a person or a microphone** |
| Tamil and Hindi speech recognition and voice | Written in `worker.py`, **never run on a graphics card** |
| Detecting speech on noisy calls | Basic. Compares loudness with the background, so noise may confuse it. Replace with Silero VAD on the graphics machine |
| Phone line, live transfer, recording, several calls at once | **Not built** |

## Files

| File | Job |
|---|---|
| `server.py` | Test phone and settings. Answers this computer only |
| `call.py` | The conversation: turns, interruptions, silence, failures |
| `turns.py` | Finds where the client starts and stops talking |
| `crm.py` | The only link to the CRM |
| `engines.py`, `worker.py` | Connect the speech models. Each model runs as its own small program, so either can be swapped |
| `demo.ts` | The free demo above |

What to say, consent checks, opt-outs and bookings stay in the CRM (`server/src/dialogue.ts` and `voice.ts`).

## On the graphics machine

Run `../voice-test/setup.sh` first. It installs the models. Then:

```
cd voice-test
.venv-tools/bin/uv pip install -p .venv-stt aiohttp numpy
.venv-tools/bin/uv pip install -p .venv-tts aiohttp
cd ../voice-server
../voice-test/.venv-stt/bin/python worker.py hear &
../voice-test/.venv-tts/bin/python worker.py speak &
CRM_URL=... VOICE_BRIDGE_SECRET=... EARS_URL=http://127.0.0.1:8101 VOICE_URL=http://127.0.0.1:8102 ../voice-test/.venv-stt/bin/python server.py
```

The test phone answers only its own machine, so reach it from your desk through SSH: `ssh -L 8100:127.0.0.1:8100 user@machine`. Use the same `VOICE_BRIDGE_SECRET` as the CRM and never put it in a file that goes to GitHub.

## Tests

```
py -m unittest test_voice
```
