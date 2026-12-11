import express from "express";
import cors from "cors";
import bcrypt from "bcryptjs";
import { ObjectId } from "mongodb";
import { v4 as uuidv4 } from "uuid";
import {
  db,
  redis,
  elastic,
  initConnections,
  syncAllListingsToElastic,
  syncListingToElastic
} from "./db.js";
import { seedDemoData } from "./demo-seed.js";
import {
  cacheKeys,
  cached,
  invalidateCache,
  withLock
} from "./redis-helpers.js";

const app = express();
app.use(cors());
app.use(express.json({ limit: "15mb" }));

const PORT = process.env.PORT || 3000;
const DAY = 24 * 60 * 60 * 1000;
const LISTING_DAYS = 30;
const MAX_RENEWALS = 5;
const oid = (id) => new ObjectId(id);

const VALID_REPORT_REASONS = new Set([  "scam",  "fake_photos",  "wrong_info",  "duplicate",  "prohibited",  "other"]);

const ANALYTICS_PERIOD_FORMAT = {
  day: "%Y-%m-%d",
  week: "%G-W%V",
  month: "%Y-%m"
};

function hasCapability(user, cap) {
  if (!user) return false;
  if (Array.isArray(user.capabilities)) return user.capabilities.includes(cap);
  return user.role === cap;
}

function isConversationParticipant(conversation, userId) {
  const expectedId = String(userId);
  return String(conversation.buyerId || "") === expectedId
    || String(conversation.sellerId || "") === expectedId
    || (conversation.participants || []).some((participantId) => String(participantId) === expectedId);
}

function parseValidRating(rawRating) {
  const num = Number(rawRating);
  if (!Number.isInteger(num) || num < 1 || num > 5) {
    return null;
  }
  return num;
}

async function recalculateSellerRating(sellerId) {
  const agg = await db.collection("reviews").aggregate([    { $match: { sellerId } },    { $group: { _id: "$sellerId", avg: { $avg: "$rating" }, count: { $sum: 1 } } }  ]).toArray();

  const ratingAvg = agg[0] ? Math.round(agg[0].avg * 100) / 100 : 0;
  const ratingCount = agg[0] ? agg[0].count : 0;

  await db.collection("users").updateOne(
    { _id: sellerId },
    { $set: { ratingAvg, ratingCount } }
  );

  return { ratingAvg, ratingCount };
}

async function expireOverdueListings() {
  const now = new Date();
  const overdue = await db.collection("listings")
    .find({ status: "active", expiresAt: { $lte: now } }, { projection: { _id: 1, sellerId: 1 } })
    .toArray();

  if (!overdue.length) return 0;

  const ids = overdue.map((d) => d._id);
  await db.collection("listings").updateMany(
    { _id: { $in: ids }, status: "active" },
    { $set: { status: "expired", expiredAt: now, updatedAt: now } }
  );

  const updatedDocs = await db.collection("listings").find({ _id: { $in: ids } }).toArray();
  for (const doc of updatedDocs) {
    await syncListingToElastic(doc);
  }

  const sellerKeys = [...new Set(overdue.map((d) => d.sellerId?.toString()).filter(Boolean).map((id) => cacheKeys.seller(id)))];
  await invalidateCache(["search:", "analytics:", ...sellerKeys]);

  return overdue.length;
}

function extractValidatorPropKeys(validator) {
  const keys = new Set();
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    if (node.$jsonSchema && typeof node.$jsonSchema === "object") {
      walk(node.$jsonSchema);
    }
    if (node.properties && typeof node.properties === "object") {
      for (const k of Object.keys(node.properties)) keys.add(k);
    }
    for (const clause of ["allOf", "anyOf", "oneOf"]) {
      if (Array.isArray(node[clause])) node[clause].forEach(walk);
    }
  };
  walk(validator);
  return keys;
}

async function createSellerReview({ sellerId, authorId, rating, text, listingId = null }) {
  const validRating = parseValidRating(rating);
  if (!validRating) {
    const err = new Error("Įvertinimas turi būti sveikas skaičius nuo 1 iki 5");
    err.statusCode = 400;
    throw err;
  }

  if (sellerId.equals(authorId)) {
    const err = new Error("Negalima vertinti savęs");
    err.statusCode = 400;
    throw err;
  }

  const seller = await db.collection("users").findOne({ _id: sellerId }, { projection: { _id: 1 } });
  if (!seller) {
    const err = new Error("Pardavėjas nerastas");
    err.statusCode = 404;
    throw err;
  }

  const author = await db.collection("users").findOne(
    { _id: authorId },
    { projection: { firstName: 1, lastName: 1 } }
  );

  const cleanText = String(text || "").trim().slice(0, 2000);
  const resolvedAuthorName = author
    ? `${author.firstName || ""} ${author.lastName || ""}`.trim()
    : "";

  const baseDoc = {
    sellerId,
    authorId,
    ...(resolvedAuthorName ? { authorName: resolvedAuthorName } : {}),
    ...(listingId ? { listingId } : {}),
    rating: validRating,
    text: cleanText,
    createdAt: new Date()
  };

  let docToInsert = baseDoc;
  try {
    const infos = await db.listCollections({ name: "reviews" }).toArray();
    const validator = infos[0]?.options?.validator;
    const allowedProps = extractValidatorPropKeys(validator);
    const hasExplicitProps = allowedProps.size > 0;
    const jsonSchema = validator?.$jsonSchema;
    const disallowsAdditional = jsonSchema?.additionalProperties === false;

    if (hasExplicitProps && disallowsAdditional) {
      const filtered = {};
      for (const [k, v] of Object.entries(baseDoc)) {
        if (allowedProps.has(k)) filtered[k] = v;
      }
      if (!allowedProps.has("text") && allowedProps.has("comment")) {
        filtered.comment = cleanText;
      }
      docToInsert = filtered;
    }
  } catch {
    docToInsert = baseDoc;
  }

  try {
    await db.collection("reviews").insertOne(docToInsert);
  } catch (e) {
    if (e?.errInfo || e?.code === 121) {
      const err = new Error("Atsiliepimas neatitinka duomenų bazės validacijos taisyklių");
      err.statusCode = 400;
      throw err;
    }
    throw e;
  }

  const stats = await recalculateSellerRating(sellerId);
  await invalidateCache([cacheKeys.seller(sellerId), "analytics:"]);
  return { review: docToInsert, ...stats };
}

async function getReviewsForSeller(sellerId) {
  return db.collection("reviews").aggregate([    { $match: { sellerId } },    { $sort: { createdAt: -1 } },    { $lookup: { from: "users", localField: "authorId", foreignField: "_id", as: "authorDoc" } },    { $unwind: { path: "$authorDoc", preserveNullAndEmptyArrays: true } },    {      $addFields: {        authorName: {          $cond: [            { $gt: [{ $strLenCP: { $trim: { input: { $ifNull: ["$authorName", ""] } } } }, 0] },
            "$authorName",
            {
              $trim: {
                input: {
                  $concat: [
                    { $ifNull: ["$authorDoc.firstName", ""] },
                    " ",
                    { $ifNull: ["$authorDoc.lastName", ""] }
                  ]
                }
              }
            }
          ]
        },
        text: {
          $ifNull: ["$text", { $ifNull: ["$comment", ""] }]
        }
      }
    },
    { $project: { authorDoc: 0 } }
  ]).toArray();
}

function matchesSavedSearch(listing, search) {
  const filters = search?.filters || search?.criteria || {};
  const text = `${listing.title || ""} ${listing.make || ""} ${listing.model || ""} ${listing.description || ""}`.toLowerCase();

  if (filters.q && !text.includes(String(filters.q).toLowerCase())) return false;
  if (filters.make && String(listing.make || "").toLowerCase() !== String(filters.make).toLowerCase()) return false;
  if (filters.model && String(listing.model || "").toLowerCase() !== String(filters.model).toLowerCase()) return false;
  if (filters.city && String(listing.location?.city || "").toLowerCase() !== String(filters.city).toLowerCase()) return false;
  if (filters.firstRegCountry && String(listing.firstRegCountry || "").toLowerCase() !== String(filters.firstRegCountry).toLowerCase()) return false;

  const fuel = filters.fuel || filters.fuelType;
  if (fuel) {
    const aliases = {
      dyzelinas: "diesel", benzinas: "petrol", elektra: "electric",
      hibridas: "hybrid", "benzinas-dujos": "petrol", "benzinas-elektra": "hybrid"
    };
    const rawExpected = String(fuel).toLowerCase();
    const expected = aliases[rawExpected] || rawExpected;
    const actual = String(listing.fuel || "").toLowerCase();
    if (actual !== expected) return false;
  }

  const gearbox = filters.gearbox || filters.transmission;
  if (gearbox) {
    const aliases = { automatinė: "automatic", mechaninė: "manual" };
    const expected = aliases[String(gearbox).toLowerCase()] || String(gearbox).toLowerCase();
    if (String(listing.gearbox || "").toLowerCase() !== expected) return false;
  }
  if (filters.bodyType && String(listing.bodyType || "").toLowerCase() !== String(filters.bodyType).toLowerCase()) return false;
  if (filters.drivetrain && String(listing.drivetrain || "").toLowerCase() !== String(filters.drivetrain).toLowerCase()) return false;
  if (filters.condition && String(listing.condition || "").toLowerCase() !== String(filters.condition).toLowerCase()) return false;

  if (filters.priceMin != null && filters.priceMin !== "" && Number(listing.price) < Number(filters.priceMin)) return false;
  if (filters.priceMax != null && filters.priceMax !== "" && Number(listing.price) > Number(filters.priceMax)) return false;
  if (filters.yearMin != null && filters.yearMin !== "" && Number(listing.year) < Number(filters.yearMin)) return false;
  if (filters.yearMax != null && filters.yearMax !== "" && Number(listing.year) > Number(filters.yearMax)) return false;
  if (filters.mileageMin != null && filters.mileageMin !== "" && Number(listing.mileage) < Number(filters.mileageMin)) return false;
  if (filters.mileageMax != null && filters.mileageMax !== "" && Number(listing.mileage) > Number(filters.mileageMax)) return false;
  if (filters.powerKwMin != null && filters.powerKwMin !== "" && Number(listing.powerKw) < Number(filters.powerKwMin)) return false;
  if (filters.powerKwMax != null && filters.powerKwMax !== "" && Number(listing.powerKw) > Number(filters.powerKwMax)) return false;
  if (filters.engineVolumeMin != null && filters.engineVolumeMin !== "" && Number(listing.engineVolumeL) < Number(filters.engineVolumeMin)) return false;
  if (filters.engineVolumeMax != null && filters.engineVolumeMax !== "" && Number(listing.engineVolumeL) > Number(filters.engineVolumeMax)) return false;
  return true;
}

async function createSavedSearchMatches(listing) {
  const searches = await db.collection("savedSearches").find({
    notify: { $ne: false },
    isActive: { $ne: false }
  }).toArray();

  for (const search of searches) {
    if (!search.userId || !matchesSavedSearch(listing, search)) continue;
    const dedupeKey = `match:${search._id}:${listing._id}`;
    const existing = await db.collection("notifications").findOne({ dedupeKey });
    if (existing) continue;

    await db.collection("notifications").insertOne({
      userId: search.userId,
      type: "saved_search_match",
      data: {
        savedSearchId: search._id,
        searchName: search.name,
        listingId: listing._id,
        title: listing.title,
        price: listing.price
      },
      dedupeKey,
      isRead: false,
      createdAt: new Date()
    });
  }
}

function normalizeImagesInput(rawImages, fallbackTitle = "Automobilis") {
  const list = Array.isArray(rawImages) && rawImages.length
    ? rawImages
    : [`https://placehold.co/800x500?text=${encodeURIComponent(fallbackTitle || "Automobilis")}`];

  const normalized = list
    .map((item, idx) => {
      if (typeof item === "string") {
        const url = item.trim();
        return url ? { url, isMain: idx === 0, order: idx } : null;
      }
      if (item && typeof item === "object") {
        const url = typeof item.url === "string" ? item.url.trim() : "";
        if (!url) return null;
        return {
          url,
          isMain: Boolean(item.isMain),
          order: typeof item.order === "number" ? item.order : idx
        };
      }
      return null;
    })
    .filter(Boolean)
    .sort((a, b) => a.order - b.order);

  if (!normalized.length) {
    return [{      url: `https://placehold.co/800x500?text=${encodeURIComponent(fallbackTitle || "Automobilis")}`,      isMain: true,      order: 0    }];
  }

  const hasExplicitMain = normalized.some((img) => img.isMain);
  return normalized.map((img, i) => ({
    url: img.url,
    isMain: hasExplicitMain ? img.isMain : i === 0,
    order: i
  }));
}

async function attachUser(req, _res, next) {
  try {
    const token = req.headers["x-session-token"];
    if (token) {
      const uid = await redis.get(`session:${token}`);
      if (uid && ObjectId.isValid(uid)) {
        req.currentUser = await db.collection("users").findOne({ _id: oid(uid) });
      }
    }
  } catch (e) {
    console.error("Sesijos klaida:", e.message);
  }
  next();
}
app.use(attachUser);

function requireAuth(req, res, next) {
  if (!req.currentUser) return res.status(401).json({ error: "Reikalingas prisijungimas" });
  if (req.currentUser.status === "blocked") return res.status(403).json({ error: "Vartotojas užblokuotas" });
  next();
}

function requireSeller(req, res, next) {
  if (!hasCapability(req.currentUser, "seller") && !hasCapability(req.currentUser, "admin")) {
    return res.status(403).json({ error: "Reikalingos pardavėjo teisės" });
  }
  next();
}

function requireAdmin(req, res, next) {
  if (!hasCapability(req.currentUser, "admin")) {
    return res.status(403).json({ error: "Reikalingos administratoriaus teisės" });
  }
  next();
}

app.get("/api/health", async (_req, res) => {
  const mongoOk = await db.command({ ping: 1 }).then(() => true).catch(() => false);
  const redisOk = await redis.ping().then((r) => r === "PONG").catch(() => false);
  const esOk = await elastic.ping().then(() => true).catch(() => false);
  res.json({ status: "ok", mongo: mongoOk, redis: redisOk, elasticsearch: esOk });
});

app.get("/api/auth/me", requireAuth, (req, res) => {
  const { passwordHash, ...safeUser } = req.currentUser;
  res.json(safeUser);
});

app.get("/api/users/search", requireAuth, async (req, res) => {
  const query = String(req.query.q || "").trim().slice(0, 100);
  if (query.length < 2) return res.json([]);

  const escapedQuery = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const expression = new RegExp(escapedQuery, "i");
  const users = await db.collection("users")
    .find({
      _id: { $ne: req.currentUser._id },
      status: { $ne: "blocked" },
      $or: [
        { firstName: expression },
        { lastName: expression },
        { city: expression }
      ]
    }, {
      projection: { _id: 1, firstName: 1, lastName: 1, city: 1 }
    })
    .sort({ firstName: 1, lastName: 1 })
    .limit(10)
    .toArray();
  res.json(users);
});

app.get("/api/users", requireAuth, requireAdmin, async (_req, res) => {
  const users = await db.collection("users")
    .find({}, { projection: { passwordHash: 0 } })
    .sort({ createdAt: -1 })
    .limit(100)
    .toArray();
  res.json(users);
});

app.post("/api/auth/register", async (req, res) => {
  try {
    const {
      firstName,
      lastName,
      email,
      password,
      phone,
      city,
      capabilities,
      role,
      sellerType = "private",
      companyName
    } = req.body;

    if (
      typeof firstName !== "string" || !firstName.trim() ||
      typeof lastName !== "string" || !lastName.trim() ||
      typeof email !== "string" || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim()) ||
      typeof password !== "string" || password.length < 8
    ) {
      return res.status(400).json({ error: "Nurodykite vardą, pavardę, galiojantį el. paštą ir bent 8 simbolių slaptažodį" });
    }

    if (capabilities !== undefined && !Array.isArray(capabilities)) {
      return res.status(400).json({ error: "Vartotojo teisės turi būti pateiktos sąrašu" });
    }
    const requestedCaps = Array.isArray(capabilities) && capabilities.length
      ? capabilities
      : role
        ? [role]
        : ["buyer", "seller"];
    if (requestedCaps.includes("admin") || role === "admin") {
      return res.status(403).json({ error: "Administratoriaus teisės registracijos metu nesuteikiamos" });
    }
    if (requestedCaps.some((cap) => !["buyer", "seller"].includes(cap))) {
      return res.status(400).json({ error: "Leidžiamos tik pirkėjo ir pardavėjo teisės" });
    }
    const resolvedCaps = [...new Set(requestedCaps)];

    const passwordHash = await bcrypt.hash(password, 10);
    const hasSeller = resolvedCaps.includes("seller");

    const doc = {
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      email: email.trim().toLowerCase(),
      passwordHash,
      role: hasSeller ? "seller" : "user",
      ...(phone ? { phone } : {}),
      ...(city ? { city } : {}),
      capabilities: resolvedCaps,
      ...(hasSeller ? { sellerType, ...(sellerType === "company" && companyName ? { companyName } : {}) } : {}),
      status: "active",
      ratingAvg: 0,
      ratingCount: 0,
      createdAt: new Date()
    };

    const r = await db.collection("users").insertOne(doc);
    const token = uuidv4();
    await redis.setEx(`session:${token}`, 86400, r.insertedId.toString());
    const { passwordHash: _ignored, ...safeUser } = doc;
    res.status(201).json({ token, user: { _id: r.insertedId, ...safeUser } });
  } catch (e) {
    if (e.code === 11000) return res.status(409).json({ error: "El. pašto adresas jau užregistruotas" });
    res.status(400).json({ error: e.message });
  }
});

app.post("/api/auth/login", async (req, res) => {
  const { email, password } = req.body;
  if (typeof email !== "string" || typeof password !== "string") {
    return res.status(400).json({ error: "Nurodykite el. paštą ir slaptažodį" });
  }
  const user = await db.collection("users").findOne({ email: email.trim().toLowerCase() });
  if (!user) return res.status(401).json({ error: "Neteisingas el. paštas arba slaptažodis" });
  if (user.status === "blocked") return res.status(403).json({ error: "Vartotojas užblokuotas" });

  const valid = user.passwordHash?.startsWith("$2")
    ? await bcrypt.compare(password, user.passwordHash)
    : false;
  if (!valid) {
    return res.status(401).json({ error: "Neteisingas el. paštas arba slaptažodis" });
  }

  await db.collection("users").updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } });
  const token = uuidv4();
  await redis.setEx(`session:${token}`, 86400, user._id.toString());

  const { passwordHash, ...safeUser } = user;
  res.json({ token, user: safeUser });
});

app.post("/api/auth/logout", async (req, res) => {
  const token = req.headers["x-session-token"];
  if (token) await redis.del(`session:${token}`);
  res.json({ ok: true });
});

app.get("/api/listings", async (req, res) => {
  try {
    await expireOverdueListings();

    const {
      q, make, model, fuel, gearbox, bodyType, drivetrain, condition, firstRegCountry, city,
      priceMin, priceMax, yearMin, yearMax, mileageMin, mileageMax,
      powerKwMin, powerKwMax, engineVolumeMin, engineVolumeMax,
      status = "active",
      sort = "newest", page = "1", pageSize = "9"
    } = req.query;

    const p = Math.max(1, parseInt(page, 10) || 1);
    const size = Math.min(50, Math.max(1, parseInt(pageSize, 10) || 9));
    const cacheKey = `search:${JSON.stringify(
      Object.keys(req.query).sort().map((k) => [k, req.query[k]])
    )}`;

    const result = await cached(cacheKey, 20, async () => {
      const must = [];
      const filter = [];

      if (status === "all") {
        filter.push({ terms: { status: ["active", "sold"] } });
      } else if (status === "sold") {
        filter.push({ term: { status: "sold" } });
      } else {
        filter.push({ term: { status: "active" } });
      }

      if (q) {
        must.push({
          multi_match: {
            query: q,
            fields: ["title^3", "make^2", "model^2", "description"],
            fuzziness: "AUTO"
          }
        });
      }
      const ciMatch = (field, value) => ({
        bool: {
          should: [
            { term: { [field]: value } },
            { term: { [`${field}.keyword`]: value } },
            { match_phrase: { [field]: value } }
          ],
          minimum_should_match: 1
        }
      });
      if (make) filter.push(ciMatch("make", make));
      if (model) filter.push(ciMatch("model", model));
      if (fuel) filter.push({ terms: { fuel: Array.isArray(fuel) ? fuel : String(fuel).split(",") } });
      if (gearbox) filter.push({ terms: { gearbox: Array.isArray(gearbox) ? gearbox : String(gearbox).split(",") } });
      if (bodyType) filter.push({ terms: { bodyType: Array.isArray(bodyType) ? bodyType : String(bodyType).split(",") } });
      if (drivetrain) {
        const vals = (Array.isArray(drivetrain) ? drivetrain : String(drivetrain).split(",")).map((v) => String(v).trim()).filter(Boolean);
        filter.push({ bool: { should: [{ terms: { drivetrain: vals } }, { terms: { "drivetrain.keyword": vals } }], minimum_should_match: 1 } });
      }
      if (condition) {
        const vals = (Array.isArray(condition) ? condition : String(condition).split(",")).map((v) => String(v).trim()).filter(Boolean);
        filter.push({ bool: { should: [{ terms: { condition: vals } }, { terms: { "condition.keyword": vals } }], minimum_should_match: 1 } });
      }
      if (firstRegCountry) filter.push(ciMatch("firstRegCountry", String(firstRegCountry).trim()));
      if (city) {
        const c = String(city).trim();
        filter.push({
          bool: {
            should: [
              ciMatch("city", c),
              ciMatch("location.city", c)
            ],
            minimum_should_match: 1
          }
        });
      }

      if ((priceMin !== undefined && priceMin !== "") || (priceMax !== undefined && priceMax !== "")) {
        const range = {};
        if (priceMin !== undefined && priceMin !== "") range.gte = Number(priceMin);
        if (priceMax !== undefined && priceMax !== "") range.lte = Number(priceMax);
        filter.push({ range: { price: range } });
      }
      if ((yearMin !== undefined && yearMin !== "") || (yearMax !== undefined && yearMax !== "")) {
        const range = {};
        if (yearMin !== undefined && yearMin !== "") range.gte = Number(yearMin);
        if (yearMax !== undefined && yearMax !== "") range.lte = Number(yearMax);
        filter.push({ range: { year: range } });
      }
      if ((mileageMin !== undefined && mileageMin !== "") || (mileageMax !== undefined && mileageMax !== "")) {
        const range = {};
        if (mileageMin !== undefined && mileageMin !== "") range.gte = Number(mileageMin);
        if (mileageMax !== undefined && mileageMax !== "") range.lte = Number(mileageMax);
        filter.push({ range: { mileage: range } });
      }
      if ((powerKwMin !== undefined && powerKwMin !== "") || (powerKwMax !== undefined && powerKwMax !== "")) {
        const range = {};
        if (powerKwMin !== undefined && powerKwMin !== "") range.gte = Number(powerKwMin);
        if (powerKwMax !== undefined && powerKwMax !== "") range.lte = Number(powerKwMax);
        filter.push({ range: { powerKw: range } });
      }
      if ((engineVolumeMin !== undefined && engineVolumeMin !== "") || (engineVolumeMax !== undefined && engineVolumeMax !== "")) {
        const range = {};
        if (engineVolumeMin !== undefined && engineVolumeMin !== "") range.gte = Number(engineVolumeMin);
        if (engineVolumeMax !== undefined && engineVolumeMax !== "") range.lte = Number(engineVolumeMax);
        filter.push({ range: { engineVolumeL: range } });
      }

      const sortMap = {
        newest: [{ createdAt: "desc" }],
        oldest: [{ createdAt: "asc" }],
        price_asc: [{ price: "asc" }],
        price_desc: [{ price: "desc" }],
        year_desc: [{ year: "desc" }],
        year_asc: [{ year: "asc" }],
        mileage_asc: [{ mileage: "asc" }],
        sold_desc: [{ soldAt: { order: "desc", missing: "_last" } }, { updatedAt: "desc" }],
        sold_asc: [{ soldAt: { order: "asc", missing: "_last" } }, { updatedAt: "asc" }],
        relevance: ["_score", { createdAt: "desc" }]
      };

      const esRes = await elastic.search({
        index: "listings",
        from: (p - 1) * size,
        size,
        query: { bool: { must, filter } },
        sort: sortMap[sort] || sortMap.newest
      });

      const ids = esRes.hits.hits.map((h) => oid(h._id));
      const mongoStatusFilter =
        status === "all"
          ? { $in: ["active", "sold"] }
          : status === "sold"
            ? "sold"
            : "active";

      const docs = ids.length
        ? await db.collection("listings").find({ _id: { $in: ids }, status: mongoStatusFilter }).toArray()
        : [];
      const docMap = new Map(docs.map((d) => [d._id.toString(), d]));
      const ordered = ids.map((id) => docMap.get(id.toString())).filter(Boolean);
      const total =
        status === "sold"
          ? ordered.length
          : typeof esRes.hits.total === "number"
            ? esRes.hits.total
            : esRes.hits.total.value;

      return {
        total,
        page: p,
        pageSize: size,
        pages: Math.max(1, Math.ceil(total / size)),
        items: ordered
      };
    });

    let favoriteIds = [];
    if (req.currentUser?._id) {
      const favDocs = await db
        .collection("favorites")
        .find({ userId: req.currentUser._id }, { projection: { listingId: 1 } })
        .toArray();
      favoriteIds = favDocs.map((f) => f.listingId.toString());
    }

    res.json({ cache: result.source, favoriteIds, ...result.data });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get("/api/users/me/listings", requireAuth, async (req, res) => {
  await expireOverdueListings();

  const uid = req.currentUser._id;
  const uidStr = String(uid);
  const sellerFilter = ObjectId.isValid(uidStr)
    ? { $in: [uid, uidStr] }
    : uidStr;

  const items = await db.collection("listings")
    .find({
      sellerId: sellerFilter,
      status: { $ne: "removed" }
    })
    .sort({ createdAt: -1 })
    .toArray();
  res.json(items);
});

app.get("/api/listings/:id", async (req, res) => {
  try {
    const id = oid(req.params.id);
    const listing = await db.collection("listings").findOne({ _id: id });
    if (!listing) return res.status(404).json({ error: "Skelbimas nerastas" });

    if (!req.currentUser || !listing.sellerId.equals(req.currentUser._id)) {
      await db.collection("listings").updateOne({ _id: id }, { $inc: { viewsCount: 1 } });
      await db.collection("events").insertOne({
        eventType: "view",
        listingId: id,
        sellerId: listing.sellerId,
        ...(req.currentUser?._id ? { userId: req.currentUser._id } : {}),
        ...(listing.make ? { make: listing.make } : {}),
        ...(listing.model ? { model: listing.model } : {}),
        createdAt: new Date()
      });
      listing.viewsCount = (listing.viewsCount || 0) + 1;
      await invalidateCache(["search:"]);
    }

    const seller = await db.collection("users").findOne(
      { _id: listing.sellerId },
      { projection: { passwordHash: 0 } }
    );
    const reviews = await getReviewsForSeller(listing.sellerId);

    res.json({ listing, seller, reviews });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.get("/api/listings/:id/reviews", async (req, res) => {
  try {
    const id = oid(req.params.id);
    const listing = await db.collection("listings").findOne({ _id: id });
    if (!listing) return res.status(404).json({ error: "Skelbimas nerastas" });
    const seller = await db.collection("users").findOne(
      { _id: listing.sellerId },
      { projection: { passwordHash: 0 } }
    );
    const reviews = await getReviewsForSeller(listing.sellerId);
    res.json({
      sellerId: listing.sellerId,
      ratingAvg: seller?.ratingAvg ?? 0,
      ratingCount: seller?.ratingCount ?? reviews.length,
      reviews
    });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post("/api/listings/:id/reviews", requireAuth, async (req, res) => {
  try {
    const listingId = oid(req.params.id);
    const listing = await db.collection("listings").findOne({ _id: listingId });
    if (!listing) return res.status(404).json({ error: "Skelbimas nerastas" });

    const result = await createSellerReview({
      sellerId: listing.sellerId,
      authorId: req.currentUser._id,
      rating: req.body.rating,
      text: req.body.text,
      listingId
    });

    res.status(201).json({ ok: true, ...result });
  } catch (e) {
    if (e.code === 11000) return res.status(409).json({ error: "Jau įvertinote šį pardavėją" });
    res.status(e.statusCode || 400).json({ error: e.message });
  }
});

app.post("/api/listings", requireAuth, requireSeller, async (req, res) => {
  try {
    const d = req.body;
    const now = new Date();
    const numericPrice = Number(d.price);
    const title = (d.title || "").trim() || `${d.make} ${d.model}`;

    const doc = {
      sellerId: req.currentUser._id,
      title,
      make: d.make,
      model: d.model,
      year: Number(d.year),
      price: numericPrice,
      currency: "EUR",
      mileage: Number(d.mileage),
      fuel: d.fuel,
      gearbox: d.gearbox,
      bodyType: d.bodyType,
      ...(d.drivetrain ? { drivetrain: d.drivetrain } : {}),
      ...(d.powerKw !== undefined && d.powerKw !== "" ? { powerKw: Number(d.powerKw) } : {}),
      ...(d.engineVolumeL !== undefined && d.engineVolumeL !== "" ? { engineVolumeL: Number(d.engineVolumeL) } : {}),
      ...(d.condition ? { condition: d.condition } : {}),
      color: d.color || "Juoda",
      ...(d.vin ? { vin: String(d.vin).trim() } : {}),
      ...(d.firstRegCountry ? { firstRegCountry: String(d.firstRegCountry).trim() } : {}),
      ...(d.motUntil ? { motUntil: new Date(d.motUntil) } : {}),
      description: d.description || "",
      images: normalizeImagesInput(d.images, title),
      location: { city: d.city || req.currentUser.city || "Vilnius" },
      status: "active",
      createdAt: now,
      updatedAt: now,
      expiresAt: new Date(now.getTime() + LISTING_DAYS * DAY),
      renewedCount: 0,
      viewsCount: 0,
      favoritesCount: 0,
      priceHistory: [{ price: numericPrice, changedAt: now }]
    };

    const r = await db.collection("listings").insertOne(doc);
    const created = { _id: r.insertedId, ...doc };
    await syncListingToElastic(created);
    await invalidateCache(["search:", "analytics:", cacheKeys.seller(req.currentUser._id)]);
    createSavedSearchMatches(created).catch((err) =>
      console.error("Išsaugotos paieškos pranešimų klaida:", err.message)
    );
    res.status(201).json(created);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.patch("/api/listings/:id", requireAuth, async (req, res) => {
  try {
    const id = oid(req.params.id);
    const updated = await withLock(`listing:${id}`, 5000, async () => {
      const existing = await db.collection("listings").findOne({ _id: id });
      if (!existing) {
        const err = new Error("Skelbimas nerastas");
        err.statusCode = 404;
        throw err;
      }
      if (!existing.sellerId.equals(req.currentUser._id) && !hasCapability(req.currentUser, "admin")) {
        const err = new Error("Neturite teisių redaguoti");
        err.statusCode = 403;
        throw err;
      }
      if (existing.status === "removed") {
        const err = new Error("Pašalinto skelbimo redaguoti negalima");
        err.statusCode = 400;
        throw err;
      }

      const now = new Date();
      const updates = { updatedAt: now };
      for (const k of ["title", "make", "model", "fuel", "gearbox", "bodyType", "drivetrain", "condition", "description", "color"]) {
        if (req.body[k] !== undefined) updates[k] = typeof req.body[k] === "string" ? req.body[k].trim() : req.body[k];
      }

      if (req.body.year !== undefined && req.body.year !== "") {
        const y = Number(req.body.year);
        if (!Number.isFinite(y)) {
          const err = new Error("Neteisingi metai");
          err.statusCode = 400;
          throw err;
        }
        updates.year = y;
      }

      if (req.body.mileage !== undefined && req.body.mileage !== "") {
        const m = Number(req.body.mileage);
        if (!Number.isFinite(m) || m < 0) {
          const err = new Error("Neteisinga rida");
          err.statusCode = 400;
          throw err;
        }
        updates.mileage = m;
      }

      if (req.body.powerKw !== undefined) {
        if (req.body.powerKw === "" || req.body.powerKw === null) {
          updates.powerKw = null;
        } else {
          const kw = Number(req.body.powerKw);
          if (!Number.isFinite(kw) || kw < 0) {
            const err = new Error("Neteisinga galia (kW)");
            err.statusCode = 400;
            throw err;
          }
          updates.powerKw = kw;
        }
      }

      if (req.body.engineVolumeL !== undefined) {
        if (req.body.engineVolumeL === "" || req.body.engineVolumeL === null) {
          updates.engineVolumeL = null;
        } else {
          const vol = Number(req.body.engineVolumeL);
          if (!Number.isFinite(vol) || vol < 0) {
            const err = new Error("Neteisingas variklio tūris");
            err.statusCode = 400;
            throw err;
          }
          updates.engineVolumeL = vol;
        }
      }

      if (req.body.vin !== undefined) updates.vin = String(req.body.vin).trim();
      if (req.body.firstRegCountry !== undefined) updates.firstRegCountry = String(req.body.firstRegCountry).trim();
      if (req.body.motUntil !== undefined) {
        if (!req.body.motUntil) {
          updates.motUntil = null;
        } else {
          const d = new Date(req.body.motUntil);
          if (Number.isNaN(d.getTime())) {
            const err = new Error("Neteisinga techninės apžiūros data");
            err.statusCode = 400;
            throw err;
          }
          updates.motUntil = d;
        }
      }

      if (req.body.city !== undefined) {
        updates.location = { ...(existing.location || {}), city: String(req.body.city).trim() };
      }

      if (req.body.images !== undefined) {
        const effectiveTitle = updates.title || existing.title || `${updates.make || existing.make} ${updates.model || existing.model}`;
        updates.images = normalizeImagesInput(req.body.images, effectiveTitle);
      }

      const pushOps = {};
      if (req.body.price !== undefined && req.body.price !== "") {
        const newPrice = Number(req.body.price);
        if (!Number.isFinite(newPrice) || newPrice <= 0) {
          const err = new Error("Kaina turi būti teigiamas skaičius");
          err.statusCode = 400;
          throw err;
        }
        if (newPrice !== existing.price) {
          updates.price = newPrice;
          pushOps.priceHistory = { price: newPrice, changedAt: now };
        }
      }

      const updateDoc = { $set: updates };
      if (Object.keys(pushOps).length) updateDoc.$push = pushOps;

      await db.collection("listings").updateOne({ _id: id }, updateDoc);
      const fresh = await db.collection("listings").findOne({ _id: id });
      await syncListingToElastic(fresh);
      await invalidateCache([
        "search:",
        "analytics:",
        cacheKeys.similar(id),
        cacheKeys.seller(existing.sellerId)
      ]);
      return fresh;
    });

    res.json(updated);
  } catch (e) {
    res.status(e.statusCode || 400).json({ error: e.message });
  }
});

app.post("/api/listings/:id/sold", requireAuth, async (req, res) => {
  try {
    const id = oid(req.params.id);
    const updated = await withLock(`listing:${id}`, 5000, async () => {
      const existing = await db.collection("listings").findOne({ _id: id });
      if (!existing) {
        const err = new Error("Skelbimas nerastas");
        err.statusCode = 404;
        throw err;
      }
      if (!existing.sellerId.equals(req.currentUser._id) && !hasCapability(req.currentUser, "admin")) {
        const err = new Error("Neturite teisių pakeisti skelbimo būsenos");
        err.statusCode = 403;
        throw err;
      }
      if (existing.status === "removed") {
        const err = new Error("Pašalinto skelbimo negalima pažymėti kaip parduoto");
        err.statusCode = 400;
        throw err;
      }

      const now = new Date();
      await db.collection("listings").updateOne(
        { _id: id },
        { $set: { status: "sold", soldAt: existing.soldAt || now, updatedAt: now } }
      );
      const fresh = await db.collection("listings").findOne({ _id: id });
      await syncListingToElastic(fresh);
      await invalidateCache(["search:", "analytics:", cacheKeys.similar(id), cacheKeys.seller(existing.sellerId)]);
      return fresh;
    });

    res.json(updated);
  } catch (e) {
    res.status(e.statusCode || 400).json({ error: e.message });
  }
});

app.delete("/api/listings/:id", requireAuth, async (req, res) => {
  try {
    const id = oid(req.params.id);
    const existing = await db.collection("listings").findOne({ _id: id });
    if (!existing) return res.status(404).json({ error: "Skelbimas nerastas" });
    if (!existing.sellerId.equals(req.currentUser._id) && !hasCapability(req.currentUser, "admin")) {
      return res.status(403).json({ error: "Neturite teisių pašalinti" });
    }

    const now = new Date();
    await db.collection("listings").updateOne(
      { _id: id },
      { $set: { status: "removed", removedAt: now, updatedAt: now } }
    );
    const updated = await db.collection("listings").findOne({ _id: id });
    await syncListingToElastic(updated);
    await invalidateCache(["search:", "analytics:", cacheKeys.similar(id), cacheKeys.seller(existing.sellerId)]);
    res.json({ ok: true, listing: updated });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post("/api/listings/:id/renew", requireAuth, async (req, res) => {
  try {
    const id = oid(req.params.id);
    const updated = await withLock(`listing:${id}`, 5000, async () => {
      const l = await db.collection("listings").findOne({ _id: id, sellerId: req.currentUser._id });
      if (!l) {
        const err = new Error("Skelbimas nerastas");
        err.statusCode = 404;
        throw err;
      }
      if (!["active", "expired"].includes(l.status)) {
        const err = new Error("Šio skelbimo pratęsti negalima");
        err.statusCode = 400;
        throw err;
      }
      if ((l.renewedCount || 0) >= MAX_RENEWALS) {
        const err = new Error("Pasiektas pratęsimų limitas");
        err.statusCode = 400;
        throw err;
      }

      const now = new Date();
      const base = l.expiresAt > now ? l.expiresAt : now;
      await db.collection("listings").updateOne(
        { _id: id },
        {
          $set: { status: "active", expiresAt: new Date(base.getTime() + LISTING_DAYS * DAY), updatedAt: now },
          $inc: { renewedCount: 1 }
        }
      );
      const fresh = await db.collection("listings").findOne({ _id: id });
      await syncListingToElastic(fresh);
      await invalidateCache(["search:", cacheKeys.seller(l.sellerId)]);
      return fresh;
    });

    res.json(updated);
  } catch (e) {
    res.status(e.statusCode || 400).json({ error: e.message });
  }
});

app.post("/api/listings/:id/phone-click", async (req, res) => {
  try {
    const id = oid(req.params.id);
    const l = await db.collection("listings").findOne({ _id: id });
    if (!l) return res.status(404).json({ error: "Skelbimas nerastas" });
    await db.collection("events").insertOne({
      eventType: "phone_click",
      listingId: id,
      sellerId: l.sellerId,
      ...(req.currentUser?._id ? { userId: req.currentUser._id } : {}),
      ...(l.make ? { make: l.make } : {}),
      ...(l.model ? { model: l.model } : {}),
      createdAt: new Date()
    });
    const seller = await db.collection("users").findOne({ _id: l.sellerId }, { projection: { phone: 1 } });
    res.json({ phone: seller?.phone || "+37060000000" });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.get("/api/listings/:id/similar", async (req, res) => {
  try {
    const id = oid(req.params.id);
    const result = await cached(cacheKeys.similar(id), 60, async () => {
      const b = await db.collection("listings").findOne({ _id: id });
      if (!b) return [];
      return db.collection("listings").aggregate([
        {
          $match: {
            _id: { $ne: b._id },
            status: "active",
            price: { $gte: b.price * 0.6, $lte: b.price * 1.5 },
            year: { $gte: b.year - 5, $lte: b.year + 5 }
          }
        },
        {
          $addFields: {
            similarity: {
              $add: [
                { $abs: { $subtract: ["$price", b.price] } },
                { $multiply: [{ $abs: { $subtract: ["$year", b.year] } }, 500] },
                { $cond: [{ $eq: ["$make", b.make] }, 0, 2000] }
              ]
            }
          }
        },
        { $sort: { similarity: 1 } },
        { $limit: 4 }
      ]).toArray();
    });
    res.json({ cache: result.source, items: result.data });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.get("/api/favorites", requireAuth, async (req, res) => {
  const items = await db.collection("favorites").aggregate([
    { $match: { userId: req.currentUser._id } },
    { $sort: { createdAt: -1 } },
    { $lookup: { from: "listings", localField: "listingId", foreignField: "_id", as: "listing" } },
    { $unwind: "$listing" }
  ]).toArray();
  res.json(items);
});

app.post("/api/favorites/:listingId", requireAuth, async (req, res) => {
  try {
    const listingId = oid(req.params.listingId);
    const l = await db.collection("listings").findOne({ _id: listingId, status: "active" });
    if (!l) return res.status(404).json({ error: "Skelbimas neaktyvus" });
    await db.collection("favorites").insertOne({ userId: req.currentUser._id, listingId, createdAt: new Date() });
    await db.collection("listings").updateOne({ _id: listingId }, { $inc: { favoritesCount: 1 } });
    await db.collection("events").insertOne({
      eventType: "favorite_add",
      listingId,
      sellerId: l.sellerId,
      userId: req.currentUser._id,
      ...(l.make ? { make: l.make } : {}),
      ...(l.model ? { model: l.model } : {}),
      createdAt: new Date()
    });
    res.status(201).json({ ok: true });
  } catch (e) {
    if (e.code === 11000) {
      return res.status(409).json({
        error: "Jau pridėta į mėgstamiausius",
        alreadyFavorited: true
      });
    }
    res.status(400).json({ error: e.message });
  }
});

app.delete("/api/favorites/:listingId", requireAuth, async (req, res) => {
  try {
    const listingId = oid(req.params.listingId);
    const del = await db.collection("favorites").deleteOne({ userId: req.currentUser._id, listingId });
    if (del.deletedCount) await db.collection("listings").updateOne({ _id: listingId }, { $inc: { favoritesCount: -1 } });
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.get("/api/conversations", requireAuth, async (req, res) => {
  try {
    const uid = req.currentUser._id;
    const list = await db.collection("conversations").aggregate([
      { $match: { $or: [{ buyerId: uid }, { sellerId: uid }, { participants: uid }] } },
      { $sort: { lastMessageAt: -1 } },
      { $lookup: { from: "listings", localField: "listingId", foreignField: "_id", as: "listing" } },
      { $unwind: { path: "$listing", preserveNullAndEmptyArrays: true } },
      { $lookup: { from: "users", localField: "buyerId", foreignField: "_id", as: "buyerDoc" } },
      { $unwind: { path: "$buyerDoc", preserveNullAndEmptyArrays: true } },
      { $lookup: { from: "users", localField: "sellerId", foreignField: "_id", as: "sellerDoc" } },
      { $unwind: { path: "$sellerDoc", preserveNullAndEmptyArrays: true } },
      {
        $addFields: {
          buyer: {
            _id: "$buyerDoc._id",
            firstName: "$buyerDoc.firstName",
            lastName: "$buyerDoc.lastName"
          },
          seller: {
            _id: "$sellerDoc._id",
            firstName: "$sellerDoc.firstName",
            lastName: "$sellerDoc.lastName"
          }
        }
      },
      { $project: { buyerDoc: 0, sellerDoc: 0 } }
    ]).toArray();
    res.json(list);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get("/api/conversations/:id/messages", requireAuth, async (req, res) => {
  try {
    const convId = oid(req.params.id);
    const conv = await db.collection("conversations").findOne({ _id: convId });
    if (!conv) return res.status(404).json({ error: "Pokalbis nerastas" });
    const uid = req.currentUser._id;
    if (!isConversationParticipant(conv, uid)) {
      return res.status(403).json({ error: "Neturite prieigos prie šio pokalbio" });
    }

    const msgs = await db.collection("messages").find({ conversationId: convId }).sort({ createdAt: 1 }).toArray();
    res.json(msgs);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post("/api/conversations/:id/messages", requireAuth, async (req, res) => {
  try {
    const convId = oid(req.params.id);
    const uid = req.currentUser._id;
    const text = String(req.body.text || "").trim();
    if (!text) return res.status(400).json({ error: "Žinutės tekstas negali būti tuščias" });

    const conv = await db.collection("conversations").findOne({ _id: convId });
    if (!conv) return res.status(404).json({ error: "Pokalbis nerastas" });
    if (!isConversationParticipant(conv, uid)) {
      return res.status(403).json({ error: "Neturite prieigos prie šio pokalbio" });
    }

    const now = new Date();
    const msgDoc = {
      conversationId: conv._id,
      senderId: uid,
      text,
      createdAt: now
    };
    const r = await db.collection("messages").insertOne(msgDoc);
    await db.collection("conversations").updateOne(
      { _id: conv._id },
      { $set: { lastMessageAt: now, lastMessageText: text.slice(0, 100), lastSenderId: uid } }
    );

    const listing = conv.listingId
      ? await db.collection("listings").findOne({ _id: conv.listingId })
      : null;
    await db.collection("events").insertOne({
      eventType: "message_sent",
      ...(conv.listingId ? { listingId: conv.listingId } : {}),
      ...(conv.sellerId ? { sellerId: conv.sellerId } : {}),
      userId: uid,
      ...(listing?.make ? { make: listing.make } : {}),
      ...(listing?.model ? { model: listing.model } : {}),
      createdAt: now
    });

    res.status(201).json({ _id: r.insertedId, ...msgDoc });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post("/api/users/:id/messages", requireAuth, async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: "Neteisingas naudotojo identifikatorius" });
    }
    const recipientId = oid(req.params.id);
    const senderId = req.currentUser._id;
    if (recipientId.equals(senderId)) {
      return res.status(400).json({ error: "Negalite rašyti žinutės sau" });
    }

    const text = String(req.body.text || "").trim();
    if (!text) return res.status(400).json({ error: "Žinutės tekstas negali būti tuščias" });
    if (text.length > 4000) return res.status(400).json({ error: "Žinutė negali viršyti 4000 simbolių" });

    const recipient = await db.collection("users").findOne(
      { _id: recipientId, status: { $ne: "blocked" } },
      { projection: { _id: 1 } }
    );
    if (!recipient) return res.status(404).json({ error: "Naudotojas nerastas arba užblokuotas" });

    const participants = [senderId, recipientId].sort((a, b) => a.toString().localeCompare(b.toString()));
    const participantKey = participants.map((participantId) => participantId.toString()).join(":");
    let conversation = await db.collection("conversations").findOne({ type: "direct", participantKey });

    if (!conversation) {
      const now = new Date();
      const doc = {
        type: "direct",
        participantKey,
        participants,
        buyerId: senderId,
        sellerId: recipientId,
        createdAt: now,
        lastMessageAt: now
      };
      try {
        const inserted = await db.collection("conversations").insertOne(doc);
        conversation = { _id: inserted.insertedId, ...doc };
      } catch (e) {
        if (e.code !== 11000) throw e;
        conversation = await db.collection("conversations").findOne({ type: "direct", participantKey });
        if (!conversation) throw e;
      }
    }

    const now = new Date();
    const message = {
      conversationId: conversation._id,
      senderId,
      text,
      createdAt: now
    };
    await db.collection("messages").insertOne(message);
    await db.collection("conversations").updateOne(
      { _id: conversation._id },
      { $set: { lastMessageAt: now, lastMessageText: text.slice(0, 100), lastSenderId: senderId } }
    );
    await db.collection("events").insertOne({
      eventType: "message_sent",
      userId: senderId,
      createdAt: now
    });

    res.status(201).json({ conversationId: conversation._id });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post("/api/listings/:id/messages", requireAuth, async (req, res) => {
  try {
    const listingId = oid(req.params.id);
    const buyerId = req.currentUser._id;
    const text = String(req.body.text || "").trim();
    if (!text) return res.status(400).json({ error: "Žinutės tekstas negali būti tuščias" });

    const l = await db.collection("listings").findOne({ _id: listingId });
    if (!l) return res.status(404).json({ error: "Skelbimas nerastas" });
    if (l.sellerId.equals(buyerId)) return res.status(400).json({ error: "Negalima rašyti sau" });

    const now = new Date();
    await db.collection("conversations").updateOne(
      { listingId, buyerId },
      { $setOnInsert: { sellerId: l.sellerId, createdAt: now, lastMessageAt: now } },
      { upsert: true }
    );
    const conv = await db.collection("conversations").findOne({ listingId, buyerId });
    await db.collection("messages").insertOne({
      conversationId: conv._id,
      senderId: buyerId,
      text,
      createdAt: now
    });
    await db.collection("conversations").updateOne(
      { _id: conv._id },
      { $set: { lastMessageAt: now, lastMessageText: text.slice(0, 100), lastSenderId: buyerId } }
    );
    await db.collection("events").insertOne({
      eventType: "message_sent",
      listingId,
      sellerId: l.sellerId,
      userId: buyerId,
      ...(l.make ? { make: l.make } : {}),
      ...(l.model ? { model: l.model } : {}),
      createdAt: now
    });
    res.status(201).json({ conversationId: conv._id });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.get("/api/sellers/:id", async (req, res) => {
  try {
    await expireOverdueListings();
    const sellerId = oid(req.params.id);
    const result = await cached(cacheKeys.seller(sellerId), 45, async () => {
      const seller = await db.collection("users").findOne({ _id: sellerId }, { projection: { passwordHash: 0 } });
      if (!seller) return null;

      const listings = await db.collection("listings")
        .find({ sellerId, status: { $in: ["active", "sold"] } })
        .sort({ createdAt: -1 })
        .toArray();
      const reviews = await getReviewsForSeller(sellerId);
      return { seller, listings, reviews };
    });

    if (!result.data) return res.status(404).json({ error: "Pardavėjas nerastas" });
    res.json({ cache: result.source, ...result.data });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post("/api/sellers/:id/reviews", requireAuth, async (req, res) => {
  try {
    const sellerId = oid(req.params.id);
    const authorId = req.currentUser._id;

    const result = await createSellerReview({
      sellerId,
      authorId,
      rating: req.body.rating,
      text: req.body.text
    });

    res.status(201).json({ ok: true, ...result });
  } catch (e) {
    if (e.code === 11000) return res.status(409).json({ error: "Jau įvertinote šį pardavėją" });
    res.status(e.statusCode || 400).json({ error: e.message });
  }
});

app.get("/api/saved-searches", requireAuth, async (req, res) => {
  const items = await db.collection("savedSearches").find({ userId: req.currentUser._id }).sort({ createdAt: -1 }).toArray();
  res.json(items);
});

app.post("/api/saved-searches", requireAuth, async (req, res) => {
  try {
    const now = new Date();
    const rawFilters = req.body.filters || {};
    const filters = {};
    for (const key of [
      "q", "make", "model", "priceMin", "priceMax", "yearMin", "yearMax",
      "mileageMin", "mileageMax", "powerKwMin", "powerKwMax",
      "engineVolumeMin", "engineVolumeMax",
      "fuel", "gearbox", "bodyType", "drivetrain", "condition",
      "firstRegCountry", "city"
    ]) {
      if (rawFilters[key] !== undefined && rawFilters[key] !== "") {
        filters[key] = [
          "priceMin", "priceMax", "yearMin", "yearMax",
          "mileageMin", "mileageMax", "powerKwMin", "powerKwMax",
          "engineVolumeMin", "engineVolumeMax"
        ].includes(key)
          ? Number(rawFilters[key])
          : rawFilters[key];
      }
    }

    const doc = {
      userId: req.currentUser._id,
      name: (req.body.name || "Mano paieška").slice(0, 100),
      filters,
      notify: true,
      isActive: true,
      frequency: req.body.frequency || "instant",
      createdAt: now,
      lastCheckedAt: now
    };
    const existing = await db.collection("savedSearches").findOne({
      userId: req.currentUser._id,
      filters
    });
    if (existing) return res.json(existing);
    const r = await db.collection("savedSearches").insertOne(doc);
    res.status(201).json({ _id: r.insertedId, ...doc });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.patch("/api/saved-searches/:id", requireAuth, async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: "Neteisingas paieškos identifikatorius" });
    }
    const id = oid(req.params.id);
    const updates = {};
    if (req.body.name !== undefined) {
      updates.name = String(req.body.name).trim().slice(0, 100);
    }
    if (req.body.notify !== undefined) {
      updates.notify = Boolean(req.body.notify);
    }
    if (req.body.frequency !== undefined) {
      if (!["instant", "daily", "weekly"].includes(req.body.frequency)) {
        return res.status(400).json({ error: "Neteisingas pranešimų dažnis" });
      }
      updates.frequency = req.body.frequency;
    }
    updates.updatedAt = new Date();

    const r = await db.collection("savedSearches").findOneAndUpdate(
      { _id: id, userId: req.currentUser._id },
      { $set: updates },
      { returnDocument: "after" }
    );
    if (!r) return res.status(404).json({ error: "Išsaugota paieška nerasta" });
    res.json(r);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.delete("/api/saved-searches/:id", requireAuth, async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: "Neteisingas paieškos identifikatorius" });
    }
    const r = await db.collection("savedSearches").deleteOne({
      _id: oid(req.params.id),
      userId: req.currentUser._id
    });
    if (!r.deletedCount) return res.status(404).json({ error: "Išsaugota paieška nerasta" });
    await db.collection("notifications").deleteMany({
      userId: req.currentUser._id,
      "data.savedSearchId": oid(req.params.id)
    });
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.get("/api/notifications", requireAuth, async (req, res) => {
  const items = await db.collection("notifications").find({ userId: req.currentUser._id }).sort({ createdAt: -1 }).toArray();
  res.json(items);
});

app.patch("/api/notifications/:id/read", requireAuth, async (req, res) => {
  try {
    const id = oid(req.params.id);
    await db.collection("notifications").updateOne(
      { _id: id, userId: req.currentUser._id },
      { $set: { isRead: true } }
    );
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.delete("/api/notifications/:id", requireAuth, async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: "Neteisingas pranešimo identifikatorius" });
    }
    const r = await db.collection("notifications").deleteOne({
      _id: oid(req.params.id),
      userId: req.currentUser._id
    });
    if (!r.deletedCount) return res.status(404).json({ error: "Pranešimas nerastas" });
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.get("/api/analytics/overview", async (req, res) => {
  try {
    const unit = ["day", "week", "month"].includes(req.query.unit) ? req.query.unit : "day";
    const days = Math.max(1, Math.min(365, parseInt(req.query.days, 10) || 30));
    const dateFormat = ANALYTICS_PERIOD_FORMAT[unit];
    const fromDate = new Date(Date.now() - days * DAY);
    const cacheKey = `${cacheKeys.analyticsOverview()}:${unit}:${days}`;

    const result = await cached(cacheKey, 30, async () => {
      const eventsCol = db.collection("events");
      const listingsCol = db.collection("listings");
      const usersCol = db.collection("users");

      const [
        topMakes,
        avgPriceByMake,
        listingsPerPeriod,
        viewsPerPeriod,
        viewToFavoriteRateArr,
        searchFilterActivity,
        priceStatsByMakeModel,
        recentPriceDrops,
        bySellerType,
        byMarketSegment,
        registrations,
        logins,
        actions
      ] = await Promise.all([
        eventsCol.aggregate([
          { $match: { eventType: { $in: ["view", "phone_click"] }, createdAt: { $gte: fromDate } } },
          {
            $group: {
              _id: "$make",
              views: { $sum: { $cond: [{ $eq: ["$eventType", "view"] }, 1, 0] } },
              phoneClicks: { $sum: { $cond: [{ $eq: ["$eventType", "phone_click"] }, 1, 0] } }
            }
          },
          { $sort: { views: -1 } },
          { $limit: 6 }
        ]).toArray(),

        listingsCol.aggregate([
          { $match: { status: "active" } },
          {
            $group: {
              _id: "$make",
              listings: { $sum: 1 },
              avgPrice: { $avg: "$price" },
              minPrice: { $min: "$price" },
              maxPrice: { $max: "$price" }
            }
          },
          {
            $project: {
              listings: 1,
              avgPrice: { $round: ["$avgPrice", 0] },
              minPrice: 1,
              maxPrice: 1
            }
          },
          { $sort: { listings: -1, _id: 1 } }
        ]).toArray(),

        listingsCol.aggregate([
          { $match: { createdAt: { $gte: fromDate } } },
          {
            $group: {
              _id: { $dateToString: { format: dateFormat, date: "$createdAt" } },
              listings: { $sum: 1 }
            }
          },
          { $sort: { _id: 1 } }
        ]).toArray(),

        eventsCol.aggregate([
          { $match: { eventType: "view", createdAt: { $gte: fromDate } } },
          {
            $group: {
              _id: { $dateToString: { format: dateFormat, date: "$createdAt" } },
              views: { $sum: 1 }
            }
          },
          { $sort: { _id: 1 } }
        ]).toArray(),

        eventsCol.aggregate([
          { $match: { eventType: { $in: ["view", "favorite_add"] }, createdAt: { $gte: fromDate } } },
          {
            $group: {
              _id: null,
              views: { $sum: { $cond: [{ $eq: ["$eventType", "view"] }, 1, 0] } },
              favoritesAdded: { $sum: { $cond: [{ $eq: ["$eventType", "favorite_add"] }, 1, 0] } }
            }
          },
          {
            $project: {
              _id: 0,
              views: 1,
              favoritesAdded: 1,
              favoriteRatePct: {
                $cond: [
                  { $gt: ["$views", 0] },
                  { $round: [{ $multiply: [{ $divide: ["$favoritesAdded", "$views"] }, 100] }, 2] },
                  0
                ]
              }
            }
          }
        ]).toArray(),

        eventsCol.aggregate([
          { $match: { eventType: "search_filter", createdAt: { $gte: fromDate }, filters: { $type: "object" } } },
          { $project: { pairs: { $objectToArray: "$filters" }, resultsCount: 1 } },
          { $unwind: "$pairs" },
          { $match: { "pairs.v": { $ne: null } } },
          {
            $group: {
              _id: {
                filterKey: "$pairs.k",
                filterValue: {
                  $cond: [
                    { $isArray: "$pairs.v" },
                    { $toString: { $arrayElemAt: ["$pairs.v", 0] } },
                    { $toString: "$pairs.v" }
                  ]
                }
              },
              uses: { $sum: 1 },
              avgResults: { $avg: "$resultsCount" },
              zeroResultSearches: { $sum: { $cond: [{ $eq: ["$resultsCount", 0] }, 1, 0] } }
            }
          },
          {
            $project: {
              _id: 0,
              filterKey: "$_id.filterKey",
              filterValue: "$_id.filterValue",
              uses: 1,
              avgResults: { $round: ["$avgResults", 1] },
              zeroResultSearches: 1
            }
          },
          { $sort: { uses: -1 } },
          { $limit: 15 }
        ]).toArray(),

        listingsCol.aggregate([
          { $match: { status: { $in: ["active", "sold"] } } },
          {
            $addFields: {
              initialPrice: { $arrayElemAt: ["$priceHistory.price", 0] },
              wasPriceDropped: { $gt: [{ $arrayElemAt: ["$priceHistory.price", 0] }, "$price"] }
            }
          },
          {
            $group: {
              _id: { make: "$make", model: "$model" },
              listingsCount: { $sum: 1 },
              avgPrice: { $avg: "$price" },
              minPrice: { $min: "$price" },
              maxPrice: { $max: "$price" },
              priceDroppedCount: { $sum: { $cond: ["$wasPriceDropped", 1, 0] } },
              avgDiscountEur: {
                $avg: { $cond: ["$wasPriceDropped", { $subtract: ["$initialPrice", "$price"] }, 0] }
              }
            }
          },
          {
            $project: {
              _id: 0,
              make: "$_id.make",
              model: "$_id.model",
              listingsCount: 1,
              avgPrice: { $round: ["$avgPrice", 0] },
              minPrice: 1,
              maxPrice: 1,
              priceDroppedCount: 1,
              avgDiscountEur: { $round: ["$avgDiscountEur", 0] }
            }
          },
          { $sort: { listingsCount: -1, avgPrice: -1 } }
        ]).toArray(),

        listingsCol.aggregate([
          { $match: { status: "active", "priceHistory.1": { $exists: true } } },
          {
            $addFields: {
              prev: { $arrayElemAt: ["$priceHistory", -2] },
              last: { $arrayElemAt: ["$priceHistory", -1] }
            }
          },
          {
            $project: {
              title: 1,
              price: 1,
              previousPrice: "$prev.price",
              changedAt: "$last.changedAt",
              change: { $subtract: ["$last.price", "$prev.price"] }
            }
          },
          { $match: { change: { $lt: 0 } } },
          { $sort: { changedAt: -1 } },
          { $limit: 10 }
        ]).toArray(),

        listingsCol.aggregate([
          { $lookup: { from: "users", localField: "sellerId", foreignField: "_id", as: "seller" } },
          { $unwind: "$seller" },
          {
            $group: {
              _id: { $ifNull: ["$seller.sellerType", "unknown"] },
              listingsCount: { $sum: 1 },
              activeListings: { $sum: { $cond: [{ $eq: ["$status", "active"] }, 1, 0] } },
              soldListings: { $sum: { $cond: [{ $eq: ["$status", "sold"] }, 1, 0] } },
              avgPrice: { $avg: "$price" },
              avgSellerRating: { $avg: "$seller.ratingAvg" }
            }
          },
          {
            $project: {
              _id: 0,
              sellerType: "$_id",
              listingsCount: 1,
              activeListings: 1,
              soldListings: 1,
              avgPrice: { $round: ["$avgPrice", 0] },
              avgSellerRating: { $round: ["$avgSellerRating", 2] }
            }
          },
          { $sort: { listingsCount: -1 } }
        ]).toArray(),

        listingsCol.aggregate([
          { $match: { status: "active" } },
          {
            $group: {
              _id: {
                bodyType: "$bodyType",
                fuel: "$fuel",
                drivetrain: { $ifNull: ["$drivetrain", "unspecified"] },
                condition: { $ifNull: ["$condition", "unspecified"] }
              },
              count: { $sum: 1 },
              avgPrice: { $avg: "$price" },
              avgMileage: { $avg: "$mileage" }
            }
          },
          {
            $project: {
              _id: 0,
              bodyType: "$_id.bodyType",
              fuel: "$_id.fuel",
              drivetrain: "$_id.drivetrain",
              condition: "$_id.condition",
              count: 1,
              avgPrice: { $round: ["$avgPrice", 0] },
              avgMileage: { $round: ["$avgMileage", 0] }
            }
          },
          { $sort: { count: -1 } }
        ]).toArray(),

        usersCol.aggregate([
          { $match: { createdAt: { $gte: fromDate } } },
          {
            $group: {
              _id: { $dateToString: { format: dateFormat, date: "$createdAt" } },
              newUsers: { $sum: 1 }
            }
          },
          { $sort: { _id: 1 } }
        ]).toArray(),

        usersCol.aggregate([
          { $match: { lastLoginAt: { $gte: fromDate } } },
          {
            $group: {
              _id: { $dateToString: { format: dateFormat, date: "$lastLoginAt" } },
              activeLogins: { $sum: 1 }
            }
          },
          { $sort: { _id: 1 } }
        ]).toArray(),

        eventsCol.aggregate([
          { $match: { createdAt: { $gte: fromDate } } },
          {
            $group: {
              _id: {
                period: { $dateToString: { format: dateFormat, date: "$createdAt" } },
                eventType: "$eventType"
              },
              count: { $sum: 1 }
            }
          },
          {
            $group: {
              _id: "$_id.period",
              eventsByType: { $push: { k: "$_id.eventType", v: "$count" } },
              totalEvents: { $sum: "$count" }
            }
          },
          {
            $project: {
              _id: 0,
              period: "$_id",
              totalEvents: 1,
              eventsByType: { $arrayToObject: "$eventsByType" }
            }
          },
          { $sort: { period: 1 } }
        ]).toArray()
      ]);

      return {
        topMakes,
        avgPriceByMake,
        listingsPerPeriod,
        viewsPerPeriod,
        viewToFavoriteRate: viewToFavoriteRateArr[0] || {
          views: 0,
          favoritesAdded: 0,
          favoriteRatePct: 0
        },
        searchFilterActivity,
        priceStatsByMakeModel,
        recentPriceDrops,
        marketAndSellerSegments: {
          bySellerType,
          byMarketSegment
        },
        userActivityPerPeriod: {
          registrations,
          logins,
          actions
        }
      };
    });

    res.json({ cache: result.source, ...result.data });
  } catch (e) {
    console.error("Analitikos klaida:", e);
    res.status(500).json({ error: e.message || "Nepavyko apskaičiuoti analitikos" });
  }
});

app.get("/api/users/me/archive", requireAuth, async (req, res) => {
  const uid = req.currentUser._id;
  const conversations = await db.collection("conversations").find({ $or: [{ buyerId: uid }, { sellerId: uid }] }).toArray();
  const convIds = conversations.map((c) => c._id);
  const { passwordHash, ...safeUser } = req.currentUser;

  res.json({
    exportedAt: new Date(),
    user: safeUser,
    listings: await db.collection("listings").find({ sellerId: uid }).toArray(),
    conversations,
    messages: await db.collection("messages").find({ conversationId: { $in: convIds } }).toArray(),
    reviewsWritten: await db.collection("reviews").find({ authorId: uid }).toArray(),
    reviewsReceived: await db.collection("reviews").find({ sellerId: uid }).toArray(),
    favorites: await db.collection("favorites").find({ userId: uid }).toArray()
  });
});

app.post("/api/listings/:id/report", requireAuth, async (req, res) => {
  try {
    const listingId = oid(req.params.id);
    const reason = VALID_REPORT_REASONS.has(req.body.reason) ? req.body.reason : "other";
    await db.collection("reports").insertOne({
      listingId,
      reporterId: req.currentUser._id,
      reason,
      description: String(req.body.description || "").slice(0, 2000),
      status: "open",
      createdAt: new Date()
    });
    res.status(201).json({ ok: true });
  } catch (e) {
    if (e.code === 11000) return res.status(409).json({ error: "Skundas jau pateiktas" });
    res.status(400).json({ error: e.message });
  }
});

app.get("/api/admin/reports", requireAdmin, async (_req, res) => {
  const list = await db.collection("reports").aggregate([
    { $sort: { createdAt: -1 } },
    { $lookup: { from: "listings", localField: "listingId", foreignField: "_id", as: "listing" } },
    { $unwind: { path: "$listing", preserveNullAndEmptyArrays: true } }
  ]).toArray();
  res.json(list);
});

app.post("/api/admin/reports/:id/resolve", requireAdmin, async (req, res) => {
  try {
    const id = oid(req.params.id);
    const { decision, adminNote = "" } = req.body;
    const r = await db.collection("reports").findOne({ _id: id });
    if (!r) return res.status(404).json({ error: "Skundas nerastas" });

    const now = new Date();
    if (decision === "listing_hidden") {
      await db.collection("listings").updateOne(
        { _id: r.listingId },
        { $set: { status: "hidden", hiddenAt: now, hiddenBy: req.currentUser._id, hiddenReason: adminNote } }
      );
      const updated = await db.collection("listings").findOne({ _id: r.listingId });
      await syncListingToElastic(updated);
      if (updated?.sellerId) await invalidateCache([cacheKeys.seller(updated.sellerId)]);
    }
    await db.collection("reports").updateOne(
      { _id: id },
      { $set: { status: "resolved", decision, adminNote, handledBy: req.currentUser._id, resolvedAt: now } }
    );
    await invalidateCache(["search:", "analytics:", cacheKeys.similar(r.listingId)]);
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

initConnections()
  .then(async () => {
    if (process.env.SEED_DEMO_DATA === "true") {
      await seedDemoData();
      await syncAllListingsToElastic();
    }
    app.listen(PORT, () => console.log(`Autoportalas API veikia: http://localhost:${PORT}`));
  })
  .catch((err) => {
    console.error("Nepavyko prisijungti prie DB:", err);
    process.exit(1);
  });