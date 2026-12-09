import { MongoClient } from "mongodb";
import { createClient } from "redis";
import { Client as ElasticClient } from "@elastic/elasticsearch";

const MONGO_URL = process.env.MONGO_URL || "mongodb://localhost:27017/autoportalas";
const REDIS_URL = process.env.REDIS_URL || "redis://localhost:6379";
const ELASTIC_URL = process.env.ELASTICSEARCH_URL || "http://localhost:9200";

export const mongoClient = new MongoClient(MONGO_URL);
export const redis = createClient({ url: REDIS_URL });
export const elastic = new ElasticClient({ node: ELASTIC_URL });

export let db;

export async function initConnections() {
  await mongoClient.connect();
  db = mongoClient.db("autoportalas");

  redis.on("error", (err) => console.error("Redis klaida:", err));
  if (!redis.isOpen) await redis.connect();

  await ensureElasticIndex();
  await syncAllListingsToElastic();
}

export async function ensureElasticIndex() {
  const exists = await elastic.indices.exists({ index: "listings" });
  if (!exists) {
    await elastic.indices.create({
      index: "listings",
      mappings: {
        properties: {
          title: { type: "text" },
          description: { type: "text" },
          make: { type: "keyword" },
          model: { type: "keyword" },
          year: { type: "integer" },
          price: { type: "float" },
          mileage: { type: "integer" },
          fuel: { type: "keyword" },
          gearbox: { type: "keyword" },
          bodyType: { type: "keyword" },
          city: { type: "keyword" },
          status: { type: "keyword" },
          createdAt: { type: "date" }
        }
      }
    });
  }
}

export function toElasticDoc(l) {
  return {
    title: l.title,
    description: l.description,
    make: l.make,
    model: l.model,
    year: l.year,
    price: l.price,
    mileage: l.mileage,
    fuel: l.fuel,
    gearbox: l.gearbox,
    bodyType: l.bodyType,
    city: l.location?.city || "",
    status: l.status,
    createdAt: l.createdAt
  };
}

export async function syncListingToElastic(listing) {
  if (!listing?._id) return;
  await elastic.index({
    index: "listings",
    id: listing._id.toString(),
    document: toElasticDoc(listing),
    refresh: "wait_for"
  });
}

export async function syncAllListingsToElastic() {
  const listings = await db.collection("listings").find({}).toArray();
  if (!listings.length) return;
  const operations = listings.flatMap((l) => [
    { index: { _index: "listings", _id: l._id.toString() } },
    toElasticDoc(l)
  ]);
  await elastic.bulk({ refresh: true, operations });
}

export async function cached(key, ttlSeconds, loaderFn) {
  const hit = await redis.get(key);
  if (hit) {
    return { source: "redis-cache", data: JSON.parse(hit) };
  }
  const fresh = await loaderFn();
  await redis.setEx(key, ttlSeconds, JSON.stringify(fresh));
  return { source: "mongodb", data: fresh };
}

export async function invalidateCache(prefixes = []) {
  for (const prefix of prefixes) {
    const keys = await redis.keys(`${prefix}*`);
    if (keys.length) await redis.del(keys);
  }
}
