"""The only door between the voice server and the CRM. The voice server always calls the CRM, never the other way round."""
import hashlib
import aiohttp


class Crm:
    def __init__(self, session, url, secret):
        self.session, self.url, self.headers = session, url.rstrip("/") + "/api/voice/bridge", {"x-bridge-secret": secret}

    async def _send(self, method, path, body=None):
        async with self.session.request(method, f"{self.url}/{path}", json=body, headers=self.headers, timeout=aiohttp.ClientTimeout(total=20)) as r:
            r.raise_for_status()
            return await r.json()

    async def waiting(self):
        """Practice calls that are ready, by a short id. The call's own token never reaches the browser."""
        return {hashlib.sha256(c["token"].encode()).hexdigest()[:16]: c for c in await self._send("GET", "calls")}

    async def start(self, token):
        return await self._send("POST", f"{token}/start", {"keypad": True})

    async def turn(self, token, text, label=None):
        """`label` says what kind of words these are. It is used only when the CRM cannot tell by itself."""
        body = {"text": text[:2000]}
        answer = await self._send("POST", f"{token}/turn", body | ({"can_label": True} if label else {}))
        if "label" not in answer:
            return answer
        topic = await label(answer["label"], text)
        return await self._send("POST", f"{token}/turn", body | ({"topic": topic} if topic and topic != "answer" else {}))

    async def stop(self, token):
        """The client pressed 9: no more calls."""
        return await self._send("POST", f"{token}/key", {"key": "9"})

    async def end(self, token, reason=None):
        return await self._send("POST", f"{token}/end", {"reason": reason} if reason else {})
