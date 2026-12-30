# CI only: a stand-in for a Cloudflare check page, never Cloudflare itself. ios.yml serves it on
# 127.0.0.1 for AppUITests/VerificationUITests.swift. Logs nothing.
# /             without a cf_clearance this page set (for the user agent that passed): 403 + cf-mitigated, a check
#               page whose button sets an HttpOnly cf_clearance, as a passed check does, and whose script asks for
#               /challenge-ran; with it: the site's homepage, whose script asks for /page-script-ran
# /protected    403 with a challenge page unless the request carries a cf_clearance this page set, the user agent
#               that passed the check, and the homepage's script ran since that cookie was set (Cloudflare wants
#               its page scripts to have run)
# /always-403   the challenge page, whatever the request carries
# /embed        without a cf_clearance the site takes: the challenge page; with it: the site's own 403 (no
#               cf-mitigated), as an embed host that refuses the page once the check reloaded it without its Referer.
#               A pass from it goes back to it.
# The challenge page passes itself once loaded (its own script posts the form), as a non-interactive
# check does; the app only shows it. POST /reset forgets every cf_clearance this page set, and the count below.
# POST /two-step  from now on (until /reset) a check takes two steps, as a Cloudflare check that asks for more after
#                 its first: the first pass sets a cf_clearance the site does not take yet and goes back to the page,
#                 which is still the challenge (it passes itself again); the second sets the one it takes
# For AppTests (BrowserFetch, the hidden browser page):
# /bytes?status=N  bytes 0-255 with status N and a cf-mitigated header
# /cookies         the Cookie header it got, as the body; sets browser_set=1
# /slow?ms=N       answers after N ms
# /stats           {"root", "challenge_ran", "page_script_ran", "turnstile": how often each was asked for}
# POST /slow-root?ms=N  / answers after N ms from now on (0: at once; /reset too)
# /turnstile/...  a stand-in for challenges.cloudflare.com's Turnstile script, counted as "turnstile": the homepage asks
#                  for it on localhost, which a Debug build's hidden browser page blocks with the same kind of rule as
#                  challenges.cloudflare.com (BrowserFetch.blockedURLs). The real host is never asked for.
import http.cookies
import http.server
import json
import secrets
import sys
import threading
import time
import urllib.parse

PAGE = b"""<!doctype html><meta name="viewport" content="width=device-width">
<title>Check</title><form method="post" action="/pass"><button type="submit">Pass the check</button></form>
<script src="/challenge-ran"></script>"""
HOME = ("""<!doctype html><meta name="viewport" content="width=device-width"><title>Home</title><p>Home</p>
<script src="/page-script-ran"></script>
<script src="http://localhost:%s/turnstile/v0/api.js"></script>""" % sys.argv[1]).encode()
PASSED = b"""<!doctype html><meta name="viewport" content="width=device-width"><title>Passed</title><p>Passed</p>"""
CHALLENGE = b"""<!doctype html><meta name="viewport" content="width=device-width">
<title>Just a moment...</title><p>Checking your browser</p><form method="post" action="/pass"></form>
<script>setTimeout(function () { document.forms[0].submit(); }, 1000);</script>"""
PROTECTED = b"Protected content"
EMBED_ONLY = b"Embed only"

# cf_clearance value -> {"agent": the user agent that passed the check, "scripts": the homepage's script ran since,
# "full": the site takes it (two-step: only the second step's)}
issued = {}
two_step = {"on": False}
hits = {"root": 0, "challenge_ran": 0, "page_script_ran": 0, "turnstile": 0}
slow_root = {"ms": 0}
lock = threading.Lock()


class Handler(http.server.BaseHTTPRequestHandler):
    def answer(self, body, status=200, cookies=(), headers=(), content_type="text/html"):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        for name, value in headers:
            self.send_header(name, value)
        for cookie in cookies:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        self.wfile.write(body)

    def challenge(self):
        self.answer(CHALLENGE, 403, headers=[("cf-mitigated", "challenge")])

    def clearance(self):
        """The issued entry of the request's cf_clearance, if it is this page's and for this user agent"""
        jar = http.cookies.SimpleCookie()
        try:
            jar.load(self.headers.get("Cookie", ""))
        except http.cookies.CookieError:
            pass
        token = jar["cf_clearance"].value if "cf_clearance" in jar else None
        entry = issued.get(token)
        return entry if entry and entry["agent"] == self.headers.get("User-Agent", "") else None

    def clearance_taken(self):
        """clearance(), when the site takes it"""
        entry = self.clearance()
        return entry if entry and entry["full"] else None

    def do_GET(self):
        url = urllib.parse.urlsplit(self.path)
        if url.path.startswith("/turnstile/"):
            with lock:
                hits["turnstile"] += 1
            return self.answer(b"", content_type="text/javascript")
        query = dict(urllib.parse.parse_qsl(url.query))
        if url.path == "/bytes":
            return self.answer(bytes(range(256)), int(query.get("status", "200")),
                               headers=[("cf-mitigated", "challenge")], content_type="application/octet-stream")
        if url.path == "/cookies":
            return self.answer(self.headers.get("Cookie", "").encode(), cookies=["browser_set=1; Path=/"],
                               content_type="text/plain")
        if url.path == "/slow":
            time.sleep(int(query.get("ms", "1000")) / 1000)
            return self.answer(b"slow", content_type="text/plain")
        if url.path == "/stats":
            with lock:
                return self.answer(json.dumps(hits).encode(), content_type="application/json")
        if url.path in ("/challenge-ran", "/page-script-ran"):
            with lock:
                hits[url.path[1:].replace("-", "_")] += 1
                entry = self.clearance_taken()
                if entry and url.path == "/page-script-ran":
                    entry["scripts"] = True
            return self.answer(b"", content_type="text/javascript")
        if url.path == "/always-403":
            return self.challenge()
        if url.path == "/embed":
            with lock:
                entry = self.clearance_taken()
            return self.answer(EMBED_ONLY, 403, content_type="text/plain") if entry else self.challenge()
        if url.path == "/protected":
            with lock:
                entry = self.clearance_taken()
                passed = bool(entry and entry["scripts"])
            return self.answer(PROTECTED) if passed else self.challenge()
        with lock:
            if url.path == "/":
                hits["root"] += 1
            entry = self.clearance_taken()
            delay = slow_root["ms"] if url.path == "/" else 0
            stepped = two_step["on"]
        time.sleep(delay / 1000)
        if entry:
            return self.answer(HOME)
        if stepped:
            return self.challenge()
        self.answer(PAGE, 403, headers=[("cf-mitigated", "challenge")])

    def do_POST(self):
        url = urllib.parse.urlsplit(self.path)
        if url.path == "/reset":
            with lock:
                issued.clear()
                for name in hits:
                    hits[name] = 0
                slow_root["ms"] = 0
                two_step["on"] = False
            return self.answer(b"", 204)
        if url.path == "/two-step":
            with lock:
                two_step["on"] = True
            return self.answer(b"", 204)
        if url.path == "/slow-root":
            with lock:
                slow_root["ms"] = int(dict(urllib.parse.parse_qsl(url.query)).get("ms", "0"))
            return self.answer(b"", 204)
        token = secrets.token_hex(16)
        with lock:
            stepped = two_step["on"]
            # Two-step: the first pass's cookie is not taken; the pass made with it sets the one that is
            full = not stepped or self.clearance() is not None
            issued[token] = {"agent": self.headers.get("User-Agent", ""), "scripts": False, "full": full}
        cookies = [
            f"cf_clearance={token}; Path=/; Max-Age=3600; HttpOnly",
            f"__cf_bm={secrets.token_hex(8)}; Path=/; Max-Age=3600; HttpOnly",
        ]
        if stepped:
            # Back to the page, as a check reloads it after it passed
            return self.answer(b"", 303, cookies=cookies, headers=[("Location", "/")])
        if urllib.parse.urlsplit(self.headers.get("Referer", "")).path == "/embed":
            return self.answer(b"", 303, cookies=cookies, headers=[("Location", "/embed")])
        self.answer(PASSED, cookies=cookies)

    def log_message(self, *args):
        pass


http.server.ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), Handler).serve_forever()
