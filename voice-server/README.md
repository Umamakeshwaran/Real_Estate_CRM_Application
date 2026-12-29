# Uyron voice server

Holds the spoken conversation: it listens, asks the CRM what to say, and speaks the answer. It runs on your own machine and sends nothing to outside AI services.

## Try it now, free

```
py -m pip install aiohttp numpy
npm run voice:demo
```

Open http://127.0.0.1:8100 and press **Answer**. This uses a temporary CRM with made-up clients. Your own CRM is not touched and no phone rings.

On this kind of computer you **type** the client's words. Replies are spoken by the voices installed in Windows. English is there already. Tamil and Hindi replies appear as text until you add their voices.

### Hear Tamil and Hindi

Free, from Microsoft, and it works offline. In Windows: **Settings > Time & Language > Speech > Manage voices > Add voices**, choose **Tamil (India)** or **Hindi**, and press **Add**. When it has finished, press **Refresh** on the test phone. **Test sound** there checks your speaker. These voices are for trying the conversation on this computer. They sound robotic, and are not meant for real calls.

The assistant asks again when the speech model repeats one sentence over and over, or is only guessing. After three misses in a row a person is asked to call. Requests to stop or to speak to a person always go through. A clear sentence that has nothing to do with the question is still accepted as an answer.

Use headphones if you can. The assistant ignores the quiet echo of its own voice, but a loud speaker close to the microphone can still make it interrupt itself.

### Speak instead of typing, in English and Tamil

A one-time free download of about 584 MB for English and 493 MB more for Tamil, then it works offline. From this folder, in PowerShell:

```
py -m venv .venv-ears
.venv-ears\Scripts\python -m pip install --only-binary :all: faster-whisper==1.2.1 aiohttp==3.14.5 numpy==2.6.0
.venv-ears\Scripts\hf download Systran/faster-whisper-small.en --revision d1d751a5f8271d482d14ca55d9e2deeebbae577f --local-dir models/whisper-small.en
```

For Tamil, also run:

```
.venv-ears\Scripts\hf download sulabhkatiyar/indicconformer-120m-onnx ta/model.onnx ta/vocab.json --revision 16f1697d0631c9bb88e371fca24577efe0aa8617 --local-dir models/tamil-download
move models\tamil-download\ta models\indicconformer-ta
(Get-FileHash models\indicconformer-ta\model.onnx).Hash -eq '5770cfa60b7c528cb51c1c863e07ee2e3f47d66005ffb587399caea3f6338cad'
```

The last line must say `True`. The model is IndicConformer by AI4Bharat (MIT licence), in a copy converted by another Hugging Face user (CC BY 4.0).

`npm run voice:demo` then uses it by itself. Open the test phone in Chrome or Edge and allow the microphone when asked. The browser pane inside the Claude app blocks microphones. Hindi calls are still typed. Natural Tamil and Hindi voices need the graphics card described in the [plan](../docs/AI_CALLING_PLAN.md).

**Tamil accuracy with real people has not been measured.** With the Windows Tamil voice, 12 of 20 short sentences came back exactly right, and 10 to 12 of 20 with room noise added. The same sentences were used to choose a setting. It is quick (about 0.2 seconds a sentence on an Intel i7-6820HQ), and it writes nothing for silence or steady noise. English words come back in Tamil letters, such as "ஸ்டாப்", and the CRM understands the common ones. Both models together use about 0.9 GB of memory.

English, measured on the same laptop, using computer-made American voices and 18 sentences, each once clean and once in noisy phone quality:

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
| Tamil speech recognition on an ordinary computer | Connected. **Accuracy unknown until people test it** |
| Tamil and Hindi speech recognition and voice on a graphics card | Written in `worker.py`, **never run on a graphics card** |
| Detecting speech on noisy calls | Basic. Compares loudness with the background, so noise may confuse it. Replace with Silero VAD on the graphics machine |
| Phone line for staff tests (Plivo) | Tested with a simulated phone company on this computer. **No real call has been made** |
| Live transfer, recording | **Not built** |

## Files

| File | Job |
|---|---|
| `server.py` | Test phone and settings. Answers this computer only |
| `call.py` | The conversation: turns, interruptions, silence, failures |
| `turns.py` | Finds where the client starts and stops talking |
| `telephone.py` | Rings staff phones and connects their sound and keys. Off without its settings |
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

## Questions from the client

The assistant can answer "where is it?", "what does it cost?", "how big is it?", "is anything left?" and "is it RERA registered?".

1. The CRM's own rules read the words first. "Yes", "60 lakhs", a day and time, or "stop" never wait for a model.
2. If they cannot tell, a small language model picks one label, such as `price` ([mind.py](mind.py)). It never writes what the client hears.
3. The CRM answers in fixed wording with facts from the project linked to the lead ([questions.ts](../server/src/questions.ts)), then asks its own question again. Anything it does not know goes to the advisor as a follow-up.
4. When something sounds like a request to stop the calls but is not clear, the assistant asks "Should we stop calling you?". Only a clear "no" goes on with the call.
5. Talk that has nothing to do with the call is asked about once, then left out of the record.

`npm run voice:demo` uses this when Ollama is running and has `gemma4:e2b` (`ollama pull gemma4:e2b`, 4.6 GB). Otherwise, set `MIND_URL` and `MIND_MODEL`. Without them the call follows the fixed script.

Measured on an Intel i7-6820HQ, processor only: about 0.8 seconds a label, and 22 of 25 sentences right that had not been used to tune it. These were typed, not spoken.

**Tamil stop requests**, spoken by the Windows voice with and without noise, 8 phrases not used for tuning, 40 clips: 32 were caught or checked with the client, 5 were asked again and 3 were missed. This is not safe enough on its own, so there is also a key.

## Press 9 to stop the calls

The opening line tells the client to press 9. On the test phone, use the **Press 9** button or the 9 key on the keyboard. It works at any moment, also over the opening line, and does not use speech recognition or the language model. The CRM records the opt-out, withdraws the consent and cancels the client's other waiting calls. It is saved even if the client hangs up straight away, and the assistant confirms it only after it is saved.

On a real phone the 9 key does the same.

Names of projects and places are read as they are written in the CRM, also in Tamil calls.

## Ring a staff member's phone

Off by default. It needs a paid phone company account (Plivo) with a calling number, and an https address that leads to this computer. Costs and steps are in the [phone line plan](../docs/AI_CALLS_PHONE_AND_CONSENT.md).

1. Copy `.env.example` to `.env` in this folder and fill it in yourself. Git ignores that file. Never put the values in chat or on GitHub.
2. List at most 10 staff in `STAFF_NUMBERS`, only people who agreed to be called.
3. Point the https address at **port 8110 only**. That port serves only the phone company. Never expose 8100, the test phone.
4. Run `npm run voice:demo`, choose a person on the test phone page and press **Ring** next to a call.

What keeps it safe:

- It can ring only the numbers in `STAFF_NUMBERS`. The page sends a place in that list, and the CRM sends no phone numbers at all.
- It rings one phone at a time, between 9 am and 9 pm India time, after you confirm. A call ends after 7 minutes at most.
- Requests without the phone company's signature are refused.
- It uses practice calls. Live calling in the CRM stays locked.

Use it with the demo's made-up clients. With a practice call from your own CRM, the answers and a press of 9 would be saved on that real client.

If nobody answers or the line is busy, the page says so and the practice call stays in the list. This is not recorded in the CRM. If voicemail answers, the assistant talks to it and the call is charged.

Recognition on simulated phone sound, 12 short sentences in each language spoken by Windows voices:

| Exactly right | Computer sound | Phone sound | Phone sound with noise |
|---|---|---|---|
| English | 8 of 12 | 7 of 12 | 7 of 12 |
| Tamil | 9 of 12 | 8 of 12 | 8 of 12 |

Many misses are only a different spelling, such as "60" for "sixty". Real voices on real mobile networks will do worse, and have not been measured.

## More than one call at once

The test phone takes one call at a time. Set `MAX_CALLS` to allow more, for example `MAX_CALLS=4`. Measurements for the development machine are in [the calling plan](../docs/AI_CALLING_PLAN.md#this-development-machine).

## Tests

```
py -m unittest test_voice test_telephone
```
