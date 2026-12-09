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
  syncListingToElastic,
  cached,
  invalidateCache
} from "./db.js";

const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 3000;
const DAY = 24 * 60 * 60 * 1000;
const oid = (id) => new ObjectId(id);

// Sesijos nuskaitymas iš Redis (x-session-token arba x-user-id vystymui)
async function attachUser(req, _res, next) {
  try {
    const token = req.headers["x-session-token"];
    if (token) {
      const uid = await redis.get(`session:${token}`);
      if (uid && ObjectId.isValid(uid)) {
        req.currentUser = await db.collection("users").findOne({ _id: oid(uid) });
      }
    } else if (req.headers["x-user-id"] && ObjectId.isValid(req.headers["x-user-id"])) {
      req.currentUser = await db.collection("users").findOne({ _id: oid(req.headers["x-user-id"]) });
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

function requireAdmin(req, res, next) {
  if (!req.currentUser || req.currentUser.role !== "admin") {
    return res.status(403).json({ error: "Reikalingos administratoriaus teisės" });
  }
  next();
}

// Health check
app.get("/api/health", async (_req, res) => {
  const mongoOk = await db.command({ ping: 1 }).then(() => true).catch(() => false);
  const redisOk = await redis.ping().then((r) => r === "PONG").catch(() => false);
  const esOk = await elastic.ping().then(() => true).catch(() => false);
  res.json({ status: "ok", mongo: mongoOk, redis: redisOk, elasticsearch: esOk });
});

// ================= FR1 & FR9: Vartotojai ir sesijos =================
app.get("/api/users", async (_req, res) => {
  const users = await db.collection("users").find({}, { projection: { passwordHash: 0 } }).toArray();
  res.json(users);
});

app.post("/api/auth/register", async (req, res) => {
  try {
    const { firstName, lastName, email, password, phone, city, role = "seller", sellerType = "private", companyName } = req.body;
    const passwordHash = await bcrypt.hash(password || "Slaptazodis123", 10);
    const doc = {
      firstName,
      lastName,
      email: email.toLowerCase(),
      passwordHash,
      phone,
      city,
      role,
      ...(role === "seller" ? { sellerType, ...(companyName ? { companyName } : {}) } : {}),
      status: "active",
      ratingAvg: 0,
      ratingCount: 0,
      createdAt: new Date()
    };
    const r = await db.collection("users").insertOne(doc);
    res.status(201).json({ _id: r.insertedId, ...doc, passwordHash: undefined });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post("/api/auth/login", async (req, res) => {
  const { email } = req.body;
  const user = await db.collection("users").findOne({ email: (email || "").toLowerCase() });
  if (!user) return res.status(404).json({ error: "Vartotojas nerastas" });
  if (user.status === "blocked") return res.status(403).json({ error: "Vartotojas užblokuotas" });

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

// ================= FR4: Paieška per Elasticsearch + filtrai =================
app.get("/api/listings", async (req, res) => {
  try {
    const {
      q, make, model, fuel, gearbox, bodyType, city,
      priceMin, priceMax, yearMin, yearMax, mileageMax,
      sort = "newest", page = "1", pageSize = "9"
    } = req.query;

    const p = Math.max(1, parseInt(page, 10) || 1);
    const size = Math.min(50, Math.max(1, parseInt(pageSize, 10) || 9));
    const cacheKey = `search:${JSON.stringify(req.query)}`;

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
      if (bodyType) filter.push({ term: { bodyType } });
      if (city) filter.push({ term: { city } });

      if (priceMin || priceMax) {
        const range = {};
        if (priceMin) range.gte = Number(priceMin);
        if (priceMax) range.lte = Number(priceMax);
        filter.push({ range: { price: range } });
      }
      if (yearMin || yearMax) {
        const range = {};
        if (yearMin) range.gte = Number(yearMin);
        if (yearMax) range.lte = Number(yearMax);
        filter.push({ range: { year: range } });
      }
      if (mileageMax) {
        filter.push({ range: { mileage: { lte: Number(mileageMax) } } });
      }

      const sortMap = {
        newest: [{ createdAt: "desc" }],
        price_asc: [{ price: "asc" }],
        price_desc: [{ price: "desc" }],
        year_desc: [{ year: "desc" }],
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

// ================= FR2, FR3, FR13, FR14, FR16, FR17: Skelbimai =================
app.get("/api/listings/:id", async (req, res) => {
  try {
    const id = oid(req.params.id);
    const listing = await db.collection("listings").findOne({ _id: id });
    if (!listing) return res.status(404).json({ error: "Skelbimas nerastas" });

    // FR14: peržiūros registravimas (jei ne savininkas)
    if (!req.currentUser || !listing.sellerId.equals(req.currentUser._id)) {
      await db.collection("listings").updateOne({ _id: id }, { $inc: { viewsCount: 1 } });
      await db.collection("events").insertOne({
        eventType: "view",
        listingId: id,
        sellerId: listing.sellerId,
        userId: req.currentUser?._id,
        make: listing.make,
        model: listing.model,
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

app.post("/api/listings", requireAuth, async (req, res) => {
  try {
    const d = req.body;
    const now = new Date();
    const doc = {
      sellerId: req.currentUser._id,
      title: d.title || `${d.make} ${d.model}`,
      make: d.make,
      model: d.model,
      year: Number(d.year),
      price: Number(d.price),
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
      expiresAt: new Date(now.getTime() + 30 * DAY),
      renewedCount: 0,
      viewsCount: 0,
      favoritesCount: 0,
      priceHistory: [{ price: Number(d.price), changedAt: now }]
    };

    const r = await db.collection("listings").insertOne(doc);
    const created = { _id: r.insertedId, ...doc };
    await syncListingToElastic(created);
    await invalidateCache(["search:", "analytics:"]);
    res.status(201).json(created);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// FR3 + FR17: Redagavimas ir kainos istorija
app.patch("/api/listings/:id", requireAuth, async (req, res) => {
  try {
    const id = oid(req.params.id);
    const existing = await db.collection("listings").findOne({ _id: id });
    if (!existing) return res.status(404).json({ error: "Skelbimas nerastas" });
    if (!existing.sellerId.equals(req.currentUser._id) && req.currentUser.role !== "admin") {
      return res.status(403).json({ error: "Neturite teisių redaguoti" });
    }

    const now = new Date();
    const updates = { updatedAt: now };
    for (const k of ["title", "year", "mileage", "fuel", "gearbox", "bodyType", "description"]) {
      if (req.body[k] !== undefined) updates[k] = req.body[k];
    }
    const pushOps = {};
    if (req.body.price !== undefined && Number(req.body.price) !== existing.price) {
      const newPrice = Number(req.body.price);
      updates.price = newPrice;
      pushOps.priceHistory = { price: newPrice, changedAt: now };
    }

    const updateDoc = { $set: updates };
    if (Object.keys(pushOps).length) updateDoc.$push = pushOps;

    await db.collection("listings").updateOne({ _id: id }, updateDoc);
    const updated = await db.collection("listings").findOne({ _id: id });
    await syncListingToElastic(updated);
    await invalidateCache(["search:", "analytics:", `similar:${id}`]);
    res.json(updated);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// FR3: Pažymėti parduota
app.post("/api/listings/:id/sold", requireAuth, async (req, res) => {
  const id = oid(req.params.id);
  const now = new Date();
  await db.collection("listings").updateOne(
    { _id: id, sellerId: req.currentUser._id },
    { $set: { status: "sold", soldAt: now, updatedAt: now } }
  );
  const updated = await db.collection("listings").findOne({ _id: id });
  await syncListingToElastic(updated);
  await invalidateCache(["search:", "analytics:"]);
  res.json(updated);
});

// FR13: Pratęsti galiojimą 30 d.
app.post("/api/listings/:id/renew", requireAuth, async (req, res) => {
  const id = oid(req.params.id);
  const l = await db.collection("listings").findOne({ _id: id, sellerId: req.currentUser._id });
  if (!l) return res.status(404).json({ error: "Skelbimas nerastas" });
  const now = new Date();
  const base = l.expiresAt > now ? l.expiresAt : now;
  await db.collection("listings").updateOne(
    { _id: id },
    { $set: { status: "active", expiresAt: new Date(base.getTime() + 30 * DAY), updatedAt: now }, $inc: { renewedCount: 1 } }
  );
  const updated = await db.collection("listings").findOne({ _id: id });
  await syncListingToElastic(updated);
  await invalidateCache(["search:"]);
  res.json(updated);
});

// FR14: Telefono numerio paspaudimas
app.post("/api/listings/:id/phone-click", async (req, res) => {
  const id = oid(req.params.id);
  const l = await db.collection("listings").findOne({ _id: id });
  if (!l) return res.status(404).json({ error: "Skelbimas nerastas" });
  await db.collection("events").insertOne({
    eventType: "phone_click",
    listingId: id,
    sellerId: l.sellerId,
    userId: req.currentUser?._id,
    make: l.make,
    model: l.model,
    createdAt: new Date()
  });
  const seller = await db.collection("users").findOne({ _id: l.sellerId }, { projection: { phone: 1 } });
  res.json({ phone: seller?.phone || "+37060000000" });
});

// FR16: Panašūs skelbimai (su Redis cache)
app.get("/api/listings/:id/similar", async (req, res) => {
  const id = oid(req.params.id);
  const result = await cached(`similar:${id}`, 60, async () => {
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
});

// ================= FR5: Mėgstamiausi =================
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
  const listingId = oid(req.params.listingId);
  const l = await db.collection("listings").findOne({ _id: listingId, status: "active" });
  if (!l) return res.status(404).json({ error: "Skelbimas neaktyvus" });
  try {
    await db.collection("favorites").insertOne({ userId: req.currentUser._id, listingId, createdAt: new Date() });
    await db.collection("listings").updateOne({ _id: listingId }, { $inc: { favoritesCount: 1 } });
    res.status(201).json({ ok: true });
  } catch (e) {
    if (e.code === 11000) return res.status(409).json({ error: "Jau pridėta į mėgstamiausius" });
    throw e;
  }
});

app.delete("/api/favorites/:listingId", requireAuth, async (req, res) => {
  const listingId = oid(req.params.listingId);
  const del = await db.collection("favorites").deleteOne({ userId: req.currentUser._id, listingId });
  if (del.deletedCount) await db.collection("listings").updateOne({ _id: listingId }, { $inc: { favoritesCount: -1 } });
  res.json({ ok: true });
});

// ================= FR6: Žinutės ir pokalbiai =================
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
  const msgs = await db.collection("messages").find({ conversationId: oid(req.params.id) }).sort({ createdAt: 1 }).toArray();
  res.json(msgs);
});

app.post("/api/listings/:id/messages", requireAuth, async (req, res) => {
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
  res.status(201).json({ conversationId: conv._id });
});

// ================= FR7 & FR15: Pardavėjo profilis ir atsiliepimai =================
app.get("/api/sellers/:id", async (req, res) => {
  const sellerId = oid(req.params.id);
  const seller = await db.collection("users").findOne({ _id: sellerId }, { projection: { passwordHash: 0 } });
  if (!seller) return res.status(404).json({ error: "Pardavėjas nerastas" });

  const listings = await db.collection("listings").find({ sellerId, status: "active" }).sort({ createdAt: -1 }).toArray();
  const reviews = await db.collection("reviews").find({ sellerId }).sort({ createdAt: -1 }).toArray();
  res.json({ seller, listings, reviews });
});

app.post("/api/sellers/:id/reviews", requireAuth, async (req, res) => {
  const sellerId = oid(req.params.id);
  const authorId = req.currentUser._id;
  const conv = await db.collection("conversations").findOne({ buyerId: authorId, sellerId });
  if (!conv) return res.status(403).json({ error: "Atsiliepimą gali palikti tik pirkėjas, rašęs pardavėjui" });

  try {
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
    res.status(201).json({ ok: true });
  } catch (e) {
    if (e.code === 11000) return res.status(409).json({ error: "Jau įvertinote šį pardavėją" });
    throw e;
  }
});

// ================= FR8: Išsaugotos paieškos ir pranešimai =================
app.get("/api/saved-searches", requireAuth, async (req, res) => {
  const items = await db.collection("savedSearches").find({ userId: req.currentUser._id }).sort({ createdAt: -1 }).toArray();
  res.json(items);
});

app.post("/api/saved-searches", requireAuth, async (req, res) => {
  const now = new Date();
  const doc = {
    userId: req.currentUser._id,
    name: req.body.name || "Mano paieška",
    filters: req.body.filters || {},
    notify: true,
    createdAt: now,
    lastCheckedAt: now
  };
  const r = await db.collection("savedSearches").insertOne(doc);
  res.status(201).json({ _id: r.insertedId, ...doc });
});

app.get("/api/notifications", requireAuth, async (req, res) => {
  const items = await db.collection("notifications").find({ userId: req.currentUser._id }).sort({ createdAt: -1 }).toArray();
  res.json(items);
});

// ================= FR10: Analitika (su Redis cache) =================
app.get("/api/analytics/overview", async (_req, res) => {
  const result = await cached("analytics:overview", 30, async () => {
    const topMakes = await db.collection("events").aggregate([
      { $match: { eventType: { $in: ["view", "phone_click"] } } },
      {
        $group: {
          _id: "$make",
          views: { $sum: { $cond: [{ $eq: ["$eventType", "view"] }, 1, 0] } },
          phoneClicks: { $sum: { $cond: [{ $eq: ["$eventType", "phone_click"] }, 1, 0] } }
        }
      },
      { $sort: { views: -1 } },
      { $limit: 6 }
    ]).toArray();

    const avgPriceByMake = await db.collection("listings").aggregate([
      { $match: { status: "active" } },
      { $group: { _id: "$make", listings: { $sum: 1 }, avgPrice: { $round: [{ $avg: "$price" }, 0] } } },
      { $sort: { listings: -1 } }
    ]).toArray();

    const listingsPerPeriod = await db.collection("listings").aggregate([
      { $group: { _id: { $dateToString: { format: "%G-W%V", date: "$createdAt" } }, count: { $sum: 1 } } },
      { $sort: { _id: 1 } }
    ]).toArray();

    return { topMakes, avgPriceByMake, listingsPerPeriod };
  });

  res.json({ cache: result.source, ...result.data });
});

// ================= FR11: Duomenų archyvas =================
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

// ================= FR12: Skundai ir administravimas =================
app.post("/api/listings/:id/report", requireAuth, async (req, res) => {
  try {
    const listingId = oid(req.params.id);
    await db.collection("reports").insertOne({
      listingId,
      reporterId: req.currentUser._id,
      reason: req.body.reason || "other",
      description: req.body.description || "",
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
  }
  await db.collection("reports").updateOne(
    { _id: id },
    { $set: { status: "resolved", decision, adminNote, handledBy: req.currentUser._id, resolvedAt: now } }
  );
  await invalidateCache(["search:", "analytics:"]);
  res.json({ ok: true });
});

initConnections()
  .then(() => {
    app.listen(PORT, () => console.log(`Autoportalas API veikia: http://localhost:${PORT}`));
  })
  .catch((err) => {
    console.error("Nepavyko prisijungti prie DB:", err);
    process.exit(1);
  });
