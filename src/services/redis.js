// Vercel Marketplace and direct Upstash connections use different prefixes.
const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const enabled = Boolean(url && token);
const prefix = "tempmailer:v1:";

async function command(...args) {
  if (!enabled || !url.startsWith("https://")) throw new Error("Redis not configured");
  const response = await fetch(url, {
    method: "POST",
    redirect: "error",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) throw new Error("Storage unavailable");
  const { result, error } = await response.json();
  if (error) throw new Error("Storage operation failed");
  return result;
}

module.exports = { enabled, command, prefix };
