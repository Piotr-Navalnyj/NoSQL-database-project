// =====================================================================
// AUTOMOBILIŲ SKELBIMŲ PORTALAS – MongoDB duomenų bazė (FR1–FR17)
// =====================================================================
// Paleidimas:
//   docker run -d --name mongo -p 27017:27017 mongo:7
//   mongosh --file autoportalas.js
//
// DĖMESIO: skriptas pradžioje IŠTRINA duomenų bazę "autoportalas" ir
// sukuria ją iš naujo (patogu kartoti testavimą).
//
// SKRIPTO STRUKTŪRA
//   1. Kolekcijos su schemos validacija ($jsonSchema)
//   2. Indeksai
//   3. Pagalbinės funkcijos (kiekvienas FR = funkcija / užklausa)
//   4. Testiniai duomenys (sukuriami tomis pačiomis funkcijomis)
//   5. Demo užklausos kiekvienam FR
//
// FR -> KOLEKCIJOS
//   FR1  users
//   FR2  listings (images[] įterpta)
//   FR3  listings (status: active/sold/hidden/expired/removed)
//   FR4  listings (text + sudėtiniai indeksai)
//   FR5  favorites (unikalus indeksas {userId, listingId})
//   FR6  conversations + messages
//   FR7  reviews (unikalus indeksas {sellerId, authorId}) + users.ratingAvg
//   FR8  savedSearches + notifications
//   FR9  users.role / sellerType / status
//   FR10 events (view, phone_click, favorite_add, message_sent) + agregacijos
//   FR11 funkcija exportUserArchive
//   FR12 reports
//   FR13 listings.expiresAt, renewedCount
//   FR14 events (view) + listings.viewsCount + sellerStats
//   FR15 funkcija sellerProfile (users + listings + reviews)
//   FR16 funkcija similarListings
//   FR17 listings.priceHistory[] (įterpta)
//
// ĮTERPTA vs SUSIETA PER ID (klausimas prezentacijoje):
//   Įterpta (visada skaitoma kartu su savininku, riboto dydžio):
//     listings.images[], listings.priceHistory[], listings.location
//   Susieta per ID (auga neribotai arba turi savo gyvenimo ciklą):
//     messages, reviews, favorites, events, reports, notifications
//   Denormalizuoti skaitikliai (greitam skaitymui): viewsCount,
//     favoritesCount, users.ratingAvg / ratingCount
//
// Sesijos, cache, užraktai – Redis (ne šiame skripte).
// =====================================================================

db = db.getSiblingDB("autoportalas");
db.dropDatabase();

// ---------------------------------------------------------------------
// Konstantos ir smulkios pagalbinės funkcijos
// ---------------------------------------------------------------------
const DAY = 24 * 60 * 60 * 1000;
const LISTING_DAYS = 30;       // FR13: skelbimo galiojimas
const MAX_RENEWALS = 5;        // FR13: kiek kartų galima pratęsti
const ago = (days, minutes = 0) => new Date(Date.now() - days * DAY + minutes * 60000);
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null));
const money = (n) => Math.round(n * 100) / 100;

const FUELS = ["petrol", "diesel", "hybrid", "electric", "lpg"];
const GEARBOXES = ["manual", "automatic"];
const BODY_TYPES = ["sedan", "hatchback", "wagon", "suv", "coupe", "convertible", "minivan", "pickup"];
const LISTING_STATUSES = ["active", "sold", "hidden", "expired", "removed"];
const REPORT_REASONS = ["scam", "fake_photos", "wrong_info", "duplicate", "prohibited", "other"];

// =====================================================================
// 1. KOLEKCIJOS SU VALIDACIJA
// =====================================================================

// ---- users (FR1, FR9) ------------------------------------------------
db.createCollection("users", {
  validator: { $jsonSchema: {
    bsonType: "object",
    required: ["firstName", "lastName", "email", "passwordHash", "role", "status", "createdAt"],
    properties: {
      firstName: { bsonType: "string", minLength: 1, maxLength: 60 },
      lastName: { bsonType: "string", minLength: 1, maxLength: 60 },
      email: { bsonType: "string", pattern: "^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$" },
      passwordHash: { bsonType: "string", description: "bcrypt hešas, niekada ne slaptažodis" },
      phone: { bsonType: "string", pattern: "^\\+?[0-9 ]{8,16}$" },
      city: { bsonType: "string" },
      role: { enum: ["user", "seller", "admin"] },
      sellerType: { enum: ["private", "company"], description: "tik role=seller" },
      companyName: { bsonType: "string", description: "tik sellerType=company" },
      status: { enum: ["active", "blocked"] },
      blockedAt: { bsonType: "date" },
      blockedBy: { bsonType: "objectId" },
      blockReason: { bsonType: "string" },
      ratingAvg: { bsonType: "number", minimum: 0, maximum: 5 },
      ratingCount: { bsonType: "number", minimum: 0 },
      createdAt: { bsonType: "date" },
      lastLoginAt: { bsonType: "date" }
    }
  } }
});

// ---- listings (FR2, FR3, FR4, FR13, FR14, FR16, FR17) -----------------
db.createCollection("listings", {
  validator: { $jsonSchema: {
    bsonType: "object",
    required: ["sellerId", "title", "make", "model", "year", "price", "mileage", "fuel", "gearbox",
               "bodyType", "description", "images", "location", "status", "createdAt", "expiresAt",
               "priceHistory"],
    properties: {
      sellerId: { bsonType: "objectId" },
      title: { bsonType: "string", minLength: 3, maxLength: 150 },
      make: { bsonType: "string" },
      model: { bsonType: "string" },
      year: { bsonType: "number", minimum: 1950, maximum: 2100 },
      price: { bsonType: "number", minimum: 0 },
      currency: { enum: ["EUR"] },
      mileage: { bsonType: "number", minimum: 0 },
      fuel: { enum: FUELS },
      gearbox: { enum: GEARBOXES },
      bodyType: { enum: BODY_TYPES },
      color: { bsonType: "string" },
      powerKw: { bsonType: "number", minimum: 0 },
      engineVolumeL: { bsonType: "number", minimum: 0 },
      description: { bsonType: "string", maxLength: 5000 },
      images: {                                   // FR2: nuotraukos (įterpta)
        bsonType: "array", minItems: 1, maxItems: 20,
        items: { bsonType: "object", required: ["url"],
          properties: { url: { bsonType: "string" }, isMain: { bsonType: "bool" }, order: { bsonType: "number" } } }
      },
      location: { bsonType: "object", required: ["city"], properties: { city: { bsonType: "string" } } },
      status: { enum: LISTING_STATUSES },
      createdAt: { bsonType: "date" },
      updatedAt: { bsonType: "date" },
      expiresAt: { bsonType: "date" },            // FR13
      renewedCount: { bsonType: "number", minimum: 0 },
      soldAt: { bsonType: "date" },
      removedAt: { bsonType: "date" },
      hiddenAt: { bsonType: "date" },
      hiddenBy: { bsonType: "objectId" },
      hiddenReason: { bsonType: "string" },
      viewsCount: { bsonType: "number", minimum: 0 },       // FR14 (denormalizuota)
      favoritesCount: { bsonType: "number", minimum: 0 },
      priceHistory: {                              // FR17 (įterpta)
        bsonType: "array", minItems: 1,
        items: { bsonType: "object", required: ["price", "changedAt"],
          properties: { price: { bsonType: "number", minimum: 0 }, changedAt: { bsonType: "date" } } }
      }
    }
  } }
});

// ---- favorites (FR5) --------------------------------------------------
db.createCollection("favorites", {
  validator: { $jsonSchema: {
    bsonType: "object", required: ["userId", "listingId", "createdAt"],
    properties: { userId: { bsonType: "objectId" }, listingId: { bsonType: "objectId" }, createdAt: { bsonType: "date" } }
  } }
});

// ---- conversations + messages (FR6) -----------------------------------
db.createCollection("conversations", {
  validator: { $jsonSchema: {
    bsonType: "object", required: ["listingId", "buyerId", "sellerId", "createdAt", "lastMessageAt"],
    properties: {
      listingId: { bsonType: "objectId" }, buyerId: { bsonType: "objectId" }, sellerId: { bsonType: "objectId" },
      createdAt: { bsonType: "date" }, lastMessageAt: { bsonType: "date" },
      lastMessageText: { bsonType: "string", maxLength: 100 }, lastSenderId: { bsonType: "objectId" }
    }
  } }
});
db.createCollection("messages", {
  validator: { $jsonSchema: {
    bsonType: "object", required: ["conversationId", "senderId", "text", "createdAt"],
    properties: {
      conversationId: { bsonType: "objectId" }, senderId: { bsonType: "objectId" },
      text: { bsonType: "string", minLength: 1, maxLength: 4000 },
      createdAt: { bsonType: "date" }, readAt: { bsonType: "date" }
    }
  } }
});

// ---- reviews (FR7) ----------------------------------------------------
db.createCollection("reviews", {
  validator: { $jsonSchema: {
    bsonType: "object", required: ["sellerId", "authorId", "conversationId", "rating", "createdAt"],
    properties: {
      sellerId: { bsonType: "objectId" }, authorId: { bsonType: "objectId" },
      conversationId: { bsonType: "objectId", description: "įrodymas, kad autorius kalbėjosi su pardavėju" },
      rating: { enum: [1, 2, 3, 4, 5] },
      text: { bsonType: "string", maxLength: 2000 },
      createdAt: { bsonType: "date" }
    }
  } }
});

// ---- savedSearches + notifications (FR8) ------------------------------
db.createCollection("savedSearches", {
  validator: { $jsonSchema: {
    bsonType: "object", required: ["userId", "name", "filters", "notify", "createdAt", "lastCheckedAt"],
    properties: {
      userId: { bsonType: "objectId" }, name: { bsonType: "string", minLength: 1, maxLength: 100 },
      filters: { bsonType: "object", properties: {
        q: { bsonType: "string" }, make: { bsonType: "string" }, model: { bsonType: "string" },
        priceMin: { bsonType: "number" }, priceMax: { bsonType: "number" },
        yearMin: { bsonType: "number" }, yearMax: { bsonType: "number" },
        mileageMax: { bsonType: "number" },
        fuel: { bsonType: ["string", "array"] }, gearbox: { bsonType: ["string", "array"] },
        bodyType: { bsonType: ["string", "array"] }, city: { bsonType: "string" }
      } },
      notify: { bsonType: "bool" }, createdAt: { bsonType: "date" }, lastCheckedAt: { bsonType: "date" }
    }
  } }
});
db.createCollection("notifications", {
  validator: { $jsonSchema: {
    bsonType: "object", required: ["userId", "type", "isRead", "createdAt"],
    properties: {
      userId: { bsonType: "objectId" },
      type: { enum: ["new_message", "saved_search_match", "listing_expiring", "report_resolved"] },
      data: { bsonType: "object" },
      dedupeKey: { bsonType: "string", description: "apsaugo nuo pasikartojančių pranešimų" },
      isRead: { bsonType: "bool" }, createdAt: { bsonType: "date" }
    }
  } }
});

// ---- reports (FR12) ---------------------------------------------------
db.createCollection("reports", {
  validator: { $jsonSchema: {
    bsonType: "object", required: ["listingId", "reporterId", "reason", "status", "createdAt"],
    properties: {
      listingId: { bsonType: "objectId" }, reporterId: { bsonType: "objectId" },
      reason: { enum: REPORT_REASONS }, description: { bsonType: "string", maxLength: 2000 },
      status: { enum: ["open", "in_review", "resolved", "rejected"] },
      decision: { enum: ["listing_hidden", "user_blocked", "no_action"] },
      adminNote: { bsonType: "string" }, handledBy: { bsonType: "objectId" },
      createdAt: { bsonType: "date" }, resolvedAt: { bsonType: "date" }
    }
  } }
});

// ---- events (FR10, FR14) ----------------------------------------------
db.createCollection("events", {
  validator: { $jsonSchema: {
    bsonType: "object", required: ["eventType", "listingId", "sellerId", "make", "createdAt"],
    properties: {
      eventType: { enum: ["view", "phone_click", "favorite_add", "message_sent"] },
      listingId: { bsonType: "objectId" }, sellerId: { bsonType: "objectId" },
      userId: { bsonType: "objectId", description: "nėra, jei lankytojas neprisijungęs" },
      sessionId: { bsonType: "string" },
      make: { bsonType: "string" }, model: { bsonType: "string" },
      createdAt: { bsonType: "date" }
    }
  } }
});

// =====================================================================
// 2. INDEKSAI
// =====================================================================
// users
db.users.createIndex({ email: 1 }, { unique: true, name: "users_email_unique" });       // FR1
db.users.createIndex({ role: 1, status: 1 }, { name: "users_role_status" });            // FR9

// listings – FR4 paieška ir filtrai
db.listings.createIndex({ title: "text", description: "text" },
  { weights: { title: 10, description: 1 }, default_language: "none", name: "listings_text" });
db.listings.createIndex({ status: 1, make: 1, model: 1, price: 1 }, { name: "listings_make_model_price" });
db.listings.createIndex({ status: 1, price: 1 }, { name: "listings_price" });
db.listings.createIndex({ status: 1, year: -1 }, { name: "listings_year" });
db.listings.createIndex({ status: 1, mileage: 1 }, { name: "listings_mileage" });
db.listings.createIndex({ status: 1, createdAt: -1 }, { name: "listings_newest" });
db.listings.createIndex({ status: 1, fuel: 1, gearbox: 1, bodyType: 1 }, { name: "listings_fuel_gearbox_body" });
db.listings.createIndex({ sellerId: 1, status: 1, createdAt: -1 }, { name: "listings_seller" });   // FR3, FR15
db.listings.createIndex({ expiresAt: 1 }, { partialFilterExpression: { status: "active" }, name: "listings_expiry" }); // FR13

// favorites – FR5: unikalus indeksas garantuoja „tik 1 kartą“
db.favorites.createIndex({ userId: 1, listingId: 1 }, { unique: true, name: "favorites_unique" });
db.favorites.createIndex({ userId: 1, createdAt: -1 }, { name: "favorites_by_user" });
db.favorites.createIndex({ listingId: 1 }, { name: "favorites_by_listing" });

// conversations / messages – FR6
db.conversations.createIndex({ listingId: 1, buyerId: 1 }, { unique: true, name: "conv_listing_buyer_unique" });
db.conversations.createIndex({ buyerId: 1, lastMessageAt: -1 }, { name: "conv_buyer" });
db.conversations.createIndex({ sellerId: 1, lastMessageAt: -1 }, { name: "conv_seller" });
db.messages.createIndex({ conversationId: 1, createdAt: 1 }, { name: "messages_by_conv" });
db.messages.createIndex({ senderId: 1 }, { name: "messages_by_sender" });

// reviews – FR7: vienas atsiliepimas iš vieno autoriaus vienam pardavėjui
db.reviews.createIndex({ sellerId: 1, authorId: 1 }, { unique: true, name: "reviews_unique" });
db.reviews.createIndex({ sellerId: 1, createdAt: -1 }, { name: "reviews_by_seller" });

// savedSearches / notifications – FR8
db.savedSearches.createIndex({ userId: 1, createdAt: -1 }, { name: "saved_by_user" });
db.savedSearches.createIndex({ notify: 1 }, { name: "saved_notify" });
db.notifications.createIndex({ userId: 1, isRead: 1, createdAt: -1 }, { name: "notif_by_user" });
db.notifications.createIndex({ userId: 1, dedupeKey: 1 },
  { unique: true, partialFilterExpression: { dedupeKey: { $exists: true } }, name: "notif_dedupe" });

// reports – FR12
db.reports.createIndex({ listingId: 1, reporterId: 1 }, { unique: true, name: "reports_unique" });
db.reports.createIndex({ status: 1, createdAt: 1 }, { name: "reports_queue" });

// events – FR10, FR14
db.events.createIndex({ listingId: 1, eventType: 1, createdAt: -1 }, { name: "events_listing" });
db.events.createIndex({ sellerId: 1, eventType: 1, createdAt: -1 }, { name: "events_seller" });
db.events.createIndex({ eventType: 1, createdAt: -1 }, { name: "events_type_time" });
db.events.createIndex({ eventType: 1, make: 1 }, { name: "events_type_make" });

// =====================================================================
// 3. PAGALBINĖS FUNKCIJOS (backend logikos pavyzdžiai)
// =====================================================================

function assertUser(id) {
  const u = db.users.findOne({ _id: id });
  if (!u) throw new Error("Vartotojas nerastas");
  if (u.status === "blocked") throw new Error("Vartotojas užblokuotas");
  return u;
}
function assertAdmin(id) {
  const u = assertUser(id);
  if (u.role !== "admin") throw new Error("Reikalingos administratoriaus teisės");
  return u;
}

// ---- FR1: registracija / prisijungimas --------------------------------
function registerUser(d, at = new Date()) {
  return db.users.insertOne(clean({
    firstName: d.firstName, lastName: d.lastName, email: d.email.toLowerCase(),
    passwordHash: d.passwordHash, phone: d.phone, city: d.city,
    role: "user", status: "active", ratingAvg: 0, ratingCount: 0, createdAt: at
  })).insertedId;
}
// Backend: suranda vartotoją, palygina bcrypt hešą, tada Redis sukuria sesiją su TTL
function findUserForLogin(email) {
  const u = db.users.findOne({ email: email.toLowerCase() });
  if (!u) return { ok: false, reason: "not_found" };
  if (u.status === "blocked") return { ok: false, reason: "blocked" };
  db.users.updateOne({ _id: u._id }, { $set: { lastLoginAt: new Date() } });
  return { ok: true, user: u };
}

// ---- FR9: rolės ---------------------------------------------------------
function becomeSeller(userId, sellerType, companyName) {
  assertUser(userId);
  db.users.updateOne({ _id: userId, role: "user" },
    { $set: clean({ role: "seller", sellerType, companyName: sellerType === "company" ? companyName : undefined }) });
}
function blockUser(adminId, targetId, reason, at = new Date()) {
  assertAdmin(adminId);
  db.users.updateOne({ _id: targetId }, { $set: { status: "blocked", blockedAt: at, blockedBy: adminId, blockReason: reason } });
  db.listings.updateMany({ sellerId: targetId, status: "active" },
    { $set: { status: "hidden", hiddenAt: at, hiddenBy: adminId, hiddenReason: "Savininkas užblokuotas", updatedAt: at } });
}
function unblockUser(adminId, targetId, at = new Date()) {
  assertAdmin(adminId);
  db.users.updateOne({ _id: targetId }, { $set: { status: "active" }, $unset: { blockedAt: "", blockedBy: "", blockReason: "" } });
  db.listings.updateMany({ sellerId: targetId, status: "hidden", hiddenReason: "Savininkas užblokuotas" },
    { $set: { status: "active", updatedAt: at }, $unset: { hiddenAt: "", hiddenBy: "", hiddenReason: "" } });
}
function hideListing(adminId, listingId, reason, at = new Date()) {
  assertAdmin(adminId);
  db.listings.updateOne({ _id: listingId, status: { $in: ["active", "expired"] } },
    { $set: { status: "hidden", hiddenAt: at, hiddenBy: adminId, hiddenReason: reason, updatedAt: at } });
}
function unhideListing(adminId, listingId, at = new Date()) {
  assertAdmin(adminId);
  db.listings.updateOne({ _id: listingId, status: "hidden" },
    { $set: { status: "active", updatedAt: at }, $unset: { hiddenAt: "", hiddenBy: "", hiddenReason: "" } });
}

// ---- FR2: skelbimo sukūrimas ------------------------------------------
function createListing(sellerId, d, at = new Date()) {
  const seller = assertUser(sellerId);
  if (seller.role !== "seller") throw new Error("Skelbti gali tik pardavėjai");
  return db.listings.insertOne(clean({
    sellerId,
    title: d.title || `${d.make} ${d.model}${d.variant ? " " + d.variant : ""}`,
    make: d.make, model: d.model, year: d.year, price: d.price, currency: "EUR",
    mileage: d.mileage, fuel: d.fuel, gearbox: d.gearbox, bodyType: d.bodyType,
    color: d.color, powerKw: d.powerKw, engineVolumeL: d.engineVolumeL,
    description: d.description,
    images: (d.images || []).map((url, i) => ({ url, isMain: i === 0, order: i })),
    location: { city: d.city || seller.city },
    status: "active", createdAt: at, updatedAt: at,
    expiresAt: new Date(at.getTime() + LISTING_DAYS * DAY),     // FR13
    renewedCount: 0, viewsCount: 0, favoritesCount: 0,
    priceHistory: [{ price: d.price, changedAt: at }]           // FR17
  })).insertedId;
}

// ---- FR3: redagavimas, „parduota“, pašalinimas --------------------------
function ownListing(listingId, sellerId) {
  const l = db.listings.findOne({ _id: listingId, sellerId, status: { $ne: "removed" } });
  if (!l) throw new Error("Skelbimas nerastas arba nepriklauso vartotojui");
  return l;
}
function updateListing(listingId, sellerId, changes, at = new Date()) {
  const l = ownListing(listingId, sellerId);
  const ALLOWED = ["title", "year", "mileage", "color", "description", "fuel", "gearbox", "bodyType", "powerKw", "engineVolumeL"];
  const set = { updatedAt: at };
  for (const k of ALLOWED) if (changes[k] !== undefined) set[k] = changes[k];
  if (changes.images) set.images = changes.images.map((url, i) => ({ url, isMain: i === 0, order: i }));
  db.listings.updateOne({ _id: listingId }, { $set: set });
  if (changes.price !== undefined && changes.price !== l.price) changePrice(listingId, sellerId, changes.price, at);
}
// FR17: kainos pakeitimas visada įrašomas į priceHistory (viena atomiška operacija)
function changePrice(listingId, sellerId, newPrice, at = new Date()) {
  ownListing(listingId, sellerId);
  db.listings.updateOne({ _id: listingId, sellerId },
    { $set: { price: newPrice, updatedAt: at }, $push: { priceHistory: { price: newPrice, changedAt: at } } });
}
function markSold(listingId, sellerId, at = new Date()) {
  ownListing(listingId, sellerId);
  db.listings.updateOne({ _id: listingId, sellerId, status: { $in: ["active", "expired"] } },
    { $set: { status: "sold", soldAt: at, updatedAt: at } });
}
// „Pašalinimas“ – minkštas (status=removed): išsaugo istoriją, žinutes ir archyvą.
// Kietam šalinimui: db.listings.deleteOne({_id}) ir db.favorites.deleteMany({listingId}).
function removeListing(listingId, sellerId, at = new Date()) {
  ownListing(listingId, sellerId);
  db.listings.updateOne({ _id: listingId, sellerId }, { $set: { status: "removed", removedAt: at, updatedAt: at } });
}

// ---- FR13: galiojimas ---------------------------------------------------
function renewListing(listingId, sellerId, at = new Date()) {
  const l = ownListing(listingId, sellerId);
  if (!["active", "expired"].includes(l.status)) throw new Error("Šio skelbimo pratęsti negalima");
  if (l.renewedCount >= MAX_RENEWALS) throw new Error("Pasiektas pratęsimų limitas");
  const base = l.expiresAt > at ? l.expiresAt : at;
  db.listings.updateOne({ _id: listingId },
    { $set: { status: "active", expiresAt: new Date(base.getTime() + LISTING_DAYS * DAY), updatedAt: at }, $inc: { renewedCount: 1 } });
}
// Paleisti periodiškai (pvz., kas valandą)
function expireListings(now = new Date()) {
  return db.listings.updateMany({ status: "active", expiresAt: { $lte: now } }, { $set: { status: "expired", updatedAt: now } }).modifiedCount;
}
function notifyExpiringListings(withinDays = 3, now = new Date()) {
  let n = 0;
  db.listings.find({ status: "active", expiresAt: { $gt: now, $lte: new Date(now.getTime() + withinDays * DAY) } }).forEach(l => {
    const r = createNotification(l.sellerId, "listing_expiring", { listingId: l._id, title: l.title, expiresAt: l.expiresAt },
      { at: now, dedupeKey: `expiring:${l._id}:${l.expiresAt.getTime()}` });
    if (r) n++;
  });
  return n;
}

// ---- FR8: pranešimai -----------------------------------------------------
function createNotification(userId, type, data, { at = new Date(), dedupeKey } = {}) {
  try {
    return db.notifications.insertOne(clean({ userId, type, data, dedupeKey, isRead: false, createdAt: at })).insertedId;
  } catch (e) {
    if (e.code === 11000) return null;     // toks pranešimas jau buvo išsiųstas
    throw e;
  }
}
function getNotifications(userId, onlyUnread = false) {
  const q = { userId }; if (onlyUnread) q.isRead = false;
  return db.notifications.find(q).sort({ createdAt: -1 }).toArray();
}

// ---- FR4: paieška, filtrai, rūšiavimas, puslapiavimas ----------------------
function range(q, field, min, max) {
  if (min != null || max != null) {
    q[field] = {};
    if (min != null) q[field].$gte = min;
    if (max != null) q[field].$lte = max;
  }
}
function buildListingQuery(f = {}) {
  const q = { status: "active", expiresAt: { $gt: new Date() } };
  const inOrEq = v => Array.isArray(v) ? { $in: v } : v;
  if (f.q) q.$text = { $search: f.q };
  if (f.make) q.make = f.make;
  if (f.model) q.model = f.model;
  if (f.fuel) q.fuel = inOrEq(f.fuel);
  if (f.gearbox) q.gearbox = inOrEq(f.gearbox);
  if (f.bodyType) q.bodyType = inOrEq(f.bodyType);
  if (f.city) q["location.city"] = f.city;
  range(q, "price", f.priceMin, f.priceMax);
  range(q, "year", f.yearMin, f.yearMax);
  if (f.mileageMax != null) q.mileage = { $lte: f.mileageMax };
  return q;
}
function searchListings(p = {}) {
  const { sort = "newest", page = 1, pageSize = 10 } = p;
  const query = buildListingQuery(p);
  const sorts = {
    newest: { createdAt: -1, _id: -1 }, price_asc: { price: 1, _id: 1 }, price_desc: { price: -1, _id: 1 },
    year_desc: { year: -1, _id: 1 }, mileage_asc: { mileage: 1, _id: 1 }
  };
  let sortSpec = sorts[sort] || sorts.newest;
  const proj = { title: 1, make: 1, model: 1, year: 1, price: 1, mileage: 1, fuel: 1, gearbox: 1, "location.city": 1, createdAt: 1, images: { $slice: 1 } };
  if (p.q && sort === "relevance") { proj.score = { $meta: "textScore" }; sortSpec = { score: { $meta: "textScore" } }; }
  const total = db.listings.countDocuments(query);
  const items = db.listings.find(query, proj).sort(sortSpec).skip((page - 1) * pageSize).limit(pageSize).toArray();
  return { total, page, pageSize, pages: Math.ceil(total / pageSize), items };
}

// ---- FR5: mėgstamiausi ------------------------------------------------------
function logEvent(type, l, userId, at = new Date(), sessionId) {
  db.events.insertOne(eventDoc(type, l, userId, at, sessionId));
}
function eventDoc(type, l, userId, at, sessionId) {
  return clean({ eventType: type, listingId: l._id, sellerId: l.sellerId, make: l.make, model: l.model, userId, sessionId, createdAt: at });
}
function addFavorite(userId, listingId, at = new Date()) {
  const l = db.listings.findOne({ _id: listingId, status: "active" }, { sellerId: 1, make: 1, model: 1 });
  if (!l) return { ok: false, reason: "listing_not_available" };
  try {
    db.favorites.insertOne({ userId, listingId, createdAt: at });
  } catch (e) {
    if (e.code === 11000) return { ok: false, reason: "already_favorite" };   // „tik 1 kartą“
    throw e;
  }
  db.listings.updateOne({ _id: listingId }, { $inc: { favoritesCount: 1 } });
  logEvent("favorite_add", l, userId, at);
  return { ok: true };
}
function removeFavorite(userId, listingId) {
  if (db.favorites.deleteOne({ userId, listingId }).deletedCount) db.listings.updateOne({ _id: listingId }, { $inc: { favoritesCount: -1 } });
}
function listFavorites(userId) {
  return db.favorites.aggregate([
    { $match: { userId } }, { $sort: { createdAt: -1 } },
    { $lookup: { from: "listings", localField: "listingId", foreignField: "_id", as: "l" } }, { $unwind: "$l" },
    { $project: { addedAt: "$createdAt", title: "$l.title", price: "$l.price", status: "$l.status" } }
  ]).toArray();
}

// ---- FR6: pokalbiai ir žinutės ------------------------------------------------
function startConversation(listingId, buyerId, text, at = new Date()) {
  const l = db.listings.findOne({ _id: listingId, status: "active" });
  if (!l) throw new Error("Skelbimas nerastas arba neaktyvus");
  if (l.sellerId.equals(buyerId)) throw new Error("Negalima rašyti pačiam sau");
  assertUser(buyerId);
  db.conversations.updateOne({ listingId, buyerId },
    { $setOnInsert: { sellerId: l.sellerId, createdAt: at, lastMessageAt: at } }, { upsert: true });
  const c = db.conversations.findOne({ listingId, buyerId });
  sendMessage(c._id, buyerId, text, at);
  return c._id;
}
function sendMessage(conversationId, senderId, text, at = new Date()) {
  const c = db.conversations.findOne({ _id: conversationId });
  if (!c) throw new Error("Pokalbis nerastas");
  if (!(c.buyerId.equals(senderId) || c.sellerId.equals(senderId))) throw new Error("Vartotojas nėra pokalbio dalyvis");
  assertUser(senderId);
  db.messages.insertOne({ conversationId, senderId, text, createdAt: at });
  db.conversations.updateOne({ _id: conversationId }, { $set: { lastMessageAt: at, lastMessageText: text.slice(0, 100), lastSenderId: senderId } });
  const recipient = c.buyerId.equals(senderId) ? c.sellerId : c.buyerId;
  createNotification(recipient, "new_message", { conversationId, listingId: c.listingId, fromUserId: senderId }, { at });
  logEvent("message_sent", db.listings.findOne({ _id: c.listingId }, { sellerId: 1, make: 1, model: 1 }), senderId, at);
}
function myConversations(userId) {
  return db.conversations.aggregate([
    { $match: { $or: [{ buyerId: userId }, { sellerId: userId }] } }, { $sort: { lastMessageAt: -1 } },
    { $lookup: { from: "listings", localField: "listingId", foreignField: "_id", as: "l" } }, { $unwind: "$l" },
    { $project: { listing: "$l.title", lastMessageAt: 1, lastMessageText: 1, myRole: { $cond: [{ $eq: ["$buyerId", userId] }, "buyer", "seller"] } } }
  ]).toArray();
}
function conversationMessages(conversationId) {
  return db.messages.find({ conversationId }).sort({ createdAt: 1 }).toArray();
}

// ---- FR7: atsiliepimai -----------------------------------------------------------
function recalcSellerRating(sellerId) {
  const r = db.reviews.aggregate([{ $match: { sellerId } }, { $group: { _id: "$sellerId", avg: { $avg: "$rating" }, n: { $sum: 1 } } }]).toArray()[0];
  db.users.updateOne({ _id: sellerId }, { $set: { ratingAvg: r ? money(r.avg) : 0, ratingCount: r ? r.n : 0 } });
}
function addReview(authorId, sellerId, rating, text, at = new Date()) {
  if (authorId.equals(sellerId)) throw new Error("Negalima vertinti savęs");
  assertUser(authorId);
  const convIds = db.conversations.find({ buyerId: authorId, sellerId }, { _id: 1 }).toArray().map(c => c._id);
  if (!convIds.length) throw new Error("Atsiliepimą gali rašyti tik pirkėjas, kuris rašė pardavėjui");
  if (!db.messages.countDocuments({ conversationId: { $in: convIds }, senderId: authorId }))
    throw new Error("Atsiliepimą gali rašyti tik pirkėjas, kuris rašė pardavėjui");
  try {
    db.reviews.insertOne(clean({ sellerId, authorId, conversationId: convIds[0], rating, text, createdAt: at }));
  } catch (e) {
    if (e.code === 11000) throw new Error("Jūs jau parašėte atsiliepimą šiam pardavėjui");
    throw e;
  }
  recalcSellerRating(sellerId);
}

// ---- FR8: išsaugotos paieškos --------------------------------------------------------
function createSavedSearch(userId, name, filters, { notify = true, at = new Date(), lastCheckedAt = at } = {}) {
  return db.savedSearches.insertOne({ userId, name, filters, notify, createdAt: at, lastCheckedAt }).insertedId;
}
// Paleisti periodiškai: randa naujus skelbimus ir sukuria pranešimus
function processSavedSearches(now = new Date()) {
  let created = 0;
  db.savedSearches.find({ notify: true }).forEach(s => {
    const q = buildListingQuery(s.filters);
    q.createdAt = { $gt: s.lastCheckedAt };
    q.sellerId = { $ne: s.userId };
    db.listings.find(q, { title: 1, price: 1 }).forEach(l => {
      const r = createNotification(s.userId, "saved_search_match",
        { savedSearchId: s._id, searchName: s.name, listingId: l._id, title: l.title, price: l.price },
        { at: now, dedupeKey: `match:${s._id}:${l._id}` });
      if (r) created++;
    });
    db.savedSearches.updateOne({ _id: s._id }, { $set: { lastCheckedAt: now } });
  });
  return created;
}

// ---- FR12: skundai -----------------------------------------------------------------------
function reportListing(reporterId, listingId, reason, description, at = new Date()) {
  assertUser(reporterId);
  const l = db.listings.findOne({ _id: listingId }, { sellerId: 1 });
  if (!l) throw new Error("Skelbimas nerastas");
  if (l.sellerId.equals(reporterId)) throw new Error("Negalima skųstis savo skelbimu");
  try {
    return db.reports.insertOne(clean({ listingId, reporterId, reason, description, status: "open", createdAt: at })).insertedId;
  } catch (e) {
    if (e.code === 11000) throw new Error("Jūs jau pateikėte skundą dėl šio skelbimo");
    throw e;
  }
}
function resolveReport(adminId, reportId, decision, note, at = new Date()) {
  assertAdmin(adminId);
  const r = db.reports.findOne({ _id: reportId, status: { $in: ["open", "in_review"] } });
  if (!r) throw new Error("Skundas nerastas arba jau išnagrinėtas");
  const l = db.listings.findOne({ _id: r.listingId });
  if (decision === "listing_hidden") hideListing(adminId, r.listingId, "Skundas: " + r.reason, at);
  else if (decision === "user_blocked") blockUser(adminId, l.sellerId, "Skundas: " + r.reason, at);
  db.reports.updateOne({ _id: reportId }, { $set: clean({
    status: decision === "no_action" ? "rejected" : "resolved", decision, adminNote: note, handledBy: adminId, resolvedAt: at }) });
  createNotification(r.reporterId, "report_resolved", { reportId, listingId: r.listingId, decision }, { at });
}

// ---- FR14: peržiūros ir paspaudimai -------------------------------------------------------
function registerView(listingId, userId, sessionId, at = new Date()) {
  const l = db.listings.findOne({ _id: listingId, status: "active" }, { sellerId: 1, make: 1, model: 1 });
  if (!l) return;
  if (userId && l.sellerId.equals(userId)) return;     // savininko peržiūros neskaičiuojamos
  db.listings.updateOne({ _id: listingId }, { $inc: { viewsCount: 1 } });
  logEvent("view", l, userId, at, sessionId);
}
function trackPhoneClick(listingId, userId, sessionId, at = new Date()) {
  const l = db.listings.findOne({ _id: listingId, status: "active" }, { sellerId: 1, make: 1, model: 1 });
  if (l) logEvent("phone_click", l, userId, at, sessionId);
}
// Pardavėjo statistika pagal skelbimus
function sellerStats(sellerId) {
  return db.events.aggregate([
    { $match: { sellerId } },
    { $group: { _id: { listingId: "$listingId", type: "$eventType" }, n: { $sum: 1 } } },
    { $group: { _id: "$_id.listingId", stats: { $push: { k: "$_id.type", v: "$n" } } } },
    { $project: { stats: { $arrayToObject: "$stats" } } },
    { $lookup: { from: "listings", localField: "_id", foreignField: "_id", as: "l" } }, { $unwind: "$l" },
    { $project: { title: "$l.title", status: "$l.status", price: "$l.price",
        views: { $ifNull: ["$stats.view", 0] }, phoneClicks: { $ifNull: ["$stats.phone_click", 0] },
        favorites: { $ifNull: ["$stats.favorite_add", 0] }, messages: { $ifNull: ["$stats.message_sent", 0] } } },
    { $sort: { views: -1 } }
  ]).toArray();
}

// ---- FR10: analitika (rezultatus backend kešuoja Redis) --------------------------------------
const PERIOD_FORMAT = { day: "%Y-%m-%d", week: "%G-W%V", month: "%Y-%m" };
function viewsPerPeriod(unit = "day", days = 30) {
  return db.events.aggregate([
    { $match: { eventType: "view", createdAt: { $gte: ago(days) } } },
    { $group: { _id: { $dateToString: { format: PERIOD_FORMAT[unit], date: "$createdAt" } }, views: { $sum: 1 } } },
    { $sort: { _id: 1 } }
  ]).toArray();
}
function topMakes(days = 30, limit = 5) {
  return db.events.aggregate([
    { $match: { eventType: { $in: ["view", "phone_click"] }, createdAt: { $gte: ago(days) } } },
    { $group: { _id: "$make",
        views: { $sum: { $cond: [{ $eq: ["$eventType", "view"] }, 1, 0] } },
        phoneClicks: { $sum: { $cond: [{ $eq: ["$eventType", "phone_click"] }, 1, 0] } } } },
    { $sort: { views: -1 } }, { $limit: limit }
  ]).toArray();
}
function avgPriceByMake() {
  return db.listings.aggregate([
    { $match: { status: "active" } },
    { $group: { _id: "$make", listings: { $sum: 1 }, avgPrice: { $avg: "$price" }, minPrice: { $min: "$price" }, maxPrice: { $max: "$price" } } },
    { $project: { listings: 1, avgPrice: { $round: ["$avgPrice", 0] }, minPrice: 1, maxPrice: 1 } },
    { $sort: { listings: -1, _id: 1 } }
  ]).toArray();
}
function listingsPerPeriod(unit = "week") {
  return db.listings.aggregate([
    { $group: { _id: { $dateToString: { format: PERIOD_FORMAT[unit], date: "$createdAt" } }, listings: { $sum: 1 } } },
    { $sort: { _id: 1 } }
  ]).toArray();
}

// ---- FR11: duomenų archyvas ----------------------------------------------------------------------
function exportUserArchive(userId) {
  const convs = db.conversations.find({ $or: [{ buyerId: userId }, { sellerId: userId }] }).toArray();
  const convIds = convs.map(c => c._id);
  return {
    exportedAt: new Date(),
    user: db.users.findOne({ _id: userId }, { passwordHash: 0 }),
    listings: db.listings.find({ sellerId: userId }).toArray(),
    conversations: convs,
    messages: db.messages.find({ conversationId: { $in: convIds } }).sort({ createdAt: 1 }).toArray(),
    reviewsWritten: db.reviews.find({ authorId: userId }).toArray(),
    reviewsReceived: db.reviews.find({ sellerId: userId }).toArray(),
    favorites: db.favorites.find({ userId }).toArray(),
    savedSearches: db.savedSearches.find({ userId }).toArray(),
    reportsFiled: db.reports.find({ reporterId: userId }).toArray()
  };
}

// ---- FR15: pardavėjo profilis -----------------------------------------------------------------------
function sellerProfile(sellerId) {
  return db.users.aggregate([
    { $match: { _id: sellerId, role: "seller" } },
    { $lookup: { from: "listings", let: { sid: "$_id" }, as: "activeListings", pipeline: [
        { $match: { $expr: { $and: [{ $eq: ["$sellerId", "$$sid"] }, { $eq: ["$status", "active"] }] } } },
        { $sort: { createdAt: -1 } },
        { $project: { title: 1, year: 1, price: 1, mileage: 1, image: { $arrayElemAt: ["$images.url", 0] } } } ] } },
    { $lookup: { from: "reviews", let: { sid: "$_id" }, as: "reviews", pipeline: [
        { $match: { $expr: { $eq: ["$sellerId", "$$sid"] } } },
        { $sort: { createdAt: -1 } }, { $limit: 10 },
        { $lookup: { from: "users", localField: "authorId", foreignField: "_id", as: "a" } },
        { $project: { rating: 1, text: 1, createdAt: 1, author: { $let: { vars: { a: { $arrayElemAt: ["$a", 0] } },
            in: { $concat: ["$$a.firstName", " ", { $substrCP: ["$$a.lastName", 0, 1] }, "."] } } } } } ] } },
    { $project: { firstName: 1, lastName: 1, companyName: 1, sellerType: 1, city: 1, ratingAvg: 1, ratingCount: 1,
        memberSince: "$createdAt", activeListings: 1, reviews: 1 } }
  ]).toArray()[0];
}

// ---- FR16: panašūs skelbimai --------------------------------------------------------------------------
function similarListings(listingId, limit = 5) {
  const b = db.listings.findOne({ _id: listingId });
  if (!b) return [];
  return db.listings.aggregate([
    { $match: { _id: { $ne: b._id }, status: "active", price: { $gte: b.price * 0.6, $lte: b.price * 1.5 },
        year: { $gte: b.year - 5, $lte: b.year + 5 } } },
    { $addFields: { similarity: { $add: [
        { $abs: { $subtract: ["$price", b.price] } },
        { $multiply: [{ $abs: { $subtract: ["$year", b.year] } }, 500] },
        { $cond: [{ $eq: ["$make", b.make] }, 0, 2000] },
        { $cond: [{ $eq: ["$bodyType", b.bodyType] }, 0, 1000] } ] } } },
    { $sort: { similarity: 1 } }, { $limit: limit },
    { $project: { title: 1, year: 1, price: 1, mileage: 1, similarity: { $round: ["$similarity", 0] } } }
  ]).toArray();
}

// ---- FR17: kainos istorija -------------------------------------------------------------------------------
function priceHistoryOf(listingId) {
  const l = db.listings.findOne({ _id: listingId }, { priceHistory: 1 });
  return l.priceHistory.map((h, i, a) => ({ price: h.price, changedAt: h.changedAt, change: i ? h.price - a[i - 1].price : 0 }));
}
function recentPriceDrops(limit = 10) {
  return db.listings.aggregate([
    { $match: { status: "active", "priceHistory.1": { $exists: true } } },
    { $addFields: { prev: { $arrayElemAt: ["$priceHistory", -2] }, last: { $arrayElemAt: ["$priceHistory", -1] } } },
    { $project: { title: 1, price: 1, previousPrice: "$prev.price", changedAt: "$last.changedAt",
        change: { $subtract: ["$last.price", "$prev.price"] } } },
    { $match: { change: { $lt: 0 } } }, { $sort: { changedAt: -1 } }, { $limit: limit }
  ]).toArray();
}

// =====================================================================
// 4. TESTINIAI DUOMENYS
// =====================================================================
print("\nKuriami testiniai duomenys...");
const HASH = "$2b$10$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ012345"; // pavyzdinis, ne tikras

// ---- Vartotojai (FR1, FR9) ----
const uAdmin = db.users.insertOne({ firstName: "Admin", lastName: "Sistema", email: "admin@autoportalas.lt", passwordHash: HASH,
  phone: "+37060000000", city: "Vilnius", role: "admin", status: "active", ratingAvg: 0, ratingCount: 0, createdAt: ago(120) }).insertedId;

const uJonas = registerUser({ firstName: "Jonas", lastName: "Kazlauskas", email: "jonas.kazlauskas@gmail.com", passwordHash: HASH,
  phone: "+37060011111", city: "Vilnius" }, ago(90));
becomeSeller(uJonas, "private");

const uAuto = registerUser({ firstName: "Marius", lastName: "Petrauskas", email: "info@autokaunas.lt", passwordHash: HASH,
  phone: "+37060022222", city: "Kaunas" }, ago(80));
becomeSeller(uAuto, "company", "UAB Auto Kaunas");

const uIeva = registerUser({ firstName: "Ieva", lastName: "Jonaitytė", email: "ieva.jonaityte@gmail.com", passwordHash: HASH,
  phone: "+37060033333", city: "Klaipėda" }, ago(60));
const uTomas = registerUser({ firstName: "Tomas", lastName: "Stankevičius", email: "tomas.stankevicius@gmail.com", passwordHash: HASH,
  phone: "+37060044444", city: "Vilnius" }, ago(55));
const uDarius = registerUser({ firstName: "Darius", lastName: "Vaitkus", email: "darius.vaitkus@gmail.com", passwordHash: HASH,
  phone: "+37060055555", city: "Šiauliai" }, ago(30));
becomeSeller(uDarius, "private");

// ---- Skelbimai (FR2, FR13, FR17) ----
const lA4 = createListing(uJonas, { make: "Audi", model: "A4", variant: "2.0 TDI Avant", year: 2016, price: 8200, mileage: 212000,
  fuel: "diesel", gearbox: "manual", bodyType: "wagon", color: "Juoda", powerKw: 110, engineVolumeL: 2.0, city: "Vilnius",
  description: "Prižiūrėtas universalas, pirmas savininkas Lietuvoje, visa aptarnavimo istorija. Naujos sankabos, nauji stabdžiai.",
  images: ["/uploads/audi-a4-1.jpg", "/uploads/audi-a4-2.jpg", "/uploads/audi-a4-3.jpg"] }, ago(38));
const lGolf = createListing(uJonas, { make: "Volkswagen", model: "Golf", variant: "1.4 TSI", year: 2014, price: 5200, mileage: 168000,
  fuel: "petrol", gearbox: "manual", bodyType: "hatchback", color: "Balta", powerKw: 90, engineVolumeL: 1.4, city: "Vilnius",
  description: "Ekonomiškas miesto automobilis, nauja baterija, kondicionierius veikia. Galima apžiūrėti bet kuriuo metu.",
  images: ["/uploads/golf-1.jpg", "/uploads/golf-2.jpg"] }, ago(28));
const lA6 = createListing(uJonas, { make: "Audi", model: "A6", variant: "3.0 TDI", year: 2013, price: 9900, mileage: 245000,
  fuel: "diesel", gearbox: "automatic", bodyType: "sedan", color: "Juoda", powerKw: 150, engineVolumeL: 3.0, city: "Vilnius",
  description: "Galingas ir patogus sedanas ilgoms kelionėms. Oda, navigacija, šildomos sėdynės.",
  images: ["/uploads/audi-a6-1.jpg", "/uploads/audi-a6-2.jpg"] }, ago(9));
const lAstra = createListing(uJonas, { make: "Opel", model: "Astra", variant: "1.6", year: 2010, price: 2100, mileage: 245000,
  fuel: "petrol", gearbox: "manual", bodyType: "hatchback", color: "Raudona", powerKw: 85, engineVolumeL: 1.6, city: "Vilnius",
  description: "Pigus automobilis kasdienėms kelionėms. Techninė apžiūra iki kitų metų.",
  images: ["/uploads/astra-1.jpg"] }, ago(45));

const lBmw = createListing(uAuto, { make: "BMW", model: "320d", variant: "xDrive", year: 2017, price: 13900, mileage: 154000,
  fuel: "diesel", gearbox: "automatic", bodyType: "sedan", color: "Pilka", powerKw: 140, engineVolumeL: 2.0, city: "Kaunas",
  description: "Pilnų varančiųjų ratų BMW, automatinė pavarų dėžė, LED žibintai. Garantija 12 mėnesių.",
  images: ["/uploads/bmw-320d-1.jpg", "/uploads/bmw-320d-2.jpg", "/uploads/bmw-320d-3.jpg"] }, ago(25));
const lCorolla = createListing(uAuto, { make: "Toyota", model: "Corolla", variant: "1.8 Hybrid", year: 2019, price: 16500, mileage: 89000,
  fuel: "hybrid", gearbox: "automatic", bodyType: "sedan", color: "Sidabrinė", powerKw: 90, engineVolumeL: 1.8, city: "Kaunas",
  description: "Taupus hibridas, vidutinės sąnaudos apie 4,5 l/100 km. Vienas savininkas, servisas pas oficialų atstovą.",
  images: ["/uploads/corolla-1.jpg", "/uploads/corolla-2.jpg"] }, ago(14));
const lOctavia = createListing(uAuto, { make: "Škoda", model: "Octavia", variant: "2.0 TDI", year: 2015, price: 6900, mileage: 231000,
  fuel: "diesel", gearbox: "manual", bodyType: "wagon", color: "Mėlyna", powerKw: 110, engineVolumeL: 2.0, city: "Kaunas",
  description: "Erdvus universalas šeimai, didelis bagažinės tūris, patikimas variklis.",
  images: ["/uploads/octavia-1.jpg"] }, ago(25));
const lTesla = createListing(uAuto, { make: "Tesla", model: "Model 3", variant: "Long Range", year: 2020, price: 24500, mileage: 62000,
  fuel: "electric", gearbox: "automatic", bodyType: "sedan", color: "Balta", powerKw: 258, city: "Kaunas",
  description: "Elektromobilis su 500 km nuotoliu, autopilotas, baterijos būklė 94 %. Pridedamas namų krovimo adapteris.",
  images: ["/uploads/tesla-m3-1.jpg", "/uploads/tesla-m3-2.jpg", "/uploads/tesla-m3-3.jpg"] }, ago(6));

const lFocus = createListing(uDarius, { make: "Ford", model: "Focus", variant: "1.6 TDCi", year: 2012, price: 3300, mileage: 198000,
  fuel: "diesel", gearbox: "manual", bodyType: "wagon", color: "Pilka", powerKw: 80, engineVolumeL: 1.6, city: "Šiauliai",
  description: "Patikimas automobilis, šviežiai keistas tepalas ir filtrai.",
  images: ["/uploads/focus-1.jpg"] }, ago(12));

// ---- Kainų pokyčiai (FR17), pratęsimas (FR13), „parduota“ (FR3) ----
changePrice(lA4, uJonas, 7900, ago(20));
changePrice(lA4, uJonas, 7450, ago(5));
changePrice(lBmw, uAuto, 12900, ago(8));
changePrice(lCorolla, uAuto, 15800, ago(2));
renewListing(lA4, uJonas, ago(20));          // A4 buvo 38 d. senumo, todėl pratęsiamas
markSold(lOctavia, uAuto, ago(10));
updateListing(lGolf, uJonas, { description: "Ekonomiškas miesto automobilis, nauja baterija, kondicionierius veikia. Kaina šiek tiek derinama." }, ago(3));

// ---- Mėgstamiausi (FR5) ----
addFavorite(uIeva, lA4, ago(13));
addFavorite(uIeva, lBmw, ago(12));
addFavorite(uIeva, lCorolla, ago(10));
addFavorite(uIeva, lA6, ago(4));
addFavorite(uTomas, lA4, ago(9));
addFavorite(uTomas, lTesla, ago(5));

// ---- Pokalbiai ir žinutės (FR6) ----
const cA4 = startConversation(lA4, uIeva, "Sveiki, ar skelbimas dar aktualus?", ago(14, 0));
sendMessage(cA4, uJonas, "Sveiki, taip, aktualus. Galite atvažiuoti apžiūrėti.", ago(14, 25));
sendMessage(cA4, uIeva, "Ačiū. Ar galima derėtis dėl kainos?", ago(13, 600));
sendMessage(cA4, uJonas, "Galima, iki 7300 € galime susitarti.", ago(13, 640));

const cBmw = startConversation(lBmw, uTomas, "Laba diena, ar automobilis turi servisų istoriją?", ago(7, 0));
sendMessage(cBmw, uAuto, "Laba diena, taip, turime visas serviso sąskaitas ir pridedame prie pirkimo.", ago(7, 45));
sendMessage(cBmw, uTomas, "Puiku, rytoj atvažiuosiu pasižiūrėti.", ago(7, 90));

const cTesla = startConversation(lTesla, uIeva, "Sveiki, ar galima išbandyti automobilį?", ago(4, 0));
sendMessage(cTesla, uAuto, "Sveiki, žinoma, galime susitarti dėl bandomojo važiavimo.", ago(4, 30));

const cGolf = startConversation(lGolf, uTomas, "Labas, ar yra korozijos pėdsakų?", ago(11, 0));
sendMessage(cGolf, uJonas, "Labas, korozijos nėra, galiu atsiųsti papildomų nuotraukų.", ago(11, 60));

// ---- Atsiliepimai (FR7) ----
addReview(uIeva, uJonas, 5, "Greitai atsakė, automobilis atitiko aprašymą.", ago(3));
addReview(uTomas, uAuto, 4, "Profesionalus aptarnavimas, tik laukti teko ilgokai.", ago(2));
addReview(uIeva, uAuto, 5, "Viskas sklandžiai, rekomenduoju.", ago(1));
addReview(uTomas, uJonas, 3, "Automobilis geras, bet pardavėjas atsakinėjo lėtai.", ago(1, 120));

// ---- Išsaugotos paieškos (FR8) ----
createSavedSearch(uIeva, "Audi dyzelis iki 9000 €", { make: "Audi", fuel: "diesel", priceMax: 9000, yearMin: 2013 },
  { at: ago(45), lastCheckedAt: ago(40) });
createSavedSearch(uTomas, "Hibridai ir elektromobiliai", { fuel: ["hybrid", "electric"], priceMax: 25000 },
  { at: ago(35), lastCheckedAt: ago(30) });
createSavedSearch(uIeva, "VW nuo 2012", { make: "Volkswagen", yearMin: 2012 },
  { at: ago(5), lastCheckedAt: ago(3) });

// ---- Įvykiai (FR10, FR14): peržiūros ir telefono paspaudimai ----
let seedN = 42;
const rnd = () => (seedN = (seedN * 1664525 + 1013904223) % 4294967296) / 4294967296;
const allListings = db.listings.find().toArray();
const viewPlan = new Map([[lA4, 14], [lGolf, 9], [lBmw, 12], [lCorolla, 11], [lOctavia, 7], [lA6, 8], [lTesla, 10], [lAstra, 3], [lFocus, 4]].map(([k, v]) => [k.toString(), v]));
const phonePlan = new Map([[lA4, 3], [lBmw, 2], [lTesla, 2], [lCorolla, 2], [lGolf, 1]].map(([k, v]) => [k.toString(), v]));
const viewers = [uIeva, uTomas];
const events = [];
for (const l of allListings) {
  const span = Date.now() - l.createdAt.getTime();
  for (let i = 0; i < (viewPlan.get(l._id.toString()) || 0); i++) {
    const at = new Date(l.createdAt.getTime() + rnd() * span);
    const logged = rnd() < 0.5;
    events.push(eventDoc("view", l, logged ? viewers[Math.floor(rnd() * 2)] : undefined, at, logged ? undefined : "sess-" + Math.floor(rnd() * 1e6)));
  }
  for (let i = 0; i < (phonePlan.get(l._id.toString()) || 0); i++) {
    events.push(eventDoc("phone_click", l, viewers[Math.floor(rnd() * 2)], new Date(l.createdAt.getTime() + rnd() * span)));
  }
}
db.events.insertMany(events);
db.events.aggregate([{ $match: { eventType: "view" } }, { $group: { _id: "$listingId", n: { $sum: 1 } } }])
  .forEach(r => db.listings.updateOne({ _id: r._id }, { $set: { viewsCount: r.n } }));

// ---- Skundai (FR12) ----
const rep1 = reportListing(uTomas, lFocus, "fake_photos", "Nuotrauka paimta iš kito skelbimo.", ago(8));
resolveReport(uAdmin, rep1, "user_blocked", "Nuotraukos kopijuotos, pardavėjas užblokuotas.", ago(7));
reportListing(uIeva, lA6, "wrong_info", "Skelbime nurodyta rida skiriasi nuo realios.", ago(1));

// ---- Periodinės užduotys (FR8, FR13) ----
expireListings();               // lAstra (45 d.) pasidaro „expired“
notifyExpiringListings(3);      // lGolf (28 d.) netrukus baigs galioti
processSavedSearches();         // sukuria pranešimus pagal išsaugotas paieškas

print("Testiniai duomenys sukurti.");

// =====================================================================
// 5. DEMO UŽKLAUSOS (kiekvienam FR)
// =====================================================================
const section = (t) => print("\n=== " + t + " ===");
const row = (l) => `${l.title} | ${l.year} m. | ${l.price} € | ${l.mileage} km | ${l.location.city}`;
const day = (d) => d.toISOString().slice(0, 10);

section("Kolekcijų dydžiai");
db.getCollectionNames().sort().forEach(n => print(n.padEnd(16), db.getCollection(n).countDocuments()));

section("FR1 Prisijungimas");
let lr = findUserForLogin("IEVA.jonaityte@gmail.com");
print("Ieva:", lr.ok, lr.user.firstName, lr.user.lastName, "|", lr.user.city);
print("Užblokuotas Darius:", JSON.stringify(findUserForLogin("darius.vaitkus@gmail.com")));
print("Neegzistuojantis:", JSON.stringify(findUserForLogin("nera@nera.lt")));

section("FR2/FR4 Paieška: tekstas „audi“, kaina iki 10000, pigiausi pirma");
let s = searchListings({ q: "audi", priceMax: 10000, sort: "price_asc" });
print("Rasta:", s.total); s.items.forEach(l => print(" -", row(l)));

section("FR4 Filtrai: dyzelis, nuo 2015 m., rida iki 200000, naujausi pirma");
s = searchListings({ fuel: "diesel", yearMin: 2015, mileageMax: 200000 });
print("Rasta:", s.total); s.items.forEach(l => print(" -", row(l)));

section("FR4 Tekstas „hibridas“ pagal aprašymą ir kelių kuro tipų filtras");
s = searchListings({ q: "hibridas", sort: "relevance" }); s.items.forEach(l => print(" -", row(l)));
s = searchListings({ fuel: ["hybrid", "electric"], sort: "price_desc" }); s.items.forEach(l => print(" -", row(l)));

section("FR4 Puslapiavimas: 2 puslapis po 3 skelbimus, rūšiavimas pagal kainą");
s = searchListings({ sort: "price_asc", page: 2, pageSize: 3 });
print(`Iš viso ${s.total}, puslapių ${s.pages}`); s.items.forEach(l => print(" -", row(l)));

section("FR3 Skelbimų statusai");
db.listings.aggregate([{ $group: { _id: "$status", n: { $sum: 1 }, titles: { $push: "$title" } } }, { $sort: { _id: 1 } }])
  .forEach(r => print(r._id.padEnd(8), r.n, "|", r.titles.join("; ")));

section("FR5 Ievos mėgstamiausi ir bandymas pridėti dar kartą");
listFavorites(uIeva).forEach(f => print(" -", f.title, f.price + " €", `(${day(f.addedAt)})`));
print("Pridėti A4 antrą kartą:", JSON.stringify(addFavorite(uIeva, lA4)));

section("FR6 Ievos pokalbiai ir A4 pokalbio žinutės");
myConversations(uIeva).forEach(c => print(" -", c.listing, `[${c.myRole}]`, "|", c.lastMessageText));
conversationMessages(cA4).forEach(m => print("  ", m.senderId.equals(uIeva) ? "Ieva :" : "Jonas:", m.text));

section("FR7 Atsiliepimai");
db.users.find({ role: "seller" }, { firstName: 1, companyName: 1, ratingAvg: 1, ratingCount: 1 })
  .forEach(u => print(" -", u.companyName || u.firstName, "| vidurkis:", u.ratingAvg, "| atsiliepimų:", u.ratingCount));
try { addReview(uTomas, uDarius, 1, "Nesikalbėjome"); } catch (e) { print("Tomas -> Darius:", e.message); }
try { addReview(uIeva, uJonas, 4, "Antras bandymas"); } catch (e) { print("Ieva -> Jonas (antras kartas):", e.message); }

section("FR8 Išsaugotos paieškos ir pranešimai");
db.savedSearches.find().forEach(x => print(" -", x.name, JSON.stringify(x.filters)));
[["Ieva", uIeva], ["Tomas", uTomas], ["Jonas", uJonas], ["Marius (Auto Kaunas)", uAuto]].forEach(([n, id]) => {
  print(n + ":");
  getNotifications(id).forEach(x => print("   *", x.type, x.data && (x.data.title || x.data.decision || "")));
});

section("FR9 Rolės ir blokavimas");
db.users.aggregate([{ $group: { _id: { role: "$role", status: "$status" }, n: { $sum: 1 } } }, { $sort: { "_id.role": 1 } }])
  .forEach(r => print(" -", r._id.role.padEnd(7), r._id.status.padEnd(8), r.n));
db.users.find({ status: "blocked" }).forEach(u => print(" Užblokuotas:", u.email, "| priežastis:", u.blockReason, "| admin:", u.blockedBy.equals(uAdmin)));

section("FR10 Analitika");
print("Peržiūros pagal dieną (paskutinės 7 d.):");
viewsPerPeriod("day", 7).forEach(r => print("  ", r._id, r.views));
print("Populiariausios markės (peržiūros / telefono paspaudimai):");
topMakes(30, 5).forEach(r => print("  ", r._id.padEnd(11), r.views, "/", r.phoneClicks));
print("Vidutinė kaina pagal markę (aktyvūs skelbimai):");
avgPriceByMake().forEach(r => print("  ", r._id.padEnd(11), "skelbimų:", r.listings, "| vid.:", r.avgPrice, "€"));
print("Skelbimų skaičius per savaitę:");
listingsPerPeriod("week").forEach(r => print("  ", r._id, r.listings));

section("FR11 Duomenų archyvas (Ievos)");
const arch = exportUserArchive(uIeva);
print("Laukai:", Object.keys(arch).join(", "));
print(`Skelbimų: ${arch.listings.length}, pokalbių: ${arch.conversations.length}, žinučių: ${arch.messages.length}, ` +
      `parašytų atsiliepimų: ${arch.reviewsWritten.length}, mėgstamų: ${arch.favorites.length}, paieškų: ${arch.savedSearches.length}`);
print("Slaptažodžio hešo archyve nėra:", arch.user.passwordHash === undefined);
const archJonas = exportUserArchive(uJonas);
print(`Jono archyvas: skelbimų ${archJonas.listings.length}, žinučių ${archJonas.messages.length}, gautų atsiliepimų ${archJonas.reviewsReceived.length}`);

section("FR12 Skundai");
db.reports.find().forEach(r => print(" -", r.reason.padEnd(11), r.status.padEnd(9), r.decision || "-", "|", r.description));
print("Paslėptas skelbimas:", JSON.stringify(db.listings.findOne({ _id: lFocus }, { title: 1, status: 1, hiddenReason: 1, _id: 0 })));

section("FR13 Galiojimas");
db.listings.find({}, { title: 1, status: 1, expiresAt: 1, renewedCount: 1 }).sort({ expiresAt: 1 })
  .forEach(l => print(" -", l.title.padEnd(26), l.status.padEnd(8), "galioja iki", day(l.expiresAt), "| pratęsta:", l.renewedCount));

section("FR14 Pardavėjo (Jono) statistika");
sellerStats(uJonas).forEach(r => print(" -", r.title.padEnd(26), "peržiūros:", r.views, "| tel.:", r.phoneClicks, "| mėgstami:", r.favorites, "| žinutės:", r.messages));

section("FR15 Pardavėjo profilis (UAB Auto Kaunas)");
const prof = sellerProfile(uAuto);
print(prof.companyName, "|", prof.city, "| įvertinimas:", prof.ratingAvg, `(${prof.ratingCount})`, "| narys nuo", day(prof.memberSince));
prof.activeListings.forEach(l => print("  skelbimas:", l.title, l.price + " €"));
prof.reviews.forEach(r => print("  atsiliepimas:", r.rating + "/5", r.author, "-", r.text));

section("FR16 Panašūs skelbimai į Audi A4");
similarListings(lA4, 3).forEach(l => print(" -", l.title, "|", l.year, "|", l.price, "€ | panašumo balas:", l.similarity));

section("FR17 Kainos istorija: Audi A4");
priceHistoryOf(lA4).forEach(h => print(" -", day(h.changedAt), h.price + " €", h.change ? `(${h.change > 0 ? "+" : ""}${h.change} €)` : "(pradinė)"));
print("Naujausi kainų sumažinimai:");
recentPriceDrops().forEach(l => print(" -", l.title, `${l.previousPrice} € -> ${l.price} € (${l.change} €)`));

print("\nBaigta. Duomenų bazė: autoportalas");
