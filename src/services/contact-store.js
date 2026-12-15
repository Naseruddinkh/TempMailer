const redis = require("./redis");
const key = redis.prefix + "contacts";
const statuses = ["Unread", "Read", "Resolved"];

exports.save = entry => redis.command("HSET", key, entry.id, JSON.stringify({ ...entry, status: "Unread" }));

exports.list = async ({ search, status, page }) => {
  const query = String(search || "").trim().toLowerCase();
  const rows = new Map();
  let cursor = "0";
  do {
    const [next, fields] = await redis.command("HSCAN", key, cursor, "COUNT", 100);
    cursor = String(next);
    for (let i = 1; i < fields.length; i += 2) {
      const row = JSON.parse(fields[i]);
      if (status && row.status !== status) continue;
      if (query && ![row.topic, row.message, row.email, row.id].some(v => v.toLowerCase().includes(query))) continue;
      rows.set(row.id, row);
    }
  } while (cursor !== "0");
  const sorted = [...rows.values()].sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
  const pages = Math.max(1, Math.ceil(sorted.length / 20));
  page = Math.max(1, Math.min(Number.isInteger(page) ? page : 1, pages));
  return { items: sorted.slice((page - 1) * 20, page * 20), total: sorted.length, page, pages };
};

exports.update = async ({ id, status }) => {
  if (typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id)) return false;
  if (status === "Delete") return redis.command("HDEL", key, id);
  if (!statuses.includes(status)) return false;
  return redis.command("EVAL", `
    local raw = redis.call('HGET', KEYS[1], ARGV[1])
    if not raw then return 0 end
    local row = cjson.decode(raw)
    row.status = ARGV[2]
    redis.call('HSET', KEYS[1], ARGV[1], cjson.encode(row))
    return 1
  `, 1, key, id, status);
};
