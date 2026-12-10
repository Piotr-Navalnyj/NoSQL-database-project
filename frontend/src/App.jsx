import React, { useEffect, useState } from "react";

const MODELS_BY_MAKE = {
  Audi: ["A3", "A4", "A6", "Q5", "Q7"],
  BMW: ["320d", "430i", "520d", "X5"],
  Volkswagen: ["Golf", "Passat", "Tiguan", "Polo"],
  Toyota: ["Corolla", "RAV4", "Camry", "Yaris"],
  Tesla: ["Model 3", "Model Y", "Model S"],
  Škoda: ["Octavia", "Superb", "Kodiaq"],
  Opel: ["Astra", "Insignia", "Mokka"],
  Ford: ["Focus", "Mondeo", "Kuga"],
  Kia: ["Ceed", "Sportage", "Niro"]
};

const ALL_MODELS = [...new Set(Object.values(MODELS_BY_MAKE).flat())];

const FUEL_LABELS = {
  diesel: "Dyzelinas",
  petrol: "Benzinas",
  hybrid: "Hibridas",
  electric: "Elektra",
  lpg: "LPG / Dujos"
};

const BODY_LABELS = {
  sedan: "Sedanas",
  hatchback: "Hečbekas",
  wagon: "Universalas",
  suv: "Visureigis",
  coupe: "Kupė",
  convertible: "Kabrioletas",
  minivan: "Mikroautobusas",
  pickup: "Pikapas"
};

export default function App() {
  const [tab, setTab] = useState("browse");
  const [currentUser, setCurrentUser] = useState(null);
  const [token, setToken] = useState(() => localStorage.getItem("sessionToken") || "");
  const [authReady, setAuthReady] = useState(() => !localStorage.getItem("sessionToken"));
  const [authMode, setAuthMode] = useState("login");
  const [showAuth, setShowAuth] = useState(false);
  const [authError, setAuthError] = useState("");
  const [authForm, setAuthForm] = useState({
    firstName: "", lastName: "", email: "", password: "", phone: "", city: ""
  });
  const [actionError, setActionError] = useState("");

  // Paieška ir rikiavimas
  const [filters, setFilters] = useState({
    q: "",
    make: "",
    model: "",
    yearMin: "",
    yearMax: "",
    priceMin: "",
    priceMax: "",
    fuel: "",
    bodyType: "",
    sort: "newest",
    page: 1
  });
  const [listingsData, setListingsData] = useState({ items: [], total: 0, pages: 1, cache: "" });

  // Detalus skelbimas
  const [selected, setSelected] = useState(null);
  const [similar, setSimilar] = useState([]);
  const [detailError, setDetailError] = useState("");
  const [loadingListing, setLoadingListing] = useState(false);
  const [phoneShown, setPhoneShown] = useState("");
  const [msgText, setMsgText] = useState("");
  const [editingListingId, setEditingListingId] = useState("");
  const [editCar, setEditCar] = useState(null);
  const [myListings, setMyListings] = useState([]);

  // Naujas skelbimas
  const [newCar, setNewCar] = useState({
    make: "",
    model: "",
    year: "",
    price: "",
    mileage: "",
    fuel: "diesel",
    gearbox: "automatic",
    bodyType: "wagon",
    city: "",
    description: ""
  });

  // Analitika, mėgstamiausi, pokalbiai, admin
  const [analytics, setAnalytics] = useState(null);
  const [favorites, setFavorites] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [reports, setReports] = useState([]);

  const isAdmin = Array.isArray(currentUser?.capabilities) && currentUser.capabilities.includes("admin");

  const api = async (url, options = {}) => {
    const res = await fetch(url, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { "x-session-token": token } : {}),
        ...(options.headers || {})
      }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok && !data.error) {
      return { ...data, error: `HTTP klaida (${res.status})` };
    }
    return data;
  };

  useEffect(() => {
    if (!token) return;
    api("/api/auth/me").then((user) => {
      if (user._id) {
        setCurrentUser(user);
      } else {
        localStorage.removeItem("sessionToken");
        setToken("");
      }
      setAuthReady(true);
    }).catch(() => {
      localStorage.removeItem("sessionToken");
      setToken("");
      setAuthReady(true);
    });
  }, []);

  useEffect(() => {
    if (token) localStorage.setItem("sessionToken", token);
    else localStorage.removeItem("sessionToken");
  }, [token]);

  useEffect(() => {
    if (!showAuth) return undefined;
    function closeOnEscape(event) {
      if (event.key === "Escape") setShowAuth(false);
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [showAuth]);

  useEffect(() => {
    if (tab === "browse") loadListings();
    if (tab === "analytics") api("/api/analytics/overview").then(setAnalytics);
    if (tab === "favorites" && token) api("/api/favorites").then(setFavorites);
    if (tab === "messages" && token) api("/api/conversations").then(setConversations);
    if (tab === "admin" && token) api("/api/admin/reports").then(setReports);
    if (tab === "myListings" && token) api("/api/users/me/listings").then(setMyListings);
  }, [tab, filters, token]);

  async function handleAuthSubmit(e) {
    e.preventDefault();
    setAuthError("");
    try {
      const data = await api(`/api/auth/${authMode === "login" ? "login" : "register"}`, {
        method: "POST",
        body: JSON.stringify(authForm)
      });
      if (data.token) {
        localStorage.setItem("sessionToken", data.token);
        setToken(data.token);
        setCurrentUser(data.user);
        setAuthReady(true);
        setShowAuth(false);
        setAuthForm({ ...authForm, password: "" });
      } else {
        setAuthError(data.error || "Nepavyko prisijungti");
      }
    } catch (error) {
      setAuthError(error.message || "Nepavyko prisijungti prie serverio");
    }
  }

  async function handleLogout() {
    try {
      await api("/api/auth/logout", { method: "POST" });
    } catch (error) {
      setActionError(error.message || "Atsijungimo užklausa nepavyko");
    } finally {
      localStorage.removeItem("sessionToken");
      setToken("");
      setCurrentUser(null);
      setTab("browse");
      setSelected(null);
      setEditingListingId("");
      setEditCar(null);
      setAuthForm({ ...authForm, password: "" });
      setShowAuth(false);
    }
  }

  async function loadListings() {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => {
      if (v !== "" && v !== undefined && v !== null) params.set(k, v);
    });
    const data = await api(`/api/listings?${params.toString()}`);
    setListingsData(data);
  }

  async function openListing(id) {
    setPhoneShown("");
    setSelected(null);
    setSimilar([]);
    setDetailError("");
    setLoadingListing(true);
    try {
      const data = await api(`/api/listings/${id}`);
      if (!data.listing) {
        setDetailError(data.error || "Nepavyko įkelti skelbimo.");
        return;
      }
      setSelected(data);
      try {
        const sim = await api(`/api/listings/${id}/similar`);
        if (sim.error) throw new Error(sim.error);
        setSimilar(Array.isArray(sim.items) ? sim.items : []);
      } catch (error) {
        setDetailError(`Skelbimas įkeltas, bet panašių skelbimų gauti nepavyko: ${error.message}`);
      }
    } catch (error) {
      setSelected(null);
      setDetailError(error.message || "Nepavyko įkelti skelbimo.");
    } finally {
      setLoadingListing(false);
    }
  }

  async function handleCreateListing(e) {
    e.preventDefault();
    const data = await api("/api/listings", { method: "POST", body: JSON.stringify(newCar) });
    if (data.error) {
      setActionError(data.error);
      return;
    }
    setActionError("");
    setNewCar({
      make: "", model: "", year: "", price: "", mileage: "",
      fuel: "diesel", gearbox: "automatic", bodyType: "wagon", city: "", description: ""
    });
    setTab("browse");
  }

  async function handleUpdateListing(e) {
    e.preventDefault();
    const data = await api(`/api/listings/${editingListingId}`, {
      method: "PATCH",
      body: JSON.stringify(editCar)
    });
    if (data.error) {
      setActionError(data.error);
      return;
    }
    setActionError("");
    setEditingListingId("");
    setEditCar(null);
    await openListing(editingListingId);
    api("/api/users/me/listings").then(setMyListings);
  }

  function startEditing(listing) {
    setEditingListingId(listing._id);
    setEditCar({
      make: listing.make,
      model: listing.model,
      year: listing.year,
      price: listing.price,
      mileage: listing.mileage,
      fuel: listing.fuel,
      gearbox: listing.gearbox,
      bodyType: listing.bodyType,
      city: listing.location?.city || "",
      description: listing.description || ""
    });
    setActionError("");
  }

  async function handleDropPrice(listing) {
    const nextPrice = Math.max(500, listing.price - 500);
    const data = await api(`/api/listings/${listing._id}`, {
      method: "PATCH",
      body: JSON.stringify({ price: nextPrice })
    });
    if (data.error) {
      setActionError(data.error);
      return;
    }
    setActionError("");
    openListing(listing._id);
  }

  async function downloadArchive() {
    const data = await api("/api/users/me/archive");
    if (data.error) {
      setActionError(data.error);
      return;
    }
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `archyvas-${currentUser?.email || "user"}.json`;
    a.click();
  }

  function getImageUrls(listing) {
    if (!Array.isArray(listing?.images)) return [];
    return listing.images
      .map((img) => (typeof img === "string" ? img : img?.url))
      .filter((url) => typeof url === "string" && url.trim().length > 0);
  }

  function renderListingThumbnails(listing) {
    const urls = getImageUrls(listing);
    return (
      <div className="listing-media" aria-label="Skelbimo nuotraukos">
        {urls.length > 0 ? (
          urls.map((url, idx) => (
            <div key={`${url}-${idx}`} className="listing-thumb-box">
              <img
                src={url}
                alt={`${listing.title || "Automobilis"} nuotrauka ${idx + 1}`}
                className="listing-thumb-img"
                loading="lazy"
              />
            </div>
          ))
        ) : (
          <div className="listing-thumb-box listing-thumb-empty">Nėra nuotraukos</div>
        )}
      </div>
    );
  }

  function renderCarFields(car, setCar) {
    return (
      <>
        <div className="filters">
          <input placeholder="Markė" value={car.make} onChange={(e) => setCar({ ...car, make: e.target.value })} required />
          <input placeholder="Modelis" value={car.model} onChange={(e) => setCar({ ...car, model: e.target.value })} required />
          <input type="number" placeholder="Metai" value={car.year} onChange={(e) => setCar({ ...car, year: e.target.value })} required />
          <input type="number" placeholder="Kaina €" value={car.price} onChange={(e) => setCar({ ...car, price: e.target.value })} required />
          <input type="number" placeholder="Rida km" value={car.mileage} onChange={(e) => setCar({ ...car, mileage: e.target.value })} required />
          <select value={car.fuel} onChange={(e) => setCar({ ...car, fuel: e.target.value })}>
            {Object.entries(FUEL_LABELS).map(([val, label]) => (
              <option key={val} value={val}>{label}</option>
            ))}
          </select>
          <select value={car.gearbox} onChange={(e) => setCar({ ...car, gearbox: e.target.value })}>
            <option value="automatic">Automatinė</option>
            <option value="manual">Mechaninė</option>
          </select>
          <select value={car.bodyType} onChange={(e) => setCar({ ...car, bodyType: e.target.value })}>
            {Object.entries(BODY_LABELS).map(([val, label]) => (
              <option key={val} value={val}>{label}</option>
            ))}
          </select>
          <input placeholder="Miestas" value={car.city} onChange={(e) => setCar({ ...car, city: e.target.value })} />
        </div>
        <textarea
          style={{ width: "100%", marginTop: 10 }}
          rows="3"
          placeholder="Aprašymas"
          value={car.description}
          onChange={(e) => setCar({ ...car, description: e.target.value })}
        />
      </>
    );
  }

  const availableModels = filters.make && MODELS_BY_MAKE[filters.make]
    ? MODELS_BY_MAKE[filters.make]
    : ALL_MODELS;

  return (
    <div>
      <header>
        <h1>Autoportalas</h1>
        <nav>
          <button className={tab === "browse" ? "" : "secondary"} onClick={() => { setSelected(null); setDetailError(""); setTab("browse"); }}>Skelbimai</button>
          {currentUser && (
            <>
              <button className={tab === "create" ? "" : "secondary"} onClick={() => setTab("create")}>+ Įdėti skelbimą</button>
              <button className={tab === "myListings" ? "" : "secondary"} onClick={() => setTab("myListings")}>Mano skelbimai</button>
              <button className={tab === "favorites" ? "" : "secondary"} onClick={() => setTab("favorites")}>Mėgstamiausi</button>
              <button className={tab === "messages" ? "" : "secondary"} onClick={() => setTab("messages")}>Žinutės</button>
            </>
          )}
          <button className={tab === "analytics" ? "" : "secondary"} onClick={() => setTab("analytics")}>Analitika</button>
          {isAdmin && (
            <button className={tab === "admin" ? "" : "secondary"} onClick={() => setTab("admin")}>Admin skundai</button>
          )}
        </nav>
        <div className="row">
          {currentUser ? (
            <>
              <span>{currentUser.firstName} {currentUser.lastName}</span>
              <button className="secondary" onClick={downloadArchive}>Mano archyvas</button>
              <button className="secondary" onClick={handleLogout}>Atsijungti</button>
            </>
          ) : (
            <>
              <button onClick={() => { setAuthMode("login"); setShowAuth(true); }}>Prisijungti</button>
              <button className="secondary" onClick={() => { setAuthMode("register"); setShowAuth(true); }}>Registruotis</button>
            </>
          )}
        </div>
      </header>

      <main>
        {showAuth && authReady && !currentUser && (
          <div className="auth-backdrop" onMouseDown={(event) => {
            if (event.target === event.currentTarget) setShowAuth(false);
          }}>
            <form className="card auth-card auth-modal" onSubmit={handleAuthSubmit}
              role="dialog" aria-modal="true" aria-labelledby="auth-dialog-title">
              <button type="button" className="auth-close secondary" aria-label="Uždaryti"
                onClick={() => setShowAuth(false)}>×</button>
              <h2 id="auth-dialog-title">{authMode === "login" ? "Prisijungti" : "Sukurti paskyrą"}</h2>
              {authMode === "register" && (
                <div className="filters">
                  <input placeholder="Vardas" autoComplete="given-name" value={authForm.firstName} onChange={(e) => setAuthForm({ ...authForm, firstName: e.target.value })} required />
                  <input placeholder="Pavardė" autoComplete="family-name" value={authForm.lastName} onChange={(e) => setAuthForm({ ...authForm, lastName: e.target.value })} required />
                  <input placeholder="Telefonas (nebūtina)" autoComplete="tel" value={authForm.phone} onChange={(e) => setAuthForm({ ...authForm, phone: e.target.value })} />
                  <input placeholder="Miestas (nebūtina)" autoComplete="address-level2" value={authForm.city} onChange={(e) => setAuthForm({ ...authForm, city: e.target.value })} />
                </div>
              )}
              <div className="filters auth-fields">
                <input type="email" placeholder="El. paštas" autoComplete="email" value={authForm.email}
                  onChange={(e) => setAuthForm({ ...authForm, email: e.target.value })} required />
                <input type="password" placeholder="Slaptažodis" autoComplete={authMode === "login" ? "current-password" : "new-password"}
                  minLength={authMode === "register" ? 8 : undefined} value={authForm.password}
                  onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })} required />
              </div>
              {authError && <p className="form-error" role="alert">{authError}</p>}
              <div className="row">
                <button type="submit">{authMode === "login" ? "Prisijungti" : "Registruotis"}</button>
                <button type="button" className="secondary" onClick={() => {
                  setAuthMode(authMode === "login" ? "register" : "login");
                  setAuthError("");
                }}>{authMode === "login" ? "Sukurti paskyrą" : "Jau turiu paskyrą"}</button>
                <button type="button" className="secondary" onClick={() => setShowAuth(false)}>Tęsti naršymą</button>
              </div>
            </form>
          </div>
        )}
        {detailError && <div className="card form-error" role="alert">{detailError}</div>}
        {loadingListing && <div className="card" role="status">Kraunamas skelbimas…</div>}
        {actionError && <div className="card form-error" role="alert">{actionError}</div>}

        {tab === "browse" && !selected && (
          <>
            <div className="card">
              <div className="filters">
                <input
                  placeholder="Paieška (pvz. audi, hibridas)..."
                  value={filters.q}
                  onChange={(e) => setFilters({ ...filters, q: e.target.value, page: 1 })}
                />

                <select
                  value={filters.make}
                  onChange={(e) => {
                    const nextMake = e.target.value;
                    const validModels = nextMake && MODELS_BY_MAKE[nextMake] ? MODELS_BY_MAKE[nextMake] : ALL_MODELS;
                    const nextModel = filters.model && validModels.includes(filters.model) ? filters.model : "";
                    setFilters({ ...filters, make: nextMake, model: nextModel, page: 1 });
                  }}
                >
                  <option value="">Markė (visos)</option>
                  {Object.keys(MODELS_BY_MAKE).map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>

                <select
                  value={filters.model}
                  onChange={(e) => setFilters({ ...filters, model: e.target.value, page: 1 })}
                >
                  <option value="">Modelis (visi)</option>
                  {availableModels.map((mod) => (
                    <option key={mod} value={mod}>{mod}</option>
                  ))}
                </select>

                <input
                  type="number"
                  placeholder="Metai nuo"
                  value={filters.yearMin}
                  onChange={(e) => setFilters({ ...filters, yearMin: e.target.value, page: 1 })}
                />

                <input
                  type="number"
                  placeholder="Metai iki"
                  value={filters.yearMax}
                  onChange={(e) => setFilters({ ...filters, yearMax: e.target.value, page: 1 })}
                />

                <input
                  type="number"
                  placeholder="Kaina nuo €"
                  value={filters.priceMin}
                  onChange={(e) => setFilters({ ...filters, priceMin: e.target.value, page: 1 })}
                />

                <input
                  type="number"
                  placeholder="Kaina iki €"
                  value={filters.priceMax}
                  onChange={(e) => setFilters({ ...filters, priceMax: e.target.value, page: 1 })}
                />

                <select
                  value={filters.fuel}
                  onChange={(e) => setFilters({ ...filters, fuel: e.target.value, page: 1 })}
                >
                  <option value="">Kuro tipas (visas)</option>
                  {Object.entries(FUEL_LABELS).map(([val, label]) => (
                    <option key={val} value={val}>{label}</option>
                  ))}
                </select>

                <select
                  value={filters.bodyType}
                  onChange={(e) => setFilters({ ...filters, bodyType: e.target.value, page: 1 })}
                >
                  <option value="">Kėbulo tipas (visas)</option>
                  {Object.entries(BODY_LABELS).map(([val, label]) => (
                    <option key={val} value={val}>{label}</option>
                  ))}
                </select>
              </div>

              <div className="row" style={{ marginTop: 10, justifyContent: "space-between", flexWrap: "wrap" }}>
                <div className="row">
                  <label htmlFor="sort-select"><strong>Rikiavimas:</strong></label>
                  <select
                    id="sort-select"
                    value={filters.sort}
                    onChange={(e) => setFilters({ ...filters, sort: e.target.value, page: 1 })}
                  >
                    <option value="newest">Naujausi skelbimai viršuje</option>
                    <option value="oldest">Seniausi skelbimai viršuje</option>
                    <option value="price_asc">Pigiausi viršuje</option>
                    <option value="price_desc">Brangiausi viršuje</option>
                    <option value="year_desc">Naujausi automobiliai viršuje</option>
                    <option value="year_asc">Seniausi automobiliai viršuje</option>
                  </select>

                  <button
                    type="button"
                    className="secondary"
                    onClick={() => setFilters({
                      q: "",
                      make: "",
                      model: "",
                      yearMin: "",
                      yearMax: "",
                      priceMin: "",
                      priceMax: "",
                      fuel: "",
                      bodyType: "",
                      sort: "newest",
                      page: 1
                    })}
                  >
                    Išvalyti filtrus
                  </button>
                </div>

                <div>
                  <span className="badge">Rasta: {listingsData.total}</span>
                  {listingsData.cache && <span className="badge cache">Šaltinis: {listingsData.cache}</span>}
                  {currentUser ? (
                    <button className="secondary" style={{ marginLeft: 8 }} onClick={async () => {
                      const result = await api("/api/saved-searches", {
                        method: "POST",
                        body: JSON.stringify({
                          name: `Paieška: ${filters.make || filters.model || filters.q || "visi"}`,
                          filters
                        })
                      });
                      if (result.error) setActionError(result.error);
                      else { setActionError(""); alert("Paieška išsaugota!"); }
                    }}>Išsaugoti paiešką</button>
                  ) : <span className="muted" style={{ marginLeft: 8 }}>Prisijunkite, kad išsaugotumėte paiešką.</span>}
                </div>
              </div>
            </div>

            <div className="listing-list">
              {listingsData.items?.map((l) => (
                <div key={l._id} className="card listing-item-row">
                  {renderListingThumbnails(l)}
                  <div className="listing-item-info">
                    <h3>{l.title} ({l.year})</h3>
                    <div className="price">{l.price} €</div>
                    <p>{l.mileage} km · {FUEL_LABELS[l.fuel] || l.fuel} · {l.gearbox} · {BODY_LABELS[l.bodyType] || l.bodyType} · {l.location?.city}</p>
                    <p style={{ fontSize: 13, color: "#4a5568" }}>Peržiūros: {l.viewsCount || 0} · Mėgstami: {l.favoritesCount || 0}</p>
                    <div className="row">
                      <button onClick={() => openListing(l._id)}>Peržiūrėti</button>
                      {currentUser ? (
                        <button className="secondary" onClick={async () => {
                          const r = await api(`/api/favorites/${l._id}`, { method: "POST" });
                          if (r.error) setActionError(r.error);
                          else { setActionError(""); alert(r.ok ? "Pridėta!" : (r.reason || "Pridėta!")); }
                        }}>♥ Įsiminti</button>
                      ) : (
                        <button className="secondary" onClick={() => { setAuthMode("login"); setShowAuth(true); }}>Prisijunkite norėdami įsiminti</button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {editingListingId && editCar && (
          <form className="card" onSubmit={handleUpdateListing}>
            <h2>Redaguoti skelbimą</h2>
            {renderCarFields(editCar, setEditCar)}
            <div className="row" style={{ marginTop: 10 }}>
              <button type="submit">Išsaugoti pakeitimus</button>
              <button type="button" className="secondary" onClick={() => {
                setEditingListingId("");
                setEditCar(null);
                setActionError("");
              }}>Atšaukti</button>
            </div>
          </form>
        )}

        {tab === "browse" && selected && !editingListingId && (
          <div className="card">
            <button className="secondary" onClick={() => { setSelected(null); setDetailError(""); setEditingListingId(""); }}>← Grįžti į sąrašą</button>
            <h2>{selected.listing.title} ({selected.listing.year} m.)</h2>
            <div className="price">{selected.listing.price} €</div>
            <p>{selected.listing.description}</p>
            <p>
              <span className="badge">Rida: {selected.listing.mileage} km</span>
              <span className="badge">Kuras: {FUEL_LABELS[selected.listing.fuel] || selected.listing.fuel}</span>
              <span className="badge">Kėbulas: {BODY_LABELS[selected.listing.bodyType] || selected.listing.bodyType}</span>
              <span className="badge">Miestas: {selected.listing.location?.city}</span>
              <span className="badge">Peržiūros: {selected.listing.viewsCount}</span>
            </p>

            <div className="row" style={{ margin: "12px 0" }}>
              {currentUser?._id !== selected.listing.sellerId && (
                <button onClick={async () => {
                  const r = await api(`/api/listings/${selected.listing._id}/phone-click`, { method: "POST" });
                  if (r.error) setActionError(r.error);
                  else setPhoneShown(r.phone);
                }}>{phoneShown || "Rodyti telefono numerį"}</button>
              )}

              {currentUser?._id === selected.listing.sellerId && (
                <>
                  <button className="secondary" onClick={() => startEditing(selected.listing)}>Redaguoti skelbimą</button>
                  <button className="secondary" onClick={() => handleDropPrice(selected.listing)}>Sumažinti kainą 500 €</button>
                  <button className="secondary" onClick={async () => {
                    const r = await api(`/api/listings/${selected.listing._id}/renew`, { method: "POST" });
                    if (r.error) { setActionError(r.error); return; }
                    setActionError("");
                    alert("Pratęsta 30 dienų!");
                    openListing(selected.listing._id);
                  }}>Pratęsti 30 d.</button>
                  <button className="danger" onClick={async () => {
                    const r = await api(`/api/listings/${selected.listing._id}/sold`, { method: "POST" });
                    if (r.error) { setActionError(r.error); return; }
                    setActionError("");
                    setSelected(null);
                    loadListings();
                  }}>Pažymėti „Parduota“</button>
                </>
              )}

              {currentUser && currentUser._id !== selected.listing.sellerId && (
                <button className="danger" onClick={async () => {
                  const r = await api(`/api/listings/${selected.listing._id}/report`, {
                    method: "POST",
                    body: JSON.stringify({ reason: "wrong_info", description: "Įtartina rida" })
                  });
                  if (r.error) setActionError(r.error);
                  else { setActionError(""); alert(r.ok ? "Skundas užregistruotas!" : "Skundas užregistruotas!"); }
                }}>Pranešti apie skelbimą</button>
              )}
            </div>

            <h4>Kainos pokyčių istorija</h4>
            <ul>
              {selected.listing.priceHistory?.map((h, idx) => (
                <li key={idx}>{new Date(h.changedAt).toLocaleDateString()} — <strong>{h.price} €</strong></li>
              ))}
            </ul>

            {currentUser && currentUser._id !== selected.listing.sellerId ? (
              <div style={{ marginTop: 12 }}>
                <h4>Parašyti pardavėjui ({selected.seller?.firstName})</h4>
                <div className="row">
                  <input style={{ flex: 1 }} placeholder="Jūsų žinutė..." value={msgText} onChange={(e) => setMsgText(e.target.value)} />
                  <button onClick={async () => {
                    if (!msgText) return;
                    const r = await api(`/api/listings/${selected.listing._id}/messages`, {
                      method: "POST",
                      body: JSON.stringify({ text: msgText })
                    });
                    if (r.error) { setActionError(r.error); return; }
                    setActionError("");
                    setMsgText("");
                    alert("Žinutė išsiųsta!");
                  }}>Siųsti</button>
                </div>
              </div>
            ) : !currentUser ? (
            <p className="muted">
              Norėdami parašyti pardavėjui,{" "}
              <button className="inline-button" onClick={() => { setAuthMode("login"); setShowAuth(true); }}>prisijunkite</button>.
            </p>
            ) : null}

            <h4 style={{ marginTop: 20 }}>Panašūs skelbimai</h4>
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
            <h2>Naujas automobilio skelbimas</h2>
            {renderCarFields(newCar, setNewCar)}
            <button style={{ marginTop: 10 }} type="submit">Publikuoti skelbimą</button>
          </form>
        )}

        {tab === "myListings" && (
          <div className="card">
            <h2>Mano skelbimai</h2>
            {myListings.length === 0 && <p className="muted">Jūs dar neturite skelbimų.</p>}
            {myListings.map((listing) => (
              <div key={listing._id} className="row listing-row">
                <span><strong>{listing.title}</strong> — {listing.price} € · {listing.status}</span>
                <div className="row">
                  <button className="secondary" onClick={() => {
                    setTab("browse");
                    openListing(listing._id);
                  }}>Peržiūrėti</button>
                  {listing.status !== "sold" && (
                    <button onClick={async () => {
                      await openListing(listing._id);
                      startEditing(listing);
                    }}>Redaguoti</button>
                  )}
                  {listing.status === "active" && (
                    <button className="danger" onClick={async () => {
                      const result = await api(`/api/listings/${listing._id}/sold`, { method: "POST" });
                      if (result.error) {
                        setActionError(result.error);
                        return;
                      }
                      setActionError("");
                      api("/api/users/me/listings").then(setMyListings);
                    }}>Pažymėti „Parduota“</button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === "favorites" && (
          <div className="card">
            <h2>Mano mėgstamiausi skelbimai</h2>
            {favorites.map((f) => (
              <div key={f._id} className="row" style={{ justifyContent: "space-between", padding: "8px 0", borderBottom: "1px solid #eee" }}>
                <span><strong>{f.listing.title}</strong> — {f.listing.price} €</span>
                <div className="row">
                  <button onClick={() => {
                    setTab("browse");
                    openListing(f.listing._id);
                  }}>Peržiūrėti</button>
                  <button className="danger" onClick={async () => {
                    const r = await api(`/api/favorites/${f.listing._id}`, { method: "DELETE" });
                    if (r.error) { setActionError(r.error); return; }
                    setActionError("");
                    api("/api/favorites").then(setFavorites);
                  }}>Pašalinti</button>
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === "messages" && (
          <div className="card">
            <h2>Mano pokalbiai</h2>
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
            <h2>Sistemos analitika <span className="badge cache">Šaltinis: {analytics.cache}</span></h2>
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
            <h2>Skundų administravimas</h2>
            {reports.map((r) => (
              <div key={r._id} style={{ padding: "10px 0", borderBottom: "1px solid #eee" }}>
                <div><strong>{r.listing?.title || "Skelbimas"}</strong> · Priežastis: {r.reason} · Statusas: {r.status}</div>
                <p>{r.description}</p>
                {r.status === "open" && (
                  <div className="row">
                    <button className="danger" onClick={async () => {
                      const resData = await api(`/api/admin/reports/${r._id}/resolve`, {
                        method: "POST",
                        body: JSON.stringify({ decision: "listing_hidden", adminNote: "Patvirtinta" })
                      });
                      if (resData.error) { setActionError(resData.error); return; }
                      setActionError("");
                      api("/api/admin/reports").then(setReports);
                    }}>Slėpti skelbimą</button>
                    <button className="secondary" onClick={async () => {
                      const resData = await api(`/api/admin/reports/${r._id}/resolve`, {
                        method: "POST",
                        body: JSON.stringify({ decision: "no_action", adminNote: "Atmesta" })
                      });
                      if (resData.error) { setActionError(resData.error); return; }
                      setActionError("");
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