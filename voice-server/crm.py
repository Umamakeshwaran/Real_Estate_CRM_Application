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
        return await self._send("POST", f"{token}/start", {})

    async def turn(self, token, text):
        return await self._send("POST", f"{token}/turn", {"text": text[:2000]})

    async def end(self, token, reason=None):
        return await self._send("POST", f"{token}/end", {"reason": reason} if reason else {})
