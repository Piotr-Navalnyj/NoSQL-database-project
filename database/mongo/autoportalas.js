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
//   FR9  users.capabilities / sellerType / status
//   FR10 events (view, phone_click, favorite_add, message_sent, search_filter) + agregacijos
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
const DRIVETRAINS = ["fwd", "rwd", "awd", "4x4"]; // varantieji ratai
const CONDITIONS = ["new", "used", "damaged", "for_parts"]; // automobilio būklė
const LISTING_STATUSES = ["active", "sold", "hidden", "expired", "removed"];
const REPORT_REASONS = ["scam", "fake_photos", "wrong_info", "duplicate", "prohibited", "other"];

// =====================================================================
// 1. KOLEKCIJOS SU VALIDACIJA
// =====================================================================

// ---- users (FR1, FR9) ------------------------------------------------
db.createCollection("users", {
  validator: { $jsonSchema: {
    bsonType: "object",
    required: ["firstName", "lastName", "email", "passwordHash", "capabilities", "status", "createdAt"],
    properties: {
      firstName: { bsonType: "string", minLength: 1, maxLength: 60 }, // vardas
      lastName: { bsonType: "string", minLength: 1, maxLength: 60 }, // pavardė
      email: { bsonType: "string", pattern: "^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$" }, // el. paštas
      passwordHash: { bsonType: "string", description: "bcrypt hešas, niekada ne slaptažodis" }, // slaptažodžio hešas
      phone: { bsonType: "string", pattern: "^\\+?[0-9 ]{8,16}$" }, // telefono numeris
      city: { bsonType: "string" }, // miestas
      capabilities: {
        bsonType: "array",
        minItems: 1,
        uniqueItems: true,
        items: { enum: ["buyer", "seller", "admin"] },
        description: "viena ar kelios pasirinktos funkcijos: buyer, seller, admin"
      }, // vartotojo funkcijos / rolės
      sellerType: { enum: ["private", "company"], description: "kai įjungta seller" }, // pardavėjo tipas
      companyName: { bsonType: "string", description: "tik sellerType=company" }, // įmonės pavadinimas
      status: { enum: ["active", "blocked"] }, // paskyros būsena
      blockedAt: { bsonType: "date" }, // blokavimo data
      blockedBy: { bsonType: "objectId" }, // užblokavusio admin ID
      blockReason: { bsonType: "string" }, // blokavimo priežastis
      ratingAvg: { bsonType: "number", minimum: 0, maximum: 5 }, // įvertinimų vidurkis
      ratingCount: { bsonType: "number", minimum: 0 }, // įvertinimų skaičius
      createdAt: { bsonType: "date" }, // registracijos data
      lastLoginAt: { bsonType: "date" } // paskutinio prisijungimo data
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
      sellerId: { bsonType: "objectId" }, // pardavėjo ID
      title: { bsonType: "string", minLength: 3, maxLength: 150 }, // skelbimo antraštė
      make: { bsonType: "string" }, // automobilio markė
      model: { bsonType: "string" }, // automobilio modelis
      year: { bsonType: "number", minimum: 1950, maximum: 2100 }, // pagaminimo metai
      price: { bsonType: "number", minimum: 0 }, // kaina
      currency: { enum: ["EUR"] }, // valiuta
      mileage: { bsonType: "number", minimum: 0 }, // rida (km)
      fuel: { bsonType: "string", enum: FUELS }, // kuro tipas
      gearbox: { bsonType: "string", enum: GEARBOXES }, // pavarų dėžė
      bodyType: { bsonType: "string", enum: BODY_TYPES }, // kėbulo tipas
      drivetrain: { bsonType: "string", enum: DRIVETRAINS }, // varantieji ratai
      vin: { bsonType: "string", minLength: 5, maxLength: 30 }, // kėbulo (VIN) numeris
      motUntil: { bsonType: ["date", "null"] }, // techninės apžiūros galiojimo data
      firstRegCountry: { bsonType: "string" }, // pirmosios registracijos šalis
      condition: { enum: CONDITIONS }, // automobilio būklė
      color: { bsonType: "string" }, // spalva
      powerKw: { bsonType: "number", minimum: 0 }, // galia (kW)
      engineVolumeL: { bsonType: "number", minimum: 0 }, // variklio tūris (l)
      description: { bsonType: "string", maxLength: 5000 }, // skelbimo aprašymas
      images: {                                   // FR2: nuotraukos (įterpta)
        bsonType: "array", minItems: 1, maxItems: 20,
        items: { bsonType: "object", required: ["url"],
          properties: {
            url: { bsonType: "string" }, // nuotraukos kelias / URL
            isMain: { bsonType: "bool" }, // ar pagrindinė nuotrauka
            order: { bsonType: "number" } // nuotraukos eilės numeris
          } }
      },
      location: { bsonType: "object", required: ["city"], properties: { city: { bsonType: "string" } } }, // vietovė (miestas)
      status: { enum: LISTING_STATUSES }, // skelbimo būsena
      createdAt: { bsonType: "date" }, // sukūrimo data
      updatedAt: { bsonType: "date" }, // atnaujinimo data
      expiresAt: { bsonType: "date" },            // FR13: galiojimo pabaigos data
      renewedCount: { bsonType: "number", minimum: 0 }, // pratęsimų skaičius
      soldAt: { bsonType: "date" }, // pardavimo data
      removedAt: { bsonType: "date" }, // pašalinimo data
      hiddenAt: { bsonType: "date" }, // paslėpimo data
      hiddenBy: { bsonType: "objectId" }, // paslėpusio admin ID
      hiddenReason: { bsonType: "string" }, // paslėpimo priežastis
      viewsCount: { bsonType: "number", minimum: 0 },       // FR14: peržiūrų skaičius (denormalizuota)
      favoritesCount: { bsonType: "number", minimum: 0 }, // įsiminimų skaičius
      priceHistory: {                              // FR17: kainos istorija (įterpta)
        bsonType: "array", minItems: 1,
        items: { bsonType: "object", required: ["price", "changedAt"],
          properties: {
            price: { bsonType: "number", minimum: 0 }, // užfiksuota kaina
            changedAt: { bsonType: "date" } // kainos pakeitimo data
          } }
      }
    }
  } }
});

// ---- favorites (FR5) --------------------------------------------------
db.createCollection("favorites", {
  validator: { $jsonSchema: {
    bsonType: "object", required: ["userId", "listingId", "createdAt"],
    properties: {
      userId: { bsonType: "objectId" }, // įsiminusio naudotojo ID
      listingId: { bsonType: "objectId" }, // įsiminto skelbimo ID
      createdAt: { bsonType: "date" } // įsiminimo data
    }
  } }
});

// ---- conversations + messages (FR6) -----------------------------------
db.createCollection("conversations", {
  validator: { $jsonSchema: {
    bsonType: "object", required: ["buyerId", "sellerId", "createdAt", "lastMessageAt"],
    properties: {
      type: { enum: ["direct"] }, // jei nurodytas, tai tiesioginis naudotojų pokalbis
      participantKey: { bsonType: "string" }, // unikalus tiesioginio pokalbio dalyvių raktas
      participants: { bsonType: "array", items: { bsonType: "objectId" } }, // tiesioginio pokalbio dalyviai
      listingId: { bsonType: "objectId" }, // skelbimo ID
      buyerId: { bsonType: "objectId" }, // pirkėjo ID
      sellerId: { bsonType: "objectId" }, // pardavėjo ID
      createdAt: { bsonType: "date" }, // pokalbio pradžios data
      lastMessageAt: { bsonType: "date" }, // paskutinės žinutės data
      lastMessageText: { bsonType: "string", maxLength: 100 }, // paskutinės žinutės ištrauka
      lastSenderId: { bsonType: "objectId" } // paskutinio siuntėjo ID
    }
  } }
});
db.createCollection("messages", {
  validator: { $jsonSchema: {
    bsonType: "object", required: ["conversationId", "senderId", "text", "createdAt"],
    properties: {
      conversationId: { bsonType: "objectId" }, // pokalbio ID
      senderId: { bsonType: "objectId" }, // siuntėjo ID
      text: { bsonType: "string", minLength: 1, maxLength: 4000 }, // žinutės tekstas
      createdAt: { bsonType: "date" }, // išsiuntimo data
      readAt: { bsonType: "date" } // perskaitymo data
    }
  } }
});

// ---- reviews (FR7) ----------------------------------------------------
db.createCollection("reviews", {
  validator: { $jsonSchema: {
    bsonType: "object", required: ["sellerId", "authorId", "conversationId", "rating", "createdAt"],
    properties: {
      sellerId: { bsonType: "objectId" }, // vertinamo pardavėjo ID
      authorId: { bsonType: "objectId" }, // atsiliepimo autoriaus ID
      conversationId: { bsonType: "objectId", description: "įrodymas, kad autorius kalbėjosi su pardavėju" }, // susijusio pokalbio ID
      rating: { enum: [1, 2, 3, 4, 5] }, // įvertinimas balais (1–5)
      text: { bsonType: "string", maxLength: 2000 }, // atsiliepimo tekstas
      createdAt: { bsonType: "date" } // sukūrimo data
    }
  } }
});

// ---- savedSearches + notifications (FR8) ------------------------------
db.createCollection("savedSearches", {
  validator: { $jsonSchema: {
    bsonType: "object", required: ["userId", "name", "filters", "notify", "createdAt", "lastCheckedAt"],
    properties: {
      userId: { bsonType: "objectId" }, // naudotojo ID
      name: { bsonType: "string", minLength: 1, maxLength: 100 }, // paieškos pavadinimas
      filters: { bsonType: "object", properties: { // išsaugoti filtrai
        q: { bsonType: "string" }, // paieškos raktažodis
        make: { bsonType: "string" }, // markė
        model: { bsonType: "string" }, // modelis
        priceMin: { bsonType: "number" }, // minimali kaina
        priceMax: { bsonType: "number" }, // maksimali kaina
        yearMin: { bsonType: "number" }, // metai nuo
        yearMax: { bsonType: "number" }, // metai iki
        mileageMax: { bsonType: "number" }, // maksimali rida
        fuel: { bsonType: ["string", "array"] }, // kuro tipas (-ai)
        gearbox: { bsonType: ["string", "array"] }, // pavarų dėžė (-s)
        bodyType: { bsonType: ["string", "array"] }, // kėbulo tipas (-ai)
        drivetrain: { bsonType: ["string", "array"] }, // varantieji ratai
        condition: { bsonType: ["string", "array"] }, // būklė
        firstRegCountry: { bsonType: "string" }, // pirmosios registracijos šalis
        city: { bsonType: "string" } // miestas
      } },
      notify: { bsonType: "bool" }, // ar siųsti pranešimus
      createdAt: { bsonType: "date" }, // sukūrimo data
      lastCheckedAt: { bsonType: "date" } // paskutinio tikrinimo data
    }
  } }
});
db.createCollection("notifications", {
  validator: { $jsonSchema: {
    bsonType: "object", required: ["userId", "type", "isRead", "createdAt"],
    properties: {
      userId: { bsonType: "objectId" }, // gavėjo ID
      type: { enum: ["new_message", "saved_search_match", "listing_expiring", "report_resolved"] }, // pranešimo tipas
      data: { bsonType: "object" }, // papildomi pranešimo duomenys
      dedupeKey: { bsonType: "string", description: "apsaugo nuo pasikartojančių pranešimų" }, // unikalus dublikatų raktas
      isRead: { bsonType: "bool" }, // ar perskaitytas
      createdAt: { bsonType: "date" } // sukūrimo data
    }
  } }
});

// ---- reports (FR12) ---------------------------------------------------
db.createCollection("reports", {
  validator: { $jsonSchema: {
    bsonType: "object", required: ["listingId", "reporterId", "reason", "status", "createdAt"],
    properties: {
      listingId: { bsonType: "objectId" }, // skundžiamo skelbimo ID
      reporterId: { bsonType: "objectId" }, // skundėjo ID
      reason: { enum: REPORT_REASONS }, // skundo priežastis
      description: { bsonType: "string", maxLength: 2000 }, // skundo aprašymas
      status: { enum: ["open", "in_review", "resolved", "rejected"] }, // skundo būsena
      decision: { enum: ["listing_hidden", "user_blocked", "no_action"] }, // moderatoriaus sprendimas
      adminNote: { bsonType: "string" }, // administratoriaus pastaba
      handledBy: { bsonType: "objectId" }, // išnagrinėjusio admin ID
      createdAt: { bsonType: "date" }, // pateikimo data
      resolvedAt: { bsonType: "date" } // išnagrinėjimo data
    }
  } }
});

// ---- events (FR10, FR14) ----------------------------------------------
db.createCollection("events", {
  validator: { $jsonSchema: {
    bsonType: "object", required: ["eventType", "createdAt"],
    properties: {
      eventType: { enum: ["view", "phone_click", "favorite_add", "message_sent", "search_filter"] }, // įvykio tipas
      listingId: { bsonType: "objectId" }, // skelbimo ID (neprivalomas search_filter įvykiui)
      sellerId: { bsonType: "objectId" }, // pardavėjo ID (neprivalomas search_filter įvykiui)
      userId: { bsonType: "objectId", description: "nėra, jei lankytojas neprisijungęs" }, // naudotojo ID
      sessionId: { bsonType: "string" }, // neprisijungusio lankytojo sesijos ID
      make: { bsonType: "string" }, // automobilio markė
      model: { bsonType: "string" }, // automobilio modelis
      filters: { bsonType: "object" }, // naudoti paieškos filtrai (search_filter)
      resultsCount: { bsonType: "number", minimum: 0 }, // rastų skelbimų kiekis (search_filter)
      createdAt: { bsonType: "date" } // įvykio data
    }
  } }
});

// =====================================================================
// 2. INDEKSAI
// =====================================================================
// users
db.users.createIndex({ email: 1 }, { unique: true, name: "users_email_unique" });       // FR1
db.users.createIndex({ capabilities: 1, status: 1 }, { name: "users_capabilities_status" }); // FR9
db.users.createIndex({ createdAt: 1 }, { name: "users_created_at" });                   // FR10 naudotojų aktyvumas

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
const conversationIndexes = db.conversations.getIndexes();
if (conversationIndexes.some((index) => index.name === "conv_listing_buyer_unique")) {
  db.conversations.dropIndex("conv_listing_buyer_unique");
}
db.conversations.createIndex(
  { listingId: 1, buyerId: 1 },
  {
    unique: true,
    name: "conv_listing_buyer_unique",
    partialFilterExpression: { listingId: { $type: "objectId" } }
  }
);
db.conversations.createIndex(
  { participantKey: 1 },
  {
    unique: true,
    name: "conv_direct_participants_unique",
    partialFilterExpression: { type: "direct" }
  }
);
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
function hasCapability(user, cap) {
  return Array.isArray(user?.capabilities) && user.capabilities.includes(cap);
}
function assertAdmin(id) {
  const u = assertUser(id);
  if (!hasCapability(u, "admin")) throw new Error("Reikalingos administratoriaus teisės");
  return u;
}

// ---- FR1: registracija / prisijungimas --------------------------------
function registerUser(d, at = new Date()) {
  const caps = Array.isArray(d.capabilities) && d.capabilities.length ? d.capabilities : ["buyer"];
  return db.users.insertOne(clean({
    firstName: d.firstName, // vardas
    lastName: d.lastName, // pavardė
    email: d.email.toLowerCase(), // el. paštas
    passwordHash: d.passwordHash, // slaptažodžio hešas
    phone: d.phone, // telefono numeris
    city: d.city, // miestas
    capabilities: caps, // pasirinktos funkcijos (pagal nutylėjimą pirkėjas)
    sellerType: caps.includes("seller") ? (d.sellerType || "private") : undefined,
    companyName: caps.includes("seller") && d.sellerType === "company" ? d.companyName : undefined,
    status: "active", // paskyros būsena
    ratingAvg: 0, // įvertinimų vidurkis
    ratingCount: 0, // įvertinimų skaičius
    createdAt: at // registracijos data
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

// ---- FR9: profilio funkcijos / rolės (viena ar kelios) ---------------
const VALID_CAPABILITIES = ["buyer", "seller", "admin"];

function setUserCapabilities(userId, capabilities, { sellerType, companyName, clearSellerFields = false } = {}) {
  const u = assertUser(userId);
  if (!Array.isArray(capabilities) || capabilities.length === 0 || capabilities.some(c => !VALID_CAPABILITIES.includes(c))) {
    throw new Error("Netinkamas funkcijų sąrašas");
  }
  const uniqueCaps = [...new Set(capabilities)];
  const hasSeller = uniqueCaps.includes("seller");
  const resolvedSellerType = hasSeller ? (sellerType || u.sellerType || "private") : undefined;
  const resolvedCompanyName = hasSeller && resolvedSellerType === "company"
    ? (companyName || u.companyName)
    : undefined;

  const setFields = clean({
    capabilities: uniqueCaps,
    sellerType: resolvedSellerType,
    companyName: resolvedCompanyName
  });
  const unsetFields = {};
  if (!hasSeller && clearSellerFields) {
    unsetFields.sellerType = "";
    unsetFields.companyName = "";
  } else if (hasSeller && resolvedSellerType !== "company") {
    unsetFields.companyName = "";
  }

  const updateDoc = { $set: setFields };
  if (Object.keys(unsetFields).length) updateDoc.$unset = unsetFields;
  db.users.updateOne({ _id: userId }, updateDoc);
}

function toggleUserCapability(userId, capability, opts = {}) {
  const u = assertUser(userId);
  if (!VALID_CAPABILITIES.includes(capability)) throw new Error("Netinkama funkcija");
  const current = Array.isArray(u.capabilities) ? [...u.capabilities] : ["buyer"];
  const exists = current.includes(capability);
  const next = exists ? current.filter(c => c !== capability) : [...current, capability];
  if (next.length === 0) throw new Error("Vartotojas turi turėti bent vieną aktyvią funkciją");
  setUserCapabilities(userId, next, opts);
}

// Suderinamumui: įjungia pardavėjo funkciją (išsaugant esamas funkcijas, pvz. ["buyer", "seller"])
function becomeSeller(userId, sellerType = "private", companyName) {
  const u = assertUser(userId);
  const next = [...new Set([...(u.capabilities || ["buyer"]), "seller"])];
  setUserCapabilities(userId, next, { sellerType, companyName });
}
function blockUser(adminId, targetId, reason, at = new Date()) {
  assertAdmin(adminId);
  db.users.updateOne({ _id: targetId }, { $set: {
    status: "blocked", // užblokuota būsena
    blockedAt: at, // blokavimo data
    blockedBy: adminId, // užblokavusio admin ID
    blockReason: reason // blokavimo priežastis
  } });
  db.listings.updateMany({ sellerId: targetId, status: "active" },
    { $set: {
      status: "hidden", // paslėpta būsena
      hiddenAt: at, // paslėpimo data
      hiddenBy: adminId, // paslėpusio admin ID
      hiddenReason: "Savininkas užblokuotas", // paslėpimo priežastis
      updatedAt: at // atnaujinimo data
    } });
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
  if (!hasCapability(seller, "seller")) throw new Error("Skelbti gali tik vartotojai su įjungta pardavėjo funkcija");
  return db.listings.insertOne(clean({
    sellerId, // pardavėjo ID
    title: d.title || `${d.make} ${d.model}${d.variant ? " " + d.variant : ""}`, // skelbimo antraštė
    make: d.make, // markė
    model: d.model, // modelis
    year: d.year, // pagaminimo metai
    price: d.price, // kaina
    currency: "EUR", // valiuta
    mileage: d.mileage, // rida (km)
    fuel: d.fuel, // kuro tipas
    gearbox: d.gearbox, // pavarų dėžė
    bodyType: d.bodyType, // kėbulo tipas
    drivetrain: d.drivetrain, // varantieji ratai
    vin: d.vin, // kėbulo (VIN) numeris
    motUntil: d.motUntil, // techninės apžiūros galiojimo data
    firstRegCountry: d.firstRegCountry, // pirmosios registracijos šalis
    condition: d.condition, // automobilio būklė
    color: d.color, // spalva
    powerKw: d.powerKw, // galia (kW)
    engineVolumeL: d.engineVolumeL, // variklio tūris (l)
    description: d.description, // skelbimo aprašymas
    images: (d.images || []).map((url, i) => ({
      url, // nuotraukos kelias / URL
      isMain: i === 0, // ar pagrindinė nuotrauka
      order: i // nuotraukos eilės numeris
    })),
    location: { city: d.city || seller.city }, // vietovė (miestas)
    status: "active", // skelbimo būsena
    createdAt: at, // sukūrimo data
    updatedAt: at, // atnaujinimo data
    expiresAt: new Date(at.getTime() + LISTING_DAYS * DAY),     // FR13: galiojimo pabaigos data
    renewedCount: 0, // pratęsimų skaičius
    viewsCount: 0, // peržiūrų skaičius
    favoritesCount: 0, // įsiminimų skaičius
    priceHistory: [{ price: d.price, changedAt: at }]           // FR17: pradinė kainos istorija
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
  const ALLOWED = [
    "title", "year", "mileage", "color", "description", "fuel", "gearbox", "bodyType",
    "drivetrain", "vin", "motUntil", "firstRegCountry", "condition", "powerKw", "engineVolumeL"
  ];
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
    return db.notifications.insertOne(clean({
      userId, // gavėjo ID
      type, // pranešimo tipas
      data, // papildomi duomenys
      dedupeKey, // dublikatų raktas
      isRead: false, // ar perskaitytas
      createdAt: at // sukūrimo data
    })).insertedId;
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
  if (f.drivetrain) q.drivetrain = inOrEq(f.drivetrain);
  if (f.condition) q.condition = inOrEq(f.condition);
  if (f.firstRegCountry) q.firstRegCountry = f.firstRegCountry;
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
  const proj = {
    title: 1, make: 1, model: 1, year: 1, price: 1, mileage: 1,
    fuel: 1, gearbox: 1, drivetrain: 1, condition: 1, "location.city": 1,
    createdAt: 1, images: { $slice: 1 }
  };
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
  return clean({
    eventType: type, // įvykio tipas
    listingId: l._id, // skelbimo ID
    sellerId: l.sellerId, // pardavėjo ID
    make: l.make, // automobilio markė
    model: l.model, // automobilio modelis
    userId, // naudotojo ID
    sessionId, // sesijos ID
    createdAt: at // įvykio data
  });
}
// 1. Paieškos filtrų aktyvumo įvykio fiksavimas
function logSearchFilterEvent(filters = {}, resultsCount = 0, userId, sessionId, at = new Date()) {
  const activeFilters = clean({
    q: filters.q, // paieškos raktažodis
    make: filters.make, // markė
    model: filters.model, // modelis
    priceMin: filters.priceMin, // kaina nuo
    priceMax: filters.priceMax, // kaina iki
    yearMin: filters.yearMin, // metai nuo
    yearMax: filters.yearMax, // metai iki
    mileageMax: filters.mileageMax, // rida iki
    fuel: filters.fuel, // kuras
    gearbox: filters.gearbox, // pavarų dėžė
    bodyType: filters.bodyType, // kėbulo tipas
    drivetrain: filters.drivetrain, // varantieji ratai
    condition: filters.condition, // būklė
    firstRegCountry: filters.firstRegCountry, // šalis
    city: filters.city // miestas
  });
  db.events.insertOne(clean({
    eventType: "search_filter", // paieškos filtrų įvykio tipas
    userId, // naudotojo ID
    sessionId, // sesijos ID
    make: activeFilters.make, // pasirinkta markė (jei yra)
    model: activeFilters.model, // pasirinktas modelis (jei yra)
    filters: activeFilters, // aktyvių filtrų objektas
    resultsCount, // rastų skelbimų skaičius
    createdAt: at // įvykio data
  }));
}
function addFavorite(userId, listingId, at = new Date()) {
  const l = db.listings.findOne({ _id: listingId, status: "active" }, { sellerId: 1, make: 1, model: 1 });
  if (!l) return { ok: false, reason: "listing_not_available" };
  try {
    db.favorites.insertOne({
      userId, // naudotojo ID
      listingId, // skelbimo ID
      createdAt: at // įsiminimo data
    });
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
    { $setOnInsert: {
      sellerId: l.sellerId, // pardavėjo ID
      createdAt: at, // sukūrimo data
      lastMessageAt: at // paskutinės žinutės data
    } }, { upsert: true });
  const c = db.conversations.findOne({ listingId, buyerId });
  sendMessage(c._id, buyerId, text, at);
  return c._id;
}
function sendMessage(conversationId, senderId, text, at = new Date()) {
  const c = db.conversations.findOne({ _id: conversationId });
  if (!c) throw new Error("Pokalbis nerastas");
  if (!(c.buyerId.equals(senderId) || c.sellerId.equals(senderId))) throw new Error("Vartotojas nėra pokalbio dalyvis");
  assertUser(senderId);
  db.messages.insertOne({
    conversationId, // pokalbio ID
    senderId, // siuntėjo ID
    text, // žinutės tekstas
    createdAt: at // išsiuntimo data
  });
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
    db.reviews.insertOne(clean({
      sellerId, // pardavėjo ID
      authorId, // autoriaus ID
      conversationId: convIds[0], // pokalbio ID
      rating, // įvertinimas balais
      text, // atsiliepimo tekstas
      createdAt: at // sukūrimo data
    }));
  } catch (e) {
    if (e.code === 11000) throw new Error("Jūs jau parašėte atsiliepimą šiam pardavėjui");
    throw e;
  }
  recalcSellerRating(sellerId);
}

// ---- FR8: išsaugotos paieškos --------------------------------------------------------
function createSavedSearch(userId, name, filters, { notify = true, at = new Date(), lastCheckedAt = at } = {}) {
  return db.savedSearches.insertOne({
    userId, // naudotojo ID
    name, // paieškos pavadinimas
    filters, // filtrų objektas
    notify, // ar siųsti pranešimus
    createdAt: at, // sukūrimo data
    lastCheckedAt // paskutinio tikrinimo data
  }).insertedId;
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
    return db.reports.insertOne(clean({
      listingId, // skelbimo ID
      reporterId, // skundėjo ID
      reason, // skundo priežastis
      description, // skundo aprašymas
      status: "open", // skundo būsena
      createdAt: at // pateikimo data
    })).insertedId;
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

// 1. Paieškos filtrų aktyvumas (kurie filtrai ir reikšmės naudojami dažniausiai)
function searchFilterActivity(days = 30, limit = 15) {
  return db.events.aggregate([
    { $match: { eventType: "search_filter", createdAt: { $gte: ago(days) }, filters: { $type: "object" } } },
    { $project: { pairs: { $objectToArray: "$filters" }, resultsCount: 1 } },
    { $unwind: "$pairs" },
    { $match: { "pairs.v": { $ne: null } } },
    { $group: {
      _id: {
        filterKey: "$pairs.k",
        filterValue: { $cond: [{ $isArray: "$pairs.v" }, { $toString: { $arrayElemAt: ["$pairs.v", 0] } }, { $toString: "$pairs.v" }] }
      },
      uses: { $sum: 1 },
      avgResults: { $avg: "$resultsCount" },
      zeroResultSearches: { $sum: { $cond: [{ $eq: ["$resultsCount", 0] }, 1, 0] } }
    } },
    { $project: {
      _id: 0,
      filterKey: "$_id.filterKey",
      filterValue: "$_id.filterValue",
      uses: 1,
      avgResults: { $round: ["$avgResults", 1] },
      zeroResultSearches: 1
    } },
    { $sort: { uses: -1 } },
    { $limit: limit }
  ]).toArray();
}

// 2. Koks procentas peržiūrėjusių skelbimą įsideda į mėgstamiausius
function viewToFavoriteRate(days = 30) {
  return db.events.aggregate([
    { $match: { eventType: { $in: ["view", "favorite_add"] }, createdAt: { $gte: ago(days) } } },
    { $group: {
      _id: null,
      views: { $sum: { $cond: [{ $eq: ["$eventType", "view"] }, 1, 0] } },
      favoritesAdded: { $sum: { $cond: [{ $eq: ["$eventType", "favorite_add"] }, 1, 0] } }
    } },
    { $project: {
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
    } }
  ]).toArray()[0] || { views: 0, favoritesAdded: 0, favoriteRatePct: 0 };
}

// 3. Kainų dinamika pagal markę ir modelį + atpigintų skelbimų kiekis
function priceStatsByMakeModel() {
  return db.listings.aggregate([
    { $match: { status: { $in: ["active", "sold"] } } },
    { $addFields: {
      initialPrice: { $arrayElemAt: ["$priceHistory.price", 0] },
      wasPriceDropped: { $gt: [{ $arrayElemAt: ["$priceHistory.price", 0] }, "$price"] }
    } },
    { $group: {
      _id: { make: "$make", model: "$model" },
      listingsCount: { $sum: 1 },
      avgPrice: { $avg: "$price" },
      minPrice: { $min: "$price" },
      maxPrice: { $max: "$price" },
      priceDroppedCount: { $sum: { $cond: ["$wasPriceDropped", 1, 0] } },
      avgDiscountEur: {
        $avg: { $cond: ["$wasPriceDropped", { $subtract: ["$initialPrice", "$price"] }, 0] }
      }
    } },
    { $project: {
      _id: 0,
      make: "$_id.make",
      model: "$_id.model",
      listingsCount: 1,
      avgPrice: { $round: ["$avgPrice", 0] },
      minPrice: 1,
      maxPrice: 1,
      priceDroppedCount: 1,
      avgDiscountEur: { $round: ["$avgDiscountEur", 0] }
    } },
    { $sort: { listingsCount: -1, avgPrice: -1 } }
  ]).toArray();
}

// 4. Pardavėjų ir rinkos segmentai (sellerType, bodyType, fuel, drivetrain, condition)
function marketAndSellerSegments() {
  const bySellerType = db.listings.aggregate([
    { $lookup: { from: "users", localField: "sellerId", foreignField: "_id", as: "seller" } },
    { $unwind: "$seller" },
    { $group: {
      _id: { $ifNull: ["$seller.sellerType", "unknown"] },
      listingsCount: { $sum: 1 },
      activeListings: { $sum: { $cond: [{ $eq: ["$status", "active"] }, 1, 0] } },
      soldListings: { $sum: { $cond: [{ $eq: ["$status", "sold"] }, 1, 0] } },
      avgPrice: { $avg: "$price" },
      avgSellerRating: { $avg: "$seller.ratingAvg" }
    } },
    { $project: {
      _id: 0,
      sellerType: "$_id",
      listingsCount: 1,
      activeListings: 1,
      soldListings: 1,
      avgPrice: { $round: ["$avgPrice", 0] },
      avgSellerRating: { $round: ["$avgSellerRating", 2] }
    } },
    { $sort: { listingsCount: -1 } }
  ]).toArray();

  const byMarketSegment = db.listings.aggregate([
    { $match: { status: "active" } },
    { $group: {
      _id: {
        bodyType: "$bodyType",
        fuel: "$fuel",
        drivetrain: { $ifNull: ["$drivetrain", "unspecified"] },
        condition: { $ifNull: ["$condition", "unspecified"] }
      },
      count: { $sum: 1 },
      avgPrice: { $avg: "$price" },
      avgMileage: { $avg: "$mileage" }
    } },
    { $project: {
      _id: 0,
      bodyType: "$_id.bodyType",
      fuel: "$_id.fuel",
      drivetrain: "$_id.drivetrain",
      condition: "$_id.condition",
      count: 1,
      avgPrice: { $round: ["$avgPrice", 0] },
      avgMileage: { $round: ["$avgMileage", 0] }
    } },
    { $sort: { count: -1 } }
  ]).toArray();

  return { bySellerType, byMarketSegment };
}

// 5. Naudotojų aktyvumas pagal laikotarpį (registracijos, prisijungimai, veiksmai)
function userActivityPerPeriod(unit = "day", days = 30) {
  const fromDate = ago(days);

  const registrations = db.users.aggregate([
    { $match: { createdAt: { $gte: fromDate } } },
    { $group: {
      _id: { $dateToString: { format: PERIOD_FORMAT[unit], date: "$createdAt" } },
      newUsers: { $sum: 1 }
    } },
    { $sort: { _id: 1 } }
  ]).toArray();

  const logins = db.users.aggregate([
    { $match: { lastLoginAt: { $gte: fromDate } } },
    { $group: {
      _id: { $dateToString: { format: PERIOD_FORMAT[unit], date: "$lastLoginAt" } },
      activeLogins: { $sum: 1 }
    } },
    { $sort: { _id: 1 } }
  ]).toArray();

  const actions = db.events.aggregate([
    { $match: { createdAt: { $gte: fromDate } } },
    { $group: {
      _id: { period: { $dateToString: { format: PERIOD_FORMAT[unit], date: "$createdAt" } }, eventType: "$eventType" },
      count: { $sum: 1 }
    } },
    { $group: {
      _id: "$_id.period",
      eventsByType: { $push: { k: "$_id.eventType", v: "$count" } },
      totalEvents: { $sum: "$count" }
    } },
    { $project: {
      _id: 0,
      period: "$_id",
      totalEvents: 1,
      eventsByType: { $arrayToObject: "$eventsByType" }
    } },
    { $sort: { period: 1 } }
  ]).toArray();

  return { registrations, logins, actions };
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
    { $match: { _id: sellerId, capabilities: "seller" } },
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
};