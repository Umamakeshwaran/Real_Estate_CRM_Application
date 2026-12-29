"""Runs one speech model as a small local service, in that model's own Python environment.

  .venv-ears/Scripts/python worker.py hear-pc   speech to text on port 8101, on an ordinary computer (Whisper small.en for English, IndicConformer 120M for Tamil)
  .venv-stt/bin/python worker.py hear     speech to text on port 8101 (IndicConformer for Tamil and Hindi, Whisper for English)
  .venv-tts/bin/python worker.py speak    text to speech on port 8102 (Maya 2 Native)

The last two need a graphics card and have NOT yet run on one: test them on the rented machine first.
"""
import asyncio, os, re, sys, threading
from pathlib import Path
from aiohttp import web
from answers import sure

VOICES = {"ta": "Kayal", "hi": "Ishwari", "en": "Kayal"}  # replace with the best-scoring voices from the voice test


# Without these words "sixty lakhs" is heard as "sixty locks". Put your own areas in EARS_AREAS.
WORDS = "A call about buying property in Chennai. Budget 40 lakhs, 1.5 crore. Plot, villa, apartment, square foot. Areas: "
AREAS = "Velachery, Tambaram, Kelambakkam, Muttukadu."


MODELS = Path(__file__).resolve().parent / "models"


def load_tamil(folder=MODELS / "indicconformer-ta"):
    """The model writes 22 languages, 256 word pieces each. Only the Tamil ones are allowed to win."""
    import json, numpy, onnxruntime
    from faster_whisper.feature_extractor import FeatureExtractor
    from faster_whisper.vad import VadOptions, collect_chunks, get_speech_timestamps
    pieces, first = json.loads((folder / "vocab.json").read_text("utf-8")), 19 * 256
    options = onnxruntime.SessionOptions()
    options.intra_op_num_threads = 4
    model = onnxruntime.InferenceSession(str(folder / "model.onnx"), options, providers=["CPUExecutionProvider"])
    bands, window = FeatureExtractor.get_mel_filters(16000, 512, 80), numpy.pad(numpy.hanning(400), 56)

    def hear(sound):
        speech = get_speech_timestamps(sound, VadOptions(speech_pad_ms=200, min_silence_duration_ms=500))
        if not speech:
            return ""
        sound = numpy.concatenate(collect_chunks(sound, speech)[0])
        # In perfect silence between words the model loses the first word, so a little hiss is added.
        sound = sound + numpy.random.default_rng(0).normal(0, 0.001, len(sound))
        # The same sound picture the model was trained on: 80 bands, one column every 10 ms, each band levelled.
        sound = numpy.pad(numpy.append(sound[:1], sound[1:] - 0.97 * sound[:-1]), 256)
        columns = numpy.lib.stride_tricks.sliding_window_view(sound, 512)[::160] * window
        picture = numpy.log(bands @ (numpy.abs(numpy.fft.rfft(columns)) ** 2).T + 2**-24)
        picture = (picture - picture.mean(1, keepdims=True)) / (picture.std(1, ddof=1, keepdims=True) + 1e-5)
        scores = model.run(None, {"audio_signal": picture[None].astype("f"), "length": numpy.array([picture.shape[1]])})[0][0]
        scores = numpy.column_stack([scores[:, first:first + 256], scores[:, -1]])
        best, top = scores.argmax(1), scores.max(1, keepdims=True)
        chance = 1 / numpy.exp(scores - top).sum(1)
        kept = [b for i, b in enumerate(best) if b not in (0, 256) and (i == 0 or b != best[i - 1])]
        text = "".join(pieces[first + b] for b in kept).replace("\u2581", " ").strip()
        # It often writes "lakh" as a word that does not exist, or as "loss". On these calls both mean lakh.
        text = re.sub(r"(?<!\S)(?:நட்சம்|நட்டம்)(?!\S)", "லட்சம்", text)
        # Clear answers score 0.7 or more, garbled ones below 0.5.
        return sure(text, bool(text) and chance[best != 256].mean() < 0.6)
    return hear


def load_hear_pc(folder=MODELS / "whisper-small.en"):
    import numpy
    import faster_whisper.transcribe as inside
    from faster_whisper import WhisperModel
    hint, frames, pad = WORDS + os.environ.get("EARS_AREAS", AREAS), [3000], inside.pad_or_trim
    # faster-whisper 1.2.1 fills every clip up to 30 seconds, which takes about 3.5 seconds on a laptop. Short clips need about 1.
    inside.pad_or_trim = lambda a, length=3000, **k: pad(a, min(length, frames[0]), **k)
    model = WhisperModel(str(folder), device="cpu", compute_type="int8", cpu_threads=4, local_files_only=True)

    tamil = load_tamil() if (MODELS / "indicconformer-ta/model.onnx").exists() else None

    def hear(audio, lang):
        sound = numpy.frombuffer(audio, "<i2").astype(numpy.float32) / 32768
        if lang == "ta" and tamil:
            return tamil(sound)
        if lang != "en":
            return ""
        # Without the speech filter, Whisper writes words such as "Thank you" when it hears only noise.
        # Too little room after the words, or no limit on length, can make it repeat itself for half a minute.
        frames[0] = min(3000, max(800, len(sound) // 160 + 300))
        parts, _ = model.transcribe(sound, language="en", beam_size=1, temperature=0, max_new_tokens=80, vad_filter=True,
                                    condition_on_previous_text=False, without_timestamps=True, initial_prompt=hint)
        parts = [p for p in parts if p.no_speech_prob < 0.8]
        # Clear answers score above -0.6. Another language or two people talking scores about -1.
        return sure(" ".join(p.text.strip() for p in parts), any(p.avg_logprob < -0.9 for p in parts))
    hear(b"\0" * 32000, "en")
    return hear


def load_hear():
    import numpy, torch
    from transformers import AutoModel, pipeline
    # Fixed version, because this model runs code from its download page.
    conformer = AutoModel.from_pretrained("ai4bharat/indic-conformer-600m-multilingual", trust_remote_code=True,
                                          revision="2a77d305038dfc502fd9464e7d028b90381976cb")
    whisper = pipeline("automatic-speech-recognition", model="openai/whisper-large-v3-turbo", dtype=torch.float16, device="cuda:0")

    def hear(audio, lang):
        sound = numpy.frombuffer(audio, "<i2").astype(numpy.float32) / 32768
        if lang in ("ta", "hi"):
            return str(conformer(torch.from_numpy(sound).unsqueeze(0), lang, "rnnt"))
        return whisper({"raw": sound, "sampling_rate": 16000}, generate_kwargs={"language": "english", "task": "transcribe"})["text"]
    return hear


def load_speak():
    from maya3 import Maya3TTS
    tts = Maya3TTS.from_pretrained("maya-research/maya2-native", max_seats=1)
    return lambda text, lang: (c.astype("<i2", copy=False).tobytes() for c in tts.stream(text, lang=lang, voice=VOICES[lang], normalize=True))


def hear_app(hear):
    one = asyncio.Lock()

    async def handle(request):
        audio, lang = await request.read(), request.query["lang"]
        async with one:
            return web.json_response({"text": await asyncio.to_thread(hear, audio, lang)})
    app = web.Application(client_max_size=2_000_000)
    app.router.add_post("/hear", handle)
    return app


def speak_app(speak):
    one = asyncio.Lock()

    async def handle(request):
        ask, loop, queue, gone = await request.json(), asyncio.get_running_loop(), asyncio.Queue(), threading.Event()

        def work():
            try:
                for chunk in speak(ask["text"], ask["lang"]):
                    if gone.is_set():
                        break
                    loop.call_soon_threadsafe(queue.put_nowait, chunk)
                loop.call_soon_threadsafe(queue.put_nowait, None)
            except Exception as e:
                loop.call_soon_threadsafe(queue.put_nowait, e)
        async with one:
            job = asyncio.create_task(asyncio.to_thread(work))
            try:
                chunk = await queue.get()
                if isinstance(chunk, Exception):
                    raise chunk
                reply = web.StreamResponse()
                await reply.prepare(request)
                while chunk is not None:
                    if isinstance(chunk, Exception):
                        raise chunk
                    await reply.write(chunk)
                    chunk = await queue.get()
                await reply.write_eof()
                return reply
            finally:
                gone.set()  # the client interrupted, so stop making speech nobody will hear
                await asyncio.shield(job)
    app = web.Application()
    app.router.add_post("/speak", handle)
    return app


if __name__ == "__main__":
    if sys.argv[1:] == ["hear-pc"]:
        web.run_app(hear_app(load_hear_pc()), host="127.0.0.1", port=int(os.environ.get("EARS_PORT", 8101)))
    elif sys.argv[1:] == ["hear"]:
        web.run_app(hear_app(load_hear()), host="127.0.0.1", port=8101)
    elif sys.argv[1:] == ["speak"]:
        web.run_app(speak_app(load_speak()), host="127.0.0.1", port=8102)
    else:
        sys.exit(__doc__)
