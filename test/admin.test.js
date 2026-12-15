const test = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");

test("admin setup, contact workflow, recovery and revocation", async t => {
  process.env.NODE_ENV = "production";
  process.env.SESSION_SECRET = randomBytes(32).toString("hex");
  process.env.ADMIN_SETUP_TOKEN = randomBytes(32).toString("hex");
  process.env.KV_REST_API_URL = "https://example.invalid";
  process.env.KV_REST_API_TOKEN = "test-only";
  const redis = require("../src/services/redis");
  const db = new Map();
  const rows = new Map();
  // Simulate the REST command results. No deployed database is contacted.
  t.mock.method(redis, "command", async (op, key, a, b, c, d) => {
    if (op === "GET") return db.get(key) ?? null;
    if (op === "SET") {
      if (b === "NX" && db.has(key)) return null;
      db.set(key, a);
      return "OK";
    }
    if (op === "DEL") return db.delete(key);
    if (op === "HSET") return rows.set(a, b);
    if (op === "HSCAN") return ["0", [...rows].flat()];
    if (op === "HDEL") return rows.delete(a);
    if (op === "EVAL") {
      if (key.includes("INCR")) return 1;
      if (key.includes("TTL")) return db.get(c) === JSON.parse(db.get(b)).version ? 1799 : 0;
      if (key.includes("HGET")) {
        if (!rows.has(c)) return 0;
        rows.set(c, JSON.stringify({ ...JSON.parse(rows.get(c)), status: d }));
        return 1;
      }
      if (db.get(b) !== c) return 0;
      db.set(b, d);
      return 1;
    }
    throw Error(op);
  });

  const app = require("../src/app");
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise(resolve => server.once("listening", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  const post = (path, data, cookie = "", origin = base.replace("http:", "https:")) =>
    fetch(base + "/api/" + path, {
      method: "POST", headers: { "Content-Type": "application/json", cookie, origin },
      body: JSON.stringify(data)
    });
  const home = await (await fetch(base)).text();
  assert.doesNotMatch(home, /href="\/?admin/);
  const page = await fetch(base + "/admin");
  assert.equal(page.status, 200);
  assert.match(await page.text(), /What is your birthplace/);
  const user = { username: "test-admin", password: randomBytes(24).toString("hex") };
  const setup = { ...user, answer: "Test Town", token: process.env.ADMIN_SETUP_TOKEN };
  assert.equal((await post("admin/messages", {})).status, 401);
  assert.equal((await post("admin/setup", { ...setup, token: "wrong" })).status, 401);
  const initial = await post("admin/setup", setup);
  assert.equal(initial.status, 201);
  const { code } = await initial.json();
  assert.ok(code);
  assert.equal((await post("admin/setup", setup)).status, 401);
  assert.equal((await post("admin/login", { ...user, password: "wrong" })).status, 401);
  const login = await post("admin/login", user);
  const header = login.headers.get("set-cookie");
  assert.match(header, /HttpOnly; Secure; SameSite=Strict/);
  const cookie = header.split(";")[0];
  const submitted = await post("contact", { topic: "Feedback", message: "Sample text" });
  const { id } = await submitted.json();
  assert.ok(id);
  assert.equal((await post("admin/update", { id, status: "Delete" }, cookie, "https://other.invalid")).status, 403);
  for (const status of ["Read", "Resolved", "Unread"]) {
    assert.equal((await post("admin/update", { id, status }, cookie)).status, 200);
    const result = await (await post("admin/messages", { search: "sample", status }, cookie)).json();
    assert.equal(result.items[0].id, id);
  }
  const reset = { username: user.username, password: randomBytes(24).toString("hex"), answer: "test town", code };
  assert.equal((await post("admin/reset", { ...reset, code: "" })).status, 401);
  assert.equal((await post("admin/reset", { ...reset, answer: "elsewhere" })).status, 401);
  const updated = await post("admin/reset", reset);
  assert.equal(updated.status, 201);
  assert.notEqual((await updated.json()).code, code);
  assert.equal((await post("admin/reset", reset)).status, 401);
  assert.equal((await post("admin/messages", {}, cookie)).status, 401);
  assert.equal((await post("admin/login", user)).status, 401);
  const fresh = await post("admin/login", { ...user, password: reset.password });
  const second = fresh.headers.get("set-cookie").split(";")[0];
  assert.equal((await post("admin/update", { id, status: "Delete" }, second)).status, 200);
  assert.equal(rows.size, 0);
  await post("admin/logout", {}, second);
  assert.equal((await post("admin/messages", {}, second)).status, 401);
});
