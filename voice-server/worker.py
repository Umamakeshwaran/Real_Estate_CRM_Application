"""Runs one speech model as a small local service, in that model's own Python environment.

  .venv-stt/bin/python worker.py hear     speech to text on port 8101 (IndicConformer for Tamil and Hindi, Whisper for English)
  .venv-tts/bin/python worker.py speak    text to speech on port 8102 (Maya 2 Native)

Needs a graphics card. NOT yet run on one: test it on the rented machine first.
"""
import asyncio, sys, threading
from aiohttp import web

VOICES = {"ta": "Kayal", "hi": "Ishwari", "en": "Kayal"}  # replace with the best-scoring voices from the voice test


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
    if sys.argv[1:] == ["hear"]:
        web.run_app(hear_app(load_hear()), host="127.0.0.1", port=8101)
    elif sys.argv[1:] == ["speak"]:
        web.run_app(speak_app(load_speak()), host="127.0.0.1", port=8102)
    else:
        sys.exit(__doc__)
