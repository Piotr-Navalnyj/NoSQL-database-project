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

const UNIT_LABELS = {
  day: "Diena",
  week: "Savaitė",
  month: "Mėnuo"
};

const REPORT_REASON_LABELS = {
  scam: "Sukčiavimas / apgaulė",
  fake_photos: "Netikros ar svetimos nuotraukos",
  wrong_info: "Neteisinga skelbimo informacija (rida, metai ir pan.)",
  duplicate: "Dubliuojantis skelbimas",
  prohibited: "Draudžiamas ar netinkamas turinys",
  other: "Kita priežastis"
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
  gearbox: "",
  drivetrain: "",
  condition: "",
  city: "",
  powerKwMin: "",
  powerKwMax: "",
  engineVolumeMin: "",
  engineVolumeMax: "",
  firstRegCountry: "",
  status: "active",
  sort: "newest",
  page: 1
};

const EMPTY_CAR_FORM = {
  title: "",
  make: "",
  model: "",
  year: "",
  price: "",
  mileage: "",
  fuel: "diesel",
  gearbox: "automatic",
  bodyType: "wagon",
  drivetrain: "fwd",
  powerKw: "",
  engineVolumeL: "",
  condition: "used",
  color: "",
  vin: "",
  firstRegCountry: "",
  motUntil: "",
  city: "",
  description: "",
  images: []
};

const MAX_IMAGE_FILE_BYTES = 5 * 1024 * 1024;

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

function formatDateTime(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? String(value)
    : date.toLocaleString("lt-LT", { dateStyle: "short", timeStyle: "short" });
}

function toDateInputValue(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
}

function hasValue(val) {
  return val !== undefined && val !== null && val !== "";
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error(`Nepavyko nuskaityti failo „${file.name}“.`));
    reader.readAsDataURL(file);
  });
}

function normalizeFavoritesList(raw) {
  if (Array.isArray(raw)) return raw;
  if (Array.isArray(raw?.items)) return raw.items;
  if (Array.isArray(raw?.favorites)) return raw.favorites;
  return null;
}

function normalizeListingsPayload(raw) {
  if (Array.isArray(raw)) return raw;
  if (Array.isArray(raw?.items)) return raw.items;
  if (Array.isArray(raw?.listings)) return raw.listings;
  return [];
}

function normalizeConversationsPayload(raw) {
  if (Array.isArray(raw)) return raw;
  for (const key of ["conversations", "items", "results", "data"]) {
    if (Array.isArray(raw?.[key])) return raw[key];
    if (raw?.[key] && typeof raw[key] === "object") {
      const nested = normalizeConversationsPayload(raw[key]);
      if (nested) return nested;
    }
  }
  return null;
}

function normalizeMessagesPayload(raw) {
  if (Array.isArray(raw)) return raw;
  for (const key of ["messages", "items", "results", "data"]) {
    if (Array.isArray(raw?.[key])) return raw[key];
    if (raw?.[key] && typeof raw[key] === "object") {
      const nested = normalizeMessagesPayload(raw[key]);
      if (nested) return nested;
    }
  }
  return null;
}

function getFavoriteListingId(fav) {
  const id = fav?.listing?._id || fav?.listing?.id || fav?.listingId;
  return id ? String(id) : "";
}

function mergeSeriesByPeriod(primaryList, secondaryList, primaryKey, secondaryKey) {
  const map = new Map();
  for (const item of primaryList || []) {
    const period = String(item._id || item.period || "");
    if (!period) continue;
    const prev = map.get(period) || { period, [primaryKey]: 0, [secondaryKey]: 0 };
    prev[primaryKey] += Number(item[primaryKey] ?? 0);
    map.set(period, prev);
  }
  for (const item of secondaryList || []) {
    const period = String(item._id || item.period || "");
    if (!period) continue;
    const prev = map.get(period) || { period, [primaryKey]: 0, [secondaryKey]: 0 };
    prev[secondaryKey] += Number(item[secondaryKey] ?? 0);
    map.set(period, prev);
  }
  return [...map.values()].sort((a, b) => a.period.localeCompare(b.period));
}

function GroupedBarChart({ title, subtitle, rows, seriesA, seriesB, suffix = "" }) {
  if (!rows || rows.length === 0) {
    return (
      <div className="chart-card">
        <div className="chart-card__header">
          <h4 className="chart-card__title">{title}</h4>
          {subtitle && <p className="chart-card__subtitle">{subtitle}</p>}
        </div>
        <p className="muted" style={{ margin: 0 }}>Grafikui nepakanka duomenų pasirinktame intervale.</p>
      </div>
    );
  }

  const maxVal = Math.max(
    1,
    ...rows.flatMap((r) => [
      Number(r[seriesA.key] || 0),
      seriesB ? Number(r[seriesB.key] || 0) : 0
    ])
  );

  const barWidth = 22;
  const gap = seriesB ? 6 : 0;
  const groupWidth = seriesB ? barWidth * 2 + gap + 22 : barWidth + 26;
  const chartHeight = 165;
  const topPad = 14;
  const bottomPad = 36;
  const plotHeight = chartHeight - topPad - bottomPad;
  const svgWidth = Math.max(320, rows.length * groupWidth + 24);

  return (
    <div className="chart-card">
      <div className="chart-card__header">
        <div>
          <h4 className="chart-card__title">{title}</h4>
          {subtitle && <p className="chart-card__subtitle">{subtitle}</p>}
        </div>
        <div className="chart-legend">
          <span className="chart-legend__item">
            <i className="chart-legend__dot" style={{ background: seriesA.color }} />
            {seriesA.label}
          </span>
          {seriesB && (
            <span className="chart-legend__item">
              <i className="chart-legend__dot" style={{ background: seriesB.color }} />
              {seriesB.label}
            </span>
          )}
        </div>
      </div>

      <div className="chart-scroll">
        <svg
          width={svgWidth}
          height={chartHeight}
          viewBox={`0 0 ${svgWidth} ${chartHeight}`}
          role="img"
          aria-label={title}
          className="chart-svg"
        >
          {[0, 0.5, 1].map((ratio) => {
            const y = topPad + plotHeight * (1 - ratio);
            return (
              <line
                key={ratio}
                x1={8}
                y1={y}
                x2={svgWidth - 8}
                y2={y}
                stroke="#e2e8f0"
                strokeDasharray={ratio === 0 ? undefined : "3 3"}
              />
            );
          })}

          {rows.map((row, idx) => {
            const valA = Number(row[seriesA.key] || 0);
            const valB = seriesB ? Number(row[seriesB.key] || 0) : 0;
            const hA = Math.round((valA / maxVal) * plotHeight);
            const hB = seriesB ? Math.round((valB / maxVal) * plotHeight) : 0;
            const groupX = 14 + idx * groupWidth;
            const yA = topPad + plotHeight - hA;
            const yB = topPad + plotHeight - hB;
            const labelText = String(row.label || "");

            return (
              <g key={`${labelText}-${idx}`}>
                <rect
                  x={groupX}
                  y={yA}
                  width={barWidth}
                  height={Math.max(hA, valA > 0 ? 2 : 0)}
                  rx={4}
                  fill={seriesA.color}
                >
                  <title>{`${labelText} — ${seriesA.label}: ${valA}${suffix}`}</title>
                </rect>
                {valA > 0 && (
                  <text
                    x={groupX + barWidth / 2}
                    y={Math.max(10, yA - 3)}
                    textAnchor="middle"
                    fontSize="10"
                    fill="#334155"
                  >
                    {valA}
                  </text>
                )}

                {seriesB && (
                  <>
                    <rect
                      x={groupX + barWidth + gap}
                      y={yB}
                      width={barWidth}
                      height={Math.max(hB, valB > 0 ? 2 : 0)}
                      rx={4}
                      fill={seriesB.color}
                    >
                      <title>{`${labelText} — ${seriesB.label}: ${valB}${suffix}`}</title>
                    </rect>
                    {valB > 0 && (
                      <text
                        x={groupX + barWidth + gap + barWidth / 2}
                        y={Math.max(10, yB - 3)}
                        textAnchor="middle"
                        fontSize="10"
                        fill="#334155"
                      >
                        {valB}
                      </text>
                    )}
                  </>
                )}

                <text
                  x={groupX + (seriesB ? barWidth + gap / 2 : barWidth / 2)}
                  y={chartHeight - 12}
                  textAnchor="middle"
                  fontSize="10"
                  fill="#475569"
                >
                  {labelText.length > 10 ? `${labelText.slice(0, 9)}…` : labelText}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

function HorizontalBarChart({ title, subtitle, rows, valueKey, color, suffix = "" }) {
  if (!rows || rows.length === 0) {
    return (
      <div className="chart-card">
        <div className="chart-card__header">
          <h4 className="chart-card__title">{title}</h4>
          {subtitle && <p className="chart-card__subtitle">{subtitle}</p>}
        </div>
        <p className="muted" style={{ margin: 0 }}>Grafikui nepakanka duomenų.</p>
      </div>
    );
  }

  const maxVal = Math.max(1, ...rows.map((r) => Number(r[valueKey] || 0)));

  return (
    <div className="chart-card">
      <div className="chart-card__header">
        <div>
          <h4 className="chart-card__title">{title}</h4>
          {subtitle && <p className="chart-card__subtitle">{subtitle}</p>}
        </div>
      </div>

      <div className="hbar-list">
        {rows.map((row, idx) => {
          const val = Number(row[valueKey] || 0);
          const pct = Math.min(100, Math.round((val / maxVal) * 100));
          return (
            <div key={`${row.label}-${idx}`} className="hbar-row">
              <div className="hbar-row__label" title={row.label}>{row.label}</div>
              <div className="hbar-row__track">
                <div
                  className="hbar-row__fill"
                  style={{ width: `${pct}%`, background: color }}
                />
              </div>
              <div className="hbar-row__val">{val.toLocaleString("lt-LT")}{suffix}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function App() {
  const [tab, setTab] = useState("browse");
  const [currentUser, setCurrentUser] = useState(null);
  const [token, setToken] = useState(() => localStorage.getItem("sessionToken") || "");
  const [authReady, setAuthReady] = useState(() => !localStorage.getItem("sessionToken"));
  const [authMode, setAuthMode] = useState("login");
  const [showAuth, setShowAuth] = useState(false);
  const [showAccountMenu, setShowAccountMenu] = useState(false);
  const [authError, setAuthError] = useState("");
  const [authForm, setAuthForm] = useState({
    firstName: "", lastName: "", email: "", password: "", phone: "", city: ""
  });
  const [actionError, setActionError] = useState("");

  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [showSortOptions, setShowSortOptions] = useState(false);
  const [listingsData, setListingsData] = useState({ items: [], total: 0, page: 1, pages: 1, cache: "" });
  const [favoriteIds, setFavoriteIds] = useState(() => new Set());
  const [togglingFavoriteId, setTogglingFavoriteId] = useState("");

  const [selected, setSelected] = useState(null);
  const [similar, setSimilar] = useState([]);
  const [reviews, setReviews] = useState([]);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewText, setReviewText] = useState("");
  const [reviewError, setReviewError] = useState("");
  const [submittingReview, setSubmittingReview] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [loadingListing, setLoadingListing] = useState(false);
  const [phoneShown, setPhoneShown] = useState("");
  const [msgText, setMsgText] = useState("");
  const [sendingListingMessage, setSendingListingMessage] = useState(false);
  const [directMessageText, setDirectMessageText] = useState("");
  const [sendingDirectMessage, setSendingDirectMessage] = useState(false);
  const [showReportForm, setShowReportForm] = useState(false);
  const [reportReason, setReportReason] = useState("wrong_info");
  const [reportDescription, setReportDescription] = useState("");
  const [submittingReport, setSubmittingReport] = useState(false);
  const [editingListingId, setEditingListingId] = useState("");
  const [editCar, setEditCar] = useState(null);
  const [myListings, setMyListings] = useState([]);
  const [myListingsLoading, setMyListingsLoading] = useState(false);
  const [myListingsDebug, setMyListingsDebug] = useState("");

  const [profileUserId, setProfileUserId] = useState("");
  const [profileData, setProfileData] = useState(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState("");
  const [profileReviewRating, setProfileReviewRating] = useState(5);
  const [profileReviewText, setProfileReviewText] = useState("");
  const [profileReviewError, setProfileReviewError] = useState("");
  const [submittingProfileReview, setSubmittingProfileReview] = useState(false);

  const [newCar, setNewCar] = useState(() => ({ ...EMPTY_CAR_FORM }));
  const [newImageUrl, setNewImageUrl] = useState("");
  const [editImageUrl, setEditImageUrl] = useState("");
  const [uploadingImages, setUploadingImages] = useState(false);

  const [analyticsParams, setAnalyticsParams] = useState({ unit: "day", days: 30 });
  const [analytics, setAnalytics] = useState(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsError, setAnalyticsError] = useState("");
  const [favorites, setFavorites] = useState([]);
  const [favoritesLoading, setFavoritesLoading] = useState(false);
  const [favoritesError, setFavoritesError] = useState("");
  const [savedSearches, setSavedSearches] = useState([]);
  const [savedSearchesLoading, setSavedSearchesLoading] = useState(false);
  const [savedSearchesError, setSavedSearchesError] = useState("");
  const [notifications, setNotifications] = useState([]);
  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const [notificationsError, setNotificationsError] = useState("");
  const [showSearchHistory, setShowSearchHistory] = useState(false);
  const [conversations, setConversations] = useState([]);
  const [activeConversationId, setActiveConversationId] = useState("");
  const [conversationMessages, setConversationMessages] = useState([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [replyText, setReplyText] = useState("");
  const [sendingReply, setSendingReply] = useState(false);
  const [userSearchQuery, setUserSearchQuery] = useState("");
  const [userSearchResults, setUserSearchResults] = useState([]);
  const [userSearchLoading, setUserSearchLoading] = useState(false);
  const [userSearchError, setUserSearchError] = useState("");
  const [selectedChatUser, setSelectedChatUser] = useState(null);
  const [reports, setReports] = useState([]);

  const isAdmin = Array.isArray(currentUser?.capabilities) && currentUser.capabilities.includes("admin");

  const api = async (url, options = {}) => {
    const activeToken = options.token ?? token;
    const res = await fetch(url, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(activeToken ? { "x-session-token": activeToken } : {}),
        ...(options.headers || {})
      }
    });
    let data;
    try {
      data = await res.json();
    } catch {
      data = null;
    }

    if (!res.ok) {
      const body = data && typeof data === "object" && !Array.isArray(data) ? data : {};
      return {
        ...body,
        status: res.status,
        error: body.error || `HTTP klaida (${res.status})`
      };
    }
    if (data === null) {
      return { error: `Netikėtas serverio atsakymas (HTTP ${res.status}).` };
    }
    return data;
  };

  async function fetchFavoriteIdSet(activeToken = token) {
    if (!activeToken) return new Set();
    const res = await fetch("/api/favorites", {
      headers: {
        "Content-Type": "application/json",
        "x-session-token": activeToken
      }
    });
    if (!res.ok) return new Set();
    const data = await res.json().catch(() => null);
    const list = normalizeFavoritesList(data);
    if (!list) return new Set();
    return new Set(list.map(getFavoriteListingId).filter(Boolean));
  }

  async function syncFavoriteIds(activeToken = token) {
    if (!activeToken) {
      setFavoriteIds(new Set());
      return;
    }
    const idsSet = await fetchFavoriteIdSet(activeToken);
    setFavoriteIds(idsSet);
  }

  async function loadFavoritesList(activeToken = token) {
    if (!activeToken) {
      setFavorites([]);
      setFavoriteIds(new Set());
      setFavoritesError("Prisijunkite, kad matytumėte mėgstamiausius skelbimus.");
      return;
    }

    setFavoritesLoading(true);
    setFavoritesError("");
    try {
      const res = await fetch("/api/favorites", {
        headers: {
          "Content-Type": "application/json",
          "x-session-token": activeToken
        }
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFavoritesError(data?.error || `Nepavyko gauti mėgstamiausių (HTTP ${res.status}).`);
        setFavorites([]);
        return;
      }

      const list = normalizeFavoritesList(data);
      if (!list) {
        setFavoritesError("Netikėtas /api/favorites atsakymo formatas.");
        setFavorites([]);
        return;
      }

      setFavorites(list);
      setFavoriteIds(new Set(list.map(getFavoriteListingId).filter(Boolean)));
    } catch (err) {
      setFavoritesError(err?.message || "Nepavyko įkelti mėgstamiausių skelbimų.");
      setFavorites([]);
    } finally {
      setFavoritesLoading(false);
    }
  }

  async function loadSavedSearches(activeToken = token) {
    if (!activeToken) {
      setSavedSearches([]);
      setSavedSearchesError("Prisijunkite, kad matytumėte išsaugotas paieškas.");
      return;
    }
    setSavedSearchesLoading(true);
    setSavedSearchesError("");
    try {
      const data = await api("/api/saved-searches", { token: activeToken });
      if (data.error) {
        setSavedSearchesError(data.error);
        setSavedSearches([]);
      } else {
        setSavedSearches(Array.isArray(data) ? data : []);
      }
    } catch (err) {
      setSavedSearchesError(err?.message || "Nepavyko įkelti išsaugotų paieškų.");
      setSavedSearches([]);
    } finally {
      setSavedSearchesLoading(false);
    }
  }

  async function loadNotifications(activeToken = token) {
    if (!activeToken) {
      setNotifications([]);
      setNotificationsError("Prisijunkite, kad matytumėte pranešimus.");
      return;
    }
    setNotificationsLoading(true);
    setNotificationsError("");
    try {
      const data = await api("/api/notifications", { token: activeToken });
      if (data.error) {
        setNotificationsError(data.error);
        setNotifications([]);
      } else {
        setNotifications(Array.isArray(data) ? data : []);
      }
    } catch (err) {
      setNotificationsError(err?.message || "Nepavyko įkelti pranešimų.");
      setNotifications([]);
    } finally {
      setNotificationsLoading(false);
    }
  }

  async function deleteSavedSearch(search) {
    const searchId = String(search._id);
    setSavedSearches((prev) => prev.filter((item) => String(item._id) !== searchId));
    try {
      const result = await api(`/api/saved-searches/${searchId}`, { method: "DELETE" });
      if (result.error) {
        throw new Error(result.error);
      }
      setActionError("");
    } catch (err) {
      setSavedSearches((prev) => (
        prev.some((item) => String(item._id) === searchId) ? prev : [search, ...prev]
      ));
      setActionError(err?.message || "Nepavyko ištrinti paieškos.");
    }
  }

  async function saveCurrentSearch() {
    if (!currentUser) {
      setAuthMode("login");
      setShowAuth(true);
      return;
    }
    const searchFilters = Object.fromEntries(
      Object.entries(filters).filter(([key, value]) => key !== "page" && key !== "sort" && key !== "status" && value !== "")
    );
    if (!Object.keys(searchFilters).length) {
      setActionError("Prieš ieškant pasirinkite bent vieną paieškos kriterijų.");
      return;
    }
    const label = [filters.make, filters.model, filters.q].filter(Boolean).join(" ") || "Automobilių paieška";
    const result = await api("/api/saved-searches", {
      method: "POST",
      body: JSON.stringify({ name: label.slice(0, 100), filters: searchFilters })
    });
    if (result.error) {
      setActionError(result.error);
      return;
    }
    setActionError("");
    setSavedSearches((prev) => [
      result,
      ...prev.filter((search) => String(search._id) !== String(result._id))
    ]);
  }

  async function loadMyListings(activeToken = token) {
    const resolvedToken = activeToken || localStorage.getItem("sessionToken") || "";
    if (!resolvedToken) {
      setMyListings([]);
      setMyListingsDebug("Nėra aktyvaus sesijos žetono (token).");
      return;
    }
    setMyListingsLoading(true);
    setMyListingsDebug("");
    try {
      const res = await fetch("/api/users/me/listings", {
        headers: {
          "Content-Type": "application/json",
          "x-session-token": resolvedToken
        }
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const msg = data?.error || `HTTP klaida (${res.status})`;
        setActionError(msg);
        setMyListings([]);
        setMyListingsDebug(`API statusas ${res.status}: ${msg}`);
        return;
      }
      const list = normalizeListingsPayload(data);
      setActionError("");
      setMyListings(list);
      setMyListingsDebug(
        `Naudotojas: ${currentUser?.email || "?"} (ID: ${currentUser?._id || "?"}) · Rasta įrašų: ${list.length}`
      );
    } catch (err) {
      const msg = err?.message || "Nepavyko įkelti jūsų skelbimų.";
      setActionError(msg);
      setMyListings([]);
      setMyListingsDebug(`Klaida: ${msg}`);
    } finally {
      setMyListingsLoading(false);
    }
  }

  async function loadUserProfile(userId) {
    const targetId = String(userId || "").trim();
    if (!targetId) {
      setProfileError("Nenurodytas naudotojo identifikatorius.");
      setProfileData(null);
      return;
    }

    setProfileUserId(targetId);
    setProfileLoading(true);
    setProfileError("");
    try {
      const data = await api(`/api/sellers/${targetId}`);
      if (data.error || !data.seller) {
        setProfileError(data.error || "Naudotojo profilis nerastas.");
        setProfileData(null);
        return;
      }
      setProfileData({
        seller: data.seller,
        listings: Array.isArray(data.listings) ? data.listings : [],
        reviews: Array.isArray(data.reviews) ? data.reviews : []
      });
    } catch (err) {
      setProfileError(err.message || "Nepavyko įkelti profilio.");
      setProfileData(null);
    } finally {
      setProfileLoading(false);
    }
  }

  async function openUserProfile(userId) {
    if (!userId) return;
    setSelected(null);
    setDetailError("");
    setProfileReviewError("");
    setTab("profile");
    await loadUserProfile(userId);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function handleProfileReviewSubmit(e) {
    e.preventDefault();
    if (!profileUserId) return;

    const ratingNum = Number(profileReviewRating);
    if (!Number.isInteger(ratingNum) || ratingNum < 1 || ratingNum > 5) {
      setProfileReviewError("Įvertinimas turi būti nuo 1 iki 5.");
      return;
    }

    setSubmittingProfileReview(true);
    setProfileReviewError("");
    try {
      const resData = await api(`/api/sellers/${profileUserId}/reviews`, {
        method: "POST",
        body: JSON.stringify({
          rating: ratingNum,
          text: profileReviewText.trim()
        })
      });

      if (resData.error) {
        setProfileReviewError(resData.error);
        return;
      }

      setProfileReviewText("");
      setProfileReviewRating(5);
      await loadUserProfile(profileUserId);
      alert("Atsiliepimas išsaugotas!");
    } catch (err) {
      setProfileReviewError(err.message || "Nepavyko pateikti atsiliepimo.");
    } finally {
      setSubmittingProfileReview(false);
    }
  }

  async function fetchReviewsForListing(listingId, sellerId) {
    if (sellerId) {
      const bySeller = await api(`/api/sellers/${sellerId}`);
      if (!bySeller.error && Array.isArray(bySeller.reviews)) {
        return {
          reviews: bySeller.reviews,
          ratingAvg: bySeller.seller?.ratingAvg,
          ratingCount: bySeller.seller?.ratingCount
        };
      }
    }
    if (listingId) {
      const byListing = await api(`/api/listings/${listingId}/reviews`);
      if (!byListing.error && Array.isArray(byListing.reviews)) {
        return {
          reviews: byListing.reviews,
          ratingAvg: byListing.ratingAvg,
          ratingCount: byListing.ratingCount
        };
      }
    }
    return { reviews: [], ratingAvg: undefined, ratingCount: undefined };
  }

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

  async function loadConversations() {
    try {
      const response = await api("/api/conversations");
      if (response.error) throw new Error(response.error);
      const list = normalizeConversationsPayload(response);
      if (!list) throw new Error("Netikėtas pokalbių sąrašo atsakymo formatas.");
      setConversations(list);
      return list;
    } catch (err) {
      setActionError(err.message || "Nepavyko įkelti pokalbių.");
      return [];
    }
  }

  async function handleUserSearch(e) {
    e.preventDefault();
    const query = userSearchQuery.trim();
    if (query.length < 2) {
      setUserSearchResults([]);
      setUserSearchError("Įveskite bent 2 simbolius.");
      return;
    }

    setUserSearchLoading(true);
    setUserSearchError("");
    try {
      const results = await api(`/api/users/search?q=${encodeURIComponent(query)}`);
      if (results.error) {
        setUserSearchError(results.error);
        setUserSearchResults([]);
      } else {
        setUserSearchResults(Array.isArray(results) ? results : []);
      }
    } catch (err) {
      setUserSearchError(err.message || "Nepavyko ieškoti naudotojų.");
      setUserSearchResults([]);
    } finally {
      setUserSearchLoading(false);
    }
  }

  async function openConversation(convId) {
    if (!convId) return;
    setActiveConversationId(String(convId));
    setMessagesLoading(true);
    setActionError("");
    try {
      const msgs = await api(`/api/conversations/${convId}/messages`);
      if (msgs.error) {
        setActionError(msgs.error);
        setConversationMessages([]);
      } else {
        const messages = normalizeMessagesPayload(msgs);
        if (!messages) {
          setActionError("Netikėtas žinučių sąrašo atsakymo formatas.");
          setConversationMessages([]);
        } else {
          setConversationMessages(messages);
        }
      }
    } catch (err) {
      setActionError(err.message || "Nepavyko įkelti žinučių.");
      setConversationMessages([]);
    } finally {
      setMessagesLoading(false);
    }
  }

  async function handleSendReply(e) {
    e.preventDefault();
    if (!activeConversationId) return;
    const trimmed = replyText.trim();
    if (!trimmed) return;

    setSendingReply(true);
    setActionError("");
    try {
      const resData = await api(`/api/conversations/${activeConversationId}/messages`, {
        method: "POST",
        body: JSON.stringify({ text: trimmed })
      });
      if (resData.error) {
        setActionError(resData.error);
        return;
      }
      setReplyText("");
      await openConversation(activeConversationId);
      await loadConversations();
    } catch (err) {
      setActionError(err.message || "Nepavyko išsiųsti žinutės.");
    } finally {
      setSendingReply(false);
    }
  }

  async function handleListingMessageSubmit(e, listingId) {
    e.preventDefault();
    const text = msgText.trim();
    if (!text || !listingId) return;

    setSendingListingMessage(true);
    setActionError("");
    try {
      const result = await api(`/api/listings/${listingId}/messages`, {
        method: "POST",
        body: JSON.stringify({ text })
      });
      if (result.error) {
        setActionError(result.error);
        return;
      }
      if (!result.conversationId) {
        setActionError("Žinutė išsiųsta, bet pokalbio identifikatorius negautas.");
        return;
      }

      setMsgText("");
      const list = await loadConversations();
      const conversationId = String(result.conversationId);
      if (!list.some((conversation) => String(conversation._id) === conversationId)) {
        setActiveConversationId(conversationId);
        setTab("messages");
        setActionError("Žinutė išsiųsta, tačiau pokalbio nepavyko rasti sąraše. Atnaujinkite pokalbius.");
        return;
      }

      await openConversation(conversationId);
      setTab("messages");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setActionError(err.message || "Nepavyko išsiųsti žinutės pardavėjui.");
    } finally {
      setSendingListingMessage(false);
    }
  }

  async function handleDirectMessageSubmit(e, recipientId) {
    e.preventDefault();
    const text = directMessageText.trim();
    if (!text || !recipientId) return;

    setSendingDirectMessage(true);
    setActionError("");
    try {
      const result = await api(`/api/users/${recipientId}/messages`, {
        method: "POST",
        body: JSON.stringify({ text })
      });
      if (result.error) {
        setActionError(result.error);
        return;
      }

      setDirectMessageText("");
      setSelectedChatUser(null);
      await loadConversations();
      await openConversation(result.conversationId);
      setTab("messages");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setActionError(err.message || "Nepavyko išsiųsti žinutės.");
    } finally {
      setSendingDirectMessage(false);
    }
  }

  async function handleListingReviewSubmit(e) {
    e.preventDefault();
    const listingId = selected?.listing?._id;
    const sellerId = selected?.listing?.sellerId || selected?.seller?._id;
    if (!listingId) return;

    const ratingNum = Number(reviewRating);
    if (!Number.isInteger(ratingNum) || ratingNum < 1 || ratingNum > 5) {
      setReviewError("Įvertinimas turi būti nuo 1 iki 5.");
      return;
    }

    setSubmittingReview(true);
    setReviewError("");
    try {
      const payload = {
        rating: ratingNum,
        text: reviewText.trim()
      };
      let resData = await api(`/api/listings/${listingId}/reviews`, {
        method: "POST",
        body: JSON.stringify(payload)
      });

      if (resData.status === 404 && sellerId) {
        const sellerRes = await api(`/api/sellers/${sellerId}/reviews`, {
          method: "POST",
          body: JSON.stringify(payload)
        });
        if (!sellerRes.error) {
          resData = sellerRes;
        } else {
          setReviewError(
            `${sellerRes.error} (patikrinkite, ar paleistas atnaujintas server.js su /api/listings/:id/reviews)`
          );
          return;
        }
      }

      if (resData.error) {
        setReviewError(resData.error);
        return;
      }

      setReviewText("");
      setReviewRating(5);

      const fetched = await fetchReviewsForListing(listingId, sellerId);
      setReviews(fetched.reviews);
      setSelected((prev) => {
        if (!prev?.seller) return prev;
        return {
          ...prev,
          seller: {
            ...prev.seller,
            ratingAvg: resData.ratingAvg ?? fetched.ratingAvg ?? prev.seller.ratingAvg,
            ratingCount: resData.ratingCount ?? fetched.ratingCount ?? prev.seller.ratingCount
          }
        };
      });
      alert("Atsiliepimas išsaugotas!");
    } catch (err) {
      setReviewError(err.message || "Nepavyko pateikti atsiliepimo.");
    } finally {
      setSubmittingReview(false);
    }
  }

  useEffect(() => {
    if (!token) return;
    api("/api/auth/me").then(async (user) => {
      if (user._id) {
        setCurrentUser(user);
        await syncFavoriteIds(token);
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
  }, [token]);

  useEffect(() => {
    if (token) localStorage.setItem("sessionToken", token);
    else localStorage.removeItem("sessionToken");
  }, [token]);

  useEffect(() => {
    syncFavoriteIds(token).catch(() => {});
  }, [currentUser?._id, token]);

  useEffect(() => {
    if (token && currentUser) {
      loadNotifications(token);
      loadSavedSearches(token);
      loadConversations();
    } else {
      setConversations([]);
    }
  }, [token, currentUser?._id]);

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
  }, [tab, filters, token]);

  useEffect(() => {
    if (tab === "analytics") loadAnalytics(analyticsParams);
  }, [tab, analyticsParams.unit, analyticsParams.days]);

  useEffect(() => {
    if (tab === "favorites") {
      loadFavoritesList(token);
    }
    if (tab === "savedSearches" && token) {
      loadSavedSearches(token);
      loadNotifications(token);
    }
    if (tab === "messages" && token) {
      loadConversations().then((list) => {
        const currentId = activeConversationId && list.some((c) => String(c._id) === String(activeConversationId))
          ? activeConversationId
          : list[0]?._id;
        if (currentId) openConversation(currentId);
        else {
          setActiveConversationId("");
          setConversationMessages([]);
        }
      });
    }
    if (tab === "admin" && token) {
      api("/api/admin/reports").then((list) => {
        if (Array.isArray(list)) setReports(list);
      });
    }
    if (tab === "myListings" && token) {
      loadMyListings(token);
    }
    if (tab === "profile" && profileUserId) {
      loadUserProfile(profileUserId);
    }
  }, [tab, token, currentUser?._id]);

  useEffect(() => {
    if (tab !== "messages" || !token) return undefined;
    const timer = window.setInterval(async () => {
      try {
        const response = await api("/api/conversations");
        if (response.error) {
          setActionError(response.error);
          return;
        }
        const list = normalizeConversationsPayload(response);
        if (!list) {
          setActionError("Netikėtas pokalbių sąrašo atsakymo formatas.");
          return;
        }
        setConversations(list);

        if (activeConversationId) {
          const responseMessages = await api(`/api/conversations/${activeConversationId}/messages`);
          if (responseMessages.error) setActionError(responseMessages.error);
          else {
            const messages = normalizeMessagesPayload(responseMessages);
            if (messages) setConversationMessages(messages);
            else setActionError("Netikėtas žinučių sąrašo atsakymo formatas.");
          }
        }
      } catch (err) {
        setActionError(err.message || "Nepavyko atnaujinti pokalbio.");
      }
    }, 5000);
    return () => window.clearInterval(timer);
  }, [tab, token, activeConversationId]);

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
        await syncFavoriteIds(data.token);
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
      setFavoriteIds(new Set());
      setFavorites([]);
      setFavoritesError("");
      setMyListings([]);
      setConversations([]);
      setActiveConversationId("");
      setConversationMessages([]);
      setReplyText("");
      setTab("browse");
      setSelected(null);
      setReviews([]);
      setReviewError("");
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

    if (token) {
      const favSet = await fetchFavoriteIdSet(token);
      if (favSet.size > 0 || Array.isArray(data.favoriteIds)) {
        const merged = new Set([
          ...favSet,
          ...(Array.isArray(data.favoriteIds) ? data.favoriteIds.map(String) : [])
        ]);
        setFavoriteIds(merged);
      } else {
        setFavoriteIds(new Set());
      }
    } else {
      setFavoriteIds(new Set());
    }
  }

  async function handleFavoriteClick(listingId) {
    if (!currentUser || !token) {
      setAuthMode("login");
      setShowAuth(true);
      return;
    }

    const key = String(listingId);
    if (togglingFavoriteId === key) return;
    setTogglingFavoriteId(key);
    setActionError("");

    const isCurrentlyFavorited = favoriteIds.has(key);

    try {
      if (isCurrentlyFavorited) {
        const delRes = await api(`/api/favorites/${listingId}`, { method: "DELETE" });
        if (delRes.error) {
          setActionError(delRes.error);
          return;
        }
        setFavoriteIds((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
        setFavorites((prev) => prev.filter((f) => getFavoriteListingId(f) !== key));
        setListingsData((prev) => ({
          ...prev,
          items: (prev.items || []).map((item) =>
            String(item._id) === key
              ? { ...item, favoritesCount: Math.max(0, (item.favoritesCount || 0) - 1) }
              : item
          )
        }));
      } else {
        const postRes = await api(`/api/favorites/${listingId}`, { method: "POST" });
        if (postRes.error && !postRes.alreadyFavorited) {
          setActionError(postRes.error);
          return;
        }
        setFavoriteIds((prev) => {
          const next = new Set(prev);
          next.add(key);
          return next;
        });
        if (!postRes.alreadyFavorited) {
          setListingsData((prev) => ({
            ...prev,
            items: (prev.items || []).map((item) =>
              String(item._id) === key
                ? { ...item, favoritesCount: (item.favoritesCount || 0) + 1 }
                : item
            )
          }));
        }
      }
    } finally {
      setTogglingFavoriteId("");
    }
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
    setReviews([]);
    setReviewError("");
    setReviewRating(5);
    setReviewText("");
    setDetailError("");
    setLoadingListing(true);
    try {
      const data = await api(`/api/listings/${id}`);
      if (!data.listing) {
        setDetailError(data.error || "Nepavyko įkelti skelbimo.");
        return;
      }
      setSelected(data);
      if (data.listing?._id && typeof data.listing.viewsCount === "number") {
        setListingsData((prev) => ({
          ...prev,
          items: (prev.items || []).map((item) =>
            String(item._id) === String(data.listing._id)
              ? { ...item, viewsCount: data.listing.viewsCount }
              : item
          )
        }));
      }

      const expectedCount = Number(data.seller?.ratingCount || 0);
      if (Array.isArray(data.reviews) && (data.reviews.length > 0 || expectedCount === 0)) {
        setReviews(data.reviews);
      } else {
        const fetched = await fetchReviewsForListing(data.listing._id, data.listing.sellerId);
        setReviews(Array.isArray(fetched.reviews) ? fetched.reviews : []);
      }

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
    if (uploadingImages) {
      setActionError("Palaukite, kol baigs įsikelti nuotraukos.");
      return;
    }
    const payload = {
      ...newCar,
      images: getImageItems(newCar)
    };
    const data = await api("/api/listings", { method: "POST", body: JSON.stringify(payload) });
    if (data.error) {
      setActionError(data.error);
      return;
    }
    setActionError("");
    setNewCar({ ...EMPTY_CAR_FORM });
    setNewImageUrl("");
    if (data._id) {
      setMyListings((prev) => [data, ...(Array.isArray(prev) ? prev : [])]);
    }
    setTab("myListings");
  }

  async function handleUpdateListing(e) {
    e.preventDefault();
    if (uploadingImages) {
      setActionError("Palaukite, kol baigs įsikelti nuotraukos.");
      return;
    }
    const payload = {
      ...editCar,
      images: getImageItems(editCar)
    };
    const data = await api(`/api/listings/${editingListingId}`, {
      method: "PATCH",
      body: JSON.stringify(payload)
    });
    if (data.error) {
      setActionError(data.error);
      return;
    }
    setActionError("");
    setEditingListingId("");
    setEditCar(null);
    setEditImageUrl("");
    await openListing(editingListingId);
    loadMyListings();
  }

  function startEditing(listing) {
    setEditingListingId(listing._id);
    setEditImageUrl("");
    setEditCar({
      title: listing.title || "",
      make: listing.make || "",
      model: listing.model || "",
      year: listing.year ?? "",
      price: listing.price ?? "",
      mileage: listing.mileage ?? "",
      fuel: listing.fuel || "diesel",
      gearbox: listing.gearbox || "automatic",
      bodyType: listing.bodyType || "wagon",
      drivetrain: listing.drivetrain || "fwd",
      powerKw: listing.powerKw ?? "",
      engineVolumeL: listing.engineVolumeL ?? "",
      condition: listing.condition || "used",
      color: listing.color || "",
      vin: listing.vin || "",
      firstRegCountry: listing.firstRegCountry || "",
      motUntil: toDateInputValue(listing.motUntil),
      city: listing.location?.city || "",
      description: listing.description || "",
      images: getImageItems(listing)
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

  async function handleMarkSold(listingId) {
    if (!listingId) return;
    const result = await api(`/api/listings/${listingId}/sold`, { method: "POST" });
    if (result.error) {
      setActionError(result.error);
      return;
    }
    setActionError("");
    setMyListings((prev) => prev.map((item) => (String(item._id) === String(listingId) ? result : item)));
    if (selected?.listing && String(selected.listing._id) === String(listingId)) {
      setSelected((prev) => ({ ...prev, listing: result }));
    }
    await loadListings();
  }

  async function handleDeleteListing(listingId) {
    if (!listingId) return;
    const confirmed = window.confirm("Ar tikrai norite pašalinti šį skelbimą?");
    if (!confirmed) return;

    const result = await api(`/api/listings/${listingId}`, { method: "DELETE" });
    if (result.error) {
      setActionError(result.error);
      return;
    }
    setActionError("");
    if (String(editingListingId) === String(listingId)) {
      setEditingListingId("");
      setEditCar(null);
      setEditImageUrl("");
    }
    if (selected?.listing && String(selected.listing._id) === String(listingId)) {
      setSelected(null);
    }
    setMyListings((prev) => prev.filter((item) => String(item._id) !== String(listingId)));
    await loadListings();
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
    const items = listing.images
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

    const hasExplicitMain = items.some((item) => item.isMain);
    return items.map((item, idx) => ({
      url: item.url,
      isMain: hasExplicitMain ? item.isMain : idx === 0,
      order: idx
    }));
  }

  async function handleFilesSelected(fileList, car, setCar, inputEl) {
    const files = Array.from(fileList || []);
    if (!files.length) return;

    setUploadingImages(true);
    setActionError("");
    try {
      const added = [];
      for (const file of files) {
        if (!file.type.startsWith("image/")) {
          setActionError(`Failas „${file.name}“ nėra nuotrauka.`);
          continue;
        }
        if (file.size > MAX_IMAGE_FILE_BYTES) {
          setActionError(`Failas „${file.name}“ viršija 5 MB limitą.`);
          continue;
        }
        const dataUrl = await readFileAsDataUrl(file);
        if (dataUrl) added.push(dataUrl);
      }

      if (added.length) {
        const current = getImageItems(car);
        const hasMain = current.some((i) => i.isMain);
        const merged = [
          ...current,
          ...added.map((url, idx) => ({
            url,
            isMain: !hasMain && current.length === 0 && idx === 0,
            order: current.length + idx
          }))
        ].map((item, idx) => ({ ...item, order: idx }));
        setCar({ ...car, images: merged });
      }
    } catch (err) {
      setActionError(err.message || "Nepavyko įkelti nuotraukų.");
    } finally {
      setUploadingImages(false);
      if (inputEl) inputEl.value = "";
    }
  }

  function handleAddImageUrl(rawUrl, setRawUrl, car, setCar) {
    const trimmed = (rawUrl || "").trim();
    if (!trimmed) return;
    if (!/^https?:\/\//i.test(trimmed) && !trimmed.startsWith("data:image/")) {
      setActionError("Nuotraukos nuoroda turi prasidėti http:// arba https://.");
      return;
    }
    setActionError("");
    const current = getImageItems(car);
    const hasMain = current.some((i) => i.isMain);
    const next = [
      ...current,
      { url: trimmed, isMain: !hasMain && current.length === 0, order: current.length }
    ].map((item, idx) => ({ ...item, order: idx }));
    setCar({ ...car, images: next });
    setRawUrl("");
  }

  function handleSetMainImage(targetIdx, car, setCar) {
    const next = getImageItems(car).map((item, idx) => ({
      ...item,
      isMain: idx === targetIdx,
      order: idx
    }));
    setCar({ ...car, images: next });
  }

  function handleRemoveImage(targetIdx, car, setCar) {
    const remaining = getImageItems(car).filter((_, idx) => idx !== targetIdx);
    const hasMain = remaining.some((i) => i.isMain);
    const next = remaining.map((item, idx) => ({
      ...item,
      isMain: hasMain ? item.isMain : idx === 0,
      order: idx
    }));
    setCar({ ...car, images: next });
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
              key={`${idx}-${item.url.slice(0, 32)}`}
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

  function renderListingCardBody(listing, actions) {
    const isSold = listing.status === "sold";
    return (
      <div className="listing-item-info">
        <h3>
          {listing.title} {hasValue(listing.year) ? `(${listing.year})` : ""}
          {isSold ? (
            <span className="badge sold" style={{ marginLeft: 8 }}>
              Parduota{listing.soldAt ? ` · ${formatDate(listing.soldAt)}` : ""}
            </span>
          ) : (
            listing.status && listing.status !== "active" && (
              <span className="badge" style={{ marginLeft: 8 }}>
                {STATUS_LABELS[listing.status] || listing.status}
              </span>
            )
          )}
        </h3>
        <div className="price">{listing.price} €</div>
        <p>
          {hasValue(listing.mileage) ? `${listing.mileage} km` : ""}
          {listing.fuel ? ` · ${FUEL_LABELS[listing.fuel] || listing.fuel}` : ""}
          {listing.gearbox ? ` · ${GEARBOX_LABELS[listing.gearbox] || listing.gearbox}` : ""}
          {listing.bodyType ? ` · ${BODY_LABELS[listing.bodyType] || listing.bodyType}` : ""}
          {listing.location?.city ? ` · ${listing.location.city}` : ""}
        </p>
        {listing.description && (
          <p className="listing-card__desc">{listing.description}</p>
        )}
        <p style={{ fontSize: 13, color: "#4a5568" }}>
          Peržiūros: {listing.viewsCount || 0} · Mėgstami: {listing.favoritesCount || 0}
        </p>
        <div className="row">{actions}</div>
      </div>
    );
  }

  function renderProfileTab() {
    const pUser = profileData?.seller;
    const pListings = Array.isArray(profileData?.listings) ? profileData.listings : [];
    const pReviews = Array.isArray(profileData?.reviews) ? profileData.reviews : [];
    const isOwnProfile = Boolean(currentUser?._id && pUser?._id && String(currentUser._id) === String(pUser._id));
    const alreadyReviewedProfile = Boolean(
      currentUser?._id &&
      pReviews.some((rev) => String(rev.authorId) === String(currentUser._id))
    );
    const fullName = pUser
      ? `${pUser.firstName || ""} ${pUser.lastName || ""}`.trim() || "Naudotojas"
      : "Naudotojas";

    return (
      <div className="card">
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setTab("browse");
              setProfileError("");
            }}
          >
            ← Grįžti į skelbimus
          </button>
          <span className="badge">Viešas naudotojo profilis</span>
        </div>

        {profileLoading && <p className="muted">Kraunamas profilis…</p>}
        {!profileLoading && profileError && (
          <p className="form-error" role="alert">{profileError}</p>
        )}

        {!profileLoading && !profileError && pUser && (
          <>
            <div className="card" style={{ background: "#f8fafc" }}>
              <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
                <div>
                  <h2 style={{ margin: 0 }}>{fullName}</h2>
                  {pUser.sellerType === "company" && pUser.companyName && (
                    <div className="muted" style={{ marginTop: 4 }}>Įmonė: {pUser.companyName}</div>
                  )}
                  <p style={{ margin: "8px 0 0", fontSize: 14 }}>
                    <span className="badge">
                      Tipas: {SELLER_TYPE_LABELS[pUser.sellerType] || SELLER_TYPE_LABELS.private}
                    </span>
                    {pUser.city && <span className="badge">Miestas: {pUser.city}</span>}
                    {pUser.phone && <span className="badge">Tel.: {pUser.phone}</span>}
                    {pUser.createdAt && (
                      <span className="badge">Narys nuo: {formatDate(pUser.createdAt)}</span>
                    )}
                  </p>
                </div>

                <div style={{ textAlign: "right" }}>
                  <div className="price">{pUser.ratingAvg ?? 0} / 5 ★</div>
                  <div className="muted" style={{ fontSize: 13 }}>
                    {pUser.ratingCount ?? pReviews.length} atsiliepimų · {pListings.length} skelbimų
                  </div>
                </div>
              </div>
            </div>

            {currentUser && !isOwnProfile && (
              <form
                className="card"
                style={{ background: "#f8fafc", marginTop: 16 }}
                onSubmit={(e) => handleDirectMessageSubmit(e, pUser._id)}
              >
                <h3 style={{ marginTop: 0 }}>Parašyti žinutę naudotojui</h3>
                <textarea
                  style={{ width: "100%" }}
                  rows="3"
                  maxLength="4000"
                  placeholder={`Žinutė naudotojui ${fullName}...`}
                  value={directMessageText}
                  onChange={(e) => setDirectMessageText(e.target.value)}
                  disabled={sendingDirectMessage}
                  required
                />
                <div className="row" style={{ marginTop: 8 }}>
                  <button type="submit" disabled={sendingDirectMessage || !directMessageText.trim()}>
                    {sendingDirectMessage ? "Siunčiama…" : "Siųsti žinutę"}
                  </button>
                </div>
              </form>
            )}

            <div className="card" style={{ background: "#f8fafc", marginTop: 16 }}>
              <h3 style={{ marginTop: 0 }}>
                Atsiliepimai ({pUser.ratingCount ?? pReviews.length})
              </h3>

              {currentUser && !isOwnProfile && !alreadyReviewedProfile && (
                <form onSubmit={handleProfileReviewSubmit} style={{ marginBottom: 14 }}>
                  <div className="row" style={{ gap: 10, marginBottom: 8, flexWrap: "wrap" }}>
                    <label style={{ fontSize: 13, fontWeight: 600 }}>
                      Įvertinimas (1–5):{" "}
                      <select
                        aria-label="Profilio įvertinimas nuo 1 iki 5"
                        value={profileReviewRating}
                        onChange={(e) => setProfileReviewRating(Number(e.target.value))}
                        disabled={submittingProfileReview}
                      >
                        <option value={5}>5 ★ — Puikiai</option>
                        <option value={4}>4 ★ — Gerai</option>
                        <option value={3}>3 ★ — Vidutiniškai</option>
                        <option value={2}>2 ★ — Prastai</option>
                        <option value={1}>1 ★ — Labai prastai</option>
                      </select>
                    </label>
                  </div>

                  <textarea
                    style={{ width: "100%" }}
                    rows="2"
                    placeholder="Parašykite atsiliepimą apie šį naudotoją..."
                    value={profileReviewText}
                    onChange={(e) => setProfileReviewText(e.target.value)}
                    disabled={submittingProfileReview}
                  />

                  {profileReviewError && (
                    <p className="form-error" role="alert" style={{ marginTop: 6 }}>
                      {profileReviewError}
                    </p>
                  )}

                  <div className="row" style={{ marginTop: 8 }}>
                    <button type="submit" disabled={submittingProfileReview}>
                      {submittingProfileReview ? "Siunčiama…" : "Palikti atsiliepimą"}
                    </button>
                  </div>
                </form>
              )}

              {currentUser && !isOwnProfile && alreadyReviewedProfile && (
                <p className="muted" style={{ fontSize: 13 }}>
                  Jūs jau pateikėte atsiliepimą šiam naudotojui.
                </p>
              )}

              {currentUser && isOwnProfile && (
                <p className="muted" style={{ fontSize: 13 }}>
                  Tai jūsų profilis — savo paties įvertinti negalima.
                </p>
              )}

              {!currentUser && (
                <p className="muted" style={{ fontSize: 13 }}>
                  Norėdami palikti atsiliepimą,{" "}
                  <button
                    type="button"
                    className="inline-button"
                    onClick={() => { setAuthMode("login"); setShowAuth(true); }}
                  >
                    prisijunkite
                  </button>.
                </p>
              )}

              {pReviews.length === 0 ? (
                <p className="muted" style={{ marginBottom: 0 }}>Atsiliepimų dar nėra.</p>
              ) : (
                pReviews.map((rev, idx) => (
                  <div
                    key={rev._id || `prof-rev-${idx}`}
                    style={{
                      padding: "8px 10px",
                      background: "#ffffff",
                      borderRadius: 6,
                      border: "1px solid #e2e8f0",
                      marginBottom: 8
                    }}
                  >
                    <div className="row" style={{ justifyContent: "space-between", fontSize: 13 }}>
                      <div>
                        <strong>{rev.authorName || "Registruotas naudotojas"}</strong>
                        <span className="badge" style={{ marginLeft: 8 }}>{rev.rating} / 5 ★</span>
                      </div>
                      <span className="muted" style={{ fontSize: 12 }}>{formatDate(rev.createdAt)}</span>
                    </div>
                    {rev.text ? (
                      <p style={{ margin: "6px 0 0", whiteSpace: "pre-wrap", fontSize: 14 }}>{rev.text}</p>
                    ) : (
                      <p className="muted" style={{ margin: "6px 0 0", fontSize: 13 }}>Įvertinimas be komentaro.</p>
                    )}
                  </div>
                ))
              )}
            </div>

            <div style={{ marginTop: 20 }}>
              <h3>Naudotojo skelbimai ({pListings.length})</h3>
              {pListings.length === 0 ? (
                <p className="muted">Šis naudotojas skelbimų neturi.</p>
              ) : (
                <div className="listing-list">
                  {pListings.map((l) => (
                    <div
                      key={l._id}
                      className={`card listing-item-row ${l.status === "sold" ? "listing-card--sold" : ""}`}
                    >
                      {renderListingThumbnails(l)}
                      {renderListingCardBody(
                        l,
                        <button
                          type="button"
                          onClick={() => {
                            setTab("browse");
                            openListing(l._id);
                          }}
                        >
                          Peržiūrėti skelbimą
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    );
  }

  function renderCarFields(car, setCar, urlValue, setUrlValue, idPrefix) {
    const images = getImageItems(car);
    const fileInputId = `${idPrefix}-photo-files`;

    return (
      <>
        <div className="filters">
          <input
            placeholder="Skelbimo antraštė (nebūtina)"
            value={car.title || ""}
            onChange={(e) => setCar({ ...car, title: e.target.value })}
          />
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

          <select value={car.drivetrain || "fwd"} onChange={(e) => setCar({ ...car, drivetrain: e.target.value })}>
            {Object.entries(DRIVETRAIN_LABELS)
              .filter(([k]) => k !== "unspecified")
              .map(([val, label]) => (
                <option key={val} value={val}>{label}</option>
              ))}
          </select>

          <select value={car.condition || "used"} onChange={(e) => setCar({ ...car, condition: e.target.value })}>
            {Object.entries(CONDITION_LABELS)
              .filter(([k]) => k !== "unspecified")
              .map(([val, label]) => (
                <option key={val} value={val}>{label}</option>
              ))}
          </select>

          <input
            type="number"
            placeholder="Galia (kW)"
            value={car.powerKw ?? ""}
            onChange={(e) => setCar({ ...car, powerKw: e.target.value })}
          />

          <input
            type="number"
            step="0.1"
            placeholder="Variklio tūris (l)"
            value={car.engineVolumeL ?? ""}
            onChange={(e) => setCar({ ...car, engineVolumeL: e.target.value })}
          />

          <input
            placeholder="Spalva (pvz. Juoda)"
            value={car.color || ""}
            onChange={(e) => setCar({ ...car, color: e.target.value })}
          />

          <input
            placeholder="VIN numeris"
            value={car.vin || ""}
            onChange={(e) => setCar({ ...car, vin: e.target.value })}
          />

          <input
            placeholder="Pirmoji registracija (šalis)"
            value={car.firstRegCountry || ""}
            onChange={(e) => setCar({ ...car, firstRegCountry: e.target.value })}
          />

          <input
            type="date"
            aria-label="Techninė apžiūra iki"
            title="Techninė apžiūra iki"
            value={toDateInputValue(car.motUntil)}
            onChange={(e) => setCar({ ...car, motUntil: e.target.value })}
          />

          <input placeholder="Miestas" value={car.city} onChange={(e) => setCar({ ...car, city: e.target.value })} />
        </div>

        <div className="card" style={{ background: "#f8fafc", marginTop: 12, marginBottom: 10 }}>
          <h3 style={{ marginTop: 0, fontSize: 16 }}>Automobilio nuotraukos</h3>
          <div className="row" style={{ gap: 10 }}>
            <label htmlFor={fileInputId} className="button secondary" style={{ display: "inline-block", cursor: "pointer" }}>
              {uploadingImages ? "Įkeliama…" : "Pasirinkti nuotraukas iš įrenginio"}
            </label>
            <input
              id={fileInputId}
              type="file"
              accept="image/*"
              multiple
              style={{ display: "none" }}
              onChange={(e) => handleFilesSelected(e.target.files, car, setCar, e.target)}
            />
            <span className="muted" style={{ fontSize: 13 }}>JPG, PNG, WEBP iki 5 MB</span>
          </div>

          <div className="row" style={{ marginTop: 10 }}>
            <input
              style={{ flex: 1, minWidth: 220 }}
              placeholder="Arba įklijuokite nuotraukos nuorodą (https://...)"
              value={urlValue}
              onChange={(e) => setUrlValue(e.target.value)}
            />
            <button
              type="button"
              className="secondary"
              onClick={() => handleAddImageUrl(urlValue, setUrlValue, car, setCar)}
            >
              Pridėti nuotraukos URL
            </button>
          </div>

          {images.length > 0 ? (
            <div className="grid" style={{ marginTop: 12 }}>
              {images.map((img, idx) => (
                <div key={`${idx}-${img.url.slice(0, 24)}`} className="card" style={{ marginBottom: 0, padding: 8 }}>
                  <img
                    src={img.url}
                    alt={`Nuotrauka ${idx + 1}`}
                    style={{ width: "100%", height: 150, objectFit: "cover", borderRadius: 6, display: "block" }}
                  />
                  <div className="row" style={{ justifyContent: "space-between", marginTop: 8 }}>
                    <span className="badge">{img.isMain ? "Pagrindinė" : `Nr. ${idx + 1}`}</span>
                    <div className="row" style={{ gap: 6 }}>
                      {!img.isMain && (
                        <button
                          type="button"
                          className="secondary"
                          style={{ padding: "4px 8px", fontSize: 12 }}
                          onClick={() => handleSetMainImage(idx, car, setCar)}
                        >
                          Padaryti pagrindine
                        </button>
                      )}
                      <button
                        type="button"
                        className="danger"
                        style={{ padding: "4px 8px", fontSize: 12 }}
                        onClick={() => handleRemoveImage(idx, car, setCar)}
                      >
                        Pašalinti
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="muted" style={{ marginTop: 10, marginBottom: 0, fontSize: 13 }}>
              Nuotraukų nepridėta — bus panaudota numatytoji automobilio iliustracija.
            </p>
          )}
        </div>

        <textarea
          style={{ width: "100%", marginTop: 4 }}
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

  function renderListingReviewsSection(listing, seller) {
    const isOwnListing = Boolean(currentUser?._id && listing?.sellerId && String(currentUser._id) === String(listing.sellerId));
    const alreadyReviewed = Boolean(
      currentUser?._id &&
      Array.isArray(reviews) &&
      reviews.some((rev) => String(rev.authorId) === String(currentUser._id))
    );
    const totalReviewsCount = seller?.ratingCount ?? reviews.length;

    return (
      <div className="card" style={{ background: "#f8fafc", marginTop: 20 }}>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <h4 style={{ margin: 0 }}>Pardavėjo atsiliepimai prie šio skelbimo</h4>
          <span className="badge">
            Vidurkis: {seller?.ratingAvg ?? 0} / 5 ({totalReviewsCount} atsiliepimų)
          </span>
        </div>

        {currentUser && !isOwnListing && !alreadyReviewed && (
          <form onSubmit={handleListingReviewSubmit} style={{ marginTop: 12 }}>
            <div className="row" style={{ gap: 10, marginBottom: 8, flexWrap: "wrap" }}>
              <label style={{ fontSize: 13, fontWeight: 600 }}>
                Įvertinimas (1–5):{" "}
                <select
                  aria-label="Įvertinimas nuo 1 iki 5"
                  value={reviewRating}
                  onChange={(e) => setReviewRating(Number(e.target.value))}
                  disabled={submittingReview}
                >
                  <option value={5}>5 ★ — Puikiai</option>
                  <option value={4}>4 ★ — Gerai</option>
                  <option value={3}>3 ★ — Vidutiniškai</option>
                  <option value={2}>2 ★ — Prastai</option>
                  <option value={1}>1 ★ — Labai prastai</option>
                </select>
              </label>
            </div>

            <textarea
              style={{ width: "100%" }}
              rows="2"
              placeholder="Parašykite atsiliepimą apie pardavėją ar automobilį (nebūtina)..."
              value={reviewText}
              onChange={(e) => setReviewText(e.target.value)}
              disabled={submittingReview}
            />

            {reviewError && (
              <p className="form-error" role="alert" style={{ marginTop: 6 }}>
                {reviewError}
              </p>
            )}

            <div className="row" style={{ marginTop: 8 }}>
              <button type="submit" disabled={submittingReview}>
                {submittingReview ? "Siunčiama…" : "Palikti atsiliepimą"}
              </button>
            </div>
          </form>
        )}

        {currentUser && !isOwnListing && alreadyReviewed && (
          <p className="muted" style={{ fontSize: 13, marginTop: 10 }}>
            Jūs jau pateikėte atsiliepimą šiam pardavėjui.
          </p>
        )}

        {currentUser && isOwnListing && (
          <p className="muted" style={{ fontSize: 13, marginTop: 10 }}>
            Savęs įvertinti negalima.
          </p>
        )}

        {!currentUser && (
          <p className="muted" style={{ fontSize: 13, marginTop: 10 }}>
            Norėdami palikti atsiliepimą,{" "}
            <button
              type="button"
              className="inline-button"
              onClick={() => { setAuthMode("login"); setShowAuth(true); }}
            >
              prisijunkite
            </button>.
          </p>
        )}

        <div style={{ marginTop: 14 }}>
          {reviews.length === 0 ? (
            <p className="muted" style={{ marginBottom: 0 }}>Atsiliepimų dar nėra.</p>
          ) : (
            reviews.map((rev, idx) => (
              <div
                key={rev._id || `rev-${idx}`}
                style={{
                  padding: "8px 10px",
                  background: "#ffffff",
                  borderRadius: 6,
                  border: "1px solid #e2e8f0",
                  marginBottom: 8
                }}
              >
                <div className="row" style={{ justifyContent: "space-between", fontSize: 13 }}>
                  <div>
                    <strong>{rev.authorName || "Registruotas naudotojas"}</strong>
                    <span className="badge" style={{ marginLeft: 8 }}>{rev.rating} / 5 ★</span>
                  </div>
                  <span className="muted" style={{ fontSize: 12 }}>{formatDate(rev.createdAt)}</span>
                </div>
                {rev.text ? (
                  <p style={{ margin: "6px 0 0", whiteSpace: "pre-wrap", fontSize: 14 }}>{rev.text}</p>
                ) : (
                  <p className="muted" style={{ margin: "6px 0 0", fontSize: 13 }}>Įvertinimas be komentaro.</p>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    );
  }

  function renderMessagesTab() {
    const activeConv = conversations.find((c) => String(c._id) === String(activeConversationId)) || null;
    const myId = currentUser?._id ? String(currentUser._id) : "";
    const activeOtherParty = activeConv
      ? String(activeConv.buyer?._id) === myId ? activeConv.seller : activeConv.buyer
      : null;
    const activeOtherName = activeOtherParty
      ? `${activeOtherParty.firstName || ""} ${activeOtherParty.lastName || ""}`.trim()
      : "";

    return (
      <div className="card">
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <h2 style={{ margin: 0 }}>Mano pokalbiai</h2>
          <button type="button" className="secondary" onClick={async () => {
            const list = await loadConversations();
            if (activeConversationId && list.some((conversation) =>
              String(conversation._id) === String(activeConversationId)
            )) {
              await openConversation(activeConversationId);
            }
          }}>Atnaujinti</button>
        </div>
        <form className="row" onSubmit={handleUserSearch} style={{ marginBottom: 12 }}>
          <input
            style={{ flex: "1 1 240px" }}
            placeholder="Ieškoti naudotojo pagal vardą arba miestą"
            value={userSearchQuery}
            onChange={(e) => setUserSearchQuery(e.target.value)}
            minLength={2}
          />
          <button type="submit" disabled={userSearchLoading || userSearchQuery.trim().length < 2}>
            {userSearchLoading ? "Ieškoma…" : "Naujas pokalbis"}
          </button>
        </form>
        {userSearchError && <p className="form-error" role="alert">{userSearchError}</p>}
        {!userSearchLoading && userSearchQuery.trim().length >= 2 && userSearchResults.length === 0 && !userSearchError && (
          <p className="muted">Naudotojų nerasta.</p>
        )}
        {userSearchResults.length > 0 && (
          <div className="row" style={{ marginBottom: 12 }}>
            {userSearchResults.map((user) => (
              <button
                type="button"
                key={user._id}
                className={String(selectedChatUser?._id) === String(user._id) ? "" : "secondary"}
                onClick={() => {
                  setSelectedChatUser(user);
                  setDirectMessageText("");
                }}
              >
                {[user.firstName, user.lastName].filter(Boolean).join(" ") || "Naudotojas"}
                {user.city ? ` · ${user.city}` : ""}
              </button>
            ))}
          </div>
        )}
        {selectedChatUser && (
          <form
            className="card"
            style={{ background: "#f8fafc" }}
            onSubmit={(e) => handleDirectMessageSubmit(e, selectedChatUser._id)}
          >
            <h3 style={{ marginTop: 0 }}>
              Žinutė: {[selectedChatUser.firstName, selectedChatUser.lastName].filter(Boolean).join(" ") || "Naudotojas"}
            </h3>
            <textarea
              style={{ width: "100%" }}
              rows="3"
              maxLength="4000"
              placeholder="Parašykite žinutę..."
              value={directMessageText}
              onChange={(e) => setDirectMessageText(e.target.value)}
              disabled={sendingDirectMessage}
              required
            />
            <div className="row" style={{ marginTop: 8 }}>
              <button type="submit" disabled={sendingDirectMessage || !directMessageText.trim()}>
                {sendingDirectMessage ? "Siunčiama…" : "Siųsti"}
              </button>
              <button type="button" className="secondary" onClick={() => setSelectedChatUser(null)}>
                Atšaukti
              </button>
            </div>
          </form>
        )}
        {conversations.length === 0 ? (
          <p className="muted">Pokalbių dar nėra.</p>
        ) : (
          <div className="grid" style={{ gridTemplateColumns: "minmax(240px, 1fr) minmax(300px, 1.6fr)", alignItems: "start" }}>
            <div>
              {conversations.map((c) => {
                const isSelected = String(c._id) === String(activeConversationId);
                const otherParty = myId && c.buyer?._id && String(c.buyer._id) === myId
                  ? c.seller
                  : c.buyer;
                const otherLabel = otherParty
                  ? `${otherParty.firstName || ""} ${otherParty.lastName || ""}`.trim()
                  : "";

                return (
                  <div
                    key={c._id}
                    className="card"
                    style={{
                      marginBottom: 10,
                      background: isSelected ? "#eef2ff" : "#f8fafc",
                      border: isSelected ? "1px solid #6366f1" : undefined
                    }}
                  >
                    <strong>{c.listing?.title || otherLabel || "Tiesioginis pokalbis"}</strong>
                    {c.listing && otherLabel && (
                      <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                        Pašnekovas: {otherLabel}
                      </div>
                    )}
                    <div style={{ fontSize: 13, marginTop: 4 }}>
                      {c.lastMessageText || "Nėra žinučių"}
                    </div>
                    {c.lastMessageAt && (
                      <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
                        {formatDateTime(c.lastMessageAt)}
                      </div>
                    )}
                    <div className="row" style={{ marginTop: 8 }}>
                      <button
                        type="button"
                        className={isSelected ? "" : "secondary"}
                        style={{ padding: "5px 10px", fontSize: 13 }}
                        onClick={() => openConversation(c._id)}
                      >
                        {isSelected ? "Atidaryta" : "Atidaryti pokalbį"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="card" style={{ background: "#f8fafc", marginBottom: 0 }}>
              {activeConv ? (
                <>
                  <div className="row" style={{ justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                    <div>
                      <h3 style={{ margin: 0 }}>{activeConv.listing?.title || activeOtherName || "Tiesioginis pokalbis"}</h3>
                      {hasValue(activeConv.listing?.price) && (
                        <span className="muted" style={{ fontSize: 13 }}>{activeConv.listing.price} €</span>
                      )}
                    </div>
                    {activeConv.listing?._id && (
                      <button
                        type="button"
                        className="secondary"
                        style={{ padding: "5px 10px", fontSize: 13 }}
                        onClick={() => {
                          setTab("browse");
                          openListing(activeConv.listing._id);
                        }}
                      >
                        Skelbimas
                      </button>
                    )}
                  </div>

                  <div
                    style={{
                      maxHeight: 340,
                      overflowY: "auto",
                      padding: 10,
                      background: "#ffffff",
                      borderRadius: 8,
                      border: "1px solid #e2e8f0",
                      marginBottom: 12
                    }}
                  >
                    {messagesLoading ? (
                      <p className="muted">Kraunama žinučių istorija…</p>
                    ) : conversationMessages.length === 0 ? (
                      <p className="muted">Šiame pokalbyje žinučių dar nėra.</p>
                    ) : (
                      conversationMessages.map((m, idx) => {
                        const isMine = myId && String(m.senderId) === myId;
                        return (
                          <div
                            key={m._id || idx}
                            style={{
                              padding: "8px 10px",
                              borderRadius: 6,
                              marginBottom: 8,
                              background: isMine ? "#eff6ff" : "#f1f5f9"
                            }}
                          >
                            <div className="row" style={{ justifyContent: "space-between", fontSize: 12 }}>
                              <strong>{isMine ? "Jūs" : "Pašnekovas"}</strong>
                              <span className="muted">{formatDateTime(m.createdAt)}</span>
                            </div>
                            <div style={{ marginTop: 4, whiteSpace: "pre-wrap" }}>{m.text}</div>
                          </div>
                        );
                      })
                    )}
                  </div>

                  <form onSubmit={handleSendReply} className="row" style={{ gap: 8 }}>
                    <input
                      style={{ flex: 1 }}
                      placeholder="Rašyti atsakymą…"
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      disabled={sendingReply}
                    />
                    <button type="submit" disabled={sendingReply || !replyText.trim()}>
                      {sendingReply ? "Siunčiama…" : "Siųsti"}
                    </button>
                  </form>
                </>
              ) : (
                <p className="muted">Pasirinkite pokalbį kairėje, kad matytumėte žinučių istoriją.</p>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  function renderAnalytics() {
    const d = analytics || {};
    const rate = d.viewToFavoriteRate || {};
    const viewsCount = Number(rate.views ?? 0);
    const favsCount = Number(rate.favoritesAdded ?? 0);
    const computedRatePct = viewsCount > 0
      ? Math.round((favsCount / viewsCount) * 10000) / 100
      : Number(rate.favoriteRatePct ?? 0);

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

    const periodActivityRows = mergeSeriesByPeriod(
      viewsSeries,
      listingsSeries,
      "views",
      "listings"
    );

    const topMakesChartRows = topMakesList.map((r) => ({
      label: r._id || r.make || "Nenurodyta",
      views: Number(r.views ?? 0),
      phoneClicks: Number(r.phoneClicks ?? 0)
    }));

    const avgPriceChartRows = avgPriceList.slice(0, 10).map((r) => ({
      label: r._id || r.make || "Nenurodyta",
      avgPrice: Number(r.avgPrice ?? 0)
    }));

    const userActivityChartRows = mergeSeriesByPeriod(
      registrations,
      logins,
      "newUsers",
      "activeLogins"
    );

    const unitLabel = UNIT_LABELS[analyticsParams.unit] || analyticsParams.unit;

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

        <div className="conversion-box">
          <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 8 }}>
            <div>
              <h3 style={{ margin: 0 }}>
                Susidomėjimo konversija į mėgstamiausius ({analyticsParams.days} d.)
              </h3>
              <p className="conversion-box__desc">
                <strong>Ką tai rodo?</strong> Tai procentinė dalis, kokia dalis skelbimų peržiūrų virto įdėjimu į mėgstamiausius.
                Skaičiuojama: <code>(Įdėta į mėgstamiausius ÷ Peržiūros) × 100 %</code>.
                Pavyzdžiui, 25 % reiškia, kad maždaug kas ketvirta peržiūra paskatino naudotoją išsisaugoti automobilį.
              </p>
            </div>
            <div className="conversion-box__stat">
              {computedRatePct} %
            </div>
          </div>

          <div className="row" style={{ flexWrap: "wrap", gap: 8, marginTop: 10 }}>
            <span className="badge">Skelbimų peržiūros: {viewsCount}</span>
            <span className="badge">Įdėta į mėgstamiausius: {favsCount}</span>
            <span className="badge">Konversija: {computedRatePct} %</span>
          </div>
        </div>

        <h3 style={{ marginTop: 22 }}>Grafikai pagal pasirinktus duomenis</h3>
        <div className="charts-grid">
          <GroupedBarChart
            title={`Peržiūros ir nauji skelbimai (${unitLabel}, ${analyticsParams.days} d.)`}
            subtitle="Palyginama, kiek buvo skelbimų peržiūrų ir kiek sukurta naujų skelbimų."
            rows={periodActivityRows}
            seriesA={{ key: "views", label: "Peržiūros", color: "#2563eb" }}
            seriesB={{ key: "listings", label: "Nauji skelbimai", color: "#0d9488" }}
          />

          <GroupedBarChart
            title={`Populiariausios markės (${analyticsParams.days} d.)`}
            subtitle="Peržiūros ir paspaudimai parodyti telefono numerį pagal markę."
            rows={topMakesChartRows}
            seriesA={{ key: "views", label: "Peržiūros", color: "#1d4ed8" }}
            seriesB={{ key: "phoneClicks", label: "Tel. paspaudimai", color: "#d97706" }}
          />

          <HorizontalBarChart
            title="Vidutinė kaina pagal markę (aktyvūs skelbimai)"
            subtitle="Padeda greitai palyginti markių kainų lygį."
            rows={avgPriceChartRows}
            valueKey="avgPrice"
            color="#3b82f6"
            suffix=" €"
          />

          <GroupedBarChart
            title={`Naudotojų aktyvumas (${unitLabel}, ${analyticsParams.days} d.)`}
            subtitle="Naujų naudotojų registracijos ir aktyvūs prisijungimai."
            rows={userActivityChartRows}
            seriesA={{ key: "newUsers", label: "Nauji naudotojai", color: "#7c3aed" }}
            seriesB={{ key: "activeLogins", label: "Prisijungimai", color: "#059669" }}
          />
        </div>

        <h3 style={{ marginTop: 24 }}>Populiariausios markės (peržiūros / tel. paspaudimai)</h3>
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

        <h3 style={{ marginTop: 20 }}>Dinamika pagal laikotarpį ({unitLabel})</h3>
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

        <h3 style={{ marginTop: 20 }}>Naudotojų aktyvumas ({unitLabel}, {analyticsParams.days} d.)</h3>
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

  const activeAdvancedCount = [
    filters.gearbox,
    filters.drivetrain,
    filters.condition,
    filters.city,
    filters.powerKwMin,
    filters.powerKwMax,
    filters.engineVolumeMin,
    filters.engineVolumeMax,
    filters.firstRegCountry
  ].filter((val) => val !== "" && val !== undefined && val !== null).length;

  const currentPage = Number(listingsData.page) || Number(filters.page) || 1;
  const totalPages = Math.max(1, Number(listingsData.pages) || 1);
  const pageNumbers = getPageNumbers(currentPage, totalPages);
  const selectedListing = selected?.listing;
  const selectedSeller = selected?.seller;
  const selectedImages = selectedListing ? getImageItems(selectedListing) : [];
  const safeMyListings = Array.isArray(myListings) ? myListings : [];
  const searchHistory = savedSearches;

  return (
    <div>
      <header className="site-header">
        <h1>Autoportalas</h1>
        <nav className="site-nav">
          <button className={tab === "browse" ? "" : "secondary"} onClick={() => { setSelected(null); setDetailError(""); setTab("browse"); }}>Skelbimai</button>
          <button className={tab === "analytics" ? "" : "secondary"} onClick={() => setTab("analytics")}>Analitika</button>
          {isAdmin && (
            <button className={tab === "admin" ? "" : "secondary"} onClick={() => setTab("admin")}>Admin skundai</button>
          )}
        </nav>
        <div className="site-header__actions">
          {currentUser ? (
            <>
              <button
                className={tab === "create" ? "" : "secondary"}
                onClick={() => setTab("create")}
              >
                + Įdėti skelbimą
              </button>
              <button
                type="button"
                className={`header-icon${tab === "favorites" ? " header-icon--active" : ""}`}
                aria-label="Mėgstamiausi"
                title="Mėgstamiausi"
                onClick={() => setTab("favorites")}
              >
                ♡
              </button>
              <button
                type="button"
                className={`header-icon${tab === "messages" ? " header-icon--active" : ""}`}
                aria-label={`Žinutės, ${conversations.length} pokalbių`}
                title="Žinutės"
                onClick={() => setTab("messages")}
              >
                ✉
                {conversations.length > 0 && (
                  <span className="header-icon__count">{conversations.length}</span>
                )}
              </button>
              <div
                className="account-menu"
                onBlur={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget)) setShowAccountMenu(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setShowAccountMenu(false);
                }}
              >
                <button
                  type="button"
                  className="secondary account-menu__toggle"
                  aria-haspopup="menu"
                  aria-expanded={showAccountMenu}
                  onClick={() => setShowAccountMenu((open) => !open)}
                >
                  {currentUser.firstName} {currentUser.lastName ? `${currentUser.lastName.charAt(0)}.` : ""}
                  <span aria-hidden="true">▾</span>
                </button>
                {showAccountMenu && (
                  <div className="account-menu__items" role="menu">
                    <button type="button" role="menuitem" onClick={() => {
                      setShowAccountMenu(false);
                      openUserProfile(currentUser._id);
                    }}>Mano profilis</button>
                    <button type="button" role="menuitem" onClick={() => {
                      setShowAccountMenu(false);
                      setTab("myListings");
                      loadMyListings(token);
                    }}>Mano skelbimai</button>
                    <button type="button" role="menuitem" onClick={() => {
                      setShowAccountMenu(false);
                      downloadArchive();
                    }}>Mano archyvas</button>
                    <div className="account-menu__divider" role="separator" />
                    <button type="button" role="menuitem" onClick={() => {
                      setShowAccountMenu(false);
                      handleLogout();
                    }}>Atsijungti</button>
                  </div>
                )}
              </div>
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
                <div className="saved-search-input">
                  <input
                    style={{ minWidth: 0, width: "100%" }}
                    placeholder="Paieška (pvz. audi, hibridas)..."
                    value={filters.q}
                    aria-label="Automobilio paieška"
                    aria-autocomplete="list"
                    aria-expanded={showSearchHistory && searchHistory.length > 0}
                    onFocus={() => setShowSearchHistory(true)}
                    onBlur={() => window.setTimeout(() => setShowSearchHistory(false), 120)}
                    onChange={(e) => setFilters({ ...filters, q: e.target.value, page: 1 })}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        setShowSearchHistory(false);
                        saveCurrentSearch();
                      }
                    }}
                  />
                  {showSearchHistory && searchHistory.length > 0 && (
                    <div className="saved-search-suggestions" role="listbox" aria-label="Paieškų istorija">
                      <div className="saved-search-suggestions__title">Paieškų istorija</div>
                      {searchHistory.map((search) => {
                        const savedFilters = search.filters || search.criteria || {};
                        const query = savedFilters.q || [savedFilters.make, savedFilters.model].filter(Boolean).join(" ") || search.name;
                        return (
                          <div key={search._id} className="search-history-item">
                            <button
                              type="button"
                              className="saved-search-suggestion"
                              role="option"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => {
                                setFilters((prev) => ({ ...prev, q: query, page: 1 }));
                                setShowSearchHistory(false);
                              }}
                            >
                              <strong>{query}</strong>
                            </button>
                            <button
                              type="button"
                              className="search-history-delete"
                              aria-label={`Ištrinti paiešką ${query}`}
                              title="Ištrinti iš istorijos"
                              onClick={() => deleteSavedSearch(search)}
                            >
                              ×
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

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

                <div>
                  <input
                    style={{ minWidth: 0, width: "100%" }}
                    value={filters.model}
                    placeholder="Modelis (pvz. A4)"
                    aria-label="Automobilio modelis"
                    onChange={(e) => {
                      setFilters({ ...filters, model: e.target.value, page: 1 });
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        saveCurrentSearch();
                      }
                    }}
                  />
                </div>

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
                  marginTop: 10,
                  alignItems: "center"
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

              <div className="row" style={{ justifyContent: "space-between", marginTop: 10, gap: 10 }}>
                <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <span style={{ fontWeight: 600, fontSize: 13 }}>Būsenos filtras:</span>
                  <button
                    type="button"
                    className={`sort-pill ${filters.status === "sold" ? "sort-pill--active" : "secondary"}`}
                    aria-pressed={filters.status === "sold"}
                    onClick={() =>
                      setFilters((prev) => ({
                        ...prev,
                        status: prev.status === "sold" ? "active" : "sold",
                        sort: prev.sort === "sold_desc" ? "newest" : prev.sort,
                        page: 1
                      }))
                    }
                  >
                    {filters.status === "sold" ? "✓ Parduoti automobiliai (tik parduoti)" : "Parduoti automobiliai"}
                  </button>

                  <button
                    type="button"
                    className={`sort-pill ${showAdvancedFilters ? "sort-pill--active" : "secondary"}`}
                    aria-expanded={showAdvancedFilters}
                    onClick={() => setShowAdvancedFilters((prev) => !prev)}
                  >
                    {showAdvancedFilters ? "▲ Slėpti išplėstinę paiešką" : "▼ Išplėstinė paieška"}
                    {activeAdvancedCount > 0 ? ` (${activeAdvancedCount})` : ""}
                  </button>
                </div>

                <button
                  type="button"
                  className="secondary"
                  onClick={() => setFilters(INITIAL_FILTERS)}
                >
                  Išvalyti filtrus
                </button>
              </div>

              {showAdvancedFilters && (
                <div className="advanced-filters" aria-label="Išplėstiniai automobilio filtrai">
                  <div className="advanced-filters__grid">
                    <select
                      aria-label="Pavarų dėžė"
                      value={filters.gearbox}
                      onChange={(e) => setFilters({ ...filters, gearbox: e.target.value, page: 1 })}
                    >
                      <option value="">Pavarų dėžė (visos)</option>
                      {Object.entries(GEARBOX_LABELS).map(([val, label]) => (
                        <option key={val} value={val}>{label}</option>
                      ))}
                    </select>

                    <select
                      aria-label="Varantieji ratai"
                      value={filters.drivetrain}
                      onChange={(e) => setFilters({ ...filters, drivetrain: e.target.value, page: 1 })}
                    >
                      <option value="">Varantieji ratai (visi)</option>
                      {Object.entries(DRIVETRAIN_LABELS)
                        .filter(([k]) => k !== "unspecified")
                        .map(([val, label]) => (
                          <option key={val} value={val}>{label}</option>
                        ))}
                    </select>

                    <select
                      aria-label="Automobilio būklė"
                      value={filters.condition}
                      onChange={(e) => setFilters({ ...filters, condition: e.target.value, page: 1 })}
                    >
                      <option value="">Būklė (visos)</option>
                      {Object.entries(CONDITION_LABELS)
                        .filter(([k]) => k !== "unspecified")
                        .map(([val, label]) => (
                          <option key={val} value={val}>{label}</option>
                        ))}
                    </select>

                    <input
                      placeholder="Miestas (pvz. Vilnius)"
                      aria-label="Miestas"
                      value={filters.city}
                      onChange={(e) => setFilters({ ...filters, city: e.target.value, page: 1 })}
                    />

                    <input
                      placeholder="Pirmoji registracija (šalis)"
                      aria-label="Pirmoji registracija (šalis)"
                      value={filters.firstRegCountry}
                      onChange={(e) => setFilters({ ...filters, firstRegCountry: e.target.value, page: 1 })}
                    />
                  </div>

                  <div className="advanced-filters__ranges">
                    <div className="row" style={{ gap: 6, alignItems: "center", flexWrap: "nowrap", minWidth: 0 }}>
                      <span style={{ fontWeight: 600, fontSize: 13, whiteSpace: "nowrap" }}>Galia (kW):</span>
                      <input
                        type="number"
                        placeholder="Nuo"
                        aria-label="Galia nuo (kW)"
                        value={filters.powerKwMin}
                        onChange={(e) => setFilters({ ...filters, powerKwMin: e.target.value, page: 1 })}
                        style={{ minWidth: 0, flex: "1 1 0", width: "auto" }}
                      />
                      <input
                        type="number"
                        placeholder="Iki"
                        aria-label="Galia iki (kW)"
                        value={filters.powerKwMax}
                        onChange={(e) => setFilters({ ...filters, powerKwMax: e.target.value, page: 1 })}
                        style={{ minWidth: 0, flex: "1 1 0", width: "auto" }}
                      />
                    </div>

                    <div className="row" style={{ gap: 6, alignItems: "center", flexWrap: "nowrap", minWidth: 0 }}>
                      <span style={{ fontWeight: 600, fontSize: 13, whiteSpace: "nowrap" }}>Tūris (l):</span>
                      <input
                        type="number"
                        step="0.1"
                        placeholder="Nuo"
                        aria-label="Variklio tūris nuo (l)"
                        value={filters.engineVolumeMin}
                        onChange={(e) => setFilters({ ...filters, engineVolumeMin: e.target.value, page: 1 })}
                        style={{ minWidth: 0, flex: "1 1 0", width: "auto" }}
                      />
                      <input
                        type="number"
                        step="0.1"
                        placeholder="Iki"
                        aria-label="Variklio tūris iki (l)"
                        value={filters.engineVolumeMax}
                        onChange={(e) => setFilters({ ...filters, engineVolumeMax: e.target.value, page: 1 })}
                        style={{ minWidth: 0, flex: "1 1 0", width: "auto" }}
                      />
                    </div>
                  </div>
                </div>
              )}

              <div className="sort-bar">
                <div
                  className="sort-menu"
                  onBlur={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget)) setShowSortOptions(false);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setShowSortOptions(false);
                  }}
                >
                  <button
                    type="button"
                    className="secondary sort-menu__toggle"
                    aria-label={`Rikiavimas: ${SORT_PRESETS.find((preset) => preset.id === filters.sort)?.label || "Naujausi skelbimai"}`}
                    aria-haspopup="menu"
                    aria-expanded={showSortOptions}
                    onClick={() => setShowSortOptions((open) => !open)}
                  >
                    <span className="sort-menu__icon" aria-hidden="true">⇅</span>
                    <span>Rikiavimas</span>
                    <span className="sort-menu__current">
                      {SORT_PRESETS.find((preset) => preset.id === filters.sort)?.label || "Naujausi skelbimai"}
                    </span>
                    <span aria-hidden="true">▾</span>
                  </button>
                  {showSortOptions && (
                    <div className="sort-menu__options" role="menu" aria-label="Rikiuoti skelbimus">
                      {SORT_PRESETS.map((preset) => {
                        const active = filters.sort === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            role="menuitemradio"
                            aria-checked={active}
                            className={`sort-menu__option${active ? " sort-menu__option--active" : ""}`}
                            onClick={() => {
                              setFilters((prev) => ({ ...prev, sort: preset.id, page: 1 }));
                              setShowSortOptions(false);
                            }}
                          >
                            {preset.label}
                            {active && <span aria-hidden="true">✓</span>}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              <div style={{ marginTop: 10 }}>
                <span className="badge">Rasta: {listingsData.total}</span>
                <span className="badge">Puslapis {currentPage} iš {totalPages}</span>
                {listingsData.cache && <span className="badge cache">Šaltinis: {listingsData.cache}</span>}
                <button className="secondary" style={{ marginLeft: 8 }} onClick={saveCurrentSearch}>
                  Ieškoti
                </button>
              </div>
            </div>

            <div className="listing-list">
              {listingsData.items?.map((l) => {
                const isFav = favoriteIds.has(String(l._id));
                const isToggling = togglingFavoriteId === String(l._id);
                const isSold = l.status === "sold";
                const sellerIdStr = l.sellerId ? String(l.sellerId) : "";
                return (
                  <div
                    key={l._id}
                    className={`card listing-item-row ${isSold ? "listing-card--sold" : ""}`}
                  >
                    {renderListingThumbnails(l)}
                    {renderListingCardBody(
                      l,
                      <>
                        <button onClick={() => openListing(l._id)}>Peržiūrėti</button>
                        {sellerIdStr && (
                          <button
                            type="button"
                            className="secondary"
                            onClick={() => openUserProfile(sellerIdStr)}
                          >
                            Pardavėjo profilis
                          </button>
                        )}
                        {currentUser ? (
                          <button
                            type="button"
                            disabled={isToggling}
                            aria-pressed={isFav}
                            className={isFav ? "favorite-btn--active" : "secondary"}
                            onClick={() => handleFavoriteClick(l._id)}
                          >
                            {isFav ? "♥ Įsiminta" : "♥ Įsiminti"}
                          </button>
                        ) : (
                          <button className="secondary" onClick={() => { setAuthMode("login"); setShowAuth(true); }}>Prisijunkite norėdami įsiminti</button>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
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
            {renderCarFields(editCar, setEditCar, editImageUrl, setEditImageUrl, "edit")}
            <div className="row" style={{ marginTop: 10 }}>
              <button type="submit" disabled={uploadingImages}>Išsaugoti pakeitimus</button>
              <button type="button" className="secondary" onClick={() => {
                setEditingListingId("");
                setEditCar(null);
                setEditImageUrl("");
                setActionError("");
              }}>Atšaukti</button>
            </div>
          </form>
        )}

        {tab === "browse" && selectedListing && !editingListingId && (
          <div className={`card ${selectedListing.status === "sold" ? "listing-card--sold" : ""}`}>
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
                    <div key={`${idx}-${img.url.slice(0, 32)}`} className="card" style={{ marginBottom: 0, padding: 8 }}>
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

            {(selectedSeller || selectedListing.sellerId) && (
              <div className="card" style={{ background: "#f8fafc", margin: "16px 0" }}>
                <div className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <h4 style={{ margin: 0 }}>Pardavėjas</h4>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => openUserProfile(selectedSeller?._id || selectedListing.sellerId)}
                  >
                    Atidaryti pardavėjo profilį
                  </button>
                </div>
                {selectedSeller && (
                  <>
                    <p style={{ margin: "8px 0 4px" }}>
                      <strong>{selectedSeller.firstName} {selectedSeller.lastName}</strong>
                      {selectedSeller.sellerType === "company" && selectedSeller.companyName ? ` (${selectedSeller.companyName})` : ""}
                      {selectedSeller.sellerType ? ` · ${selectedSeller.sellerType === "company" ? "Įmonė" : "Privatus"}` : ""}
                      {selectedSeller.city ? ` · ${selectedSeller.city}` : ""}
                    </p>
                    {hasValue(selectedSeller.ratingAvg) && (
                      <p className="muted" style={{ margin: "4px 0 0", fontSize: 13 }}>
                        Įvertinimas: {selectedSeller.ratingAvg} / 5 ({selectedSeller.ratingCount || 0} atsiliepimų)
                      </p>
                    )}
                  </>
                )}
              </div>
            )}

            <div className="row" style={{ margin: "12px 0" }}>
              {String(currentUser?._id) !== String(selectedListing.sellerId) && (
                <button onClick={async () => {
                  const r = await api(`/api/listings/${selectedListing._id}/phone-click`, { method: "POST" });
                  if (r.error) setActionError(r.error);
                  else setPhoneShown(r.phone);
                }}>{phoneShown || "Rodyti telefono numerį"}</button>
              )}

              {String(currentUser?._id) === String(selectedListing.sellerId) && (
                <>
                  {selectedListing.status !== "sold" && selectedListing.status !== "removed" && (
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
                      <button className="danger" onClick={() => handleMarkSold(selectedListing._id)}>
                        Pažymėti „Parduota“
                      </button>
                    </>
                  )}
                  {selectedListing.status !== "removed" && (
                    <button className="danger" onClick={() => handleDeleteListing(selectedListing._id)}>
                      Pašalinti skelbimą
                    </button>
                  )}
                </>
              )}

              {currentUser && String(currentUser._id) !== String(selectedListing.sellerId) && (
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

            {currentUser && String(currentUser._id) !== String(selectedListing.sellerId) ? (
              <div style={{ marginTop: 12 }}>
                <h4>Parašyti pardavėjui ({selectedSeller?.firstName})</h4>
                <form className="row" onSubmit={(e) => handleListingMessageSubmit(e, selectedListing._id)}>
                  <input
                    style={{ flex: 1 }}
                    placeholder="Jūsų žinutė..."
                    value={msgText}
                    onChange={(e) => setMsgText(e.target.value)}
                    disabled={sendingListingMessage}
                    required
                  />
                  <button type="submit" disabled={sendingListingMessage || !msgText.trim()}>
                    {sendingListingMessage ? "Siunčiama…" : "Siųsti"}
                  </button>
                </form>
              </div>
            ) : !currentUser ? (
              <p className="muted">
                Norėdami parašyti pardavėjui,{" "}
                <button className="inline-button" onClick={() => { setAuthMode("login"); setShowAuth(true); }}>prisijunkite</button>.
              </p>
            ) : null}

            {renderListingReviewsSection(selectedListing, selectedSeller)}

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

        {tab === "profile" && renderProfileTab()}

        {tab === "create" && (
          <form className="card" onSubmit={handleCreateListing}>
            <h2>Naujas automobilio skelbimas</h2>
            {renderCarFields(newCar, setNewCar, newImageUrl, setNewImageUrl, "create")}
            <button style={{ marginTop: 10 }} type="submit" disabled={uploadingImages}>Publikuoti skelbimą</button>
          </form>
        )}

        {tab === "myListings" && (
          <div className="card">
            <div className="row" style={{ justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <h2 style={{ margin: 0 }}>Mano skelbimai</h2>
              <button type="button" className="secondary" onClick={() => loadMyListings(token)}>
                Atnaujinti
              </button>
            </div>
            {myListingsDebug && (
              <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
                {myListingsDebug}
              </p>
            )}
            {myListingsLoading && <p className="muted">Kraunami skelbimai…</p>}
            {!myListingsLoading && safeMyListings.length === 0 && <p className="muted">Jūs dar neturite skelbimų.</p>}

            <div className="listing-list">
              {safeMyListings.map((listing) => {
                const isSold = listing.status === "sold";
                return (
                  <div
                    key={listing._id}
                    className={`card listing-item-row ${isSold ? "listing-card--sold" : ""}`}
                  >
                    {renderListingThumbnails(listing)}
                    {renderListingCardBody(
                      listing,
                      <>
                        <button className="secondary" onClick={() => {
                          setTab("browse");
                          openListing(listing._id);
                        }}>Peržiūrėti</button>
                        {listing.status !== "sold" && (
                          <button onClick={async () => {
                            setTab("browse");
                            await openListing(listing._id);
                            startEditing(listing);
                          }}>Redaguoti</button>
                        )}
                        {listing.status === "active" && (
                          <button className="danger" onClick={() => handleMarkSold(listing._id)}>
                            Pažymėti „Parduota“
                          </button>
                        )}
                        <button className="danger" onClick={() => handleDeleteListing(listing._id)}>
                          Pašalinti
                        </button>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {tab === "favorites" && (
          <div className="card">
            <div className="row" style={{ justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <h2 style={{ margin: 0 }}>Mano mėgstamiausi skelbimai</h2>
              <button type="button" className="secondary" onClick={() => loadFavoritesList(token)}>
                Atnaujinti
              </button>
            </div>

            {favoritesLoading && <p className="muted">Kraunami mėgstamiausi skelbimai…</p>}
            {!favoritesLoading && favoritesError && (
              <p className="form-error" role="alert">{favoritesError}</p>
            )}
            {!favoritesLoading && !favoritesError && favorites.length === 0 && (
              <p className="muted">Mėgstamiausių skelbimų sąrašas tuščias.</p>
            )}

            {!favoritesLoading &&
              favorites.map((f, idx) => {
                const listingId = getFavoriteListingId(f);
                const title = f.listing?.title || (listingId ? `Skelbimas #${listingId}` : "Skelbimas nebepasiekiamas");
                const price = f.listing?.price;

                return (
                  <div
                    key={f._id || listingId || `fav-${idx}`}
                    className="row"
                    style={{ justifyContent: "space-between", padding: "8px 0", borderBottom: "1px solid #eee" }}
                  >
                    <span>
                      <strong>{title}</strong>
                      {hasValue(price) ? ` — ${price} €` : ""}
                    </span>
                    <div className="row">
                      {listingId && (
                        <button
                          type="button"
                          onClick={() => {
                            setTab("browse");
                            openListing(listingId);
                          }}
                        >
                          Peržiūrėti
                        </button>
                      )}
                      {listingId && (
                        <button
                          type="button"
                          className="danger"
                          onClick={async () => {
                            const r = await api(`/api/favorites/${listingId}`, { method: "DELETE" });
                            if (r.error) {
                              setActionError(r.error);
                              return;
                            }
                            setActionError("");
                            setFavoriteIds((prev) => {
                              const next = new Set(prev);
                              next.delete(String(listingId));
                              return next;
                            });
                            await loadFavoritesList(token);
                          }}
                        >
                          Pašalinti
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
          </div>
        )}

        {tab === "savedSearches" && (
          <div className="card">
            <div className="row" style={{ justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <h2 style={{ margin: 0 }}>Išsaugotos paieškos</h2>
              <button type="button" className="secondary" onClick={() => {
                loadSavedSearches(token);
                loadNotifications(token);
              }}>Atnaujinti</button>
            </div>

            {savedSearchesLoading && <p className="muted">Kraunamos išsaugotos paieškos…</p>}
            {!savedSearchesLoading && savedSearchesError && (
              <p className="form-error" role="alert">{savedSearchesError}</p>
            )}
            {!savedSearchesLoading && !savedSearchesError && savedSearches.length === 0 && (
              <p className="muted">Išsaugotų paieškų nėra. Išsaugokite ją skelbimų paieškos puslapyje.</p>
            )}

            {!savedSearchesLoading && savedSearches.map((search, idx) => {
              const searchId = String(search._id || "");
              const filtersToApply = search.filters || search.criteria || {};
              return (
                <div key={searchId || `search-${idx}`} style={{ padding: "10px 0", borderBottom: "1px solid #eee" }}>
                  <div className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: 12 }}>
                    <div>
                      <strong>{search.name || "Mano paieška"}</strong>
                      <div className="muted" style={{ marginTop: 4 }}>
                        Dažnis: {search.frequency === "instant" ? "Iš karto" : search.frequency === "weekly" ? "Kartą per savaitę" : "Kartą per dieną"}
                        {" · "}Pranešimai: {search.notify !== false ? "įjungti" : "išjungti"}
                      </div>
                    </div>
                    <div className="row" style={{ gap: 6 }}>
                      <button type="button" onClick={() => {
                        setFilters((prev) => ({
                          ...prev,
                          q: filtersToApply.q || "",
                          make: filtersToApply.make || "",
                          model: filtersToApply.model || "",
                          yearMin: filtersToApply.yearMin ?? "",
                          yearMax: filtersToApply.yearMax ?? "",
                          priceMin: filtersToApply.priceMin ?? "",
                          priceMax: filtersToApply.priceMax ?? "",
                          mileageMin: filtersToApply.mileageMin ?? "",
                          mileageMax: filtersToApply.mileageMax ?? "",
                          fuel: filtersToApply.fuel || "",
                          bodyType: filtersToApply.bodyType || "",
                          gearbox: filtersToApply.gearbox || "",
                          drivetrain: filtersToApply.drivetrain || "",
                          condition: filtersToApply.condition || "",
                          city: filtersToApply.city || "",
                          powerKwMin: filtersToApply.powerKwMin ?? "",
                          powerKwMax: filtersToApply.powerKwMax ?? "",
                          engineVolumeMin: filtersToApply.engineVolumeMin ?? "",
                          engineVolumeMax: filtersToApply.engineVolumeMax ?? "",
                          firstRegCountry: filtersToApply.firstRegCountry || "",
                          page: 1
                        }));
                        setSelected(null);
                        setDetailError("");
                        setTab("browse");
                        window.scrollTo({ top: 0, behavior: "smooth" });
                      }}>Taikyti</button>
                      <button type="button" className="secondary" onClick={async () => {
                        const r = await api(`/api/saved-searches/${searchId}`, {
                          method: "PATCH",
                          body: JSON.stringify({ notify: search.notify === false })
                        });
                        if (r.error) setActionError(r.error);
                        else await loadSavedSearches(token);
                      }}>{search.notify === false ? "Įjungti" : "Išjungti"}</button>
                      <button type="button" className="danger" onClick={async () => {
                        if (!window.confirm(`Ištrinti paiešką „${search.name || "Mano paieška"}“?`)) return;
                        const r = await api(`/api/saved-searches/${searchId}`, { method: "DELETE" });
                        if (r.error) setActionError(r.error);
                        else await loadSavedSearches(token);
                      }}>Ištrinti</button>
                    </div>
                  </div>
                </div>
              );
            })}

            <h3 style={{ marginTop: 24 }}>Pranešimai apie naujus atitikimus</h3>
            {notificationsLoading && <p className="muted">Kraunami pranešimai…</p>}
            {!notificationsLoading && notificationsError && (
              <p className="form-error" role="alert">{notificationsError}</p>
            )}
            {!notificationsLoading && !notificationsError && notifications.length === 0 && (
              <p className="muted">Pranešimų nėra.</p>
            )}
            {!notificationsLoading && notifications.map((item, idx) => (
              <div key={item._id || `notification-${idx}`} className="row" style={{
                justifyContent: "space-between",
                padding: "8px 0",
                borderBottom: "1px solid #eee",
                opacity: item.isRead ? 0.65 : 1
              }}>
                <span>
                  {item.type === "saved_search_match" ? (
                    <>
                      <strong>Naujas atitikimas: {item.data?.title || "skelbimas"}</strong>
                      {hasValue(item.data?.price) ? ` — ${item.data.price} €` : ""}
                      {item.data?.searchName ? ` (${item.data.searchName})` : ""}
                    </>
                  ) : (
                    <strong>{item.type || "Pranešimas"}</strong>
                  )}
                  <div className="muted">{formatDateTime(item.createdAt)}</div>
                </span>
                <div className="row">
                  {item.data?.listingId && (
                    <button type="button" onClick={() => {
                      setTab("browse");
                      openListing(item.data.listingId);
                    }}>Peržiūrėti</button>
                  )}
                  {!item.isRead && (
                    <button type="button" className="secondary" onClick={async () => {
                      const r = await api(`/api/notifications/${item._id}/read`, { method: "PATCH" });
                      if (r.error) setActionError(r.error);
                      else {
                        setNotifications((prev) => prev.map((n) =>
                          String(n._id) === String(item._id) ? { ...n, isRead: true } : n
                        ));
                      }
                    }}>Pažymėti skaitytu</button>
                  )}
                  <button type="button" className="danger" onClick={async () => {
                    const r = await api(`/api/notifications/${item._id}`, { method: "DELETE" });
                    if (r.error) setActionError(r.error);
                    else setNotifications((prev) => prev.filter((n) => String(n._id) !== String(item._id)));
                  }}>Ištrinti</button>
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === "messages" && renderMessagesTab()}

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
                      api("/api/admin/reports").then((list) => {
                        if (Array.isArray(list)) setReports(list);
                      });
                    }}>Slėpti skelbimą</button>
                    <button className="secondary" onClick={async () => {
                      const resData = await api(`/api/admin/reports/${r._id}/resolve`, {
                        method: "POST",
                        body: JSON.stringify({ decision: "no_action", adminNote: "Atmesta" })
                      });
                      if (resData.error) { setActionError(resData.error); return; }
                      setActionError("");
                      api("/api/admin/reports").then((list) => {
                        if (Array.isArray(list)) setReports(list);
                      });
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