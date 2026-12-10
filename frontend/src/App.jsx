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

const GEARBOX_LABELS = {
  automatic: "Automatinė",
  manual: "Mechaninė"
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

const DRIVETRAIN_LABELS = {
  fwd: "Priekiniai (FWD)",
  rwd: "Galiniai (RWD)",
  awd: "Visų ratų (AWD)",
  "4x4": "4x4",
  unspecified: "Nenurodyta"
};

const CONDITION_LABELS = {
  new: "Naujas",
  used: "Naudotas",
  damaged: "Daužtas / su defektais",
  for_parts: "Dalims",
  unspecified: "Nenurodyta"
};

const STATUS_LABELS = {
  active: "Aktyvus",
  sold: "Parduotas",
  hidden: "Paslėptas",
  expired: "Pasibaigęs",
  removed: "Pašalintas"
};

const SELLER_TYPE_LABELS = {
  private: "Privatus",
  company: "Įmonė",
  unknown: "Nenurodyta"
};

const EVENT_TYPE_LABELS = {
  view: "Peržiūros",
  phone_click: "Tel. paspaudimai",
  favorite_add: "Įsiminimai",
  message_sent: "Žinutės",
  search_filter: "Paieškos filtrai"
};

const SORT_PRESETS = [
  { id: "newest", label: "Naujausi skelbimai" },
  { id: "oldest", label: "Seniausi skelbimai" },
  { id: "price_asc", label: "Pigiausi viršuje" },
  { id: "price_desc", label: "Brangiausi viršuje" },
  { id: "year_desc", label: "Naujausi automobiliai" },
  { id: "year_asc", label: "Seniausi automobiliai" }
];

const INITIAL_FILTERS = {
  q: "",
  make: "",
  model: "",
  yearMin: "",
  yearMax: "",
  priceMin: "",
  priceMax: "",
  mileageMin: "",
  mileageMax: "",
  fuel: "",
  bodyType: "",
  sort: "newest",
  page: 1
};

function getPageNumbers(currentPage, totalPages) {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages = new Set([1, totalPages, currentPage - 1, currentPage, currentPage + 1]);
  const sorted = [...pages].filter((p) => p >= 1 && p <= totalPages).sort((a, b) => a - b);
  const result = [];
  for (let i = 0; i < sorted.length; i++) {
    if (i > 0 && sorted[i] - sorted[i - 1] > 1) {
      result.push(`ellipsis-${i}`);
    }
    result.push(sorted[i]);
  }
  return result;
}

function formatDate(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString("lt-LT");
}

function hasValue(val) {
  return val !== undefined && val !== null && val !== "";
}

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

  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [listingsData, setListingsData] = useState({ items: [], total: 0, page: 1, pages: 1, cache: "" });

  const [selected, setSelected] = useState(null);
  const [similar, setSimilar] = useState([]);
  const [detailError, setDetailError] = useState("");
  const [loadingListing, setLoadingListing] = useState(false);
  const [phoneShown, setPhoneShown] = useState("");
  const [msgText, setMsgText] = useState("");
  const [editingListingId, setEditingListingId] = useState("");
  const [editCar, setEditCar] = useState(null);
  const [myListings, setMyListings] = useState([]);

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

  const [analyticsParams, setAnalyticsParams] = useState({ unit: "day", days: 30 });
  const [analytics, setAnalytics] = useState(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsError, setAnalyticsError] = useState("");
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

  async function loadAnalytics(params = analyticsParams) {
    setAnalyticsLoading(true);
    setAnalyticsError("");
    try {
      const qs = new URLSearchParams({
        unit: params.unit,
        days: String(params.days)
      }).toString();
      const data = await api(`/api/analytics/overview?${qs}`);
      if (data.error) {
        setAnalyticsError(data.error);
      }
      setAnalytics(data);
    } catch (error) {
      setAnalyticsError(error.message || "Nepavyko įkelti analitikos duomenų.");
    } finally {
      setAnalyticsLoading(false);
    }
  }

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
    if (tab === "analytics") loadAnalytics(analyticsParams);
    if (tab === "favorites" && token) api("/api/favorites").then(setFavorites);
    if (tab === "messages" && token) api("/api/conversations").then(setConversations);
    if (tab === "admin" && token) api("/api/admin/reports").then(setReports);
    if (tab === "myListings" && token) api("/api/users/me/listings").then(setMyListings);
  }, [tab, filters, token, analyticsParams.unit, analyticsParams.days]);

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

  function goToPage(nextPage) {
    const totalPages = Math.max(1, Number(listingsData.pages) || 1);
    const clamped = Math.min(totalPages, Math.max(1, nextPage));
    setFilters((prev) => ({ ...prev, page: clamped }));
    window.scrollTo({ top: 0, behavior: "smooth" });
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

  function getImageItems(listing) {
    if (!Array.isArray(listing?.images)) return [];
    return listing.images
      .map((img, idx) => {
        if (typeof img === "string") {
          return { url: img.trim(), isMain: idx === 0, order: idx };
        }
        return {
          url: typeof img?.url === "string" ? img.url.trim() : "",
          isMain: Boolean(img?.isMain),
          order: typeof img?.order === "number" ? img.order : idx
        };
      })
      .filter((item) => item.url.length > 0)
      .sort((a, b) => a.order - b.order);
  }

  function renderListingThumbnails(listing) {
    const items = getImageItems(listing);
    const isSingle = items.length === 1;
    return (
      <div
        className={`listing-media ${isSingle ? "listing-media--single" : "listing-media--multi"}`}
        aria-label="Skelbimo nuotraukos"
      >
        {items.length > 0 ? (
          items.map((item, idx) => (
            <div
              key={`${item.url}-${idx}`}
              className={`listing-thumb-box ${isSingle ? "listing-thumb-box--full" : ""}`}
            >
              <img
                src={item.url}
                alt={`${listing.title || "Automobilis"} nuotrauka ${idx + 1}`}
                className="listing-thumb-img"
                loading="lazy"
              />
            </div>
          ))
        ) : (
          <div className="listing-thumb-box listing-thumb-box--full listing-thumb-empty">
            Nėra nuotraukos
          </div>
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
            {Object.entries(GEARBOX_LABELS).map(([val, label]) => (
              <option key={val} value={val}>{label}</option>
            ))}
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

  function renderListingSpecs(listing) {
    const rows = [
      ["Markė", listing.make],
      ["Modelis", listing.model],
      ["Pagaminimo metai", hasValue(listing.year) ? `${listing.year} m.` : ""],
      ["Rida", hasValue(listing.mileage) ? `${Number(listing.mileage).toLocaleString("lt-LT")} km` : ""],
      ["Kuro tipas", FUEL_LABELS[listing.fuel] || listing.fuel],
      ["Pavarų dėžė", GEARBOX_LABELS[listing.gearbox] || listing.gearbox],
      ["Kėbulo tipas", BODY_LABELS[listing.bodyType] || listing.bodyType],
      ["Varantieji ratai", DRIVETRAIN_LABELS[listing.drivetrain] || listing.drivetrain],
      ["Galia", hasValue(listing.powerKw) ? `${listing.powerKw} kW` : ""],
      ["Variklio tūris", hasValue(listing.engineVolumeL) ? `${listing.engineVolumeL} l` : ""],
      ["Būklė", CONDITION_LABELS[listing.condition] || listing.condition],
      ["Spalva", listing.color],
      ["VIN numeris", listing.vin],
      ["Pirmoji registracija", listing.firstRegCountry],
      ["Techninė apžiūra iki", listing.motUntil ? formatDate(listing.motUntil) : ""],
      ["Miestas", listing.location?.city],
      ["Skelbimo būsena", STATUS_LABELS[listing.status] || listing.status],
      ["Pratęsta kartų", hasValue(listing.renewedCount) ? `${listing.renewedCount}` : ""],
      ["Peržiūros", hasValue(listing.viewsCount) ? `${listing.viewsCount}` : ""],
      ["Įsiminimai", hasValue(listing.favoritesCount) ? `${listing.favoritesCount}` : ""],
      ["Įdėta", formatDate(listing.createdAt)],
      ["Atnaujinta", formatDate(listing.updatedAt)],
      ["Galioja iki", formatDate(listing.expiresAt)],
      ["Parduota", formatDate(listing.soldAt)]
    ].filter(([, val]) => hasValue(val));

    return (
      <table>
        <tbody>
          {rows.map(([label, val]) => (
            <tr key={label}>
              <th style={{ width: "42%" }}>{label}</th>
              <td>{val}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }

  function renderAnalytics() {
    const d = analytics || {};
    const rate = d.viewToFavoriteRate || {};
    const topMakesList = d.topMakes || [];
    const avgPriceList = d.avgPriceByMake || [];
    const viewsSeries = d.viewsPerPeriod || [];
    const listingsSeries = d.listingsPerPeriod || [];
    const filterActivity = d.searchFilterActivity || [];
    const priceStats = d.priceStatsByMakeModel || [];
    const priceDrops = d.recentPriceDrops || [];
    const segments = d.marketAndSellerSegments || {};
    const bySellerType = segments.bySellerType || d.bySellerType || [];
    const byMarketSegment = segments.byMarketSegment || d.byMarketSegment || [];
    const userActivity = d.userActivityPerPeriod || {};
    const registrations = userActivity.registrations || [];
    const logins = userActivity.logins || [];
    const actions = userActivity.actions || [];

    return (
      <div className="card">
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <h2 style={{ margin: 0 }}>
            Sistemos analitika
            {hasValue(d.cache) && <span className="badge cache" style={{ marginLeft: 8 }}>Šaltinis: {d.cache}</span>}
          </h2>

          <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
            <label className="muted" style={{ fontSize: 13 }}>
              Laikotarpio vienetas:{" "}
              <select
                value={analyticsParams.unit}
                onChange={(e) => setAnalyticsParams((prev) => ({ ...prev, unit: e.target.value }))}
              >
                <option value="day">Diena</option>
                <option value="week">Savaitė</option>
                <option value="month">Mėnuo</option>
              </select>
            </label>

            <label className="muted" style={{ fontSize: 13 }}>
              Intervalas:{" "}
              <select
                value={analyticsParams.days}
                onChange={(e) => setAnalyticsParams((prev) => ({ ...prev, days: Number(e.target.value) }))}
              >
                <option value={7}>Paskutinės 7 d.</option>
                <option value={14}>Paskutinės 14 d.</option>
                <option value={30}>Paskutinės 30 d.</option>
                <option value={90}>Paskutinės 90 d.</option>
              </select>
            </label>

            <button type="button" className="secondary" onClick={() => loadAnalytics(analyticsParams)}>
              Atnaujinti
            </button>
          </div>
        </div>

        {analyticsLoading && <p className="muted" style={{ marginTop: 12 }}>Kraunami analitikos duomenys…</p>}
        {analyticsError && <p className="form-error" role="alert">{analyticsError}</p>}

        <div style={{ marginTop: 16 }}>
          <h3>Peržiūrų konversija į mėgstamiausius ({analyticsParams.days} d.)</h3>
          <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
            <span className="badge">Peržiūros: {rate.views ?? 0}</span>
            <span className="badge">Įdėta į mėgstamiausius: {rate.favoritesAdded ?? 0}</span>
            <span className="badge">Konversija: {rate.favoriteRatePct ?? 0} %</span>
          </div>
        </div>

        <h3 style={{ marginTop: 20 }}>Populiariausios markės (peržiūros / tel. paspaudimai)</h3>
        <table>
          <thead>
            <tr><th>Markė</th><th>Peržiūros</th><th>Tel. paspaudimai</th></tr>
          </thead>
          <tbody>
            {topMakesList.length > 0 ? topMakesList.map((r, idx) => (
              <tr key={`${r._id || r.make || idx}`}>
                <td>{r._id || r.make || "Nenurodyta"}</td>
                <td>{r.views ?? 0}</td>
                <td>{r.phoneClicks ?? 0}</td>
              </tr>
            )) : (
              <tr><td colSpan="3" className="muted">Duomenų nėra</td></tr>
            )}
          </tbody>
        </table>

        <h3 style={{ marginTop: 20 }}>Kainų suvestinė pagal markę (aktyvūs skelbimai)</h3>
        <table>
          <thead>
            <tr><th>Markė</th><th>Aktyvių skelbimų</th><th>Vidutinė kaina</th><th>Min. kaina</th><th>Maks. kaina</th></tr>
          </thead>
          <tbody>
            {avgPriceList.length > 0 ? avgPriceList.map((r, idx) => (
              <tr key={`${r._id || r.make || idx}`}>
                <td>{r._id || r.make || "Nenurodyta"}</td>
                <td>{r.listings ?? r.listingsCount ?? 0}</td>
                <td>{hasValue(r.avgPrice) ? `${r.avgPrice} €` : ""}</td>
                <td>{hasValue(r.minPrice) ? `${r.minPrice} €` : ""}</td>
                <td>{hasValue(r.maxPrice) ? `${r.maxPrice} €` : ""}</td>
              </tr>
            )) : (
              <tr><td colSpan="5" className="muted">Duomenų nėra</td></tr>
            )}
          </tbody>
        </table>

        <h3 style={{ marginTop: 20 }}>Dinamika pagal laikotarpį ({analyticsParams.unit})</h3>
        <div className="grid">
          <div>
            <h4>Peržiūros</h4>
            <table>
              <thead>
                <tr><th>Laikotarpis</th><th>Peržiūros</th></tr>
              </thead>
              <tbody>
                {viewsSeries.length > 0 ? viewsSeries.map((r, idx) => (
                  <tr key={`${r._id || r.period || idx}`}>
                    <td>{r._id || r.period}</td>
                    <td>{r.views ?? 0}</td>
                  </tr>
                )) : (
                  <tr><td colSpan="2" className="muted">Duomenų nėra</td></tr>
                )}
              </tbody>
            </table>
          </div>

          <div>
            <h4>Nauji skelbimai</h4>
            <table>
              <thead>
                <tr><th>Laikotarpis</th><th>Skelbimai</th></tr>
              </thead>
              <tbody>
                {listingsSeries.length > 0 ? listingsSeries.map((r, idx) => (
                  <tr key={`${r._id || r.period || idx}`}>
                    <td>{r._id || r.period}</td>
                    <td>{r.listings ?? 0}</td>
                  </tr>
                )) : (
                  <tr><td colSpan="2" className="muted">Duomenų nėra</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <h3 style={{ marginTop: 20 }}>Kainų dinamika pagal markę ir modelį</h3>
        <table>
          <thead>
            <tr>
              <th>Markė</th>
              <th>Modelis</th>
              <th>Skelbimų</th>
              <th>Vid. kaina</th>
              <th>Min. / Maks.</th>
              <th>Atpiginta</th>
              <th>Vid. nuolaida</th>
            </tr>
          </thead>
          <tbody>
            {priceStats.length > 0 ? priceStats.map((r, idx) => (
              <tr key={`${r.make}-${r.model}-${idx}`}>
                <td>{r.make}</td>
                <td>{r.model}</td>
                <td>{r.listingsCount ?? 0}</td>
                <td>{hasValue(r.avgPrice) ? `${r.avgPrice} €` : ""}</td>
                <td>{hasValue(r.minPrice) || hasValue(r.maxPrice) ? `${r.minPrice ?? ""} € / ${r.maxPrice ?? ""} €` : ""}</td>
                <td>{r.priceDroppedCount ?? 0}</td>
                <td>{hasValue(r.avgDiscountEur) ? `${r.avgDiscountEur} €` : ""}</td>
              </tr>
            )) : (
              <tr><td colSpan="7" className="muted">Duomenų nėra</td></tr>
            )}
          </tbody>
        </table>

        <h3 style={{ marginTop: 20 }}>Naujausi kainų sumažėjimai</h3>
        <table>
          <thead>
            <tr><th>Skelbimas</th><th>Ankstesnė kaina</th><th>Dabartinė kaina</th><th>Pokytis</th><th>Data</th></tr>
          </thead>
          <tbody>
            {priceDrops.length > 0 ? priceDrops.map((r, idx) => (
              <tr key={`${r._id || idx}`}>
                <td>{r.title || "Skelbimas"}</td>
                <td>{hasValue(r.previousPrice) ? `${r.previousPrice} €` : ""}</td>
                <td>{hasValue(r.price) ? `${r.price} €` : ""}</td>
                <td>{hasValue(r.change) ? `${r.change} €` : ""}</td>
                <td>{formatDate(r.changedAt)}</td>
              </tr>
            )) : (
              <tr><td colSpan="5" className="muted">Kainų sumažėjimų nėra</td></tr>
            )}
          </tbody>
        </table>

        <h3 style={{ marginTop: 20 }}>Paieškos filtrų aktyvumas ({analyticsParams.days} d.)</h3>
        <table>
          <thead>
            <tr><th>Filtras</th><th>Reikšmė</th><th>Naudojimai</th><th>Vid. rezultatų</th><th>0 rezultatų</th></tr>
          </thead>
          <tbody>
            {filterActivity.length > 0 ? filterActivity.map((r, idx) => (
              <tr key={`${r.filterKey}-${r.filterValue}-${idx}`}>
                <td>{r.filterKey}</td>
                <td>{r.filterValue}</td>
                <td>{r.uses ?? 0}</td>
                <td>{r.avgResults ?? 0}</td>
                <td>{r.zeroResultSearches ?? 0}</td>
              </tr>
            )) : (
              <tr><td colSpan="5" className="muted">Duomenų nėra</td></tr>
            )}
          </tbody>
        </table>

        <h3 style={{ marginTop: 20 }}>Pardavėjų ir rinkos segmentai</h3>
        <h4>Pagal pardavėjo tipą</h4>
        <table>
          <thead>
            <tr>
              <th>Pardavėjo tipas</th>
              <th>Viso skelbimų</th>
              <th>Aktyvūs</th>
              <th>Parduoti</th>
              <th>Vid. kaina</th>
              <th>Vid. įvertinimas</th>
            </tr>
          </thead>
          <tbody>
            {bySellerType.length > 0 ? bySellerType.map((r, idx) => (
              <tr key={`${r.sellerType || idx}`}>
                <td>{SELLER_TYPE_LABELS[r.sellerType] || r.sellerType}</td>
                <td>{r.listingsCount ?? 0}</td>
                <td>{r.activeListings ?? 0}</td>
                <td>{r.soldListings ?? 0}</td>
                <td>{hasValue(r.avgPrice) ? `${r.avgPrice} €` : ""}</td>
                <td>{hasValue(r.avgSellerRating) ? `${r.avgSellerRating} / 5` : ""}</td>
              </tr>
            )) : (
              <tr><td colSpan="6" className="muted">Duomenų nėra</td></tr>
            )}
          </tbody>
        </table>

        <h4 style={{ marginTop: 14 }}>Pagal rinkos segmentą (aktyvūs skelbimai)</h4>
        <table>
          <thead>
            <tr>
              <th>Kėbulas</th>
              <th>Kuras</th>
              <th>Varantieji</th>
              <th>Būklė</th>
              <th>Kiekis</th>
              <th>Vid. kaina</th>
              <th>Vid. rida</th>
            </tr>
          </thead>
          <tbody>
            {byMarketSegment.length > 0 ? byMarketSegment.map((r, idx) => (
              <tr key={`${r.bodyType}-${r.fuel}-${r.drivetrain}-${r.condition}-${idx}`}>
                <td>{BODY_LABELS[r.bodyType] || r.bodyType}</td>
                <td>{FUEL_LABELS[r.fuel] || r.fuel}</td>
                <td>{DRIVETRAIN_LABELS[r.drivetrain] || r.drivetrain}</td>
                <td>{CONDITION_LABELS[r.condition] || r.condition}</td>
                <td>{r.count ?? 0}</td>
                <td>{hasValue(r.avgPrice) ? `${r.avgPrice} €` : ""}</td>
                <td>{hasValue(r.avgMileage) ? `${r.avgMileage} km` : ""}</td>
              </tr>
            )) : (
              <tr><td colSpan="7" className="muted">Duomenų nėra</td></tr>
            )}
          </tbody>
        </table>

        <h3 style={{ marginTop: 20 }}>Naudotojų aktyvumas ({analyticsParams.unit}, {analyticsParams.days} d.)</h3>
        <div className="grid">
          <div>
            <h4>Naujos registracijos</h4>
            <table>
              <thead>
                <tr><th>Laikotarpis</th><th>Nauji naudotojai</th></tr>
              </thead>
              <tbody>
                {registrations.length > 0 ? registrations.map((r, idx) => (
                  <tr key={`${r._id || r.period || idx}`}>
                    <td>{r._id || r.period}</td>
                    <td>{r.newUsers ?? 0}</td>
                  </tr>
                )) : (
                  <tr><td colSpan="2" className="muted">Duomenų nėra</td></tr>
                )}
              </tbody>
            </table>
          </div>

          <div>
            <h4>Aktyvūs prisijungimai</h4>
            <table>
              <thead>
                <tr><th>Laikotarpis</th><th>Prisijungimai</th></tr>
              </thead>
              <tbody>
                {logins.length > 0 ? logins.map((r, idx) => (
                  <tr key={`${r._id || r.period || idx}`}>
                    <td>{r._id || r.period}</td>
                    <td>{r.activeLogins ?? 0}</td>
                  </tr>
                )) : (
                  <tr><td colSpan="2" className="muted">Duomenų nėra</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <h4 style={{ marginTop: 14 }}>Įvykiai pagal laikotarpį</h4>
        <table>
          <thead>
            <tr><th>Laikotarpis</th><th>Viso įvykių</th><th>Detaliau pagal tipą</th></tr>
          </thead>
          <tbody>
            {actions.length > 0 ? actions.map((r, idx) => {
              const entries = Object.entries(r.eventsByType || {});
              const summary = entries
                .map(([k, v]) => `${EVENT_TYPE_LABELS[k] || k}: ${v}`)
                .join(" · ");
              return (
                <tr key={`${r.period || r._id || idx}`}>
                  <td>{r.period || r._id}</td>
                  <td>{r.totalEvents ?? 0}</td>
                  <td>{summary || "—"}</td>
                </tr>
              );
            }) : (
              <tr><td colSpan="3" className="muted">Duomenų nėra</td></tr>
            )}
          </tbody>
        </table>
      </div>
    );
  }

  const availableModels = filters.make && MODELS_BY_MAKE[filters.make]
    ? MODELS_BY_MAKE[filters.make]
    : ALL_MODELS;

  const currentPage = Number(listingsData.page) || Number(filters.page) || 1;
  const totalPages = Math.max(1, Number(listingsData.pages) || 1);
  const pageNumbers = getPageNumbers(currentPage, totalPages);
  const selectedListing = selected?.listing;
  const selectedSeller = selected?.seller;
  const selectedImages = selectedListing ? getImageItems(selectedListing) : [];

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
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
                  gap: 10
                }}
              >
                <input
                  style={{ minWidth: 0 }}
                  placeholder="Paieška (pvz. audi, hibridas)..."
                  value={filters.q}
                  onChange={(e) => setFilters({ ...filters, q: e.target.value, page: 1 })}
                />

                <select
                  style={{ minWidth: 0 }}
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
                  style={{ minWidth: 0 }}
                  value={filters.model}
                  onChange={(e) => setFilters({ ...filters, model: e.target.value, page: 1 })}
                >
                  <option value="">Modelis (visi)</option>
                  {availableModels.map((mod) => (
                    <option key={mod} value={mod}>{mod}</option>
                  ))}
                </select>

                <select
                  style={{ minWidth: 0 }}
                  value={filters.bodyType}
                  onChange={(e) => setFilters({ ...filters, bodyType: e.target.value, page: 1 })}
                >
                  <option value="">Kėbulo tipas (visas)</option>
                  {Object.entries(BODY_LABELS).map(([val, label]) => (
                    <option key={val} value={val}>{label}</option>
                  ))}
                </select>

                <select
                  style={{ minWidth: 0 }}
                  value={filters.fuel}
                  onChange={(e) => setFilters({ ...filters, fuel: e.target.value, page: 1 })}
                >
                  <option value="">Kuro tipas (visas)</option>
                  {Object.entries(FUEL_LABELS).map(([val, label]) => (
                    <option key={val} value={val}>{label}</option>
                  ))}
                </select>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
                  gap: 12,
                  marginTop: 10
                }}
              >
                <div className="row" style={{ gap: 6, alignItems: "center", flexWrap: "nowrap", minWidth: 0 }}>
                  <span style={{ fontWeight: 600, fontSize: 13, whiteSpace: "nowrap" }}>Kaina:</span>
                  <input
                    type="number"
                    placeholder="Nuo"
                    aria-label="Kaina nuo"
                    value={filters.priceMin}
                    onChange={(e) => setFilters({ ...filters, priceMin: e.target.value, page: 1 })}
                    style={{ minWidth: 0, flex: "1 1 0", width: "auto" }}
                  />
                  <input
                    type="number"
                    placeholder="Iki"
                    aria-label="Kaina iki"
                    value={filters.priceMax}
                    onChange={(e) => setFilters({ ...filters, priceMax: e.target.value, page: 1 })}
                    style={{ minWidth: 0, flex: "1 1 0", width: "auto" }}
                  />
                </div>

                <div className="row" style={{ gap: 6, alignItems: "center", flexWrap: "nowrap", minWidth: 0 }}>
                  <span style={{ fontWeight: 600, fontSize: 13, whiteSpace: "nowrap" }}>Metai:</span>
                  <input
                    type="number"
                    placeholder="Nuo"
                    aria-label="Metai nuo"
                    value={filters.yearMin}
                    onChange={(e) => setFilters({ ...filters, yearMin: e.target.value, page: 1 })}
                    style={{ minWidth: 0, flex: "1 1 0", width: "auto" }}
                  />
                  <input
                    type="number"
                    placeholder="Iki"
                    aria-label="Metai iki"
                    value={filters.yearMax}
                    onChange={(e) => setFilters({ ...filters, yearMax: e.target.value, page: 1 })}
                    style={{ minWidth: 0, flex: "1 1 0", width: "auto" }}
                  />
                </div>

                <div className="row" style={{ gap: 6, alignItems: "center", flexWrap: "nowrap", minWidth: 0 }}>
                  <span style={{ fontWeight: 600, fontSize: 13, whiteSpace: "nowrap" }}>Rida:</span>
                  <input
                    type="number"
                    placeholder="Nuo"
                    aria-label="Rida nuo"
                    value={filters.mileageMin}
                    onChange={(e) => setFilters({ ...filters, mileageMin: e.target.value, page: 1 })}
                    style={{ minWidth: 0, flex: "1 1 0", width: "auto" }}
                  />
                  <input
                    type="number"
                    placeholder="Iki"
                    aria-label="Rida iki"
                    value={filters.mileageMax}
                    onChange={(e) => setFilters({ ...filters, mileageMax: e.target.value, page: 1 })}
                    style={{ minWidth: 0, flex: "1 1 0", width: "auto" }}
                  />
                </div>
              </div>

              <div className="sort-bar" role="group" aria-label="Rikiavimo pasirinkimas">
                <span className="sort-bar__title">Rikiavimas:</span>
                <div className="sort-pills">
                  {SORT_PRESETS.map((preset) => {
                    const active = filters.sort === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        className={`sort-pill ${active ? "sort-pill--active" : "secondary"}`}
                        aria-pressed={active}
                        onClick={() => setFilters({ ...filters, sort: preset.id, page: 1 })}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setFilters(INITIAL_FILTERS)}
                >
                  Išvalyti filtrus
                </button>
              </div>

              <div style={{ marginTop: 10 }}>
                <span className="badge">Rasta: {listingsData.total}</span>
                <span className="badge">Puslapis {currentPage} iš {totalPages}</span>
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

            <div className="listing-list">
              {listingsData.items?.map((l) => (
                <div key={l._id} className="card listing-item-row">
                  {renderListingThumbnails(l)}
                  <div className="listing-item-info">
                    <h3>{l.title} ({l.year})</h3>
                    <div className="price">{l.price} €</div>
                    <p>{l.mileage} km · {FUEL_LABELS[l.fuel] || l.fuel} · {GEARBOX_LABELS[l.gearbox] || l.gearbox} · {BODY_LABELS[l.bodyType] || l.bodyType} · {l.location?.city}</p>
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

            {listingsData.total > 0 && (
              <nav className="card pagination" aria-label="Puslapiavimas">
                <button
                  type="button"
                  className="secondary"
                  disabled={currentPage <= 1}
                  onClick={() => goToPage(currentPage - 1)}
                >
                  ← Ankstesnis
                </button>

                <div className="pagination__pages">
                  {pageNumbers.map((item) => {
                    if (typeof item === "string") {
                      return (
                        <span key={item} className="pagination__ellipsis" aria-hidden="true">
                          …
                        </span>
                      );
                    }
                    const isCurrent = item === currentPage;
                    return (
                      <button
                        key={item}
                        type="button"
                        className={isCurrent ? "pagination__btn--active" : "secondary"}
                        aria-current={isCurrent ? "page" : undefined}
                        onClick={() => goToPage(item)}
                      >
                        {item}
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  className="secondary"
                  disabled={currentPage >= totalPages}
                  onClick={() => goToPage(currentPage + 1)}
                >
                  Kitas →
                </button>

                <span className="muted pagination__summary">
                  Puslapis {currentPage} iš {totalPages} (iš viso {listingsData.total} įrašų)
                </span>
              </nav>
            )}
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

        {tab === "browse" && selectedListing && !editingListingId && (
          <div className="card">
            <button className="secondary" onClick={() => { setSelected(null); setDetailError(""); setEditingListingId(""); }}>← Grįžti į sąrašą</button>
            <h2>{selectedListing.title} ({selectedListing.year} m.)</h2>
            <div className="price">
              {selectedListing.price} {selectedListing.currency || "EUR"}
            </div>

            <p style={{ marginTop: 8 }}>
              {hasValue(selectedListing.make) && <span className="badge">Markė: {selectedListing.make}</span>}
              {hasValue(selectedListing.model) && <span className="badge">Modelis: {selectedListing.model}</span>}
              {hasValue(selectedListing.mileage) && <span className="badge">Rida: {selectedListing.mileage} km</span>}
              {hasValue(selectedListing.fuel) && <span className="badge">Kuras: {FUEL_LABELS[selectedListing.fuel] || selectedListing.fuel}</span>}
              {hasValue(selectedListing.gearbox) && <span className="badge">Pavaros: {GEARBOX_LABELS[selectedListing.gearbox] || selectedListing.gearbox}</span>}
              {hasValue(selectedListing.bodyType) && <span className="badge">Kėbulas: {BODY_LABELS[selectedListing.bodyType] || selectedListing.bodyType}</span>}
              {hasValue(selectedListing.location?.city) && <span className="badge">Miestas: {selectedListing.location.city}</span>}
              {hasValue(selectedListing.status) && <span className="badge">Būsena: {STATUS_LABELS[selectedListing.status] || selectedListing.status}</span>}
              {hasValue(selectedListing.viewsCount) && <span className="badge">Peržiūros: {selectedListing.viewsCount}</span>}
              {hasValue(selectedListing.favoritesCount) && <span className="badge">Įsiminimai: {selectedListing.favoritesCount}</span>}
            </p>

            {selectedImages.length > 0 && (
              <div style={{ margin: "16px 0" }}>
                <h4>Nuotraukos ({selectedImages.length})</h4>
                <div className="grid">
                  {selectedImages.map((img, idx) => (
                    <div key={`${img.url}-${idx}`} className="card" style={{ marginBottom: 0, padding: 8 }}>
                      <img
                        src={img.url}
                        alt={`${selectedListing.title} nuotrauka ${idx + 1}`}
                        style={{ width: "100%", height: 190, objectFit: "cover", borderRadius: 6, display: "block" }}
                        loading="lazy"
                      />
                      <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>
                        Nr. {idx + 1}{img.isMain ? " · Pagrindinė" : ""}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div style={{ margin: "16px 0" }}>
              <h4>Aprašymas</h4>
              <p style={{ whiteSpace: "pre-line" }}>
                {selectedListing.description || "Aprašymas nepateiktas."}
              </p>
            </div>

            <div style={{ margin: "16px 0" }}>
              <h4>Visi skelbimo duomenys</h4>
              {renderListingSpecs(selectedListing)}
            </div>

            {selectedSeller && (
              <div className="card" style={{ background: "#f8fafc", margin: "16px 0" }}>
                <h4>Pardavėjas</h4>
                <p style={{ margin: "4px 0" }}>
                  <strong>{selectedSeller.firstName} {selectedSeller.lastName}</strong>
                  {selectedSeller.sellerType === "company" && selectedSeller.companyName ? ` (${selectedSeller.companyName})` : ""}
                  {selectedSeller.sellerType ? ` · ${selectedSeller.sellerType === "company" ? "Įmonė" : "Privatus"}` : ""}
                  {selectedSeller.city ? ` · ${selectedSeller.city}` : ""}
                </p>
                {hasValue(selectedSeller.ratingAvg) && (
                  <p className="muted" style={{ margin: "4px 0", fontSize: 13 }}>
                    Įvertinimas: {selectedSeller.ratingAvg} / 5 ({selectedSeller.ratingCount || 0} atsiliepimų)
                  </p>
                )}
              </div>
            )}

            <div className="row" style={{ margin: "12px 0" }}>
              {currentUser?._id !== selectedListing.sellerId && (
                <button onClick={async () => {
                  const r = await api(`/api/listings/${selectedListing._id}/phone-click`, { method: "POST" });
                  if (r.error) setActionError(r.error);
                  else setPhoneShown(r.phone);
                }}>{phoneShown || "Rodyti telefono numerį"}</button>
              )}

              {currentUser?._id === selectedListing.sellerId && (
                <>
                  <button className="secondary" onClick={() => startEditing(selectedListing)}>Redaguoti skelbimą</button>
                  <button className="secondary" onClick={() => handleDropPrice(selectedListing)}>Sumažinti kainą 500 €</button>
                  <button className="secondary" onClick={async () => {
                    const r = await api(`/api/listings/${selectedListing._id}/renew`, { method: "POST" });
                    if (r.error) { setActionError(r.error); return; }
                    setActionError("");
                    alert("Pratęsta 30 dienų!");
                    openListing(selectedListing._id);
                  }}>Pratęsti 30 d.</button>
                  <button className="danger" onClick={async () => {
                    const r = await api(`/api/listings/${selectedListing._id}/sold`, { method: "POST" });
                    if (r.error) { setActionError(r.error); return; }
                    setActionError("");
                    setSelected(null);
                    loadListings();
                  }}>Pažymėti „Parduota“</button>
                </>
              )}

              {currentUser && currentUser._id !== selectedListing.sellerId && (
                <button className="danger" onClick={async () => {
                  const r = await api(`/api/listings/${selectedListing._id}/report`, {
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
              {selectedListing.priceHistory?.map((h, idx) => {
                const prevPrice = idx > 0 ? selectedListing.priceHistory[idx - 1].price : null;
                const diff = prevPrice !== null ? h.price - prevPrice : 0;
                return (
                  <li key={idx}>
                    {formatDate(h.changedAt)} — <strong>{h.price} {selectedListing.currency || "EUR"}</strong>
                    {diff !== 0 ? ` (${diff > 0 ? `+${diff}` : diff} ${selectedListing.currency || "EUR"})` : ""}
                  </li>
                );
              })}
            </ul>

            {currentUser && currentUser._id !== selectedListing.sellerId ? (
              <div style={{ marginTop: 12 }}>
                <h4>Parašyti pardavėjui ({selectedSeller?.firstName})</h4>
                <div className="row">
                  <input style={{ flex: 1 }} placeholder="Jūsų žinutė..." value={msgText} onChange={(e) => setMsgText(e.target.value)} />
                  <button onClick={async () => {
                    if (!msgText) return;
                    const r = await api(`/api/listings/${selectedListing._id}/messages`, {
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

        {tab === "analytics" && renderAnalytics()}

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