const express = require("express");
const crypto = require("node:crypto");
const { promisify } = require("node:util");
const redis = require("../services/redis");
const store = require("../services/admin-store");
const contacts = require("../services/contact-store");

const router = express.Router();
const scrypt = promisify(crypto.scrypt);
const random = () => crypto.randomBytes(32).toString("base64url");
const digest = value => crypto.createHash("sha256").update(value).digest();
const equal = (a, b) => crypto.timingSafeEqual(digest(a), digest(b));
const secure = process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL);
const cookie = secure ? "__Host-tempmailer-admin" : "tempmailer-admin";
const options = { httpOnly: true, sameSite: "strict", secure, path: "/" };
const lifetime = 30 * 60;

async function hash(value, salt = random()) {
  const key = await scrypt(value, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 });
  return salt + "." + key.toString("base64url");
}
async function matches(value, saved) {
  return equal(await hash(value, saved.split(".")[0]), saved);
}
function sessionId(req) {
  const raw = (req.headers.cookie || "").split(/;\s*/).find(pair => pair.startsWith(cookie + "="));
  return raw ? digest(raw.slice(cookie.length + 1)).toString("hex") : null;
}
async function remaining(req) {
  const token = sessionId(req);
  return token ? store.session(token) : 0;
}
const failed = res => res.status(401).json({ error: "Check your login or recovery details and try again." });

router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (!redis.enabled) return res.status(503).json({ error: "Connect the admin database before signing in." });
  if (req.method === "POST") {
    const origin = req.get("origin");
    if (!req.is("application/json") || (origin && origin !== (secure ? "https://" : "http://") + req.get("host"))
        || (req.get("sec-fetch-site") && req.get("sec-fetch-site") !== "same-origin")) {
      return res.status(403).json({ error: "Open the admin page on this site and try again." });
    }
  }
  next();
});

router.get("/session", async (req, res) => {
  const account = await store.account();
  if (!account && !(process.env.ADMIN_SETUP_TOKEN?.length >= 32)) {
    return res.status(503).json({ error: "Configure the initial admin setup token before creating an account." });
  }
  res.json({ setup: !account, seconds: account ? await remaining(req) : 0 });
});

router.post(["/login", "/setup", "/reset"], async (req, res) => {
  const field = name => typeof req.body?.[name] === "string" ? req.body[name] : "";
  const name = field("username").trim();
  const password = field("password");
  const answer = field("answer").normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
  const code = field("code").trim();
  if (!name || name.length > 64 || !password || password.length > 256 || answer.length > 128 || code.length > 128) {
    return failed(res);
  }
  const bucket = digest(req.ip || "unknown").toString("hex");
  if (!await store.attempt(bucket)) {
    return res.status(429).json({ error: "Too many attempts. Try again in 15 minutes." });
  }
  const account = await store.account();
  if (req.path === "/login") {
    if (!account || !await matches(password, account.password) || !equal(name, account.username)) return failed(res);
    const token = random();
    await store.login(digest(token).toString("hex"), account.version, lifetime);
    res.cookie(cookie, token, { ...options, maxAge: lifetime * 1000 });
    return res.json({ seconds: lifetime });
  }

  if (password.trim().length < 15 || !answer) {
    return res.status(400).json({ error: "Enter a birthplace and a password of at least 15 characters." });
  }
  if (req.path === "/setup") {
    const token = process.env.ADMIN_SETUP_TOKEN;
    if (account || !token || token.length < 32 || !equal(token, field("token"))) return failed(res);
  } else {
    if (!account || !code || !await matches(JSON.stringify([answer, code]), account.recovery)
        || !equal(name, account.username)) return failed(res);
  }

  const nextCode = random();
  const next = {
    username: name, version: random(), password: await hash(password),
    recovery: await hash(JSON.stringify([answer, nextCode]))
  };
  const saved = account ? await store.reset(account, next) : await store.create(next);
  if (!saved) return failed(res);
  res.clearCookie(cookie, options);
  res.status(201).json({ code: nextCode });
});

router.post("/logout", async (req, res) => {
  const token = sessionId(req);
  if (token) await store.logout(token);
  res.clearCookie(cookie, options);
  res.json({ ok: true });
});

router.use(async (req, res, next) => {
  if (!await remaining(req)) return res.status(401).json({ error: "Please sign in again." });
  next();
});
router.post("/messages", async (req, res) => res.json(await contacts.list(req.body || {})));
router.post("/update", async (req, res) => {
  if (!await contacts.update(req.body || {})) return res.status(404).json({ error: "Submission not found." });
  res.json({ ok: true });
});

router.use((error, req, res, next) => {
  res.status(error.status === 400 ? 400 : 503).json({ error: "Admin request failed. Check your database connection and retry." });
});
module.exports = router;
