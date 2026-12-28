# Voice test

Finds out whether open speech and language models understand your clients' Tamil, Hindi and English well enough, before you spend on phone lines or hardware. It is phase 1 of [the calling plan](../docs/AI_CALLING_PLAN.md).

No phone calls are made. Nothing here changes the CRM.

## Step 1: Collect recordings

1. Open `recording-script.html` in a browser and print it, or save it as a PDF and send it to your speakers.
2. Ask at least one speaker for each language. **Two or three Tamil speakers** give a much better answer. One speaker reads 12 lines, which takes about 5 minutes.
3. Keep each signed consent page.
4. Have a native speaker look over the Tamil and Hindi lines first. They were written by AI.

## Step 2: Put the files in place

Make one folder for each speaker inside `voice-test/recordings`. Use `p1`, `p2` and so on, not real names. Name each file with its line number:

```
voice-test/recordings/p1/ta01.m4a
voice-test/recordings/p1/ta02.m4a
voice-test/recordings/p2/hi01.m4a
```

Any common audio type works. Git ignores this folder, so recordings are never uploaded to GitHub.

Check them from the project folder:

```powershell
py voice-test/voicetest.py check
```

It lists missing, silent, very short and wrongly named files. Fix those before renting anything.

## Step 3: Rent the machine

This is the first step that costs money.

- **Machine:** L40S with 48 GB, Ubuntu 22.04 or 24.04, an image that includes CUDA, and 100 GB of free disk. Listed at ₹102 an hour plus GST on 28 December 2026.
- **Hugging Face account (free):** sign in on the website and accept the terms on the [IndicConformer page](https://huggingface.co/ai4bharat/indic-conformer-600m-multilingual). Create a read-only access token.

Copy this folder over, using your machine's address:

```powershell
scp -r voice-test ubuntu@MACHINE_ADDRESS:~/voice-test
```

Then, on the rented machine:

```bash
cd ~/voice-test && bash setup.sh
```

The first time, it stops and shows the Hugging Face sign-in command. Run that, then run `bash setup.sh` again. It downloads about 40 GB.

## Step 4: Run the test

On the rented machine:

```bash
bash run.sh
```

Back on your computer, copy the results and add the CRM's own check:

```powershell
scp -r ubuntu@MACHINE_ADDRESS:~/voice-test/results voice-test/
```

```powershell
npx tsx voice-test/crm-check.ts
```

```powershell
py voice-test/voicetest.py report
```

**Then delete the rented machine and its disk.** Stopping it may still cost money, and it holds the recordings.

## Step 5: Read the result

1. Three people listen to the `-phone.wav` files in `results/voice` and score them in `results/listen.csv`.
2. Run the report command again.
3. Open `results/REPORT.md`. The first table shows pass or fail for each language.
4. Read every reply in the language model tables. The program flags unknown numbers, but only a person can judge the rest.

When finished, delete `recordings`, `work` and `results` as promised in the consent.

## What this test cannot tell you

- Reading a script is easier to understand than real conversation. Only two lines for each language are in the speaker's own words.
- The phone sound is made by software. Real calls can be worse.
- Twelve lines from one speaker is an early sign, not proof.
- Speed is measured on the L40S. A cheaper card will be slower.

## For developers

```powershell
py -m unittest discover voice-test
```

The tests need ffmpeg only. Change lines in `phrases.json`, then run `py voice-test/voicetest.py script` to rebuild the recording page.
