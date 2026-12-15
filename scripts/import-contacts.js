require("dotenv").config();
const fs = require("node:fs/promises");
const path = require("node:path");
const redis = require("../src/services/redis");

async function main() {
  if (!redis.enabled) throw new Error("Configure the target Redis connection first.");
  const folder = path.join(__dirname, "../private/contact");
  let imported = 0;
  for (const file of await fs.readdir(folder)) {
    if (!/^[0-9a-f-]{36}\.json$/.test(file)) continue;
    const entry = JSON.parse(await fs.readFile(path.join(folder, file), "utf8"));
    if (file !== entry.id + ".json") throw new Error("Contact ID mismatch.");
    imported += await redis.command("HSETNX", redis.prefix + "contacts", entry.id,
      JSON.stringify({ status: "Unread", ...entry }));
  }
  console.log("Imported submissions:", imported);
}
main().catch(error => {
  console.error("Import failed:", error.code || error.message);
  process.exitCode = 1;
});
