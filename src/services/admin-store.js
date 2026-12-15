const redis = require("./redis");
const key = redis.prefix + "admin";
const sessionKey = token => redis.prefix + "session:" + token;

exports.account = async () => JSON.parse(await redis.command("GET", key));
exports.create = account => redis.command("SET", key, JSON.stringify(account), "NX");

// Atomically consume the old recovery code, including across concurrent requests.
exports.reset = (old, account) => redis.command("EVAL", `
  if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
  redis.call('SET', KEYS[1], ARGV[2])
  return 1
`, 1, key, JSON.stringify(old), JSON.stringify(account));

exports.login = (token, version, seconds) =>
  redis.command("SET", sessionKey(token), version, "EX", seconds);
exports.session = token => redis.command("EVAL", `
  local version = redis.call('GET', KEYS[2])
  local account = redis.call('GET', KEYS[1])
  if not version or not account or cjson.decode(account).version ~= version then return 0 end
  return math.max(0, redis.call('TTL', KEYS[2]))
`, 2, key, sessionKey(token));
exports.logout = token => redis.command("DEL", sessionKey(token));

exports.attempt = async bucket => {
  const count = await redis.command("EVAL", `
    local n = redis.call('INCR', KEYS[1])
    if n == 1 then redis.call('EXPIRE', KEYS[1], 900) end
    return n
  `, 1, redis.prefix + "attempt:" + bucket);
  return count <= 8;
};
