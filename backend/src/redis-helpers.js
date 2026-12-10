import { v4 as uuidv4 } from "uuid";
import { redis } from "./db.js";

export const cacheKeys = {
  search: (queryObj = {}) => {
    const sorted = Object.keys(queryObj)
      .sort()
      .reduce((acc, k) => {
        if (queryObj[k] !== undefined && queryObj[k] !== "") acc[k] = queryObj[k];
        return acc;
      }, {});
    return `search:${JSON.stringify(sorted)}`;
  },
  similar: (listingId) => `similar:${listingId.toString()}`,
  seller: (sellerId) => `seller:${sellerId.toString()}`,
  analyticsOverview: () => "analytics:overview"
};

export async function cached(key, ttlSeconds, loaderFn) {
  const hit = await redis.get(key);
  if (hit !== null) {
    return { source: "redis-cache", data: JSON.parse(hit) };
  }
  const fresh = await loaderFn();
  await redis.setEx(key, ttlSeconds, JSON.stringify(fresh));
  return { source: "mongodb", data: fresh };
}

export async function invalidateCache(prefixes = []) {
  for (const prefix of prefixes) {
    let cursor = "0";
    do {
      const res = await redis.scan(cursor, { MATCH: `${prefix}*`, COUNT: 100 });
      cursor = String(res.cursor);
      if (res.keys.length) {
        await redis.del(res.keys);
      }
    } while (cursor !== "0");
  }
}

// 5 reikalavimas: paskirstytasis užraktas (lock) su TTL (ms)
export async function acquireLock(lockName, ttlMs = 5000) {
  const token = uuidv4();
  const key = `lock:${lockName}`;
  const ok = await redis.set(key, token, { NX: true, PX: ttlMs });
  return ok === "OK" ? { key, token } : null;
}

// Atlaisvina užraktą tik tuo atveju, jei jį vis dar laiko tas pats procesas/užklausa
export async function releaseLock(lock) {
  if (!lock?.key || !lock?.token) return false;
  const lua = `
    if redis.call("get", KEYS[1]) == ARGV[1] then
      return redis.call("del", KEYS[1])
    else
      return 0
    end
  `;
  const deleted = await redis.eval(lua, { keys: [lock.key], arguments: [lock.token] });
  return deleted === 1;
}

export async function withLock(lockName, ttlMs, fn) {
  const lock = await acquireLock(lockName, ttlMs);
  if (!lock) {
    const err = new Error("Operacija šiuo metu vykdoma, bandykite dar kartą");
    err.statusCode = 409;
    throw err;
  }
  try {
    return await fn();
  } finally {
    await releaseLock(lock);
  }
}