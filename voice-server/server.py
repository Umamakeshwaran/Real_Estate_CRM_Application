"""Uyron voice server. Settings come from the environment:

  CRM_URL               the CRM, for example http://127.0.0.1:4000
  VOICE_BRIDGE_SECRET   the same secret as in the CRM
  EARS_URL              speech to text service. Without it, the client's words are typed on the test phone
  EARS_LANGUAGES        languages that service knows, for example en or en,ta,hi. Default: all three
  VOICE_URL             text to speech service, or "windows" for the voices installed in Windows. Without it, replies are shown as text
  PORT                  default 8100

The test phone is at http://127.0.0.1:8100 and answers this computer only.
"""
import asyncio, json, logging, os, sys
from pathlib import Path
import aiohttp
from aiohttp import web
from call import Call
from crm import Crm
import engines, mind

HERE = Path(__file__).resolve().parent
LOCAL = {"127.0.0.1", "localhost", "[::1]"}
log = logging.getLogger("server")


class Browser:
    """The test phone as a line: speech as binary messages, everything else as JSON."""

    def __init__(self, ws):
        self.ws = ws

    async def send_audio(self, data):
        await self.ws.send_bytes(data)

    async def stop_audio(self):
        await self.tell("stop")

    async def tell(self, kind, **facts):
        await self.ws.send_str(json.dumps({"type": kind, **facts}, ensure_ascii=False))


@web.middleware
async def local_only(request, handler):
    """Stops other web pages open on this computer from using the test phone."""
    host = request.headers.get("Host", "")
    origin = request.headers.get("Origin")
    if host.rsplit(":", 1)[0] not in LOCAL or origin and origin != f"http://{host}":
        raise web.HTTPForbidden(text="The test phone answers this computer only")
    return await handler(request)


def build(crm_url, secret, ears_url="", voice_url="", hears=("en", "ta", "hi"), most=1, mind_url="", mind_model="", **limits):
    app = web.Application(middlewares=[local_only])
    busy, uses = set(), {}

    async def connections(_):
        async with aiohttp.ClientSession() as session:
            uses["crm"] = Crm(session, crm_url, secret)
            uses["ears"] = engines.ears(session, ears_url) if ears_url else None
            uses["voice"] = engines.windows_voice if voice_url == "windows" else engines.voice(session, voice_url) if voice_url else None
            uses["label"] = mind.understand(session, mind_url, mind_model) if mind_url and mind_model else None
            loading = asyncio.create_task(uses["label"].ready()) if uses["label"] else None
            yield
            if loading:
                loading.cancel()

    async def page(_):
        return web.FileResponse(HERE / "phone.html")

    async def mic(_):
        return web.FileResponse(HERE / "mic.js", headers={"Content-Type": "text/javascript"})

    async def calls(_):
        try:
            waiting = await uses["crm"].waiting()
        except (aiohttp.ClientError, TimeoutError) as e:
            log.error("CRM not reachable: %s", type(e).__name__)
            return web.json_response({"error": "The CRM did not answer. Check CRM_URL and VOICE_BRIDGE_SECRET."}, status=502)
        speaks = [] if not voice_url else await windows_speaks() if voice_url == "windows" else ["en", "ta", "hi"]
        return web.json_response({"speaks": speaks,
                                  "calls": [{"id": k, "name": c["client_name"], "language": c["language"], "purpose": c["purpose"], "listens": bool(ears_url) and c["language"] in hears} for k, c in waiting.items()]})

    async def windows_speaks():
        try:
            return sorted(await engines.windows_languages() & {"en", "ta", "hi"})
        except Exception as e:
            log.error("could not list the Windows voices: %s", type(e).__name__)
            return []

    async def phone(request):
        ws = web.WebSocketResponse(max_msg_size=64_000, heartbeat=20)
        await ws.prepare(request)
        line, key = Browser(ws), request.query.get("call", "")
        if len(busy) >= most:
            await line.tell("blocked", text="Another call is in progress.")
            return ws
        busy.add(ws)
        try:
            chosen = (await uses["crm"].waiting()).get(key)
            if not chosen:
                await line.tell("blocked", text="This call is no longer waiting.")
                return ws
            call = Call(uses["crm"], chosen["token"], line, uses["ears"], uses["voice"], hears=hears, label=uses["label"], **limits)

            async def talk():
                await call.run()
                await ws.close()
            job = asyncio.create_task(talk())
            try:
                async for m in ws:
                    if m.type == aiohttp.WSMsgType.BINARY:
                        call.audio(m.data)
                    elif m.type == aiohttp.WSMsgType.TEXT:
                        # {"key": "9"} is a key on the phone. Anything else was typed as the client's words.
                        if m.data.startswith('{"key":'):
                            call.key(m.data[7:-1].strip(' "'))
                        else:
                            call.typed(m.data)
            finally:
                job.cancel()  # the client hung up. Does nothing if the call finished by itself
                await asyncio.gather(job, return_exceptions=True)
        finally:
            busy.discard(ws)
        return ws

    app.cleanup_ctx.append(connections)
    app.add_routes([web.get("/", page), web.get("/mic.js", mic), web.get("/calls", calls), web.get("/phone", phone)])
    return app


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
    logging.getLogger("aiohttp.access").setLevel(logging.WARNING)
    if not os.environ.get("CRM_URL") or not os.environ.get("VOICE_BRIDGE_SECRET"):
        sys.exit(__doc__)
    e = os.environ
    web.run_app(build(e["CRM_URL"], e["VOICE_BRIDGE_SECRET"], e.get("EARS_URL", ""), e.get("VOICE_URL", ""), tuple(e.get("EARS_LANGUAGES", "en,ta,hi").split(",")), int(e.get("MAX_CALLS", 1)), e.get("MIND_URL", ""), e.get("MIND_MODEL", "")), host="127.0.0.1", port=int(e.get("PORT", 8100)))
