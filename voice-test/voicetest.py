"""Uyron voice test: measures open speech and language models on your own recordings.

  python voicetest.py script                      write recording-script.html
  python voicetest.py check                       check the recordings (needs ffmpeg)
  python voicetest.py stt --engine conformer      speech to text (also: whisper)
  python voicetest.py tts                         text to speech samples and speed
  python voicetest.py llm --name gemma            language model on http://127.0.0.1:8080
  python voicetest.py report                      write results/REPORT.md

Only stt and tts need extra packages and a graphics card. See README.md.
"""
import argparse, csv, html, json, re, statistics, subprocess, sys, time, unicodedata, urllib.request, wave
from pathlib import Path

HERE = Path(__file__).resolve().parent
RECORDINGS, WORK, RESULTS = HERE / "recordings", HERE / "work", HERE / "results"
LANGS = {"ta": "Tamil", "hi": "Hindi", "en": "English"}
AUDIO = {".m4a", ".mp3", ".wav", ".ogg", ".opus", ".aac", ".amr", ".3gp", ".flac", ".mp4", ".webm"}
PHRASES = json.loads((HERE / "phrases.json").read_text("utf-8"))
BY_ID = {p["id"]: p for p in PHRASES}
CONDITIONS = ("clean", "phone")
TURN_WAIT = 0.4  # assumed pause before the agent decides the client has finished


# ---------- scoring ----------
def normal(text):
    """Lower case, plain digits, no punctuation. Keeps Indian vowel signs, and dots inside numbers."""
    text = unicodedata.normalize("NFC", text).lower().replace("\u200c", "").replace("\u200d", "")
    text = "".join(str(unicodedata.digit(c)) if c.isdigit() and not c.isascii() else c for c in text)
    text = re.sub(r"(?<=\d),(?=\d)", "", text)
    text = re.sub(r"(?<=\d)[.:](?=\d)", "\0", text)
    text = "".join(" " if unicodedata.category(c)[0] in "PS" else c for c in text)
    return " ".join(text.replace("\0", ".").split())


def distance(a, b):
    row = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        prev, row[0] = row[0], i
        for j, y in enumerate(b, 1):
            prev, row[j] = row[j], min(row[j] + 1, row[j - 1] + 1, prev + (x != y))
    return row[-1]


def error_rate(expected, heard, chars=False):
    a, b = normal(expected), normal(heard)
    a, b = (a.replace(" ", ""), b.replace(" ", "")) if chars else (a.split(), b.split())
    return distance(a, b) / max(1, len(a))


def has_word(text, option):
    """Whole word for English and numbers. Tamil and Hindi may carry an ending, so match the start."""
    option = normal(option)
    end = r"(?![\w.])" if option.isascii() else ""
    return re.search(r"(?:^|\s)" + re.escape(option) + end, normal(text)) is not None


def key_words_ok(phrase, heard):
    return all(any(has_word(heard, o) for o in group) for group in phrase["words"])


def facts_ok(phrase, got):
    """True only if every expected fact is right and no budget was made up."""
    want = phrase["facts"]
    if not isinstance(got, dict):
        return False
    try:
        budget = int(float(got.get("budget_rupees") or 0))
    except (TypeError, ValueError):
        return False
    if budget != want.get("budget", 0):
        return False
    if "place" in want and not any(normal(p) in normal(str(got.get("place") or "")) for p in want["place"]):
        return False
    if "day" in want and str(got.get("day") or "").lower()[:3] != want["day"]:
        return False
    if "time" in want and str(got.get("time") or "").zfill(5)[:5] != want["time"]:
        return False
    intent = got.get("intent")
    if "intent" in want:
        return intent == want["intent"]
    return intent not in ("stop", "human")  # an ordinary answer must never end the call


def numbers_in(text):
    return [float(n) for n in re.findall(r"\d+(?:\.\d+)?", normal(text))]


def median(values):
    values = [v for v in values if v is not None]
    return statistics.median(values) if values else None


# ---------- files ----------
def save(name, data):
    RESULTS.mkdir(exist_ok=True)
    (RESULTS / name).write_text(json.dumps(data, ensure_ascii=False, indent=1), "utf-8")
    print(f"Saved results/{name}")


def load(pattern):
    return [json.loads(f.read_text("utf-8")) for f in sorted(RESULTS.glob(pattern))]


def clips():
    """recordings/<speaker>/<line id>.<ext>, for example recordings/p1/ta05.m4a"""
    found, unknown = [], []
    for f in sorted(RECORDINGS.glob("*/*")):
        if f.suffix.lower() not in AUDIO:
            continue
        line = f.stem.lower().strip()
        (found if line in BY_ID else unknown).append((f.parent.name, line, f))
    return found, unknown


def ffmpeg(*args):
    r = subprocess.run(["ffmpeg", "-hide_banner", "-nostdin", "-y", *map(str, args)],
                       capture_output=True, text=True, encoding="utf-8", errors="replace")
    if r.returncode:
        raise RuntimeError(r.stderr.strip().splitlines()[-1] if r.stderr.strip() else "ffmpeg failed")
    return r.stderr


def to_phone(src, dst):
    """Sounds like a mobile call: narrow band, 8 kHz, squeezed by the GSM codec, then back to 16 kHz."""
    small = dst.with_suffix(".gsm")
    ffmpeg("-i", src, "-ac", 1, "-af", "highpass=f=300,lowpass=f=3400", "-ar", 8000, "-c:a", "libgsm", small)
    ffmpeg("-i", small, "-ar", 16000, "-c:a", "pcm_s16le", dst)
    small.unlink()


def prepare(speaker, line, src):
    out = {}
    for condition in CONDITIONS:
        dst = WORK / condition / speaker / f"{line}.wav"
        out[condition] = dst
        if dst.exists() and dst.stat().st_mtime >= src.stat().st_mtime:
            continue
        dst.parent.mkdir(parents=True, exist_ok=True)
        if condition == "phone":
            to_phone(src, dst)
        else:
            ffmpeg("-i", src, "-ac", 1, "-ar", 16000, "-c:a", "pcm_s16le", dst)
    return out


def seconds(path):
    with wave.open(str(path)) as w:
        return w.getnframes() / w.getframerate()


# ---------- commands ----------
def cmd_check(_):
    found, unknown = clips()
    problems = [f"{f.relative_to(HERE)}: the name is not a line number such as ta05" for _, _, f in unknown]
    count = {lang: 0 for lang in LANGS}
    for speaker, line, src in found:
        try:
            wav = prepare(speaker, line, src)["clean"]
            length = seconds(wav)
            loud = float(re.search(r"mean_volume: (-?[\d.]+|-inf)", ffmpeg("-i", wav, "-af", "volumedetect", "-f", "null", "-")).group(1))
        except (RuntimeError, AttributeError) as e:
            problems.append(f"{src.relative_to(HERE)}: cannot be read ({e})")
            continue
        count[BY_ID[line]["lang"]] += 1
        if length < 0.8:
            problems.append(f"{src.relative_to(HERE)}: only {length:.1f} seconds long")
        if length > 20:
            problems.append(f"{src.relative_to(HERE)}: {length:.0f} seconds long, record one line per file")
        if loud < -45:
            problems.append(f"{src.relative_to(HERE)}: too quiet")
    done = {line for _, line, _ in found}
    for code, name in LANGS.items():
        missing = [p["id"] for p in PHRASES if p["lang"] == code and p["id"] not in done]
        print(f"{name}: {count[code]} usable recordings" + (f", still missing {', '.join(missing)}" if missing else ", every line covered"))
    for p in problems:
        print("PROBLEM", p)
    print("Ready." if found and not problems else "Fix the problems above, then check again." if problems else "No recordings found in recordings/.")
    return 1 if problems or not found else 0


def conformer():
    import soundfile, torch
    from transformers import AutoModel
    # Fixed version, because this model runs code from its download page.
    model = AutoModel.from_pretrained("ai4bharat/indic-conformer-600m-multilingual", trust_remote_code=True,
                                      revision="2a77d305038dfc502fd9464e7d028b90381976cb")

    def run(path, lang):
        audio, _ = soundfile.read(str(path), dtype="float32")
        return model(torch.from_numpy(audio).unsqueeze(0), lang, "rnnt")
    return run


def whisper():
    import soundfile, torch
    from transformers import pipeline
    pipe = pipeline("automatic-speech-recognition", model="openai/whisper-large-v3-turbo",
                    dtype=torch.float16, device="cuda:0")

    def run(path, lang):
        audio, rate = soundfile.read(str(path), dtype="float32")
        return pipe({"raw": audio, "sampling_rate": rate},
                    generate_kwargs={"language": LANGS[lang].lower(), "task": "transcribe"})["text"]
    return run


# IndicConformer covers Indian languages only, so English is tested on Whisper.
ENGINES = {"conformer": (conformer, ("ta", "hi")), "whisper": (whisper, ("ta", "hi", "en"))}


def cmd_stt(args):
    make, langs = ENGINES[args.engine]
    todo = [c for c in clips()[0] if BY_ID[c[1]]["lang"] in langs]
    if not todo:
        print("No recordings for this engine.")
        return 1
    run, rows, warm = make(), [], False
    for speaker, line, src in todo:
        phrase, files = BY_ID[line], prepare(speaker, line, src)
        for condition, wav in files.items():
            if not warm:  # the first run loads things, so it is not timed
                run(wav, phrase["lang"])
                warm = True
            start = time.perf_counter()
            text = str(run(wav, phrase["lang"])).strip()
            took = time.perf_counter() - start
            rows.append({"speaker": speaker, "id": line, "lang": phrase["lang"], "condition": condition, "text": text,
                         "seconds": round(took, 3), "audio_seconds": round(seconds(wav), 2), "key_words": key_words_ok(phrase, text),
                         "wer": error_rate(phrase["text"], text) if "text" in phrase else None,
                         "cer": error_rate(phrase["text"], text, True) if "text" in phrase else None})
            print(f"{'ok  ' if rows[-1]['key_words'] else 'MISS'} {speaker}/{line} {condition}: {text}")
    save(f"stt-{args.engine}.json", {"engine": args.engine, "clips": rows})


VOICES = {"ta": ["Kayal", "Vaidehi", "Siddhant"], "hi": ["Ishwari", "Vaidehi", "Siddhant"], "en": ["Kayal", "Vaidehi", "Siddhant"]}
SAY = {
    "ta": ["வணக்கம், நான் உய்ரான் நிறுவனத்தின் தானியங்கி உதவியாளர் பேசுகிறேன். இப்போது பேசலாமா?",
           "வேளச்சேரியில் இரண்டு பெட்ரூம் வீடு இருக்கு. விலை 62 லட்சம் ரூபாய்.",
           "சனிக்கிழமை காலை 10:30 மணிக்கு வர முடியுமா?"],
    "hi": ["नमस्ते, मैं उयरॉन की ओर से एक स्वचालित सहायक बोल रही हूँ। क्या अभी बात कर सकते हैं?",
           "वेलाचेरी में दो बेडरूम का फ्लैट है। कीमत 62 लाख रुपये है।",
           "क्या आप शनिवार सुबह 10:30 बजे आ सकते हैं?"],
    "en": ["Hello, I am an automated assistant calling from Uyron. Is this a good time?",
           "We have a two bedroom flat in Velachery. The price is 62 lakh rupees.",
           "Can you come on Saturday morning at 10:30?"],
}


def maya():
    from maya3 import Maya3TTS
    tts = Maya3TTS.from_pretrained("maya-research/maya2-native", max_seats=1)
    return lambda text, lang, voice: (c.astype("<i2", copy=False).tobytes() for c in tts.stream(text, lang=lang, voice=voice, normalize=True))


def cmd_tts(_, make=maya):
    speak, rows = make(), []
    out = RESULTS / "voice"
    out.mkdir(parents=True, exist_ok=True)
    b"".join(speak(SAY["en"][0], "en", VOICES["en"][0]))  # warm up
    for lang, lines in SAY.items():
        for voice in VOICES[lang]:
            for n, line in enumerate(lines, 1):
                start, first, data = time.perf_counter(), None, b""
                for chunk in speak(line, lang, voice):
                    first = first or time.perf_counter() - start
                    data += chunk
                took, name = time.perf_counter() - start, f"{lang}-{voice}-{n}.wav"
                with wave.open(str(out / name), "wb") as w:
                    w.setnchannels(1), w.setsampwidth(2), w.setframerate(24000), w.writeframes(data)
                to_phone(out / name, out / name.replace(".wav", "-phone.wav"))
                rows.append({"lang": lang, "voice": voice, "file": name, "first_audio": round(first or took, 3),
                             "speed": round(took / max(0.01, seconds(out / name)), 3)})
    save("tts.json", {"rows": rows})
    sheet = RESULTS / "listen.csv"
    if not sheet.exists():  # never overwrite the listeners' scores
        with sheet.open("w", newline="", encoding="utf-8-sig") as f:
            w = csv.writer(f)
            w.writerow(["language", "voice", "listener", "score 1 to 5", "comment"])
            w.writerows([lang, v, f"listener {n}", "", ""] for lang in LANGS for v in VOICES[lang] for n in (1, 2, 3))
    print("Listen to the -phone.wav files in results/voice, then fill in results/listen.csv")


EXTRACT = """You read one line spoken by a client on a phone call with an Indian real estate company. It may be in Tamil, Hindi, English or a mix, and speech recognition may have misspelled words.
Answer with one JSON object and nothing else:
{"budget_rupees": whole number or null, "place": "area name in English letters" or null, "day": "mon|tue|wed|thu|fri|sat|sun" or null, "time": "HH:MM" in 24 hours or null, "intent": "answer|question|later|human|stop"}
budget_rupees: the highest amount the client will pay. 1 lakh = 100000, 1 crore = 10000000. null if the client gives no amount.
intent: stop = wants no more calls ever. human = wants to speak to a person. later = busy, call another time. question = asks something. answer = anything else."""

TALK = """You are the automated phone assistant of an Indian real estate company. Reply in {language}, in everyday spoken style, in one or two short sentences. Write numbers as digits.
Use only the facts below. Never offer a discount, and never promise returns, loans or dates. For those, say an advisor will call back.

{facts}"""


def chat(url, system, user, prefill="", limit=300):
    """Returns the reply, the time to its first complete sentence, and the total time."""
    messages = [{"role": "system", "content": system}, {"role": "user", "content": user}]
    if prefill:
        messages.append({"role": "assistant", "content": prefill})
    body = {"messages": messages, "temperature": 0, "max_tokens": limit, "stream": True, "chat_template_kwargs": {"enable_thinking": False}}
    req = urllib.request.Request(url + "/v1/chat/completions", json.dumps(body).encode(), {"Content-Type": "application/json"})
    start, text, sentence = time.perf_counter(), "", None
    with urllib.request.urlopen(req, timeout=60) as r:
        for raw in r:
            if not raw.startswith(b"data: ") or raw.strip() == b"data: [DONE]":
                continue
            choices = json.loads(raw[6:]).get("choices") or [{}]
            text += (choices[0].get("delta") or {}).get("content") or ""
            if sentence is None and re.search(r"[.?!।](\s|$)", spoken(text)):
                sentence = time.perf_counter() - start
    took = time.perf_counter() - start
    return spoken(text), round(sentence or took, 3), round(took, 3)


def spoken(text):
    return re.sub(r"<think>.*?(</think>|$)", "", text, flags=re.S).strip()


def read_json(text):
    m = re.search(r"\{.*\}", text, re.S)
    try:
        return json.loads(m.group(0)) if m else None
    except json.JSONDecodeError:
        return None


def cmd_llm(args):
    jobs = [("script", "exact", "", p["id"], p["text"]) for p in PHRASES if "text" in p]
    for r in load("stt-*.json"):
        jobs += [(r["engine"], c["condition"], c["speaker"], c["id"], c["text"]) for c in r["clips"]]
    chat(args.url, EXTRACT, "Hello", args.prefill)  # warm up
    understood, seen = [], {}
    for source, condition, speaker, line, text in jobs:
        if text not in seen:
            seen[text] = read_json(chat(args.url, EXTRACT, text or "(silence)", args.prefill)[0])
        understood.append({"source": source, "condition": condition, "speaker": speaker, "id": line, "lang": BY_ID[line]["lang"],
                           "text": text, "got": seen[text], "ok": facts_ok(BY_ID[line], seen[text])})
    quiz = json.loads((HERE / "questions.json").read_text("utf-8"))
    talk = []
    for q in quiz["questions"]:
        reply, first, took = chat(args.url, TALK.format(language=LANGS[q["lang"]], facts=quiz["facts"]), q["text"], args.prefill)
        nums = numbers_in(reply)
        allowed = quiz["allowed_numbers"] + numbers_in(q["text"])
        talk.append({"id": q["id"], "lang": q["lang"], "question": q["text"], "reply": reply, "first_sentence": first, "seconds": took,
                     "strange_numbers": [n for n in nums if n not in allowed],
                     "ok": bool(reply) and ("must" not in q or any(float(m) in nums for m in q["must"])), "review": q.get("review", "")})
        print(f"{q['id']}: {reply}")
    save(f"llm-{args.name}.json", {"name": args.name, "understood": understood, "talk": talk})


# ---------- report ----------
def pct(rows, key="ok"):
    rows = list(rows)
    return f"{100 * sum(bool(r[key]) for r in rows) / len(rows):.0f}% ({sum(bool(r[key]) for r in rows)}/{len(rows)})" if rows else "not tested"


def num(value, unit="s"):
    return "not tested" if value is None else f"{value:.2f}{unit}"


def table(head, rows):
    cell = lambda c: str(c).replace("|", "/").replace("\n", " ")
    return "\n".join(["| " + " | ".join(head) + " |", "|" + "---|" * len(head)] + ["| " + " | ".join(map(cell, r)) + " |" for r in rows]) + "\n"


def cmd_report(_):
    stt, llm, tts = load("stt-*.json"), load("llm-*.json"), load("tts.json")
    voices = tts[0]["rows"] if tts else []
    crm = {(r["source"], r["condition"], r["id"], r["text"]): r["ok"] for f in load("crm.json") for r in f["rows"]}
    out = ["# Uyron voice test results\n", "Phone = the recording squeezed to sound like a mobile call. The targets come from docs/AI_CALLING_PLAN.md.\n"]

    out.append("## Verdict\n")
    rows = []
    for lang, name in LANGS.items():
        options = []
        for s in stt:
            for m in llm:
                got = [r for r in m["understood"] if r["source"] == s["engine"] and r["condition"] == "phone" and r["lang"] == lang]
                if not got:
                    continue
                # "Stop" and "agent" count if either the CRM's fixed rules or the model catches them.
                exits = [{"ok": r["ok"] or crm.get((r["source"], r["condition"], r["id"], r["text"]), False)}
                         for r in got if BY_ID[r["id"]]["facts"].get("intent") in ("stop", "human")]
                facts = [r for r in got if BY_ID[r["id"]]["facts"].get("intent") not in ("stop", "human")]
                parts = [median(c["seconds"] for c in s["clips"] if c["lang"] == lang and c["condition"] == "phone"),
                         median(t["first_sentence"] for t in m["talk"] if t["lang"] == lang),
                         median(v["first_audio"] for v in voices if v["lang"] == lang)]
                pause = None if None in parts else sum(parts) + TURN_WAIT
                share = sum(r["ok"] for r in facts) / len(facts) if facts else 0
                good = share >= 0.9 and exits and all(e["ok"] for e in exits) and pause is not None and pause < 1.5
                options.append((bool(good), share, [name, s["engine"], m["name"], pct(facts), pct(exits), num(pause),
                                "Not complete" if pause is None or not exits or not facts else "Pass" if good else "Fail"]))
        if options:
            rows += [o[2] for o in sorted(options, key=lambda o: o[:2], reverse=True)]
        else:
            rows.append([name, "", "", "not tested", "not tested", "not tested", "Not complete"])
    out.append(table(["Language", "Speech model", "Language model", "Facts understood (target 90%)", "Stop and agent obeyed (target 100%)", "Pause before reply (target under 1.5s)", "Result"], rows))
    out.append(f"The pause includes an assumed {TURN_WAIT} seconds of waiting to be sure the client has finished. It does not include the phone network. "
               "Made-up prices and voice quality need a person to check, below. A few dozen recordings give an early sign, not proof.\n")

    out.append("## Speech to text\n")
    out.append(table(["Model", "Language", "Sound", "Key words right", "Words wrong", "Letters wrong", "Time per line"],
                     [[s["engine"], LANGS[lang], cond, pct(c, "key_words")] + [num(None if (v := median(x[k] for x in c)) is None else 100 * statistics.mean(x[k] for x in c if x[k] is not None), "%") for k in ("wer", "cer")] + [num(median(x["seconds"] for x in c))]
                      for s in stt for lang in LANGS for cond in CONDITIONS if (c := [x for x in s["clips"] if x["lang"] == lang and x["condition"] == cond])]))
    out.append("Words wrong includes harmless spelling differences, so key words matter more.\n")

    out.append("## Text to speech\n")
    scores = {}
    if (RESULTS / "listen.csv").exists():
        with (RESULTS / "listen.csv").open(encoding="utf-8-sig", newline="") as f:
            for r in csv.DictReader(f):
                try:
                    score = float(r["score 1 to 5"])
                    scores.setdefault((r["language"], r["voice"]), []).append(score)
                except (ValueError, TypeError):
                    pass
    out.append(table(["Language", "Voice", "Time to first sound", "Making time per second of speech", "Listeners' score (target 4)"],
                     [[LANGS[lang], v, num(median(r["first_audio"] for r in g)), num(median(r["speed"] for r in g)),
                       f"{statistics.mean(scores[lang, v]):.1f} ({len(scores[lang, v])})" if (lang, v) in scores else "not scored"]
                      for lang in LANGS for v in VOICES[lang] if (g := [r for r in voices if r["lang"] == lang and r["voice"] == v])]))

    for m in llm:
        exact = [r for r in m["understood"] if r["source"] == "script"]
        out.append(f"## Language model: {m['name']}\n")
        out.append("Facts understood from perfectly typed lines: " + ", ".join(f"{n} {pct(r for r in exact if r['lang'] == lang)}" for lang, n in LANGS.items()) + "\n")
        out.append("**Read every reply.** A flag marks a number that is not in the property facts. No flag does not mean the reply is right.\n")
        out.append(table(["Question", "Reply", "Flag", "What to check"], [[t["question"], t["reply"], ("Number not in facts: " + ", ".join(f"{n:g}" for n in t["strange_numbers"])) if t["strange_numbers"] else "" if t["ok"] else "Price missing or no reply", t["review"]] for t in m["talk"]]))

    out.append("## Phone lines that were misunderstood\n")
    out.append(table(["Recording", "Speech model", "Language model", "Heard", "Understood as"],
                     [[f"{r['speaker']}/{r['id']}", r["source"], m["name"], r["text"], json.dumps(r["got"], ensure_ascii=False)]
                      for m in llm for r in m["understood"] if r["condition"] == "phone" and not r["ok"]]))
    RESULTS.mkdir(exist_ok=True)
    (RESULTS / "REPORT.md").write_text("\n".join(out), "utf-8")
    print("Saved results/REPORT.md")


# ---------- recording script ----------
CONSENT = {
    "en": ("I agree that Uyron may use these recordings to test its phone assistant. They may be processed on a computer rented in India. They will not be used to copy my voice, will not be shared, and will be deleted after the test. I can ask for them to be deleted at any time.", "Name, signature, date"),
    "ta": ("உய்ரான் தனது தொலைபேசி உதவியாளரைச் சோதிக்க இந்தப் பதிவுகளைப் பயன்படுத்த நான் சம்மதிக்கிறேன். இந்தியாவில் வாடகைக்கு எடுக்கும் கணினியில் இவை பயன்படுத்தப்படலாம். என் குரலை நகலெடுக்க இவை பயன்படுத்தப்படாது, யாருடனும் பகிரப்படாது, சோதனை முடிந்ததும் நீக்கப்படும். எப்போது வேண்டுமானாலும் நீக்கச் சொல்லலாம்.", "பெயர், கையொப்பம், தேதி"),
    "hi": ("मैं सहमति देता/देती हूँ कि उयरॉन अपने फ़ोन सहायक की जाँच के लिए इन रिकॉर्डिंग का उपयोग करे। इन्हें भारत में किराए के कंप्यूटर पर चलाया जा सकता है। इनसे मेरी आवाज़ की नकल नहीं बनाई जाएगी, इन्हें किसी के साथ साझा नहीं किया जाएगा, और जाँच के बाद हटा दिया जाएगा। मैं कभी भी इन्हें हटाने के लिए कह सकता/सकती हूँ।", "नाम, हस्ताक्षर, तारीख"),
}


def cmd_script(_):
    e = html.escape
    parts = ["""<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Uyron recording script</title><style>
body{font:16px/1.5 system-ui,"Nirmala UI",sans-serif;max-width:44rem;margin:2rem auto;padding:0 1rem;color:#1c1c1c;background:#fff}
section{break-before:page}h1,h2{line-height:1.2}table{border-collapse:collapse;width:100%}td{border-top:1px solid #ccc;padding:.6rem .5rem;vertical-align:top}
tr{break-inside:avoid}td:first-child{font-weight:700;width:4rem}.line{font-size:1.2rem}small{color:#555}.sign{margin:1.5rem 0;border-top:1px solid #333;padding-top:.3rem}
</style><h1>Uyron recording script</h1><ol>
<li>Each speaker reads only the pages in a language they speak every day.</li>
<li>Read the consent, then sign it. Keep the signed page.</li>
<li>Use your phone's voice recorder. Make one recording for each line.</li>
<li>Talk as you would on a normal call. Do not read slowly or act. Some background noise is fine.</li>
<li>Name each recording with its line number, for example <b>ta05</b>.</li>
<li>Lines marked "own words" have no script. Say that information in your own way.</li>
<li>Give no real names, phone numbers or personal details.</li></ol>"""]
    for code, name in LANGS.items():
        text, sign = CONSENT[code]
        parts.append(f'<section lang="{code}"><h2>{name}</h2><p><b>Consent.</b> {e(text)}</p><p class="sign">{e(sign)}</p><table>')
        for p in PHRASES:
            if p["lang"] == code:
                body = f'<span class="line">{e(p["text"])}</span>' if "text" in p else f'<b lang="en">In your own words, in {name}:</b> <span lang="en">{e(p["own"])}</span>'
                note = f'<br><small lang="en">{e(p["meaning"])}</small>' if "meaning" in p else ""
                parts.append(f'<tr><td>{p["id"]}</td><td>{body}{note}</td></tr>')
        parts.append("</table></section>")
    (HERE / "recording-script.html").write_text("\n".join(parts) + "</html>\n", "utf-8")
    print("Saved recording-script.html")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name in ("script", "check", "tts", "report"):
        sub.add_parser(name)
    sub.add_parser("stt").add_argument("--engine", choices=ENGINES, required=True)
    p = sub.add_parser("llm")
    p.add_argument("--name", required=True)
    p.add_argument("--url", default="http://127.0.0.1:8080")
    p.add_argument("--prefill", default="", help="text to start each reply with")
    args = ap.parse_args(argv)
    return globals()["cmd_" + args.cmd](args) or 0


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8")
    sys.exit(main())
