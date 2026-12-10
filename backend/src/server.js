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
app.use(express.json());

const PORT = process.env.PORT || 3000;
const DAY = 24 * 60 * 60 * 1000;
const LISTING_DAYS = 30;
const MAX_RENEWALS = 5;
const oid = (id) => new ObjectId(id);

const VALID_REPORT_REASONS = new Set([
  "scam",
  "fake_photos",
  "wrong_info",
  "duplicate",
  "prohibited",
  "other"
]);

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
    const {
      q, make, model, fuel, gearbox, bodyType, city,
      priceMin, priceMax, yearMin, yearMax, mileageMax,
      sort = "newest", page = "1", pageSize = "9"
    } = req.query;

    const p = Math.max(1, parseInt(page, 10) || 1);
    const size = Math.min(50, Math.max(1, parseInt(pageSize, 10) || 9));
    const cacheKey = cacheKeys.search(req.query);

    const result = await cached(cacheKey, 20, async () => {
      const must = [];
      const filter = [{ term: { status: "active" } }];

      if (q) {
        must.push({
          multi_match: {
            query: q,
            fields: ["title^3", "make^2", "model^2", "description"],
            fuzziness: "AUTO"
          }
        });
      }
      if (make) filter.push({ term: { make } });
      if (model) filter.push({ term: { model } });
      if (fuel) filter.push({ terms: { fuel: Array.isArray(fuel) ? fuel : String(fuel).split(",") } });
      if (gearbox) filter.push({ term: { gearbox } });
      if (bodyType) filter.push({ terms: { bodyType: Array.isArray(bodyType) ? bodyType : String(bodyType).split(",") } });
      if (city) filter.push({ term: { city } });

      if (priceMin !== undefined && priceMin !== "" || priceMax !== undefined && priceMax !== "") {
        const range = {};
        if (priceMin !== undefined && priceMin !== "") range.gte = Number(priceMin);
        if (priceMax !== undefined && priceMax !== "") range.lte = Number(priceMax);
        filter.push({ range: { price: range } });
      }
      if (yearMin !== undefined && yearMin !== "" || yearMax !== undefined && yearMax !== "") {
        const range = {};
        if (yearMin !== undefined && yearMin !== "") range.gte = Number(yearMin);
        if (yearMax !== undefined && yearMax !== "") range.lte = Number(yearMax);
        filter.push({ range: { year: range } });
      }
      if (mileageMax !== undefined && mileageMax !== "") {
        filter.push({ range: { mileage: { lte: Number(mileageMax) } } });
      }

      const sortMap = {
        newest: [{ createdAt: "desc" }],
        oldest: [{ createdAt: "asc" }],
        price_asc: [{ price: "asc" }],
        price_desc: [{ price: "desc" }],
        year_desc: [{ year: "desc" }],
        year_asc: [{ year: "asc" }],
        mileage_asc: [{ mileage: "asc" }],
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
      const docs = ids.length
        ? await db.collection("listings").find({ _id: { $in: ids } }).toArray()
        : [];
      const docMap = new Map(docs.map((d) => [d._id.toString(), d]));
      const ordered = ids.map((id) => docMap.get(id.toString())).filter(Boolean);
      const total = typeof esRes.hits.total === "number" ? esRes.hits.total : esRes.hits.total.value;

      return { total, page: p, pageSize: size, pages: Math.ceil(total / size), items: ordered };
    });

    res.json({ cache: result.source, ...result.data });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get("/api/users/me/listings", requireAuth, async (req, res) => {
  const items = await db.collection("listings")
    .find({ sellerId: req.currentUser._id, status: { $ne: "removed" } })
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
    }

    const seller = await db.collection("users").findOne(
      { _id: listing.sellerId },
      { projection: { passwordHash: 0 } }
    );

    res.json({ listing, seller });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post("/api/listings", requireAuth, requireSeller, async (req, res) => {
  try {
    const d = req.body;
    const now = new Date();
    const numericPrice = Number(d.price);
    const doc = {
      sellerId: req.currentUser._id,
      title: d.title || `${d.make} ${d.model}`,
      make: d.make,
      model: d.model,
      year: Number(d.year),
      price: numericPrice,
      currency: "EUR",
      mileage: Number(d.mileage),
      fuel: d.fuel,
      gearbox: d.gearbox,
      bodyType: d.bodyType,
      color: d.color || "Juoda",
      description: d.description || "",
      images: (d.images?.length ? d.images : ["https://placehold.co/800x500?text=Automobilis"]).map((url, i) => ({
        url,
        isMain: i === 0,
        order: i
      })),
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

      const now = new Date();
      const updates = { updatedAt: now };
      for (const k of ["title", "fuel", "gearbox", "bodyType", "description", "color"]) {
        if (req.body[k] !== undefined) updates[k] = req.body[k];
      }
      if (req.body.year !== undefined) updates.year = Number(req.body.year);
      if (req.body.mileage !== undefined) updates.mileage = Number(req.body.mileage);
      if (req.body.city !== undefined) updates.location = { city: req.body.city };

      const pushOps = {};
      if (req.body.price !== undefined && Number(req.body.price) !== existing.price) {
        const newPrice = Number(req.body.price);
        updates.price = newPrice;
        pushOps.priceHistory = { price: newPrice, changedAt: now };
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
      const existing = await db.collection("listings").findOne({ _id: id, sellerId: req.currentUser._id });
      if (!existing) {
        const err = new Error("Skelbimas nerastas");
        err.statusCode = 404;
        throw err;
      }
      const now = new Date();
      await db.collection("listings").updateOne(
        { _id: id },
        { $set: { status: "sold", soldAt: now, updatedAt: now } }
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
    if (e.code === 11000) return res.status(409).json({ error: "Jau pridėta į mėgstamiausius" });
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
  const uid = req.currentUser._id;
  const list = await db.collection("conversations").aggregate([
    { $match: { $or: [{ buyerId: uid }, { sellerId: uid }] } },
    { $sort: { lastMessageAt: -1 } },
    { $lookup: { from: "listings", localField: "listingId", foreignField: "_id", as: "listing" } },
    { $unwind: "$listing" }
  ]).toArray();
  res.json(list);
});

app.get("/api/conversations/:id/messages", requireAuth, async (req, res) => {
  try {
    const convId = oid(req.params.id);
    const conv = await db.collection("conversations").findOne({ _id: convId });
    if (!conv) return res.status(404).json({ error: "Pokalbis nerastas" });
    const uid = req.currentUser._id;
    if (!conv.buyerId.equals(uid) && !conv.sellerId.equals(uid)) {
      return res.status(403).json({ error: "Neturite prieigos prie šio pokalbio" });
    }

    const msgs = await db.collection("messages").find({ conversationId: convId }).sort({ createdAt: 1 }).toArray();
    res.json(msgs);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post("/api/listings/:id/messages", requireAuth, async (req, res) => {
  try {
    const listingId = oid(req.params.id);
    const buyerId = req.currentUser._id;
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
      text: req.body.text,
      createdAt: now
    });
    await db.collection("conversations").updateOne(
      { _id: conv._id },
      { $set: { lastMessageAt: now, lastMessageText: req.body.text.slice(0, 100), lastSenderId: buyerId } }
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
    const sellerId = oid(req.params.id);
    const result = await cached(cacheKeys.seller(sellerId), 45, async () => {
      const seller = await db.collection("users").findOne({ _id: sellerId }, { projection: { passwordHash: 0 } });
      if (!seller) return null;

      const listings = await db.collection("listings").find({ sellerId, status: "active" }).sort({ createdAt: -1 }).toArray();
      const reviews = await db.collection("reviews").find({ sellerId }).sort({ createdAt: -1 }).toArray();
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
    if (sellerId.equals(authorId)) return res.status(400).json({ error: "Negalima vertinti savęs" });

    const conv = await db.collection("conversations").findOne({ buyerId: authorId, sellerId });
    if (!conv) return res.status(403).json({ error: "Atsiliepimą gali palikti tik pirkėjas, rašęs pardavėjui" });

    await db.collection("reviews").insertOne({
      sellerId,
      authorId,
      conversationId: conv._id,
      rating: Number(req.body.rating),
      text: req.body.text || "",
      createdAt: new Date()
    });
    const agg = await db.collection("reviews").aggregate([
      { $match: { sellerId } },
      { $group: { _id: "$sellerId", avg: { $avg: "$rating" }, count: { $sum: 1 } } }
    ]).toArray();
    if (agg[0]) {
      await db.collection("users").updateOne(
        { _id: sellerId },
        { $set: { ratingAvg: Math.round(agg[0].avg * 100) / 100, ratingCount: agg[0].count } }
      );
    }
    await invalidateCache([cacheKeys.seller(sellerId)]);
    res.status(201).json({ ok: true });
  } catch (e) {
    if (e.code === 11000) return res.status(409).json({ error: "Jau įvertinote šį pardavėją" });
    res.status(400).json({ error: e.message });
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
      "mileageMax", "fuel", "gearbox", "bodyType", "drivetrain", "condition",
      "firstRegCountry", "city"
    ]) {
      if (rawFilters[key] !== undefined && rawFilters[key] !== "") {
        filters[key] = ["priceMin", "priceMax", "yearMin", "yearMax", "mileageMax"].includes(key)
          ? Number(rawFilters[key])
          : rawFilters[key];
      }
    }

    const doc = {
      userId: req.currentUser._id,
      name: (req.body.name || "Mano paieška").slice(0, 100),
      filters,
      notify: true,
      createdAt: now,
      lastCheckedAt: now
    };
    const r = await db.collection("savedSearches").insertOne(doc);
    res.status(201).json({ _id: r.insertedId, ...doc });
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