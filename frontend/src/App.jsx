import React, { useEffect, useState } from "react";

export default function App() {
  const [tab, setTab] = useState("browse");
  const [users, setUsers] = useState([]);
  const [currentUser, setCurrentUser] = useState(null);
  const [token, setToken] = useState("");

  // Paieška (FR4)
  const [filters, setFilters] = useState({ q: "", make: "", fuel: "", priceMax: "", yearMin: "", sort: "newest", page: 1 });
  const [listingsData, setListingsData] = useState({ items: [], total: 0, pages: 1, cache: "" });

  // Detalus skelbimas
  const [selected, setSelected] = useState(null);
  const [similar, setSimilar] = useState([]);
  const [phoneShown, setPhoneShown] = useState("");
  const [msgText, setMsgText] = useState("");

  // Naujas skelbimas (FR2)
  const [newCar, setNewCar] = useState({
    make: "Audi", model: "A4", year: 2018, price: 11500, mileage: 145000,
    fuel: "diesel", gearbox: "automatic", bodyType: "wagon", city: "Vilnius",
    description: "Tvarkingas automobilis su serviso istorija."
  });

  // Analitika, mėgstamiausi, pokalbiai, admin
  const [analytics, setAnalytics] = useState(null);
  const [favorites, setFavorites] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [reports, setReports] = useState([]);

  const api = async (url, options = {}) => {
    const res = await fetch(url, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { "x-session-token": token } : {}),
        ...(options.headers || {})
      }
    });
    return res.json();
  };

  useEffect(() => {
    api("/api/users").then((list) => {
      setUsers(list);
      const jonas = list.find((u) => u.email === "jonas.kazlauskas@gmail.com") || list[0];
      if (jonas) loginAs(jonas.email);
    });
  }, []);

  useEffect(() => {
    if (tab === "browse") loadListings();
    if (tab === "analytics") api("/api/analytics/overview").then(setAnalytics);
    if (tab === "favorites" && token) api("/api/favorites").then(setFavorites);
    if (tab === "messages" && token) api("/api/conversations").then(setConversations);
    if (tab === "admin" && token) api("/api/admin/reports").then(setReports);
  }, [tab, filters, token]);

  async function loginAs(email) {
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email })
    });
    const data = await res.json();
    if (data.token) {
      setToken(data.token);
      setCurrentUser(data.user);
    }
  }

  async function loadListings() {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => { if (v) params.set(k, v); });
    const data = await api(`/api/listings?${params.toString()}`);
    setListingsData(data);
  }

  async function openListing(id) {
    setPhoneShown("");
    const data = await api(`/api/listings/${id}`);
    setSelected(data);
    const sim = await api(`/api/listings/${id}/similar`);
    setSimilar(sim.items || []);
  }

  async function handleCreateListing(e) {
    e.preventDefault();
    await api("/api/listings", { method: "POST", body: JSON.stringify(newCar) });
    setTab("browse");
  }

  async function handleDropPrice(listing) {
    const nextPrice = Math.max(500, listing.price - 500);
    await api(`/api/listings/${listing._id}`, {
      method: "PATCH",
      body: JSON.stringify({ price: nextPrice })
    });
    openListing(listing._id);
  }

  async function downloadArchive() {
    const data = await api("/api/users/me/archive");
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `archyvas-${currentUser?.email || "user"}.json`;
    a.click();
  }

  return (
    <div>
      <header>
        <h1>Autoportalas</h1>
        <nav>
          <button className={tab === "browse" ? "" : "secondary"} onClick={() => { setSelected(null); setTab("browse"); }}>Skelbimai</button>
          <button className={tab === "create" ? "" : "secondary"} onClick={() => setTab("create")}>+ Įdėti skelbimą</button>
          <button className={tab === "favorites" ? "" : "secondary"} onClick={() => setTab("favorites")}>Mėgstamiausi</button>
          <button className={tab === "messages" ? "" : "secondary"} onClick={() => setTab("messages")}>Žinutės</button>
          <button className={tab === "analytics" ? "" : "secondary"} onClick={() => setTab("analytics")}>Analitika</button>
          {currentUser?.role === "admin" && (
            <button className={tab === "admin" ? "" : "secondary"} onClick={() => setTab("admin")}>Admin skundai</button>
          )}
        </nav>
        <div className="row">
          <select value={currentUser?.email || ""} onChange={(e) => loginAs(e.target.value)}>
            {users.filter((u) => u.status === "active").map((u) => (
              <option key={u._id} value={u.email}>{u.firstName} {u.lastName} ({u.role})</option>
            ))}
          </select>
          <button className="secondary" onClick={downloadArchive}>Mano archyvas (FR11)</button>
        </div>
      </header>

      <main>
        {tab === "browse" && !selected && (
          <>
            <div className="card">
              <div className="filters">
                <input placeholder="Paieška (pvz. audi, hibridas)..." value={filters.q}
                  onChange={(e) => setFilters({ ...filters, q: e.target.value, page: 1 })} />
                <select value={filters.make} onChange={(e) => setFilters({ ...filters, make: e.target.value, page: 1 })}>
                  <option value="">Visos markės</option>
                  {["Audi", "BMW", "Volkswagen", "Toyota", "Tesla", "Škoda", "Opel", "Ford"].map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
                <select value={filters.fuel} onChange={(e) => setFilters({ ...filters, fuel: e.target.value, page: 1 })}>
                  <option value="">Visas kuras</option>
                  <option value="diesel">Dyzelinas</option>
                  <option value="petrol">Benzinas</option>
                  <option value="hybrid">Hibridas</option>
                  <option value="electric">Elektra</option>
                </select>
                <input type="number" placeholder="Kaina iki €" value={filters.priceMax}
                  onChange={(e) => setFilters({ ...filters, priceMax: e.target.value, page: 1 })} />
                <input type="number" placeholder="Metai nuo" value={filters.yearMin}
                  onChange={(e) => setFilters({ ...filters, yearMin: e.target.value, page: 1 })} />
                <select value={filters.sort} onChange={(e) => setFilters({ ...filters, sort: e.target.value })}>
                  <option value="newest">Naujausi</option>
                  <option value="price_asc">Pigiausi pirma</option>
                  <option value="price_desc">Brangiausi pirma</option>
                  <option value="year_desc">Naujausi pagal metus</option>
                </select>
              </div>
              <div style={{ marginTop: 10 }}>
                <span className="badge">Rasta: {listingsData.total}</span>
                {listingsData.cache && <span className="badge cache">Šaltinis: {listingsData.cache}</span>}
                <button className="secondary" style={{ marginLeft: 8 }} onClick={async () => {
                  await api("/api/saved-searches", { method: "POST", body: JSON.stringify({ name: `Paieška: ${filters.make || filters.q || "visi"}`, filters }) });
                  alert("Paieška išsaugota (FR8)!");
                }}>Išsaugoti paiešką</button>
              </div>
            </div>

            <div className="grid">
              {listingsData.items?.map((l) => (
                <div key={l._id} className="card">
                  <h3>{l.title} ({l.year})</h3>
                  <div className="price">{l.price} €</div>
                  <p>{l.mileage} km · {l.fuel} · {l.gearbox} · {l.location?.city}</p>
                  <p style={{ fontSize: 13, color: "#4a5568" }}>Peržiūros: {l.viewsCount || 0} · Mėgstami: {l.favoritesCount || 0}</p>
                  <div className="row">
                    <button onClick={() => openListing(l._id)}>Peržiūrėti</button>
                    <button className="secondary" onClick={async () => {
                      const r = await api(`/api/favorites/${l._id}`, { method: "POST" });
                      alert(r.ok ? "Pridėta!" : r.error);
                    }}>♥ Įsiminti</button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {tab === "browse" && selected && (
          <div className="card">
            <button className="secondary" onClick={() => setSelected(null)}>← Grįžti į sąrašą</button>
            <h2>{selected.listing.title} ({selected.listing.year} m.)</h2>
            <div className="price">{selected.listing.price} €</div>
            <p>{selected.listing.description}</p>
            <p>
              <span className="badge">Rida: {selected.listing.mileage} km</span>
              <span className="badge">Kuras: {selected.listing.fuel}</span>
              <span className="badge">Miestas: {selected.listing.location?.city}</span>
              <span className="badge">Peržiūros: {selected.listing.viewsCount}</span>
            </p>

            <div className="row" style={{ margin: "12px 0" }}>
              <button onClick={async () => {
                const r = await api(`/api/listings/${selected.listing._id}/phone-click`, { method: "POST" });
                setPhoneShown(r.phone);
              }}>{phoneShown || "Rodyti telefono numerį (FR14)"}</button>

              {currentUser?._id === selected.listing.sellerId && (
                <>
                  <button className="secondary" onClick={() => handleDropPrice(selected.listing)}>Sumažinti kainą 500 € (FR17)</button>
                  <button className="secondary" onClick={async () => {
                    await api(`/api/listings/${selected.listing._id}/renew`, { method: "POST" });
                    alert("Pratęsta 30 dienų (FR13)!");
                    openListing(selected.listing._id);
                  }}>Pratęsti 30 d.</button>
                  <button className="danger" onClick={async () => {
                    await api(`/api/listings/${selected.listing._id}/sold`, { method: "POST" });
                    setSelected(null);
                    loadListings();
                  }}>Pažymėti „Parduota“</button>
                </>
              )}

              {currentUser?._id !== selected.listing.sellerId && (
                <button className="danger" onClick={async () => {
                  const r = await api(`/api/listings/${selected.listing._id}/report`, {
                    method: "POST",
                    body: JSON.stringify({ reason: "wrong_info", description: "Įtartina rida" })
                  });
                  alert(r.ok ? "Skundas užregistruotas (FR12)!" : r.error);
                }}>Pranešti apie skelbimą (FR12)</button>
              )}
            </div>

            <h4>Kainos pokyčių istorija (FR17)</h4>
            <ul>
              {selected.listing.priceHistory?.map((h, idx) => (
                <li key={idx}>{new Date(h.changedAt).toLocaleDateString()} — <strong>{h.price} €</strong></li>
              ))}
            </ul>

            {currentUser?._id !== selected.listing.sellerId && (
              <div style={{ marginTop: 12 }}>
                <h4>Parašyti pardavėjui ({selected.seller?.firstName})</h4>
                <div className="row">
                  <input style={{ flex: 1 }} placeholder="Jūsų žinutė..." value={msgText} onChange={(e) => setMsgText(e.target.value)} />
                  <button onClick={async () => {
                    if (!msgText) return;
                    await api(`/api/listings/${selected.listing._id}/messages`, {
                      method: "POST",
                      body: JSON.stringify({ text: msgText })
                    });
                    setMsgText("");
                    alert("Žinutė išsiųsta (FR6)!");
                  }}>Siųsti</button>
                </div>
              </div>
            )}

            <h4 style={{ marginTop: 20 }}>Panašūs skelbimai (FR16)</h4>
            <div className="grid">
              {similar.map((s) => (
                <div key={s._id} className="card" style={{ background: "#f8fafc" }}>
                  <strong>{s.title} ({s.year})</strong>
                  <div>{s.price} € · {s.mileage} km</div>
                  <button className="secondary" style={{ marginTop: 6 }} onClick={() => openListing(s._id)}>Atidaryti</button>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === "create" && (
          <form className="card" onSubmit={handleCreateListing}>
            <h2>Naujas automobilio skelbimas (FR2)</h2>
            <div className="filters">
              <input placeholder="Markė" value={newCar.make} onChange={(e) => setNewCar({ ...newCar, make: e.target.value })} required />
              <input placeholder="Modelis" value={newCar.model} onChange={(e) => setNewCar({ ...newCar, model: e.target.value })} required />
              <input type="number" placeholder="Metai" value={newCar.year} onChange={(e) => setNewCar({ ...newCar, year: e.target.value })} required />
              <input type="number" placeholder="Kaina €" value={newCar.price} onChange={(e) => setNewCar({ ...newCar, price: e.target.value })} required />
              <input type="number" placeholder="Rida km" value={newCar.mileage} onChange={(e) => setNewCar({ ...newCar, mileage: e.target.value })} required />
              <select value={newCar.fuel} onChange={(e) => setNewCar({ ...newCar, fuel: e.target.value })}>
                <option value="diesel">Dyzelinas</option>
                <option value="petrol">Benzinas</option>
                <option value="hybrid">Hibridas</option>
                <option value="electric">Elektra</option>
              </select>
              <input placeholder="Miestas" value={newCar.city} onChange={(e) => setNewCar({ ...newCar, city: e.target.value })} />
            </div>
            <textarea style={{ width: "100%", marginTop: 10 }} rows="3" value={newCar.description}
              onChange={(e) => setNewCar({ ...newCar, description: e.target.value })} />
            <button style={{ marginTop: 10 }} type="submit">Publikuoti skelbimą</button>
          </form>
        )}

        {tab === "favorites" && (
          <div className="card">
            <h2>Mano mėgstamiausi skelbimai (FR5)</h2>
            {favorites.map((f) => (
              <div key={f._id} className="row" style={{ justifyContent: "space-between", padding: "8px 0", borderBottom: "1px solid #eee" }}>
                <span><strong>{f.listing.title}</strong> — {f.listing.price} €</span>
                <button className="danger" onClick={async () => {
                  await api(`/api/favorites/${f.listing._id}`, { method: "DELETE" });
                  api("/api/favorites").then(setFavorites);
                }}>Pašalinti</button>
              </div>
            ))}
          </div>
        )}

        {tab === "messages" && (
          <div className="card">
            <h2>Mano pokalbiai (FR6)</h2>
            {conversations.map((c) => (
              <div key={c._id} style={{ padding: "10px 0", borderBottom: "1px solid #eee" }}>
                <strong>{c.listing?.title}</strong>
                <div>Paskutinė žinutė: {c.lastMessageText}</div>
              </div>
            ))}
          </div>
        )}

        {tab === "analytics" && analytics && (
          <div className="card">
            <h2>Sistemos analitika (FR10) <span className="badge cache">Šaltinis: {analytics.cache}</span></h2>
            <h3>Populiariausios markės (peržiūros / tel. paspaudimai)</h3>
            <table>
              <thead><tr><th>Markė</th><th>Peržiūros</th><th>Tel. paspaudimai</th></tr></thead>
              <tbody>
                {analytics.topMakes?.map((r) => (
                  <tr key={r._id}><td>{r._id}</td><td>{r.views}</td><td>{r.phoneClicks}</td></tr>
                ))}
              </tbody>
            </table>

            <h3 style={{ marginTop: 20 }}>Vidutinė kaina pagal markę</h3>
            <table>
              <thead><tr><th>Markė</th><th>Aktyvių skelbimų</th><th>Vidutinė kaina</th></tr></thead>
              <tbody>
                {analytics.avgPriceByMake?.map((r) => (
                  <tr key={r._id}><td>{r._id}</td><td>{r.listings}</td><td>{r.avgPrice} €</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {tab === "admin" && (
          <div className="card">
            <h2>Skundų administravimas (FR12)</h2>
            {reports.map((r) => (
              <div key={r._id} style={{ padding: "10px 0", borderBottom: "1px solid #eee" }}>
                <div><strong>{r.listing?.title || "Skelbimas"}</strong> · Priežastis: {r.reason} · Statusas: {r.status}</div>
                <p>{r.description}</p>
                {r.status === "open" && (
                  <div className="row">
                    <button className="danger" onClick={async () => {
                      await api(`/api/admin/reports/${r._id}/resolve`, {
                        method: "POST",
                        body: JSON.stringify({ decision: "listing_hidden", adminNote: "Patvirtinta" })
                      });
                      api("/api/admin/reports").then(setReports);
                    }}>Slėpti skelbimą</button>
                    <button className="secondary" onClick={async () => {
                      await api(`/api/admin/reports/${r._id}/resolve`, {
                        method: "POST",
                        body: JSON.stringify({ decision: "no_action", adminNote: "Atmesta" })
                      });
                      api("/api/admin/reports").then(setReports);
                    }}>Atmesti skundą</button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
