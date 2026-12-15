const express = require("express");
const rateLimit = require("express-rate-limit");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const router = express.Router();
const redis = require("../services/redis");
const contacts = require("../services/contact-store");
const directory = path.join(__dirname, "../../private/contact");
const topics = ["Technical issue", "Privacy request", "Report abuse", "Feedback", "Other"];
const limit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests. Try again in 15 minutes." }
});

router.post("/contact", limit, async (req, res) => {
  if (!req.is("application/json")) {
    return res.status(415).json({ error: "Please use the contact form." });
  }
  const field = key => typeof req.body?.[key] === "string" ? req.body[key].trim() : "";
  const topic = field("topic");
  const email = field("email");
  const message = field("message");
  if (!topics.includes(topic) || !message || message.length > 3000) {
    return res.status(400).json({ error: "Choose a topic and enter a message of up to 3,000 characters." });
  }
  if (email && (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))) {
    return res.status(400).json({ error: "Check your reply address or leave it blank." });
  }
  const id = randomUUID();
  const entry = { id, receivedAt: new Date().toISOString(), topic, email, message };
  try {
    if (redis.enabled) {
      await contacts.save(entry);
    } else if (!process.env.VERCEL && process.env.NODE_ENV !== "production") {
      await fs.mkdir(directory, { recursive: true, mode: 0o700 });
      await fs.writeFile(path.join(directory, id + ".json"), JSON.stringify(entry, null, 2), {
        flag: "wx", mode: 0o600
      });
    } else {
      throw new Error("Contact storage is not configured");
    }
    res.status(201).json({ id });
  } catch (error) {
    console.error("Contact storage error", error.code);
    res.status(503).json({ error: "We couldn't save your message. Please try again later." });
  }
});

module.exports = router;
