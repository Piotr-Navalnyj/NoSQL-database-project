import bcrypt from "bcryptjs";
import { ObjectId } from "mongodb";
import { db } from "./db.js";

const DEMO_PASSWORD = "AutoportalasDemo2026!";
const DAY = 24 * 60 * 60 * 1000;
const id = (value) => new ObjectId(value);
const daysAgo = (days) => new Date(Date.now() - days * DAY);

async function insertIfMissing(collectionName, document) {
  await db.collection(collectionName).updateOne(
    { _id: document._id },
    { $setOnInsert: document },
    { upsert: true }
  );
}

export async function seedDemoData() {
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);
  const sellerId = id("66f000000000000000000001");
  const buyerId = id("66f000000000000000000002");
  const companySellerId = id("66f000000000000000000003");
  const adminId = id("66f000000000000000000004");

  const users = [
    {
      _id: sellerId,
      firstName: "Jonas",
      lastName: "Pardavėjas",
      email: "pardavejas@example.test",
      phone: "+37060000001",
      city: "Vilnius",
      role: "seller",
      capabilities: ["buyer", "seller"],
      sellerType: "private",
      status: "active",
      ratingAvg: 5,
      ratingCount: 1,
      createdAt: daysAgo(120),
      lastLoginAt: daysAgo(1)
    },
    {
      _id: buyerId,
      firstName: "Ieva",
      lastName: "Pirkėja",
      email: "pirkejas@example.test",
      phone: "+37060000002",
      city: "Kaunas",
      role: "user",
      capabilities: ["buyer"],
      status: "active",
      createdAt: daysAgo(45),
      lastLoginAt: daysAgo(0)
    },
    {
      _id: companySellerId,
      firstName: "Asta",
      lastName: "Auto",
      email: "imone@example.test",
      phone: "+37060000003",
      city: "Klaipėda",
      role: "seller",
      capabilities: ["buyer", "seller"],
      sellerType: "company",
      companyName: "Pavyzdiniai automobiliai",
      status: "active",
      ratingAvg: 0,
      ratingCount: 0,
      createdAt: daysAgo(90),
      lastLoginAt: daysAgo(2)
    },
    {
      _id: adminId,
      firstName: "Demo",
      lastName: "Administratorius",
      email: "admin@example.test",
      role: "admin",
      capabilities: ["admin"],
      status: "active",
      createdAt: daysAgo(180),
      lastLoginAt: daysAgo(0)
    }
  ];

  for (const user of users) {
    await insertIfMissing("users", { ...user, passwordHash });
  }

  const listingSpecs = [
    { id: "66f000000000000000000101", make: "BMW", model: "320", year: 2018, price: 18500, mileage: 115000, fuel: "diesel", gearbox: "automatic", bodyType: "sedan", city: "Vilnius", sellerId, age: 2 },
    { id: "66f000000000000000000102", make: "Toyota", model: "Corolla", year: 2021, price: 21900, mileage: 43000, fuel: "hybrid", gearbox: "automatic", bodyType: "hatchback", city: "Kaunas", sellerId: companySellerId, age: 4 },
    { id: "66f000000000000000000103", make: "Volkswagen", model: "Golf", year: 2017, price: 12300, mileage: 158000, fuel: "petrol", gearbox: "manual", bodyType: "hatchback", city: "Vilnius", sellerId, age: 7 },
    { id: "66f000000000000000000104", make: "Tesla", model: "Model 3", year: 2020, price: 27900, mileage: 72000, fuel: "electric", gearbox: "automatic", bodyType: "sedan", city: "Klaipėda", sellerId: companySellerId, age: 9 },
    { id: "66f000000000000000000105", make: "Volvo", model: "XC60", year: 2019, price: 24900, mileage: 105000, fuel: "diesel", gearbox: "automatic", bodyType: "suv", city: "Kaunas", sellerId, age: 12 },
    { id: "66f000000000000000000106", make: "Audi", model: "A4", year: 2016, price: 13900, mileage: 182000, fuel: "diesel", gearbox: "manual", bodyType: "wagon", city: "Vilnius", sellerId: companySellerId, age: 18, status: "sold" },
    { id: "66f000000000000000000107", make: "Škoda", model: "Octavia", year: 2022, price: 23500, mileage: 31000, fuel: "petrol", gearbox: "automatic", bodyType: "wagon", city: "Šiauliai", sellerId, age: 21 }
  ];
  const listings = listingSpecs.map((spec, index) => {
    const createdAt = daysAgo(spec.age);
    return {
      _id: id(spec.id),
      sellerId: spec.sellerId,
      title: `${spec.make} ${spec.model} (${spec.year})`,
      make: spec.make,
      model: spec.model,
      year: spec.year,
      price: spec.price,
      currency: "EUR",
      mileage: spec.mileage,
      fuel: spec.fuel,
      gearbox: spec.gearbox,
      bodyType: spec.bodyType,
      drivetrain: "fwd",
      condition: "used",
      color: index % 2 ? "Pilka" : "Juoda",
      description: `Pavyzdinis ${spec.make} ${spec.model} skelbimas. Tvarkingas automobilis, yra aptarnavimo istorija.`,
      images: [{
        url: `https://placehold.co/800x500?text=${encodeURIComponent(`${spec.make} ${spec.model}`)}`,
        isMain: true,
        order: 0
      }],
      location: { city: spec.city },
      status: spec.status || "active",
      createdAt,
      updatedAt: createdAt,
      expiresAt: new Date(createdAt.getTime() + 30 * DAY),
      ...(spec.status === "sold" ? { soldAt: daysAgo(5) } : {}),
      renewedCount: 0,
      viewsCount: 15 + index * 7,
      favoritesCount: index < 2 ? 1 : 0,
      priceHistory: [{ price: spec.price, changedAt: createdAt }]
    };
  });
  for (const listing of listings) {
    await insertIfMissing("listings", listing);
  }

  const buyerConversationId = id("66f000000000000000000501");
  await insertIfMissing("favorites", {
    _id: id("66f000000000000000000601"),
    userId: buyerId,
    listingId: listings[0]._id,
    createdAt: daysAgo(1)
  });
  await insertIfMissing("favorites", {
    _id: id("66f000000000000000000602"),
    userId: buyerId,
    listingId: listings[1]._id,
    createdAt: daysAgo(2)
  });
  await insertIfMissing("conversations", {
    _id: buyerConversationId,
    listingId: listings[0]._id,
    buyerId,
    sellerId,
    createdAt: daysAgo(5),
    lastMessageAt: daysAgo(1),
    lastMessageText: "Ar galima apžiūrėti automobilį savaitgalį?",
    lastSenderId: buyerId
  });
  await insertIfMissing("messages", {
    _id: id("66f000000000000000000701"),
    conversationId: buyerConversationId,
    senderId: buyerId,
    text: "Ar galima apžiūrėti automobilį savaitgalį?",
    createdAt: daysAgo(1)
  });
  await insertIfMissing("messages", {
    _id: id("66f000000000000000000702"),
    conversationId: buyerConversationId,
    senderId: sellerId,
    text: "Taip, šeštadienį Vilniuje tinka.",
    createdAt: daysAgo(0)
  });
  await insertIfMissing("reviews", {
    _id: id("66f000000000000000000801"),
    sellerId,
    authorId: buyerId,
    conversationId: buyerConversationId,
    rating: 5,
    text: "Greitai susitarėme dėl apžiūros.",
    createdAt: daysAgo(0)
  });
  await insertIfMissing("savedSearches", {
    _id: id("66f000000000000000000901"),
    userId: buyerId,
    name: "Hibridiniai automobiliai",
    filters: { fuel: "hybrid", priceMax: 25000 },
    notify: true,
    createdAt: daysAgo(3),
    lastCheckedAt: daysAgo(0)
  });
  await insertIfMissing("notifications", {
    _id: id("66f000000000000000000a01"),
    userId: sellerId,
    type: "new_message",
    data: { conversationId: buyerConversationId, listingId: listings[0]._id },
    isRead: false,
    createdAt: daysAgo(1)
  });
  await insertIfMissing("reports", {
    _id: id("66f000000000000000000b01"),
    listingId: listings[2]._id,
    reporterId: buyerId,
    reason: "wrong_info",
    description: "Pavyzdinis atviras skundas moderavimo demonstracijai.",
    status: "open",
    createdAt: daysAgo(1)
  });

  const eventTypes = ["view", "view", "phone_click", "favorite_add", "message_sent"];
  for (let index = 0; index < 42; index += 1) {
    const listing = listings[index % listings.length];
    const eventType = eventTypes[index % eventTypes.length];
    const eventId = id((700000 + index).toString(16).padStart(24, "0"));
    await insertIfMissing("events", {
      _id: eventId,
      eventType,
      listingId: listing._id,
      sellerId: listing.sellerId,
      userId: buyerId,
      make: listing.make,
      model: listing.model,
      createdAt: daysAgo(index % 30)
    });
  }

  console.log("Demo duomenys paruošti: 4 vartotojai, 7 skelbimai ir veiklos įvykiai.");
}
