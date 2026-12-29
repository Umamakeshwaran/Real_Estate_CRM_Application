"""Uyron voice server. Settings come from the environment:

  CRM_URL               the CRM, for example http://127.0.0.1:4000
  VOICE_BRIDGE_SECRET   the same secret as in the CRM
  EARS_URL              speech to text service. Without it, the client's words are typed on the test phone
  EARS_LANGUAGES        languages that service knows, for example en or en,ta,hi. Default: all three
  VOICE_URL             text to speech service, or "windows" for the voices installed in Windows. Without it, replies are shown as text
  PORT                  default 8100

To ring real phones of a few staff members, see telephone.py. Without those settings no phone can ring.

The test phone is at http://127.0.0.1:8100 and answers this computer only.
"""
import asyncio, json, logging, os, sys
from pathlib import Path
import aiohttp
from aiohttp import web
from call import Call
from crm import Crm
import engines, mind, telephone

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


def build(crm_url, secret, ears_url="", voice_url="", hears=("en", "ta", "hi"), most=1, mind_url="", mind_model="", line=None, line_api="https://api.plivo.com", **limits):
    app = web.Application(middlewares=[local_only])
    busy, waits, uses = set(), set(), {}

    async def connections(_):
        async with aiohttp.ClientSession() as session:
            uses["crm"] = Crm(session, crm_url, secret)
            uses["ears"] = engines.ears(session, ears_url) if ears_url else None
            uses["voice"] = engines.windows_voice if voice_url == "windows" else engines.voice(session, voice_url) if voice_url else None
            uses["label"] = mind.understand(session, mind_url, mind_model) if mind_url and mind_model else None
            loading = asyncio.create_task(uses["label"].ready()) if uses["label"] else None
            if line:
                uses["telephone"] = telephone.Telephone(session, line, conversation, line_api)
                outside = web.AppRunner(uses["telephone"].app(), access_log=None)
                await outside.setup()
                await web.TCPSite(outside, "127.0.0.1", line["port"]).start()
            yield
            if line:
                await uses["telephone"].stop()
                await outside.cleanup()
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
        ringing = {"staff": uses["telephone"].staff(), "closed": uses["telephone"].closed()} if line else None
        return web.json_response({"speaks": speaks, "phone": ringing,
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

    def conversation(to, ring):
        return Call(uses["crm"], ring.call, to, uses["ears"], uses["voice"], hears=hears, label=uses["label"], **limits)

    async def ring(request):
        """Rings one person from the staff list. The page sends a place in that list, never a number."""
        def no(why):
            return web.json_response({"error": why}, status=409)
        if not line:
            return no("The phone line is not set up.")
        if len(busy) >= most:
            return no("Another call is in progress.")
        hold = object()
        busy.add(hold)
        started = None
        try:
            ask = await request.json()
            chosen = (await uses["crm"].waiting()).get(ask.get("call"))
            if not chosen:
                return no("This call is no longer waiting.")
            speaks = await windows_speaks() if voice_url == "windows" else ["en", "ta", "hi"] if voice_url else []
            if not ears_url or chosen["language"] not in hears or chosen["language"] not in speaks:
                return no("This computer cannot listen and speak in this call's language, so it cannot be a phone call.")
            started = await uses["telephone"].dial(ask.get("staff"), chosen["token"])
        except (ValueError, AttributeError) as e:
            return no(str(e))
        except (aiohttp.ClientError, TimeoutError):
            return no("The CRM did not answer.")
        finally:
            if not started:
                busy.discard(hold)

        async def free():
            try:
                await uses["telephone"].wait(started)
            finally:
                busy.discard(hold)
        waits.add(job := asyncio.create_task(free()))
        job.add_done_callback(waits.discard)
        return web.json_response(started.shown())

    async def ring_now(_):
        now = uses["telephone"].ring if line else None
        return web.json_response(now.shown() if now else {"state": "ended", "why": "", "said": []})

    async def ring_stop(request):
        if line:
            await uses["telephone"].stop()
        return await ring_now(request)

    app.cleanup_ctx.append(connections)
    app.add_routes([web.get("/", page), web.get("/mic.js", mic), web.get("/calls", calls), web.get("/phone", phone), web.post("/ring", ring), web.get("/ring", ring_now), web.post("/ring/stop", ring_stop)])
    return app


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
    logging.getLogger("aiohttp.access").setLevel(logging.WARNING)
    if not os.environ.get("CRM_URL") or not os.environ.get("VOICE_BRIDGE_SECRET"):
        sys.exit(__doc__)
    e = os.environ
    try:
        real = telephone.settings(e)
    except ValueError as wrong:
        sys.exit(f"Phone line settings: {wrong}")
    log.info("Real phones: %s", f"{len(real['staff'])} staff numbers can be rung" if real else "off")
    web.run_app(build(e["CRM_URL"], e["VOICE_BRIDGE_SECRET"], e.get("EARS_URL", ""), e.get("VOICE_URL", ""), tuple(e.get("EARS_LANGUAGES", "en,ta,hi").split(",")), int(e.get("MAX_CALLS", 1)), e.get("MIND_URL", ""), e.get("MIND_MODEL", ""), real), host="127.0.0.1", port=int(e.get("PORT", 8100)))
