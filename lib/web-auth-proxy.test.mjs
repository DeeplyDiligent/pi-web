import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { createJiti } from "jiti";
import { NextRequest } from "next/server.js";

const originalPassword = process.env.PI_WEB_PASSWORD;
const originalSecret = process.env.PI_WEB_SESSION_SECRET;
const jiti = createJiti(import.meta.url, {
  alias: { "@": process.cwd() }, interopDefault: true, moduleCache: false,
});
const { proxy } = await jiti.import("../proxy.ts");
const { createSessionToken } = await jiti.import("./web-auth.ts");
const { getAuthRetryAfterMs } = await jiti.import("./auth-throttle.ts");
before(() => {
  process.env.PI_WEB_PASSWORD = "secret";
  process.env.PI_WEB_SESSION_SECRET = "test-signing-secret";
});
after(() => {
  if (originalPassword === undefined) delete process.env.PI_WEB_PASSWORD;
  else process.env.PI_WEB_PASSWORD = originalPassword;
  if (originalSecret === undefined) delete process.env.PI_WEB_SESSION_SECRET;
  else process.env.PI_WEB_SESSION_SECRET = originalSecret;
});
function request(path, headers = {}) {
  return new NextRequest(`http://localhost${path}`, { headers: { Host: "localhost", ...headers } });
}

test("preserves the local sign-in shell and URL while protecting API data", () => {
  assert.equal(proxy(request("/?session=abc")).status, 200);
  assert.equal(proxy(request("/api/sessions")).status, 401);
});

test("accepts existing independently signed sessions and rejects altered cookies", () => {
  const token = createSessionToken();
  const headers = { Cookie: `pi_web_session=${token}` };
  assert.equal(proxy(request("/", headers)).status, 200);
  assert.equal(proxy(request("/api/sessions", headers)).status, 200);
  assert.equal(proxy(request("/api/sessions", { Cookie: `pi_web_session=${token}x` })).status, 401);
});

test("does not re-enable Basic Auth or password-signed sessions in this fork", () => {
  const authorization = `Basic ${Buffer.from("pi:secret").toString("base64")}`;
  assert.equal(proxy(request("/api/sessions", { Authorization: authorization })).status, 401);
  const passwordSigned = createSessionToken("secret");
  assert.equal(proxy(request("/api/sessions", { Cookie: `pi_web_session=${passwordSigned}` })).status, 401);
});

test("both login API surfaces remain reachable without a session", () => {
  for (const path of ["/login", "/api/web-auth", "/api/login", "/api/logout", "/api/session"]) {
    assert.equal(proxy(request(path)).status, 200);
  }
});

test("rejects untrusted hosts and cross-origin authentication requests", () => {
  assert.equal(proxy(request("/api/web-auth", { Origin: "https://attacker.example", "Sec-Fetch-Site": "cross-site" })).status, 403);
  assert.equal(proxy(request("/login", { Host: "attacker.example" })).status, 403);
});

test("the page's own requests get a plain 401 that says Pi Web signed it out", async () => {
  const expired = createSessionToken("test-signing-secret", Date.now() - 31 * 24 * 60 * 60 * 1000);
  const fromPage = [
    // Plain http on a LAN address: no Fetch Metadata, only the page's address.
    { Referer: "http://localhost/?session=abc", Cookie: `pi_web_session=${expired}` },
    { Referer: "http://localhost/" },
    // A browser that keeps the Referer to itself still marks a fetch, a stream or an image.
    { "Sec-Fetch-Dest": "empty", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Site": "same-origin" },
    { "Sec-Fetch-Dest": "image", "Sec-Fetch-Mode": "no-cors", "Sec-Fetch-Site": "same-origin" },
  ];
  for (const headers of fromPage) {
    const response = proxy(request("/api/agent/running", headers));
    assert.equal(response.status, 401);
    assert.equal(response.headers.get("www-authenticate"), null, JSON.stringify(headers));
    assert.deepEqual(await response.json(), { error: "Authentication required", code: "signed_out" });
  }
  // None of it is a password guess.
  assert.equal(getAuthRetryAfterMs(), 0);
});

test("API clients and an /api URL opened by hand never receive a Basic challenge", () => {
  const challenged = [
    {},
    { Accept: "*/*" },
    { "Sec-Fetch-Dest": "document", "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Site": "none" },
    { Referer: "http://elsewhere.example/" },
    { Referer: "http://localhost:8080/" },
  ];
  for (const headers of challenged) {
    const response = proxy(request("/api/sessions", headers));
    assert.equal(response.status, 401);
    assert.equal(response.headers.get("www-authenticate"), null, JSON.stringify(headers));
  }
});
