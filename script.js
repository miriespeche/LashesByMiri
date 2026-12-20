let WHATSAPP_NUMBER = String(localStorage.getItem("miri_wa_number") || "5491144123280").replace(/\D/g, "") || "5491144123280";
const DEFAULT_MESSAGE = "Hola, quiero reservar un turno para extensiones de pestañas";
let BANK_ALIAS = localStorage.getItem("miri_mp_link") || "mirandaespeche";
let BANK_NAME = "Miranda Espeche";

// --- Estructura de Horarios (Soporte Multi-estudio) ---
const DEFAULT_SLOTS = ["09:00", "10:00", "11:00", "12:00", "14:00", "15:00", "16:00", "17:00", "18:00"];

const loadWorkSlots = () => {
  const saved = localStorage.getItem("miri_work_slots");
  if (!saved) return { "Monserrat": [...DEFAULT_SLOTS], "José Marmol": [...DEFAULT_SLOTS] };
  try {
    const parsed = JSON.parse(saved);
    // Compatibilidad con formato antiguo (array simple)
    if (Array.isArray(parsed)) return { "Monserrat": parsed, "José Marmol": [...DEFAULT_SLOTS] };
    return parsed;
  } catch (e) {
    return { "Monserrat": [...DEFAULT_SLOTS], "José Marmol": [...DEFAULT_SLOTS] };
  }
};

let WORK_SLOTS = loadWorkSlots();
let CUSTOM_WORK_DAYS = JSON.parse(localStorage.getItem("miri_custom_days") || "{}");

// --- Bloqueo de meses / desbloqueo de días ---
// CLOSED_MONTHS["9/2026"] = true (cerrado) | false (abierto explícito). Si no está definido, aplica CLOSED_DEFAULT.
// UNLOCKED_DAYS["23/9/2026"] = true: día habilitado dentro de un mes cerrado.
const safeParse = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key) || "") ?? fallback; } catch (e) { return fallback; } };
let CLOSED_MONTHS = safeParse("miri_closed_months", {});
let UNLOCKED_DAYS = safeParse("miri_unlocked_days", {});
let CLOSED_DEFAULT = localStorage.getItem("miri_closed_default") === "1";

const monthKeyOf = (date) => `${date.getMonth() + 1}/${date.getFullYear()}`;
const isMonthClosed = (date) => {
  const v = CLOSED_MONTHS[monthKeyOf(date)];
  return v === undefined ? CLOSED_DEFAULT : !!v;
};
// Un día NO es reservable si su mes está cerrado y ella no lo desbloqueó
const isDayLocked = (date) => isMonthClosed(date) && !UNLOCKED_DAYS[`${date.getDate()}/${date.getMonth() + 1}/${date.getFullYear()}`];

const getSchedulePayload = () => ({
  slots: WORK_SLOTS,
  custom_days: CUSTOM_WORK_DAYS,
  closed_months: CLOSED_MONTHS,
  unlocked_days: UNLOCKED_DAYS,
  closed_default: CLOSED_DEFAULT
});

const persistLockState = () => {
  localStorage.setItem("miri_closed_months", JSON.stringify(CLOSED_MONTHS));
  localStorage.setItem("miri_unlocked_days", JSON.stringify(UNLOCKED_DAYS));
  localStorage.setItem("miri_closed_default", CLOSED_DEFAULT ? "1" : "0");
};

// Aplica una fila "schedule" (de la nube o del JSON) al estado local
const applyScheduleData = (data) => {
  if (!data) return;
  if (data.slots) {
    let incoming = data.slots;
    if (Array.isArray(incoming)) incoming = { "Monserrat": incoming, "José Marmol": [...DEFAULT_SLOTS] };
    localStorage.setItem("miri_work_slots", JSON.stringify(incoming));
    WORK_SLOTS = incoming;
  }
  if (data.custom_days) {
    localStorage.setItem("miri_custom_days", JSON.stringify(data.custom_days));
    CUSTOM_WORK_DAYS = data.custom_days;
  }
  if (data.closed_months || data.unlocked_days || data.closed_default !== undefined) {
    CLOSED_MONTHS = data.closed_months || {};
    UNLOCKED_DAYS = data.unlocked_days || {};
    CLOSED_DEFAULT = !!data.closed_default;
    persistLockState();
  }
};

// --- Helper de Fecha Consistente ---
const normalizeDateStr = (dateStr) => {
  if (!dateStr) return dateStr;
  // Caso 1: Formato d/m/yyyy (ej: 8/4/2026 o 08/04/2026)
  if (dateStr.includes("/")) {
    const parts = dateStr.split("/");
    if (parts.length === 3) {
      // Forzamos d/m/yyyy sin ceros a la izquierda para consistencia total
      return `${parseInt(parts[0])}/${parseInt(parts[1])}/${parts[2]}`;
    }
  }
  // Caso 2: Formato ISO yyyy-mm-dd (que suele devolver Supabase)
  if (dateStr.includes("-")) {
    const parts = dateStr.split("T")[0].split("-");
    if (parts.length === 3 && parts[0].length === 4) {
      // Convertimos yyyy-mm-dd a d/m/yyyy
      return `${parseInt(parts[2])}/${parseInt(parts[1])}/${parts[0]}`;
    }
  }
  return dateStr;
};

const formatDate = (date) => `${date.getDate()}/${date.getMonth() + 1}/${date.getFullYear()}`;

// --- Helper de Comparación de Estudios ---
const isSameStudio = (s1, s2) => {
  const norm = (s) => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  return norm(s1) === norm(s2);
};

const inferStudioFromBookingId = (bookingId) => {
  if (!bookingId) return "Monserrat";
  const parts = bookingId.split("-");
  if (parts.length <= 5) return "Monserrat";
  const studioSlug = parts.slice(5).join(" ");
  if (isSameStudio(studioSlug, "José Marmol")) return "José Marmol";
  if (isSameStudio(studioSlug, "Monserrat")) return "Monserrat";
  return studioSlug || "Monserrat";
};

const encodeBookingCloudMeta = (serviceName, studio, name) => JSON.stringify({
  service: serviceName || null,
  studio: studio || "Monserrat",
  name: name || "-",
  created_at: new Date().toISOString()
});

const decodeBookingCloudMeta = (serviceValue, bookingId) => {
  const fallback = {
    service: null,
    studio: inferStudioFromBookingId(bookingId),
    name: "-",
    created_at: null
  };

  if (!serviceValue || typeof serviceValue !== "string") return fallback;

  try {
    const parsed = JSON.parse(serviceValue);
    return {
      service: parsed.service || null,
      studio: parsed.studio || fallback.studio,
      name: parsed.name || "-",
      created_at: parsed.created_at || null
    };
  } catch (e) {
    return {
      service: serviceValue,
      studio: fallback.studio,
      name: "-",
      created_at: null
    };
  }
};

const getBookingCloudId = (dateStr, time, studio) =>
  `${normalizeDateStr(dateStr)}-${time}-${studio}`.replace(/[\/\s:]/g, "-").normalize("NFD").replace(/[\u0300-\u036f]/g, "");

const loadPendingCloudBookings = () => {
  try {
    return JSON.parse(localStorage.getItem("miri_pending_cloud_bookings") || "[]");
  } catch (e) {
    return [];
  }
};

const savePendingCloudBookings = (items) => {
  localStorage.setItem("miri_pending_cloud_bookings", JSON.stringify(items));
};

const upsertPendingCloudBooking = (booking) => {
  const items = loadPendingCloudBookings().filter(item => item.id !== booking.id);
  items.push(booking);
  savePendingCloudBookings(items);
};

const removePendingCloudBooking = (bookingId) => {
  const items = loadPendingCloudBookings().filter(item => item.id !== bookingId);
  savePendingCloudBookings(items);
};

// --- Configuración de Base de Datos (Supabase) ---
const CLOUD_URL = "https://hugbaugzsntojbotjblz.supabase.co"; 
const CLOUD_KEY = "sb_publishable_kBQ4L0lrcxnQNIasDakhBw_tmhkeNJs"; 

let SUPABASE_URL = localStorage.getItem("miri_supabase_url") || CLOUD_URL;
let SUPABASE_KEY = localStorage.getItem("miri_supabase_key") || CLOUD_KEY;
let cloudSyncIntervalId = null;

// Solo habilitamos la nube si la llave existe
const isCloudEnabled = () => SUPABASE_URL !== "" && SUPABASE_KEY !== "";

// La página queda oculta (CSS) hasta tener datos frescos; esto garantiza que nunca quede oculta para siempre.
// Cambios de página: copia en memoria + caché en localStorage (si la cuota se llena, la página igual funciona)
const changesMem = {};
const setPageChanges = (id, data) => {
  changesMem[id] = data;
  try { localStorage.setItem(`miri_changes_${id}`, JSON.stringify(data)); }
  catch (e) { console.warn("Caché local lleno; se usa solo memoria para", id); }
};
const getPageChanges = (id) => {
  if (changesMem[id]) return changesMem[id];
  try { return JSON.parse(localStorage.getItem(`miri_changes_${id}`) || "null"); } catch (e) { return null; }
};

let pageRevealed = false;
const revealPage = () => {
  if (pageRevealed) return;
  pageRevealed = true;
  const root = document.documentElement;
  // Primera vez de la visita: se ve un poco más (~1.6 s); al cambiar de página, una versión corta (~0.8 s)
  const quick = root.classList.contains("splash-quick");
  const minMs = quick ? 800 : 1600;
  setTimeout(() => {
    document.body.style.opacity = "1";
    root.classList.add("is-ready");
    try { sessionStorage.setItem("miri_splash", "1"); } catch (e) {}
    setTimeout(() => root.classList.add("splash-off"), quick ? 900 : 1600);
  }, Math.max(0, minMs - performance.now()));
};
setTimeout(revealPage, 4000);

const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
));

const withTimeout = (promise, ms) => Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(null), ms))]);

// --- Acceso de administración (Supabase Auth) ---
// El panel solo se abre con usuario y contraseña. La sesión vive en esta pestaña (sessionStorage)
// y las escrituras viajan con el token de la sesión: así la base de datos puede rechazar
// cualquier cambio que no venga de Miri (ver seguridad/supabase-seguridad.sql).
const ADMIN_SESSION_KEY = "miri_admin_session";
let adminSession = (() => {
  try { return JSON.parse(sessionStorage.getItem(ADMIN_SESSION_KEY) || "null"); } catch (e) { return null; }
})();
const saveAdminSession = (session) => {
  adminSession = session || null;
  try {
    if (adminSession) sessionStorage.setItem(ADMIN_SESSION_KEY, JSON.stringify(adminSession));
    else sessionStorage.removeItem(ADMIN_SESSION_KEY);
  } catch (e) {}
};
const isAdminLoggedIn = () => !!(adminSession && adminSession.access_token);

const authTokenRequest = async (grantType, body) => {
  const response = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=${grantType}`, {
    method: "POST",
    headers: { "apikey": SUPABASE_KEY, "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) throw new Error(data.error_description || data.msg || "auth");
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: Date.now() + (Number(data.expires_in) || 3600) * 1000,
    email: (data.user && data.user.email) || ""
  };
};

const adminSignIn = async (email, password) => saveAdminSession(await authTokenRequest("password", { email, password }));

const adminSignOut = () => {
  const old = adminSession;
  saveAdminSession(null);
  if (old && old.access_token) {
    fetch(`${SUPABASE_URL}/auth/v1/logout`, {
      method: "POST",
      headers: { "apikey": SUPABASE_KEY, "Authorization": `Bearer ${old.access_token}` }
    }).catch(() => {});
  }
};

let adminRefreshPromise = null;
const getAccessToken = async () => {
  if (!isAdminLoggedIn()) return SUPABASE_KEY;
  if (Date.now() < (adminSession.expires_at || 0) - 60000) return adminSession.access_token;
  if (!adminRefreshPromise) {
    adminRefreshPromise = authTokenRequest("refresh_token", { refresh_token: adminSession.refresh_token })
      .then(saveAdminSession)
      .catch(() => saveAdminSession(null))
      .finally(() => { adminRefreshPromise = null; });
  }
  await adminRefreshPromise;
  return isAdminLoggedIn() ? adminSession.access_token : SUPABASE_KEY;
};

const cloudHeaders = async (extra = {}) => ({
  "apikey": SUPABASE_KEY,
  "Authorization": `Bearer ${await getAccessToken()}`,
  ...extra
});

// Solo dígitos: evita que un dato alterado convierta el link de WhatsApp en otra cosa
const sanitizeWhatsapp = (value) => String(value ?? "").replace(/\D/g, "").slice(0, 20);

const cloudFetch = async (table, query = "select=*") => {
  if (!isCloudEnabled()) return null;
  try {
    const response = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${query}`, {
      headers: await cloudHeaders(),
      cache: "no-store"
    });
    return response.ok ? await response.json() : null;
  } catch (e) { return null; }
};

const cloudUpsert = async (table, data) => {
  if (!isCloudEnabled()) return false;
  try {
    // Para Supabase/PostgREST, el upsert se hace con POST y los headers adecuados.
    // Añadimos on_conflict para ser más explícitos si hay una columna ID.
    const url = `${SUPABASE_URL}/rest/v1/${table}`;
    const response = await fetch(url, {
      method: "POST",
      headers: await cloudHeaders({
        "Content-Type": "application/json",
        "Prefer": "resolution=merge-duplicates"
      }),
      body: JSON.stringify(data)
    });

    if (!response.ok) {
      // Intentar leer el error detallado
      let errorDetail = "";
      try {
        const err = await response.json();
        errorDetail = JSON.stringify(err);
        console.error("Error detallado en cloudUpsert:", err);
      } catch (e) {
        errorDetail = response.statusText;
      }
      return false;
    }
    console.log(`Guardado exitoso en la nube (${table})`);
    return true;
  } catch (e) { 
    console.error("Error de conexión en cloudUpsert:", e);
    return false; 
  }
};

const cloudDelete = async (table, id) => {
  if (!isCloudEnabled()) return false;
  try {
    const response = await fetch(`${SUPABASE_URL}/rest/v1/${table}?id=eq.${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: await cloudHeaders()
    });
    return response.ok;
  } catch (e) { return false; }
};

// Alta de un turno desde la web: INSERT simple, nunca pisa un turno existente.
// Devuelve "ok", "taken" (ese horario ya está tomado en la nube) o "error".
const cloudInsertBooking = async (row) => {
  if (!isCloudEnabled()) return "error";
  try {
    const response = await fetch(`${SUPABASE_URL}/rest/v1/bookings`, {
      method: "POST",
      headers: await cloudHeaders({ "Content-Type": "application/json", "Prefer": "return=minimal" }),
      body: JSON.stringify(row)
    });
    if (response.ok) return "ok";
    if (response.status === 409) return "taken";
    return "error";
  } catch (e) { return "error"; }
};

// Turnos ocupados. El público lee la vista "booked_slots" (solo fecha/hora/estudio, sin nombres);
// si esa vista todavía no existe en la base, se usa la tabla como antes. Miri (logueada) ve todo.
const fetchBookedRows = async (query = "") => {
  if (isAdminLoggedIn()) return cloudFetch("bookings", query ? `select=*&${query}` : "select=*");
  const publicRows = await cloudFetch("booked_slots", query ? `select=id,date,time&${query}` : "select=id,date,time");
  if (publicRows !== null) return publicRows;
  return cloudFetch("bookings", query ? `select=id&${query}` : "select=*");
};

// Limpia el HTML guardado desde el editor antes de mostrarlo (bloquea scripts y eventos inyectados)
const BLOCKED_TAGS = "script, iframe, frame, frameset, object, embed, link, meta, style, base, form, input, textarea, select, button";
const sanitizeEditableHtml = (html) => {
  const tpl = document.createElement("template");
  tpl.innerHTML = String(html ?? "");
  tpl.content.querySelectorAll(BLOCKED_TAGS).forEach(n => n.remove());
  tpl.content.querySelectorAll("*").forEach(el => {
    [...el.attributes].forEach(attr => {
      const name = attr.name.toLowerCase();
      const value = attr.value.replace(/[\s\u0000-\u001f]/g, "").toLowerCase();
      if (name.startsWith("on") || name === "srcdoc" || name === "formaction" ||
          (/(^|:)(href|src|action|xlink:href)$/.test(name) && /^(javascript|vbscript|data:text)/.test(value))) {
        el.removeAttribute(attr.name);
      }
    });
  });
  return tpl.innerHTML;
};

// Solo imágenes subidas desde el panel (base64), https o archivos propios
const isSafeImageSrc = (src) => typeof src === "string" &&
  /^(data:image\/(png|jpe?g|gif|webp|avif);base64,[a-z0-9+/=\s]+$|https:\/\/|img\/)/i.test(src) && !/["'()\\<>]/.test(src.slice(0, 300));

const getElementPath = (el) => {
  if (el.id) return `#${el.id}`;
  const path = [];
  while (el && el.nodeType === Node.ELEMENT_NODE) {
    let selector = el.nodeName.toLowerCase();
    let sibling = el.previousElementSibling;
    let index = 1;
    while (sibling) {
      if (sibling.nodeName === el.nodeName) index++;
      sibling = sibling.previousElementSibling;
    }
    const hasSiblings = el.nextElementSibling || index > 1;
    if (hasSiblings) selector += `:nth-of-type(${index})`;
    path.unshift(selector);
    el = el.parentNode;
  }
  return path.join(" > ");
};

// --- Carga Inicial de Datos desde miri_data.json (GitHub Fallback) ---
const loadInitialData = async () => {
  try {
    // Respaldo: solo se usa cuando la nube no responde y solo rellena lo que NO existe en el caché local.
    // Nunca pisa datos más nuevos (antes el JSON viejo pisaba el caché y 3 seg después la nube lo corregía).
    const response = await fetch('miri_data.json', { cache: "no-store" });
    if (!response.ok) return;
    const data = await response.json();

    console.log("Cargando respaldo desde miri_data.json...");

    if (data.config) {
      if (!localStorage.getItem("miri_wa_number") && sanitizeWhatsapp(data.config.wa)) {
        WHATSAPP_NUMBER = sanitizeWhatsapp(data.config.wa);
        localStorage.setItem("miri_wa_number", WHATSAPP_NUMBER);
      }
      if (!localStorage.getItem("miri_mp_link") && data.config.mp) {
        localStorage.setItem("miri_mp_link", data.config.mp);
        BANK_ALIAS = data.config.mp;
      }
      if (!localStorage.getItem("miri_supabase_url") && data.config.supabase_url) {
        localStorage.setItem("miri_supabase_url", data.config.supabase_url);
        SUPABASE_URL = data.config.supabase_url;
      }
      if (!localStorage.getItem("miri_supabase_key") && data.config.supabase_key) {
        localStorage.setItem("miri_supabase_key", data.config.supabase_key);
        SUPABASE_KEY = data.config.supabase_key;
      }
    }

    if (data.schedule) {
      if (data.schedule.slots && !localStorage.getItem("miri_work_slots")) {
        localStorage.setItem("miri_work_slots", JSON.stringify(data.schedule.slots));
        WORK_SLOTS = data.schedule.slots;
      }
      if (data.schedule.custom_days && !localStorage.getItem("miri_custom_days")) {
        localStorage.setItem("miri_custom_days", JSON.stringify(data.schedule.custom_days));
        CUSTOM_WORK_DAYS = data.schedule.custom_days;
      }
      if (!localStorage.getItem("miri_closed_months") && (data.schedule.closed_months || data.schedule.unlocked_days)) {
        applyScheduleData({ closed_months: data.schedule.closed_months, unlocked_days: data.schedule.unlocked_days, closed_default: data.schedule.closed_default });
      }
    }

    // Aplicar turnos desde el JSON solo si no estamos usando la nube como fuente principal
    if (data.bookings && !isCloudEnabled()) {
      // Usamos una función de mezcla única para evitar duplicados y race conditions
      const localBookings = JSON.parse(localStorage.getItem("bookedSlots") || "{}");
      let changed = false;
      
      Object.keys(data.bookings).forEach(date => {
        const normDate = normalizeDateStr(date);
        if (!localBookings[normDate]) localBookings[normDate] = [];
        
        data.bookings[date].forEach(b => {
          const time = typeof b === 'string' ? b : b.time;
          const studio = typeof b === 'string' ? "Monserrat" : (b.studio || "Monserrat");
          const exists = localBookings[normDate].some(lb => {
            const lTime = typeof lb === 'string' ? lb : lb.time;
            const lStudio = typeof lb === 'string' ? "Monserrat" : (lb.studio || "Monserrat");
            return lTime === time && isSameStudio(lStudio, studio);
          });
          if (!exists) {
            localBookings[normDate].push(b);
            changed = true;
          }
        });
      });
      if (changed) {
        localStorage.setItem("bookedSlots", JSON.stringify(localBookings));
        console.log("Turnos del JSON mezclados con éxito.");
      }
    } else if (data.bookings && isCloudEnabled()) {
      console.log("Se ignoraron los turnos del JSON porque la nube está activa.");
    }

    // Aplicar cambios visuales
    if (data.changes) {
      Object.keys(data.changes).forEach(page => {
        const key = `miri_changes_${page}`;
        if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(data.changes[page]));
      });
    }

  } catch (e) {
    console.warn("No se pudo cargar miri_data.json o el archivo no existe.");
  }
};
let adminCommandString = "";
let adminOverlay = null;

const adminToast = (msg, type = "") => {
  if (!adminOverlay) return;
  let el = document.getElementById("adminToast");
  if (!el) {
    el = document.createElement("div");
    el.id = "adminToast";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    adminOverlay.appendChild(el);
  }
  el.className = `admin-toast${type ? " is-" + type : ""}`;
  el.textContent = msg;
  requestAnimationFrame(() => el.classList.add("show"));
  clearTimeout(el._h);
  el._h = setTimeout(() => el.classList.remove("show"), type === "error" ? 4200 : 2400);
};

// ==========================================================================
// PANEL DE ADMINISTRACIÓN (MiriAdmin)
// Secciones: Inicio · Turnos · Agenda · Horarios · Página · Ajustes.
// Usa los mismos datos de siempre (bookedSlots, WORK_SLOTS, CUSTOM_WORK_DAYS, bloqueos).
// ==========================================================================
const STUDIOS = ["Monserrat", "José Marmol"];
const DOW_FULL = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MONTHS_FULL = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const SERVICE_SUGGESTIONS = ["Clásicas", "Volumen", "Híbridas", "Retoque", "Extensiones de pestañas"];

const studioClassOf = (s) => isSameStudio(s, "Monserrat") ? "monserrat" : "jose-marmol";
const dayKeyOf = (date) => `${date.getDate()}/${date.getMonth() + 1}/${date.getFullYear()}`;
const isoOf = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const dateFromIso = (iso) => { const [y, m, d] = String(iso).split("-").map(Number); return new Date(y, m - 1, d); };
const longDate = (date) => `${DOW_FULL[date.getDay()]} ${date.getDate()} de ${MONTHS_FULL[date.getMonth()]}`;
const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const slotMinutes = (t) => { const m = String(t ?? "").trim().match(/^(\d{1,2})[:.](\d{2})$/); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const isClosedMarker = (arr) => Array.isArray(arr) && arr.some(s => /^\s*sin\b/i.test(String(s)));
// Ordena y quita repetidos sin cambiar cómo está escrito cada horario (los turnos guardados lo usan tal cual)
const cleanSlots = (arr) => {
  const seen = new Set();
  return (Array.isArray(arr) ? arr : [])
    .map(s => String(s).trim())
    .filter(s => { const m = slotMinutes(s); if (m === null || seen.has(m)) return false; seen.add(m); return true; })
    .sort((a, b) => slotMinutes(a) - slotMinutes(b));
};

// Horarios que ven las clientas para un día y estudio (misma regla que la página de reservas)
const effectiveSlots = (key, studio) => {
  const custom = CUSTOM_WORK_DAYS[key];
  if (Array.isArray(custom)) return { slots: custom, custom: true };
  if (custom && custom[studio]) return { slots: custom[studio], custom: true };
  return { slots: WORK_SLOTS[studio] || DEFAULT_SLOTS, custom: false };
};
// Pasa el formato viejo (lista para todos) a uno por estudio, sin cambiar lo que ven las clientas
const customDayObject = (key) => {
  const custom = CUSTOM_WORK_DAYS[key];
  if (Array.isArray(custom)) return Object.fromEntries(STUDIOS.map(s => [s, [...custom]]));
  return { ...(custom || {}) };
};

const getAllBookings = () => {
  const b = JSON.parse(localStorage.getItem("bookedSlots") || "{}");
  const all = [];
  Object.keys(b).forEach(d => {
    (b[d] || []).filter(x => x !== null && x !== undefined).forEach(booking => {
      const isObj = typeof booking === "object";
      const date = parseBookingDate(d);
      const time = isObj ? booking.time : booking;
      const mins = slotMinutes(time);
      all.push({
        d, date, time,
        at: new Date(date.getFullYear(), date.getMonth(), date.getDate(), mins === null ? 0 : Math.floor(mins / 60), mins === null ? 0 : mins % 60),
        studio: isObj ? (booking.studio || "Monserrat") : "Monserrat",
        name: isObj ? (booking.name || "-") : "-",
        service: isObj ? (booking.service || "") : "",
        createdAt: isObj ? (booking.created_at || null) : null
      });
    });
  });
  return all.sort((x, y) => x.at - y.at);
};

const ADMIN_ICONS = {
  inicio: '<path d="M4 11.5 12 5l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z"/>',
  turnos: '<path d="M8 6h12M8 12h12M8 18h12"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/>',
  agenda: '<rect x="3.5" y="5" width="17" height="15" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/><circle cx="12" cy="15" r="1.3"/>',
  horarios: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  pagina: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  ajustes: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'
};
const ADMIN_TABS = [
  ["inicio", "Inicio"], ["turnos", "Turnos"], ["agenda", "Agenda"],
  ["horarios", "Horarios"], ["pagina", "Página"], ["ajustes", "Ajustes"]
];
const studioOptions = (withAll) => (withAll ? '<option value="all">Todos los estudios</option>' : "") +
  STUDIOS.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join("");

// Estado del panel y funciones que se completan al armarlo
const adminUI = {
  tab: "inicio",
  filter: "upcoming",
  studioFilter: "all",
  search: "",
  render: () => {}
};

// Editor de horarios con "chips": tocar la × quita un horario, el reloj agrega uno nuevo
const mountSlotEditor = (host, initial) => {
  let slots = cleanSlots(initial);
  const render = () => {
    host.innerHTML = `
      <div class="adm-chips"></div>
      <div class="adm-addslot">
        <input type="time" step="900" aria-label="Nuevo horario">
        <button type="button" class="button button-secondary">Agregar horario</button>
      </div>`;
    const chips = host.querySelector(".adm-chips");
    if (!slots.length) chips.innerHTML = '<div class="adm-chips-empty">No hay horarios. Agregá uno con el reloj de abajo.</div>';
    slots.forEach(t => {
      const chip = document.createElement("div");
      chip.className = "adm-chip";
      chip.innerHTML = '<b></b><button type="button">&times;</button>';
      chip.querySelector("b").textContent = t;
      const remove = chip.querySelector("button");
      remove.setAttribute("aria-label", `Quitar ${t}`);
      remove.onclick = () => { slots = slots.filter(s => s !== t); render(); };
      chips.appendChild(chip);
    });
    const input = host.querySelector("input");
    const add = () => {
      if (!input.value) { input.focus(); return; }
      const mins = slotMinutes(input.value);
      if (slots.some(s => slotMinutes(s) === mins)) { adminToast("Ese horario ya está en la lista"); return; }
      slots = cleanSlots([...slots, input.value]);
      render();
      host.querySelector("input").focus();
    };
    host.querySelector(".adm-addslot button").onclick = add;
    input.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } };
  };
  host.classList.add("adm-slots");
  render();
  return { get: () => slots.slice(), set: (arr) => { slots = cleanSlots(arr); render(); } };
};

const saveScheduleToCloud = async (okMessage = "Cambios guardados") => {
  localStorage.setItem("miri_work_slots", JSON.stringify(WORK_SLOTS));
  localStorage.setItem("miri_custom_days", JSON.stringify(CUSTOM_WORK_DAYS));
  persistLockState();
  if (!isCloudEnabled()) { adminToast("Guardado en este dispositivo"); return true; }
  const ok = await cloudUpsert("page_changes", { id: "schedule", data: getSchedulePayload() });
  adminToast(ok ? okMessage : "No se pudo guardar en la nube. Revisá la conexión y probá de nuevo.", ok ? "ok" : "error");
  return ok;
};

const injectAdminUI = () => {
  if (document.getElementById("adminOverlay")) return;
  const tabsHtml = ADMIN_TABS.map(([id, label]) => `
    <button class="admin-tab" type="button" role="tab" data-tab="${id}" aria-selected="false">
      <svg viewBox="0 0 24 24" aria-hidden="true">${ADMIN_ICONS[id]}</svg><b>${label}</b>
    </button>`).join("");

  const html = `
    <div class="admin-overlay adm-shell" id="adminOverlay">
      <div class="admin-modal" role="dialog" aria-modal="true" aria-label="Panel de administración">
        <header class="admin-head">
          <div>
            <span class="admin-kicker" id="admTodayLabel">Panel de administración</span>
            <h2>Hola, Miri</h2>
          </div>
          <div class="adm-head-right">
            <div class="adm-sync" id="admSync" role="status"></div>
            <button class="admin-close" id="adminClose" type="button" aria-label="Cerrar panel">&times;</button>
          </div>
        </header>

        <div class="adm-main">
          <nav class="admin-tabs" role="tablist" aria-label="Secciones del panel">${tabsHtml}</nav>

          <div class="admin-body">

            <!-- INICIO -->
            <section class="admin-pane" data-pane="inicio">
              <div class="adm-stats" id="admStats"></div>
              <div class="adm-two">
                <div class="admin-card">
                  <h3>Próximo turno</h3>
                  <div id="admNext"></div>
                </div>
                <div class="admin-card">
                  <h3>Accesos rápidos</h3>
                  <div class="adm-quick">
                    <button type="button" data-go="nuevo"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Agregar un turno</button>
                    <button type="button" data-go="agenda"><svg viewBox="0 0 24 24" aria-hidden="true">${ADMIN_ICONS.agenda}</svg>Cerrar o abrir un día</button>
                    <button type="button" data-go="horarios"><svg viewBox="0 0 24 24" aria-hidden="true">${ADMIN_ICONS.horarios}</svg>Cambiar horarios</button>
                    <button type="button" data-go="pagina"><svg viewBox="0 0 24 24" aria-hidden="true">${ADMIN_ICONS.pagina}</svg>Editar la página</button>
                  </div>
                </div>
              </div>
              <div class="admin-card">
                <h3>Turnos de hoy</h3>
                <div id="admTodayList"></div>
              </div>
            </section>

            <!-- TURNOS -->
            <section class="admin-pane" data-pane="turnos">
              <div class="adm-toolbar">
                <input type="search" id="admSearch" placeholder="Buscar por nombre o servicio" aria-label="Buscar turnos" autocomplete="off">
                <select id="admStudioFilter" aria-label="Filtrar por estudio">${studioOptions(true)}</select>
              </div>
              <div class="adm-toolbar adm-toolbar-split">
                <div class="admin-segment" role="group" aria-label="Qué turnos ver">
                  <button type="button" data-filter="today">Hoy</button>
                  <button type="button" data-filter="upcoming">Próximos</button>
                  <button type="button" data-filter="past">Pasados</button>
                  <button type="button" data-filter="all">Todos</button>
                </div>
                <div class="adm-actions">
                  <button class="button button-primary" id="admNewBookingBtn" type="button">+ Agregar turno</button>
                  <button class="button button-secondary" id="admExportCsv" type="button">Descargar lista</button>
                </div>
              </div>

              <form class="admin-card adm-newbooking" id="admNewBooking" hidden autocomplete="off" novalidate>
                <h3>Agregar un turno</h3>
                <p class="admin-hint">Para turnos que te pidieron por WhatsApp, Instagram o en persona. Ese horario queda ocupado en la página.</p>
                <div class="admin-grid">
                  <div class="admin-field"><label for="admNbDate">Día</label><input type="date" id="admNbDate" required></div>
                  <div class="admin-field"><label for="admNbTime">Hora</label><input type="time" id="admNbTime" step="900" required></div>
                  <div class="admin-field"><label for="admNbStudio">Estudio</label><select id="admNbStudio">${studioOptions(false)}</select></div>
                  <div class="admin-field"><label for="admNbName">Nombre de la clienta</label><input type="text" id="admNbName" maxlength="80" required></div>
                  <div class="admin-field admin-span"><label for="admNbService">Servicio</label><input type="text" id="admNbService" list="admServiceList" maxlength="80" placeholder="Ej: Clásicas"></div>
                </div>
                <datalist id="admServiceList">${SERVICE_SUGGESTIONS.map(s => `<option value="${escapeHtml(s)}"></option>`).join("")}</datalist>
                <div class="adm-form-actions">
                  <button class="button button-primary" type="submit">Guardar turno</button>
                  <button class="button button-secondary" type="button" id="admNbCancel">Cancelar</button>
                </div>
              </form>

              <div class="adm-count" id="admCount"></div>
              <div class="admin-bookings" id="adminBookingsTable"></div>
            </section>

            <!-- AGENDA -->
            <section class="admin-pane" data-pane="agenda">
              <div class="adm-agenda">
                <div class="admin-card adm-cal-card">
                  <div class="adm-cal-head">
                    <button type="button" id="admCalPrev" aria-label="Mes anterior">&#8249;</button>
                    <div id="admCalMonth"></div>
                    <button type="button" id="admCalNext" aria-label="Mes siguiente">&#8250;</button>
                  </div>
                  <div class="adm-cal-grid" id="admCalGrid"></div>
                  <div class="adm-legend">
                    <div><i class="lg-booked"></i>Con turnos</div>
                    <div><i class="lg-custom"></i>Horario especial</div>
                    <div><i class="lg-closed"></i>Cerrado</div>
                  </div>
                </div>
                <div class="admin-card adm-day" id="admDay"></div>
              </div>

              <div class="admin-card">
                <h3>Mes completo</h3>
                <p class="admin-hint">Cerrá un mes entero cuando no quieras recibir reservas (vacaciones, por ejemplo). Después podés habilitar días sueltos desde el calendario.</p>
                <p id="admMonthStatus" class="admin-lock-status"></p>
                <div class="admin-lock-actions">
                  <button class="button button-primary" id="admCloseMonth" type="button">Cerrar todo el mes</button>
                  <button class="button button-secondary" id="admOpenMonth" type="button">Abrir todo el mes</button>
                  <button class="button button-secondary" id="admToggleDefault" type="button"></button>
                </div>
              </div>
            </section>

            <!-- HORARIOS -->
            <section class="admin-pane" data-pane="horarios">
              <p class="admin-hint adm-intro">Estos son los horarios que se ofrecen todos los días. Para cambiar solo un día puntual, usá la sección <b>Agenda</b>.</p>
              <div class="adm-two" id="admWeeklySlots"></div>
            </section>

            <!-- PÁGINA -->
            <section class="admin-pane" data-pane="pagina">
              <div class="admin-card">
                <h3>Editar textos, precios y fotos</h3>
                <p class="admin-hint">Se activa el modo edición sobre la página: tocá un texto para cambiarlo o una foto para reemplazarla, y al terminar apretá <b>Guardar</b> en la barra de arriba.</p>
                <button class="button button-primary admin-save" id="adminEnableEdit" type="button">Activar modo edición en esta página</button>
              </div>
              <div class="admin-card">
                <h3>Ir a otra página</h3>
                <p class="admin-hint">El modo edición cambia la página en la que estás. Elegí cuál querés editar:</p>
                <div class="adm-pages" id="admPages"></div>
              </div>
              <div class="admin-card adm-note">
                <h3>Decoración navideña</h3>
                <p class="admin-hint">La nieve, las luces y el saludo de fiestas aparecen solos del 1 de diciembre al 6 de enero y se van solos. No hace falta hacer nada.</p>
              </div>
            </section>

            <!-- AJUSTES -->
            <section class="admin-pane" data-pane="ajustes">
              <div class="admin-card">
                <h3>Datos de contacto</h3>
                <div class="admin-grid">
                  <div class="admin-field"><label for="adminWaNumber">WhatsApp (con código de país, sin +)</label><input type="text" id="adminWaNumber" inputmode="tel" autocomplete="off"></div>
                  <div class="admin-field"><label for="adminMpLink">Alias para transferencias</label><input type="text" id="adminMpLink" autocomplete="off"></div>
                </div>
                <div class="adm-form-actions">
                  <button class="button button-primary" id="adminSaveConfig" type="button">Guardar datos</button>
                  <a class="button button-secondary" id="admTestWa" href="#" target="_blank" rel="noopener noreferrer">Probar WhatsApp</a>
                </div>
              </div>

              <form class="admin-card" id="admPasswordForm" autocomplete="off" novalidate>
                <h3>Cambiar contraseña</h3>
                <div class="admin-grid">
                  <div class="admin-field"><label for="admNewPass">Nueva contraseña</label><input type="password" id="admNewPass" autocomplete="new-password" minlength="8"></div>
                  <div class="admin-field"><label for="admNewPass2">Repetir contraseña</label><input type="password" id="admNewPass2" autocomplete="new-password" minlength="8"></div>
                </div>
                <p class="admin-hint adm-small">Mínimo 8 caracteres. Usá una que no uses en otro lado.</p>
                <button class="button button-primary" type="submit">Cambiar contraseña</button>
              </form>

              <div class="admin-card">
                <h3>Sesión</h3>
                <p class="admin-hint" id="adminSessionInfo">Sesión iniciada.</p>
                <button class="button button-secondary" id="adminLogout" type="button">Cerrar sesión</button>
              </div>

              <details class="admin-card admin-advanced">
                <summary>Opciones avanzadas</summary>
                <p class="admin-hint">Solo para uso técnico. No hace falta tocar esto en el día a día.</p>
                <div class="admin-lock-actions">
                  <button class="button button-secondary" id="adminSyncFromCloud" type="button">Actualizar desde la nube</button>
                  <button class="button button-secondary" id="adminDownloadChanges" type="button">Descargar copia de seguridad</button>
                  <button class="button admin-danger" id="adminResetLocal" type="button">Borrar datos de este dispositivo</button>
                </div>
                <h4 class="admin-sub">Conexión a la nube</h4>
                <div class="admin-grid">
                  <div class="admin-field"><label for="adminSupabaseUrl">URL</label><input type="text" id="adminSupabaseUrl"></div>
                  <div class="admin-field"><label for="adminSupabaseKey">Clave pública</label><input type="text" id="adminSupabaseKey"></div>
                </div>
                <button class="button button-secondary admin-save" id="adminSaveCloudConfig" type="button">Guardar conexión</button>
              </details>
            </section>

          </div>
        </div>
      </div>
    </div>
  `;
  document.body.insertAdjacentHTML("beforeend", html);
  adminOverlay = document.getElementById("adminOverlay");
  const $ = (id) => document.getElementById(id);

  // ---------- Navegación ----------
  const closePanel = () => { adminOverlay.style.display = "none"; document.documentElement.classList.remove("adm-open"); };
  $("adminClose").onclick = closePanel;
  // A propósito NO se cierra al tocar afuera: en el celular un toque fuera del panel lo cerraba sin querer.
  adminOverlay.addEventListener("keydown", (e) => { if (e.key === "Escape" && !e.target.closest("input, select, textarea")) closePanel(); });

  const setTab = (name) => {
    adminUI.tab = name;
    adminOverlay.querySelectorAll(".admin-tab").forEach(b => {
      const on = b.dataset.tab === name;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
    adminOverlay.querySelectorAll(".admin-pane").forEach(p => p.classList.toggle("active", p.dataset.pane === name));
    adminOverlay.querySelector(".admin-body").scrollTop = 0;
    renderAdminBookings();
  };
  adminUI.setTab = setTab;
  adminOverlay.querySelectorAll(".admin-tab").forEach(b => b.onclick = () => setTab(b.dataset.tab));

  adminUI.setSync = (state) => {
    const el = $("admSync");
    if (!el) return;
    const map = { syncing: ["Actualizando…", "is-syncing"], ok: ["Datos al día", "is-ok"], off: ["Sin conexión a la nube", "is-off"] };
    const [text, cls] = map[state] || map.ok;
    el.textContent = text;
    el.className = `adm-sync ${cls}`;
  };

  // ---------- Inicio ----------
  adminOverlay.querySelectorAll("[data-go]").forEach(btn => btn.onclick = () => {
    const go = btn.dataset.go;
    if (go === "nuevo") { setTab("turnos"); openNewBooking(); }
    else setTab(go);
  });

  const renderHome = () => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today); tomorrow.setDate(today.getDate() + 1);
    const weekEnd = new Date(today); weekEnd.setDate(today.getDate() + 7);
    const all = getAllBookings();
    const same = (a, b) => a.getTime() === b.getTime();
    const upcoming = all.filter(r => r.date >= today);
    const stats = [
      [all.filter(r => same(r.date, today)).length, "Hoy"],
      [all.filter(r => same(r.date, tomorrow)).length, "Mañana"],
      [upcoming.filter(r => r.date < weekEnd).length, "Próximos 7 días"],
      [upcoming.length, "Próximos en total"]
    ];
    $("admStats").innerHTML = stats.map(([n, label]) => `<div class="admin-stat"><strong>${n}</strong><span>${label}</span></div>`).join("");

    const now = new Date();
    const next = all.find(r => r.at >= now);
    const nextEl = $("admNext");
    if (!next) {
      nextEl.innerHTML = '<div class="admin-empty">No hay turnos próximos.</div>';
    } else {
      const inDays = Math.round((next.date - today) / 86400000);
      const when = inDays === 0 ? "Hoy" : inDays === 1 ? "Mañana" : capitalize(longDate(next.date));
      nextEl.innerHTML = `
        <div class="adm-next">
          <div class="adm-next-time"></div>
          <div class="adm-next-info"><b class="adm-next-name"></b><div class="adm-next-meta"></div></div>
        </div>`;
      nextEl.querySelector(".adm-next-time").textContent = next.time;
      nextEl.querySelector(".adm-next-name").textContent = next.name === "-" ? "Turno reservado" : next.name;
      nextEl.querySelector(".adm-next-meta").textContent = `${when} · ${next.studio}${next.service ? " · " + next.service : ""}`;
    }

    const todayList = $("admTodayList");
    const todays = all.filter(r => same(r.date, today));
    todayList.innerHTML = "";
    if (!todays.length) todayList.innerHTML = '<div class="admin-empty">Hoy no hay turnos.</div>';
    todays.forEach(r => todayList.appendChild(bookingCard(r, { compact: true })));
  };

  // ---------- Turnos ----------
  const bookingCard = (r, { compact = false } = {}) => {
    let created = "";
    if (r.createdAt) {
      const c = new Date(r.createdAt);
      if (!isNaN(c)) created = `Reservó el ${c.getDate()}/${c.getMonth() + 1} a las ${c.getHours()}:${String(c.getMinutes()).padStart(2, "0")}`;
    }
    const card = document.createElement("div");
    card.className = `admin-booking${compact ? " is-compact" : ""}`;
    card.innerHTML = `
      <div class="admin-booking-time">${escapeHtml(r.time)}</div>
      <div class="admin-booking-info">
        <strong>${escapeHtml(r.name === "-" ? "Sin nombre" : r.name)}</strong>
        <span>${r.service ? escapeHtml(r.service) + " · " : ""}<em class="adm-studio ${studioClassOf(r.studio)}">${escapeHtml(r.studio)}</em></span>
        ${created && !compact ? `<small>${escapeHtml(created)}</small>` : ""}
      </div>
      <div class="adm-booking-actions">
        <button class="adm-icon-btn" type="button" data-act="copy" aria-label="Copiar datos del turno" title="Copiar">
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>
        </button>
        <button class="button-release" type="button" data-act="release">Liberar</button>
      </div>`;
    card.querySelector('[data-act="copy"]').onclick = async () => {
      const text = `Turno ${capitalize(longDate(r.date))} (${r.d}) a las ${r.time} · ${r.studio}${r.service ? " · " + r.service : ""}${r.name !== "-" ? " · " + r.name : ""}`;
      try { await navigator.clipboard.writeText(text); adminToast("Datos copiados"); }
      catch (e) { adminToast("No se pudo copiar", "error"); }
    };
    card.querySelector('[data-act="release"]').onclick = () => {
      const who = r.name === "-" ? "este horario" : r.name;
      if (confirm(`¿Liberar el turno de ${who} (${r.d} a las ${r.time}, ${r.studio})? Quedará disponible para reservar.`)) {
        window.releaseSlot(r.d, r.time, r.studio);
      }
    };
    return card;
  };

  const filteredBookings = () => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const q = adminUI.search.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    let rows = getAllBookings();
    if (adminUI.filter === "today") rows = rows.filter(r => r.date.getTime() === today.getTime());
    else if (adminUI.filter === "upcoming") rows = rows.filter(r => r.date >= today);
    else if (adminUI.filter === "past") rows = rows.filter(r => r.date < today).reverse();
    else rows = rows.reverse();
    if (adminUI.studioFilter !== "all") rows = rows.filter(r => isSameStudio(r.studio, adminUI.studioFilter));
    if (q) rows = rows.filter(r => `${r.name} ${r.service} ${r.d}`.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").includes(q));
    return rows;
  };

  const renderTurnos = () => {
    adminOverlay.querySelectorAll("[data-filter]").forEach(b => b.classList.toggle("active", b.dataset.filter === adminUI.filter));
    const rows = filteredBookings();
    const list = $("adminBookingsTable");
    $("admCount").textContent = rows.length ? `${rows.length} turno${rows.length === 1 ? "" : "s"}` : "";
    list.innerHTML = "";
    if (!rows.length) {
      const empty = { today: "Hoy no hay turnos.", upcoming: "No hay turnos próximos.", past: "No hay turnos pasados.", all: "Todavía no hay turnos." }[adminUI.filter];
      list.innerHTML = `<div class="admin-empty">${adminUI.search || adminUI.studioFilter !== "all" ? "No hay turnos que coincidan con la búsqueda." : empty}</div>`;
      return;
    }
    const today = new Date(); today.setHours(0, 0, 0, 0);
    let lastDay = "";
    rows.forEach(r => {
      if (r.d !== lastDay) {
        lastDay = r.d;
        const head = document.createElement("div");
        head.className = "admin-day-head";
        head.textContent = `${r.date.getTime() === today.getTime() ? "Hoy · " : ""}${longDate(r.date)}`;
        list.appendChild(head);
      }
      list.appendChild(bookingCard(r));
    });
  };

  adminOverlay.querySelectorAll("[data-filter]").forEach(b => b.onclick = () => { adminUI.filter = b.dataset.filter; renderTurnos(); });
  $("admSearch").oninput = (e) => { adminUI.search = e.target.value; renderTurnos(); };
  $("admStudioFilter").onchange = (e) => { adminUI.studioFilter = e.target.value; renderTurnos(); };

  const newForm = $("admNewBooking");
  const openNewBooking = (date) => {
    newForm.hidden = false;
    $("admNbDate").value = isoOf(date || new Date());
    $("admNbName").focus();
    newForm.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  adminUI.openNewBooking = openNewBooking;
  $("admNewBookingBtn").onclick = () => (newForm.hidden ? openNewBooking() : (newForm.hidden = true));
  $("admNbCancel").onclick = () => { newForm.reset(); newForm.hidden = true; };
  newForm.onsubmit = async (e) => {
    e.preventDefault();
    const iso = $("admNbDate").value;
    const time = $("admNbTime").value;
    const studio = $("admNbStudio").value;
    const name = $("admNbName").value.trim().slice(0, 80);
    const service = $("admNbService").value.trim().slice(0, 80) || "extensiones de pestañas";
    if (!iso || !time || !name) { adminToast("Completá día, hora y nombre", "error"); return; }
    const dStr = dayKeyOf(dateFromIso(iso));
    if (getAllBookings().some(r => r.d === dStr && slotMinutes(r.time) === slotMinutes(time) && isSameStudio(r.studio, studio))) {
      adminToast("Ese horario ya está ocupado", "error");
      return;
    }
    const submit = newForm.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      if (isCloudEnabled()) {
        const result = await cloudInsertBooking({
          id: getBookingCloudId(dStr, time, studio),
          date: dStr,
          time,
          service: encodeBookingCloudMeta(service, studio, name)
        });
        if (result === "taken") { adminToast("Ese horario ya está ocupado", "error"); await syncBookingsFromCloud(); return; }
        if (result !== "ok") { adminToast("No se pudo guardar en la nube. Probá de nuevo.", "error"); return; }
      }
      const b = JSON.parse(localStorage.getItem("bookedSlots") || "{}");
      if (!b[dStr]) b[dStr] = [];
      b[dStr].push({ time, studio, name, service, created_at: new Date().toISOString() });
      localStorage.setItem("bookedSlots", JSON.stringify(b));
      newForm.reset();
      newForm.hidden = true;
      adminToast("Turno agregado", "ok");
      renderAdminBookings();
      if (window.__miriRenderCal) window.__miriRenderCal();
    } finally {
      submit.disabled = false;
    }
  };

  // Lista para Excel / Google Sheets (separada por punto y coma)
  const csvCell = (v) => {
    let s = String(v ?? "");
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // evita fórmulas al abrir en Excel
    return `"${s.replace(/"/g, '""')}"`;
  };
  $("admExportCsv").onclick = () => {
    const rows = filteredBookings();
    if (!rows.length) { adminToast("No hay turnos para descargar"); return; }
    const lines = [["Fecha", "Día", "Hora", "Estudio", "Clienta", "Servicio", "Reservado"].map(csvCell).join(";")];
    rows.forEach(r => lines.push([r.d, DOW_FULL[r.date.getDay()], r.time, r.studio, r.name, r.service, r.createdAt ? new Date(r.createdAt).toLocaleString("es-AR") : ""].map(csvCell).join(";")));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" }));
    a.download = `turnos-${isoOf(new Date())}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  // ---------- Agenda ----------
  const agenda = { month: new Date(), day: new Date(), studio: STUDIOS[0], editor: null };
  agenda.month.setDate(1);
  agenda.day.setHours(0, 0, 0, 0);

  const renderCalendar = () => {
    const grid = $("admCalGrid");
    const m = agenda.month;
    $("admCalMonth").textContent = capitalize(`${MONTHS_FULL[m.getMonth()]} ${m.getFullYear()}`);
    const counts = {};
    getAllBookings().forEach(r => { counts[r.d] = (counts[r.d] || 0) + 1; });
    const today = new Date(); today.setHours(0, 0, 0, 0);
    grid.innerHTML = ["D", "L", "M", "M", "J", "V", "S"].map(d => `<div class="adm-cal-dow">${d}</div>`).join("");
    const first = new Date(m.getFullYear(), m.getMonth(), 1).getDay();
    const last = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
    for (let i = 0; i < first; i++) grid.insertAdjacentHTML("beforeend", '<div class="adm-cal-empty"></div>');
    for (let i = 1; i <= last; i++) {
      const date = new Date(m.getFullYear(), m.getMonth(), i);
      const key = dayKeyOf(date);
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = "adm-cal-day";
      const closedAll = STUDIOS.every(s => isClosedMarker(effectiveSlots(key, s).slots));
      if (date < today) cell.classList.add("is-past");
      if (date.getTime() === today.getTime()) cell.classList.add("is-today");
      if (date.getTime() === agenda.day.getTime()) cell.classList.add("is-selected");
      if (CUSTOM_WORK_DAYS[key] && !closedAll) cell.classList.add("has-custom");
      if (isDayLocked(date) || closedAll) cell.classList.add("is-closed");
      cell.innerHTML = `<b>${i}</b>${counts[key] ? `<i class="adm-cal-count">${counts[key]}</i>` : ""}`;
      cell.setAttribute("aria-label", `${longDate(date)}${counts[key] ? `, ${counts[key]} turno${counts[key] === 1 ? "" : "s"}` : ""}`);
      cell.onclick = () => { agenda.day = date; renderCalendar(); renderDay(); };
      grid.appendChild(cell);
    }
  };

  const renderDay = () => {
    const host = $("admDay");
    const date = agenda.day;
    const key = dayKeyOf(date);
    const locked = isDayLocked(date);
    const monthClosed = isMonthClosed(date);
    const { slots, custom } = effectiveSlots(key, agenda.studio);
    const closedStudio = isClosedMarker(slots);
    const closedAll = STUDIOS.every(s => isClosedMarker(effectiveSlots(key, s).slots));
    const bookings = getAllBookings().filter(r => r.d === key);

    let status = ["Abierto", "is-open"];
    if (locked) status = ["Cerrado (mes cerrado)", "is-closed"];
    else if (closedAll) status = ["Cerrado", "is-closed"];
    else if (closedStudio) status = [`Cerrado en ${agenda.studio}`, "is-closed"];
    else if (custom) status = ["Horario especial", "is-custom"];

    host.innerHTML = `
      <div class="adm-day-head">
        <div>
          <div class="adm-day-kicker">Día elegido</div>
          <h3 class="adm-day-title"></h3>
        </div>
        <div class="adm-badge ${status[1]}"></div>
      </div>

      <div class="adm-day-section">
        <div class="adm-label">Turnos de este día</div>
        <div class="adm-day-bookings"></div>
        <button class="button button-secondary adm-small-btn" type="button" data-day="add">+ Agregar turno este día</button>
      </div>

      <div class="adm-day-section">
        <div class="adm-label">Horarios de este día</div>
        <div class="admin-segment adm-studio-switch" role="group" aria-label="Estudio">
          ${STUDIOS.map(s => `<button type="button" data-studio="${escapeHtml(s)}" class="${s === agenda.studio ? "active" : ""}">${escapeHtml(s)}</button>`).join("")}
        </div>
        <p class="admin-hint adm-small adm-day-note"></p>
        <div class="adm-day-editor"></div>
        <div class="adm-form-actions">
          <button class="button button-primary" type="button" data-day="save">Guardar horarios del día</button>
          ${custom ? '<button class="button button-secondary" type="button" data-day="reset">Usar horarios de siempre</button>' : ""}
        </div>
      </div>

      <div class="adm-day-section adm-day-danger">
        ${closedAll
          ? '<button class="button button-secondary" type="button" data-day="reopen">Volver a abrir este día</button>'
          : '<button class="button admin-danger" type="button" data-day="closeall">Cerrar todo el día (los dos estudios)</button>'}
        ${monthClosed ? `<button class="button button-secondary" type="button" data-day="lock">${UNLOCKED_DAYS[key] ? "Volver a bloquear este día" : "Habilitar este día (el mes está cerrado)"}</button>` : ""}
      </div>`;

    host.querySelector(".adm-day-title").textContent = capitalize(longDate(date));
    host.querySelector(".adm-badge").textContent = status[0];
    host.querySelector(".adm-day-note").textContent = closedStudio
      ? `Este día está cerrado en ${agenda.studio}. Agregá horarios y guardá para abrirlo.`
      : custom
        ? `Horario especial para ${agenda.studio}. Quitá o agregá horarios y guardá.`
        : `Se usan los horarios de siempre de ${agenda.studio}. Si los cambiás acá, solo cambian para este día.`;

    const list = host.querySelector(".adm-day-bookings");
    if (!bookings.length) list.innerHTML = '<div class="adm-muted">Sin turnos reservados.</div>';
    bookings.forEach(r => list.appendChild(bookingCard(r, { compact: true })));

    agenda.editor = mountSlotEditor(host.querySelector(".adm-day-editor"), closedStudio ? [] : slots);

    host.querySelectorAll("[data-studio]").forEach(b => b.onclick = () => { agenda.studio = b.dataset.studio; renderDay(); });
    host.querySelector('[data-day="add"]').onclick = () => { setTab("turnos"); openNewBooking(date); };

    host.querySelector('[data-day="save"]').onclick = async () => {
      const next = agenda.editor.get();
      if (!next.length && !confirm(`No quedó ningún horario. ¿Dejar este día cerrado en ${agenda.studio}?`)) return;
      const obj = customDayObject(key);
      obj[agenda.studio] = next.length ? next : ["Sin horarios"];
      CUSTOM_WORK_DAYS = { ...CUSTOM_WORK_DAYS, [key]: obj };
      await saveScheduleToCloud("Horarios del día guardados");
      renderCalendar(); renderDay();
    };
    const resetBtn = host.querySelector('[data-day="reset"]');
    if (resetBtn) resetBtn.onclick = async () => {
      const obj = customDayObject(key);
      delete obj[agenda.studio];
      const nextDays = { ...CUSTOM_WORK_DAYS };
      if (Object.keys(obj).length) nextDays[key] = obj; else delete nextDays[key];
      CUSTOM_WORK_DAYS = nextDays;
      await saveScheduleToCloud("Se usan los horarios de siempre");
      renderCalendar(); renderDay();
    };
    const closeAll = host.querySelector('[data-day="closeall"]');
    if (closeAll) closeAll.onclick = async () => {
      const extra = bookings.length ? `\n\nOjo: ya hay ${bookings.length} turno${bookings.length === 1 ? "" : "s"} reservado${bookings.length === 1 ? "" : "s"} ese día (no se borran).` : "";
      if (!confirm(`¿Cerrar el ${longDate(date)}? Las clientas no van a poder reservar ese día.${extra}`)) return;
      CUSTOM_WORK_DAYS = { ...CUSTOM_WORK_DAYS, [key]: Object.fromEntries(STUDIOS.map(s => [s, ["Sin horarios"]])) };
      await saveScheduleToCloud("Día cerrado");
      renderCalendar(); renderDay();
    };
    const reopen = host.querySelector('[data-day="reopen"]');
    if (reopen) reopen.onclick = async () => {
      const obj = customDayObject(key);
      STUDIOS.forEach(s => { if (isClosedMarker(obj[s])) delete obj[s]; });
      const nextDays = { ...CUSTOM_WORK_DAYS };
      if (Object.keys(obj).length) nextDays[key] = obj; else delete nextDays[key];
      CUSTOM_WORK_DAYS = nextDays;
      await saveScheduleToCloud("Día abierto otra vez");
      renderCalendar(); renderDay();
    };
    const lockBtn = host.querySelector('[data-day="lock"]');
    if (lockBtn) lockBtn.onclick = async () => {
      if (UNLOCKED_DAYS[key]) delete UNLOCKED_DAYS[key]; else UNLOCKED_DAYS[key] = true;
      await saveScheduleToCloud(UNLOCKED_DAYS[key] ? "Día habilitado" : "Día bloqueado");
      renderCalendar(); renderDay(); renderMonth();
    };
  };

  const monthName = () => `${MONTHS_FULL[agenda.month.getMonth()]} ${agenda.month.getFullYear()}`;
  const renderMonth = () => {
    const closed = isMonthClosed(agenda.month);
    const unlockedCount = Object.keys(UNLOCKED_DAYS).filter(k => { const [, mm, yy] = k.split("/").map(Number); return mm === agenda.month.getMonth() + 1 && yy === agenda.month.getFullYear(); }).length;
    const st = $("admMonthStatus");
    st.textContent = closed
      ? `${capitalize(monthName())}: cerrado${unlockedCount ? ` (${unlockedCount} día${unlockedCount === 1 ? "" : "s"} habilitado${unlockedCount === 1 ? "" : "s"})` : ""}`
      : `${capitalize(monthName())}: abierto para reservar`;
    st.classList.toggle("is-closed", closed);
    $("admCloseMonth").disabled = closed;
    $("admOpenMonth").disabled = !closed;
    $("admCloseMonth").textContent = `Cerrar ${monthName()}`;
    $("admOpenMonth").textContent = `Abrir ${monthName()}`;
    $("admToggleDefault").textContent = CLOSED_DEFAULT ? "Dejar los meses nuevos abiertos" : "Que los meses nuevos empiecen cerrados";
  };
  const clearUnlockedOfMonth = () => {
    Object.keys(UNLOCKED_DAYS).forEach(k => { const [, mm, yy] = k.split("/").map(Number); if (mm === agenda.month.getMonth() + 1 && yy === agenda.month.getFullYear()) delete UNLOCKED_DAYS[k]; });
  };
  const afterLockChange = async (msg) => { await saveScheduleToCloud(msg); renderCalendar(); renderDay(); renderMonth(); };
  $("admCloseMonth").onclick = () => {
    if (!confirm(`¿Cerrar todo ${monthName()}? Las clientas no van a poder reservar hasta que lo abras o habilites días.`)) return;
    CLOSED_MONTHS[monthKeyOf(agenda.month)] = true;
    clearUnlockedOfMonth();
    afterLockChange("Mes cerrado");
  };
  $("admOpenMonth").onclick = () => {
    CLOSED_MONTHS[monthKeyOf(agenda.month)] = false;
    clearUnlockedOfMonth();
    afterLockChange("Mes abierto");
  };
  $("admToggleDefault").onclick = () => {
    const msg = CLOSED_DEFAULT
      ? "¿Dejar los meses nuevos abiertos para reservar?"
      : "¿Que los meses nuevos empiecen cerrados? Solo se va a poder reservar en los meses que abras y en los días que habilites.";
    if (!confirm(msg)) return;
    CLOSED_DEFAULT = !CLOSED_DEFAULT;
    afterLockChange("Listo");
  };
  $("admCalPrev").onclick = () => { agenda.month.setMonth(agenda.month.getMonth() - 1); renderCalendar(); renderMonth(); };
  $("admCalNext").onclick = () => { agenda.month.setMonth(agenda.month.getMonth() + 1); renderCalendar(); renderMonth(); };

  const renderAgenda = () => { renderCalendar(); renderDay(); renderMonth(); };

  // ---------- Horarios de siempre ----------
  const weeklyEditors = {};
  const renderWeekly = () => {
    const host = $("admWeeklySlots");
    host.innerHTML = "";
    STUDIOS.forEach(studio => {
      const card = document.createElement("div");
      card.className = "admin-card";
      card.innerHTML = `
        <h3></h3>
        <div class="adm-weekly-editor"></div>
        <div class="adm-form-actions">
          <button class="button button-primary" type="button" data-w="save">Guardar</button>
          <button class="button button-secondary" type="button" data-w="default">Volver a los sugeridos</button>
        </div>`;
      card.querySelector("h3").textContent = studio;
      weeklyEditors[studio] = mountSlotEditor(card.querySelector(".adm-weekly-editor"), WORK_SLOTS[studio] || DEFAULT_SLOTS);
      card.querySelector('[data-w="save"]').onclick = async () => {
        const next = weeklyEditors[studio].get();
        if (!next.length) { adminToast("Dejá al menos un horario", "error"); return; }
        WORK_SLOTS = { ...WORK_SLOTS, [studio]: next };
        await saveScheduleToCloud(`Horarios de ${studio} guardados`);
      };
      card.querySelector('[data-w="default"]').onclick = () => {
        weeklyEditors[studio].set(DEFAULT_SLOTS);
        adminToast("Revisá y tocá Guardar para aplicar");
      };
      host.appendChild(card);
    });
  };

  // ---------- Página ----------
  $("adminEnableEdit").onclick = () => { closePanel(); enableVisualEditing(); };
  const pages = [["index.html", "Inicio"], ["servicios.html", "Servicios"], ["galeria.html", "Galería"], ["opiniones.html", "Opiniones"], ["contacto.html", "Contacto"], ["reservar.html", "Reservar"]];
  $("admPages").innerHTML = pages.map(([href, label]) => {
    const current = (location.pathname.split("/").pop() || "index.html") === href;
    return `<a class="adm-page-link${current ? " is-current" : ""}" href="${href}">${label}${current ? " · estás acá" : ""}</a>`;
  }).join("");

  // ---------- Ajustes ----------
  const refreshWaTest = () => {
    const n = sanitizeWhatsapp($("adminWaNumber").value);
    $("admTestWa").href = n ? `https://wa.me/${n}` : "#";
  };
  $("adminWaNumber").oninput = refreshWaTest;
  adminUI.fillSettings = () => {
    $("adminWaNumber").value = WHATSAPP_NUMBER;
    $("adminMpLink").value = BANK_ALIAS;
    refreshWaTest();
    $("adminSupabaseUrl").value = SUPABASE_URL;
    $("adminSupabaseKey").value = SUPABASE_KEY;
    $("adminSessionInfo").textContent = adminSession && adminSession.email ? `Sesión iniciada como ${adminSession.email}.` : "Sesión iniciada.";
    $("admTodayLabel").textContent = capitalize(longDate(new Date()));
  };

  $("adminSaveConfig").onclick = async () => {
    const wa = sanitizeWhatsapp($("adminWaNumber").value);
    const mp = $("adminMpLink").value.trim().slice(0, 120);
    if (!wa || wa.length < 8) { adminToast("Revisá el número de WhatsApp", "error"); return; }
    if (!mp) { adminToast("Completá el alias", "error"); return; }
    if (isCloudEnabled()) {
      const ok = await cloudUpsert("config", { id: 1, wa, mp });
      if (!ok) { adminToast("No se pudo guardar en la nube. Probá de nuevo.", "error"); return; }
    }
    localStorage.setItem("miri_wa_number", wa);
    localStorage.setItem("miri_mp_link", mp);
    WHATSAPP_NUMBER = wa;
    BANK_ALIAS = mp;
    applySavedChanges();
    adminToast("Datos guardados", "ok");
  };

  $("admPasswordForm").onsubmit = async (e) => {
    e.preventDefault();
    const p1 = $("admNewPass").value;
    const p2 = $("admNewPass2").value;
    if (p1.length < 8) { adminToast("La contraseña necesita al menos 8 caracteres", "error"); return; }
    if (p1 !== p2) { adminToast("Las contraseñas no coinciden", "error"); return; }
    try {
      const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
        method: "PUT",
        headers: await cloudHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ password: p1 })
      });
      if (!res.ok) throw new Error(String(res.status));
      $("admPasswordForm").reset();
      adminToast("Contraseña cambiada", "ok");
    } catch (err) {
      adminToast("No se pudo cambiar la contraseña. Cerrá sesión, volvé a entrar y probá de nuevo.", "error");
    }
  };

  $("adminLogout").onclick = () => {
    adminSignOut();
    closePanel();
    syncWithCloud().catch(() => {});
  };
  $("adminSyncFromCloud").onclick = async () => {
    adminUI.setSync("syncing");
    const ok = await syncWithCloud();
    adminUI.setSync(ok ? "ok" : "off");
    adminUI.render();
    adminToast(ok ? "Datos actualizados" : "No se pudo conectar con la nube", ok ? "ok" : "error");
  };
  $("adminSaveCloudConfig").onclick = () => {
    if (!confirm("¿Cambiar la conexión a la nube? Solo afecta a este dispositivo.")) return;
    localStorage.setItem("miri_supabase_url", $("adminSupabaseUrl").value.trim());
    localStorage.setItem("miri_supabase_key", $("adminSupabaseKey").value.trim());
    location.reload();
  };
  $("adminResetLocal").onclick = () => {
    if (confirm("¿Borrar los datos guardados en este dispositivo? Los datos de la nube no se tocan.")) { localStorage.clear(); location.reload(); }
  };
  $("adminDownloadChanges").onclick = () => {
    const data = {
      config: { wa: WHATSAPP_NUMBER, mp: BANK_ALIAS, supabase_url: SUPABASE_URL, supabase_key: SUPABASE_KEY },
      // Sin nombres de clientas: este archivo suele subirse al repositorio público
      bookings: Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem("bookedSlots") || "{}")).map(([day, list]) => [
        day, (Array.isArray(list) ? list : []).map(item => (item && typeof item === "object") ? { ...item, name: "-" } : item)
      ])),
      schedule: getSchedulePayload(),
      changes: {}
    };
    ["inicio", "servicios", "galeria", "opiniones", "contacto", "reservar", "global"].forEach(p => {
      const s = localStorage.getItem(`miri_changes_${p}`);
      if (s) { try { data.changes[p] = JSON.parse(s); } catch (e) {} }
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    a.download = "miri_data.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  // ---------- Render general ----------
  adminUI.render = () => {
    if (!adminOverlay || adminOverlay.style.display !== "flex") return;
    const t = adminUI.tab;
    if (t === "inicio") renderHome();
    else if (t === "turnos") renderTurnos();
    else if (t === "agenda") renderAgenda();
  };
  adminUI.refreshSchedule = () => {
    // Después de bajar datos frescos: se rearman los editores con lo último guardado
    renderWeekly();
    if (adminUI.tab === "agenda") renderAgenda();
  };
  renderWeekly();
};

// Ingreso con usuario y contraseña antes de abrir el panel
const showAdminLogin = () => {
  let overlay = document.getElementById("adminLoginOverlay");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "adminLoginOverlay";
    overlay.className = "admin-overlay admin-login";
    overlay.innerHTML = `
      <form class="admin-modal" id="adminLoginForm" autocomplete="on" novalidate>
        <header class="admin-head">
          <div>
            <span class="admin-kicker">Acceso privado</span>
            <h2>Iniciar sesión</h2>
          </div>
          <button class="admin-close" id="adminLoginClose" type="button" aria-label="Cerrar">&times;</button>
        </header>
        <div class="admin-body">
          <div class="admin-field">
            <label for="adminLoginEmail">Email</label>
            <input type="email" id="adminLoginEmail" autocomplete="username" required>
          </div>
          <div class="admin-field">
            <label for="adminLoginPassword">Contraseña</label>
            <input type="password" id="adminLoginPassword" autocomplete="current-password" required>
          </div>
          <p class="admin-login-error" id="adminLoginError" role="alert"></p>
          <button class="button button-primary admin-save" id="adminLoginSubmit" type="submit">Entrar</button>
        </div>
      </form>`;
    document.body.appendChild(overlay);
    const close = () => { overlay.style.display = "none"; };
    overlay.querySelector("#adminLoginClose").addEventListener("click", close);
    overlay.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
    overlay.querySelector("#adminLoginForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = overlay.querySelector("#adminLoginEmail").value.trim();
      const password = overlay.querySelector("#adminLoginPassword").value;
      const errorEl = overlay.querySelector("#adminLoginError");
      const submit = overlay.querySelector("#adminLoginSubmit");
      errorEl.textContent = "";
      if (!email || !password) { errorEl.textContent = "Completá email y contraseña."; return; }
      if (!isCloudEnabled()) { errorEl.textContent = "La nube no está configurada."; return; }
      submit.disabled = true;
      submit.textContent = "Entrando...";
      try {
        await adminSignIn(email, password);
        overlay.querySelector("#adminLoginPassword").value = "";
        close();
        openAdminPanel();
      } catch (err) {
        errorEl.textContent = "Email o contraseña incorrectos.";
      } finally {
        submit.disabled = false;
        submit.textContent = "Entrar";
      }
    });
  }
  overlay.style.display = "flex";
  setTimeout(() => overlay.querySelector("#adminLoginEmail").focus(), 50);
};

const openAdminPanel = () => {
  if (!isAdminLoggedIn()) { showAdminLogin(); return; }
  // Si quedó un panel de una versión anterior en memoria, se vuelve a armar
  if (adminOverlay && !document.getElementById("admCalGrid")) { adminOverlay.remove(); adminOverlay = null; }
  if (!adminOverlay) injectAdminUI();
  adminOverlay.style.display = "flex";
  document.documentElement.classList.add("adm-open");
  adminUI.fillSettings();
  adminUI.setTab(adminUI.tab || "inicio");
  // Datos frescos (turnos con nombres, horarios y bloqueos) antes de mostrar todo
  adminUI.setSync("syncing");
  syncWithCloud()
    .then(ok => { adminUI.setSync(ok ? "ok" : "off"); adminUI.refreshSchedule(); adminUI.render(); })
    .catch(() => adminUI.setSync("off"));
};

let adminTimer = null;
window.addEventListener("keydown", (e) => {
  if(e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
  
  clearTimeout(adminTimer);
  adminCommandString += e.key.toLowerCase();
  
  if(adminCommandString.includes("miriadmin")) { 
    openAdminPanel(); 
    adminCommandString = ""; 
  }
  
  // Si no se escribe nada en 2 segundos, resetear el comando
  adminTimer = setTimeout(() => { adminCommandString = ""; }, 2000);
  
  if(adminCommandString.length > 20) adminCommandString = "";
});

const brandLogo = document.querySelector(".brand");
if(brandLogo) {
  let c = 0; brandLogo.onclick = (e) => { c++; if(c>=5) { e.preventDefault(); openAdminPanel(); c=0; } setTimeout(() => c=0, 3000); };
}

const currentPage = document.body.dataset.page;

const revealElements = document.querySelectorAll(".reveal");
if(revealElements.length) {
  const obs = new IntersectionObserver((es) => { es.forEach(e => { if(e.isIntersecting) { e.target.classList.add("is-visible"); obs.unobserve(e.target); } }); }, { threshold: 0.15 });
  revealElements.forEach(el => obs.observe(el));
}

// Slider (Testimonios)
const sliderTrack = document.querySelector(".testimonials-track");
const sliderBtns = document.querySelectorAll(".slider-button");
if(sliderTrack && sliderBtns.length) {
  let slide = 0;
  const update = () => {
    const cards = Array.from(sliderTrack.children);
    const perView = window.innerWidth <= 860 ? 1 : (window.innerWidth <= 1120 ? 2 : 3);
    const max = Math.max(cards.length - perView, 0);
    if(slide > max) slide = max;
    const w = cards[0]?.getBoundingClientRect().width || 0;
    sliderTrack.style.transform = `translateX(-${slide * (w + 16)}px)`;
  };
  sliderBtns.forEach(b => b.onclick = () => {
    const cards = Array.from(sliderTrack.children);
    const perView = window.innerWidth <= 860 ? 1 : (window.innerWidth <= 1120 ? 2 : 3);
    const max = Math.max(cards.length - perView, 0);
    if(b.dataset.direction === "next") slide = slide >= max ? 0 : slide + 1;
    else slide = slide <= 0 ? max : slide - 1;
    update();
  });
  window.onresize = update;
}

// --- Agregar el turno al calendario de la clienta ---
// Argentina está en UTC-3 todo el año (sin horario de verano).
const BOOKING_UTC_OFFSET_MIN = 180;
// Duración aproximada de cada servicio, en minutos (solo se usa para el evento del calendario)
const bookingDurationMin = (service) => {
  const s = String(service || "").toLowerCase();
  if (/perfilado|retirado/.test(s)) return 30;
  if (/lifting|laminado/.test(s)) return 60;
  return 120;
};
const BOOKING_PLACES = { "Monserrat": "Monserrat, CABA", "José Marmol": "José Mármol, Buenos Aires" };
const bookingPlaceOf = (studio) => {
  const key = STUDIOS.find(s => isSameStudio(s, studio));
  return BOOKING_PLACES[key] || studio || "";
};

const buildBookingEvent = ({ date, time, studio, service }) => {
  const parts = String(normalizeDateStr(date) || "").split("/").map(Number);
  const mins = slotMinutes(time);
  if (parts.length !== 3 || parts.some(n => !n) || mins === null) return null;
  const [d, m, y] = parts;
  const start = new Date(Date.UTC(y, m - 1, d, 0, mins + BOOKING_UTC_OFFSET_MIN));
  const end = new Date(start.getTime() + bookingDurationMin(service) * 60000);
  const serviceName = capitalize(String(service || "Turno"));
  return {
    uid: `${getBookingCloudId(normalizeDateStr(date), time, studio)}@lashstudiobymiri`,
    start, end,
    title: `${serviceName} · LASH STUDIO MIRI`,
    location: bookingPlaceOf(studio),
    details: [
      `Tu turno de ${serviceName} en ${studio}.`,
      "Tolerancia máxima: 10 minutos.",
      "Si todavía no enviaste el comprobante de la seña, mandalo por WhatsApp para confirmar el turno."
    ].join("\n")
  };
};

const icsStamp = (date) => date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const icsEscape = (text) => String(text).replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/([,;])/g, "\\$1");
// Las líneas de un .ics no deben pasar de 75 bytes: se cortan y siguen con un espacio
const icsFold = (line) => {
  const enc = new TextEncoder();
  let out = "", bytes = 0;
  for (const ch of line) {
    const len = enc.encode(ch).length;
    if (bytes + len > 74) { out += "\r\n "; bytes = 1; }
    out += ch; bytes += len;
  }
  return out;
};

const buildBookingIcs = (ev) => [
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "PRODID:-//LASHSTUDIOBYMIRI//Turnos//ES",
  "CALSCALE:GREGORIAN",
  "METHOD:PUBLISH",
  "BEGIN:VEVENT",
  `UID:${ev.uid}`,
  `DTSTAMP:${icsStamp(new Date())}`,
  `DTSTART:${icsStamp(ev.start)}`,
  `DTEND:${icsStamp(ev.end)}`,
  `SUMMARY:${icsEscape(ev.title)}`,
  `LOCATION:${icsEscape(ev.location)}`,
  `DESCRIPTION:${icsEscape(ev.details)}`,
  "BEGIN:VALARM",
  "ACTION:DISPLAY",
  "TRIGGER:-P1D",
  `DESCRIPTION:${icsEscape("Mañana tenés turno en LASH STUDIO MIRI")}`,
  "END:VALARM",
  "BEGIN:VALARM",
  "ACTION:DISPLAY",
  "TRIGGER:-PT2H",
  `DESCRIPTION:${icsEscape("En 2 horas tenés turno en LASH STUDIO MIRI")}`,
  "END:VALARM",
  "END:VEVENT",
  "END:VCALENDAR"
].map(icsFold).join("\r\n") + "\r\n";

const googleCalendarUrl = (ev) => {
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: ev.title,
    dates: `${icsStamp(ev.start)}/${icsStamp(ev.end)}`,
    details: ev.details,
    location: ev.location,
    ctz: "America/Argentina/Buenos_Aires"
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
};

const isAppleDevice = () => /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

// Navegador interno de Instagram/Facebook: no abre archivos de calendario
const isInAppBrowser = () => /Instagram|FBAN|FBAV|FB_IAB/i.test(navigator.userAgent);

const downloadBookingIcs = (ev) => {
  const ics = buildBookingIcs(ev);
  // En iPhone, Safari muestra el evento con el botón "Agregar al calendario"
  const url = URL.createObjectURL(new Blob([ics], { type: "text/calendar;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "turno-lash-studio-miri.ics";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
};

const CAL_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="3" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M3.5 10h17M8 3v4M16 3v4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';

// Pantalla final de la reserva: el turno ya quedó guardado; falta enviar la seña por WhatsApp
const showBookingDone = ({ date, time, studio, service, waUrl }) => {
  const ev = buildBookingEvent({ date, time, studio, service });
  const old = document.getElementById("bookingDone");
  if (old) old.remove();

  const parts = String(normalizeDateStr(date)).split("/").map(Number);
  const when = parts.length === 3 ? capitalize(longDate(new Date(parts[2], parts[1] - 1, parts[0]))) : date;

  const sheet = document.createElement("div");
  sheet.className = "booking-done";
  sheet.id = "bookingDone";
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-modal", "true");
  sheet.setAttribute("aria-labelledby", "bookingDoneTitle");
  sheet.innerHTML = `
    <div class="booking-done-card">
      <div class="booking-done-check" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M6 12.5l4 4 8-9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></div>
      <div class="booking-done-title" id="bookingDoneTitle">¡Tu turno quedó reservado!</div>
      <div class="booking-done-when"></div>
      <div class="booking-done-where"></div>
      <div class="booking-done-cal-wrap">
        <div class="booking-done-label">Guardalo en tu calendario</div>
        <div class="booking-done-cal">
          <a class="booking-cal-btn" data-cal="google" target="_blank" rel="noopener">${CAL_ICON}<b>Google Calendar</b></a>
          <button type="button" class="booking-cal-btn" data-cal="ics">${CAL_ICON}<b>iPhone / Outlook</b></button>
        </div>
      </div>
      <div class="booking-done-hint" hidden>Si no se abre, tocá los tres puntitos de arriba y elegí "Abrir en el navegador".</div>
      <div class="booking-done-step">Último paso: enviá el comprobante de la seña por WhatsApp para confirmarlo.</div>
      <a class="button button-primary booking-done-wa">Enviar comprobante por WhatsApp</a>
    </div>`;
  sheet.querySelector(".booking-done-when").textContent = `${when} · ${time} hs`;
  sheet.querySelector(".booking-done-where").textContent = `${capitalize(String(service))} · ${studio}`;
  sheet.querySelector(".booking-done-wa").href = waUrl;

  const calWrap = sheet.querySelector(".booking-done-cal-wrap");
  if (!ev) {
    calWrap.remove();
  } else {
    const gBtn = sheet.querySelector('[data-cal="google"]');
    const iBtn = sheet.querySelector('[data-cal="ics"]');
    gBtn.href = googleCalendarUrl(ev);
    iBtn.addEventListener("click", () => downloadBookingIcs(ev));
    // En iPhone se muestra primero la opción de Apple
    if (isAppleDevice()) iBtn.parentNode.insertBefore(iBtn, gBtn);
    if (isInAppBrowser()) sheet.querySelector(".booking-done-hint").hidden = false;
  }

  document.body.appendChild(sheet);
  document.documentElement.classList.add("booking-done-open");
  requestAnimationFrame(() => sheet.classList.add("is-in"));
  const first = sheet.querySelector(".booking-cal-btn") || sheet.querySelector(".booking-done-wa");
  if (first) first.focus({ preventScroll: true });
};

// --- Calendario de Reservas ---
if(currentPage === "reservar") {
  const grid = document.getElementById("calendarGrid");
  const monthEl = document.getElementById("currentMonth");
  const slotsGrid = document.getElementById("slotsGrid");
  let curr = new Date(); let selD = null; let selT = null; let selStudio = null;
  let animCal = false, animSlots = false; // se activan solo en acciones de la clienta
  // Usar WORK_SLOTS dinámicos
  // const slots = ["09:00", "10:00", "11:00", "12:00", "14:00", "15:00", "16:00", "17:00", "18:00"];

  // Manejo de Selección de Estudio
  document.querySelectorAll(".studio-button").forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll(".studio-button").forEach(b => b.classList.remove("selected"));
      btn.classList.add("selected");
      selStudio = btn.dataset.studio;
      document.getElementById("bookingCalendar").style.display = "block";
      animCal = true;
      renderCal();
    };
  });

  const renderCal = () => {
    grid.classList.toggle("cal-enter", animCal); animCal = false;
    grid.innerHTML = ""; monthEl.textContent = new Intl.DateTimeFormat("es-ES", {month:"long", year:"numeric"}).format(curr);
    ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"].forEach(d => { const h = document.createElement("div"); h.className="calendar-day-head"; h.textContent=d; grid.appendChild(h); });
    
    const bookedDays = JSON.parse(localStorage.getItem("bookedSlots") || "{}");
    const first = new Date(curr.getFullYear(), curr.getMonth(), 1).getDay();
    const last = new Date(curr.getFullYear(), curr.getMonth() + 1, 0).getDate();
    
    for(let i=0; i<first; i++) grid.appendChild(document.createElement("div")).className="calendar-day empty";
    
    const today = new Date(); today.setHours(0,0,0,0);
    for(let i=1; i<=last; i++) {
      const d = document.createElement("div"); d.className="calendar-day"; d.textContent=i;
      const dObj = new Date(curr.getFullYear(), curr.getMonth(), i);
      d.dataset.dow = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"][dObj.getDay()];
      d.style.setProperty("--d", Math.min(i, 24));
      const dStr = formatDate(dObj);
      const normD = normalizeDateStr(dStr);
      
      // Indicadores Visuales
      const bookingsForDay = bookedDays[normD] || [];
      if(bookingsForDay.length > 0) {
        const indicator = document.createElement("div");
        indicator.className = "day-indicator";
        const hasMonserrat = bookingsForDay.some(b => {
          const studio = typeof b === 'string' ? "Monserrat" : (b.studio || "Monserrat");
          return isSameStudio(studio, "Monserrat");
        });
        const hasJose = bookingsForDay.some(b => {
          const studio = typeof b === 'object' ? b.studio : null;
          return isSameStudio(studio, "José Marmol");
        });
        if(hasMonserrat) indicator.innerHTML += '<span class="dot-indicator monserrat"></span>';
        if(hasJose) indicator.innerHTML += '<span class="dot-indicator jose-marmol"></span>';
        d.appendChild(indicator);
      }

      const isSunday = dObj.getDay() === 0;
      if(dObj < today || isSunday) d.classList.add("disabled");
      else if(isDayLocked(dObj)) { d.classList.add("disabled", "locked"); d.title = "Día no disponible"; }
      else {
        if(dObj.getTime()===today.getTime()) d.classList.add("today");
        if(selD && dObj.toDateString()===selD.toDateString()) d.classList.add("selected");
        d.onclick = () => { 
          selD = dObj; selT = null; 
          document.getElementById("bookingSummary").style.display="none"; 
          document.getElementById("selectedDateText").textContent=dStr; 
          document.getElementById("slotsContainer").style.display="block"; 
          animSlots = true;
          renderCal(); 
        };
      }
      grid.appendChild(d);
    }
    // La tira de días se desplaza horizontalmente: llevar el día elegido (o hoy) al centro
    const focusEl = grid.querySelector(".calendar-day.selected") || grid.querySelector(".calendar-day.today") || grid.querySelector(".calendar-day:not(.disabled):not(.empty)");
    if (focusEl && grid.scrollWidth > grid.clientWidth) grid.scrollLeft = focusEl.offsetLeft - (grid.clientWidth - focusEl.offsetWidth) / 2;
    // Refrescar slots si ya hay un día seleccionado
    if (selD && selStudio) {
      renderSlots(formatDate(selD));
    }
  };

  const renderSlots = (dStr) => {
    slotsGrid.classList.toggle("slots-enter", animSlots); animSlots = false;
    slotsGrid.innerHTML = ""; 
    const normD = normalizeDateStr(dStr);
    const allBooked = JSON.parse(localStorage.getItem("bookedSlots") || "{}")[normD] || [];
    
    // Priorizar horarios específicos por fecha y estudio
    let daySlots = WORK_SLOTS[selStudio] || DEFAULT_SLOTS;
    const custom = CUSTOM_WORK_DAYS[normD];
    if (custom) {
      if (Array.isArray(custom)) {
        // Compatibilidad con formato antiguo
        daySlots = custom;
      } else if (custom[selStudio]) {
        daySlots = custom[selStudio];
      }
    }
    
    const [sd, sm, sy] = normD.split("/").map(Number);
    if (isDayLocked(new Date(sy, sm - 1, sd))) {
      const msg = document.createElement("p");
      msg.textContent = "No hay horarios disponibles para este día.";
      slotsGrid.appendChild(msg);
      document.getElementById("bookingSummary").style.display = "none";
      return;
    }

    // Días cerrados: el admin los marca con textos como "Sin horarios" / "sin turnos"; no deben ser reservables
    if (!daySlots.length || daySlots.some(s => /^\s*sin\b/i.test(s))) {
      const msg = document.createElement("p");
      msg.textContent = "No hay horarios disponibles para este día.";
      slotsGrid.appendChild(msg);
      document.getElementById("bookingSummary").style.display = "none";
      return;
    }

    daySlots.forEach(t => {
      const b = document.createElement("button"); b.className="slot-button"; b.textContent=t;
      b.style.setProperty("--s", Math.min(slotsGrid.children.length, 12));
      
      // Verificar si el slot está ocupado para el estudio seleccionado
      const isBooked = allBooked.some(booking => {
        const bTime = typeof booking === 'string' ? booking : booking.time;
        const bStudio = typeof booking === 'string' ? "Monserrat" : (booking.studio || "Monserrat");
        return bTime === t && isSameStudio(bStudio, selStudio);
      });

      if(isBooked) { b.classList.add("booked"); b.disabled=true; }
      else {
        if(selT===t) b.classList.add("selected");
        b.onclick = () => { 
          selT=t; 
          document.getElementById("summaryDate").textContent=dStr; 
          document.getElementById("summaryTime").textContent=t; 
          document.getElementById("bookingSummary").style.display="block"; 
          slotsGrid.querySelectorAll(".slot-button").forEach(btn => btn.classList.toggle("selected", btn.textContent===t)); 
        };
      }
      slotsGrid.appendChild(b);
    });
  };

  window.__miriRenderCal = renderCal;

  // Arrastrar la tira de días con el mouse (en pantallas táctiles ya se desliza con el dedo)
  let dragStartX = 0, dragStartScroll = 0, dragMoved = false, dragging = false;
  grid.addEventListener("mousedown", (e) => { dragging = true; dragMoved = false; dragStartX = e.pageX; dragStartScroll = grid.scrollLeft; });
  window.addEventListener("mousemove", (e) => {
    if (!dragging) return;
    const dx = e.pageX - dragStartX;
    if (Math.abs(dx) > 5) { dragMoved = true; grid.classList.add("dragging"); }
    if (dragMoved) grid.scrollLeft = dragStartScroll - dx;
  });
  window.addEventListener("mouseup", () => { dragging = false; setTimeout(() => grid.classList.remove("dragging"), 0); });
  grid.addEventListener("click", (e) => { if (dragMoved) { e.stopPropagation(); e.preventDefault(); dragMoved = false; } }, true);

  document.getElementById("prevMonth").onclick = () => { curr.setMonth(curr.getMonth()-1); animCal = true; renderCal(); };
  document.getElementById("nextMonth").onclick = () => { curr.setMonth(curr.getMonth()+1); animCal = true; renderCal(); };
  document.getElementById("confirmBooking").onclick = async () => {
    const nameInput = document.getElementById("clientName");
    const name = nameInput.value.trim().slice(0, 80);
    const urlParams = new URLSearchParams(window.location.search);
    const selectedService = urlParams.get('servicio') || "extensiones de pestañas";
    
    // Validación de formulario
    if (!name) {
      nameInput.classList.add("error");
      if (!nameInput.nextElementSibling || !nameInput.nextElementSibling.classList.contains("error-message")) {
        const err = document.createElement("span");
        err.className = "error-message";
        err.textContent = "Por favor, ingresá tu nombre.";
        nameInput.parentNode.appendChild(err);
      }
      return;
    }
    nameInput.classList.remove("error");
    if (nameInput.nextElementSibling && nameInput.nextElementSibling.classList.contains("error-message")) {
      nameInput.nextElementSibling.remove();
    }

    if(!selD || !selT || !selStudio) return; 
    const dStr = formatDate(selD);
    
    // Re-verificar disponibilidad justo antes de reservar para evitar colisiones
    const b = JSON.parse(localStorage.getItem("bookedSlots") || "{}"); if(!b[dStr]) b[dStr] = [];
    const alreadyBooked = b[dStr].some(booking => {
      const bTime = typeof booking === 'string' ? booking : booking.time;
      const bStudio = typeof booking === 'string' ? "Monserrat" : (booking.studio || "Monserrat");
      return bTime === selT && isSameStudio(bStudio, selStudio);
    });

    if(alreadyBooked) {
      alert("Lo sentimos, este turno acaba de ser reservado. Por favor, selecciona otro horario.");
      if (window.__miriRenderCal) window.__miriRenderCal();
      return;
    }

    // Bloqueo temporal para evitar clics múltiples
    const btn = document.getElementById("confirmBooking");
    const oldText = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Procesando...";

    // Datos frescos de horarios/bloqueos: Miri pudo cerrar el día mientras la clienta completaba el formulario
    if(isCloudEnabled()) await syncScheduleFromCloud();
    if (isDayLocked(selD)) {
      alert("Este día ya no está disponible. Por favor, elegí otra fecha.");
      btn.disabled = false;
      btn.textContent = oldText;
      selD = null; selT = null;
      document.getElementById("slotsContainer").style.display = "none";
      document.getElementById("bookingSummary").style.display = "none";
      if (window.__miriRenderCal) window.__miriRenderCal();
      return;
    }

    // Verificación en la nube: evita pisar un turno que otra persona reservó desde otro dispositivo
    if(isCloudEnabled()) {
      const cloudId = getBookingCloudId(normalizeDateStr(dStr), selT, selStudio);
      const existing = await fetchBookedRows(`id=eq.${encodeURIComponent(cloudId)}`);
      if (existing && existing.length > 0) {
        alert("Lo sentimos, este turno acaba de ser reservado. Por favor, selecciona otro horario.");
        btn.disabled = false;
        btn.textContent = oldText;
        await syncBookingsFromCloud();
        return;
      }
    }

    // 1. Guardado Local
    const createdAt = new Date().toISOString();
    b[dStr].push({time: selT, studio: selStudio, name: name, service: selectedService, created_at: createdAt}); 
    localStorage.setItem("bookedSlots", JSON.stringify(b)); 
    if (window.__miriRenderCal) window.__miriRenderCal();

    // 2. Guardado en la Nube (BLOQUEO CRÍTICO)
    if(isCloudEnabled()) {
      // Normalizamos el ID para que sea idéntico en todos los dispositivos
      const normD = normalizeDateStr(dStr);
      const safeId = getBookingCloudId(normD, selT, selStudio);
      upsertPendingCloudBooking({
        id: safeId,
        date: normD,
        time: selT,
        studio: selStudio,
        name: name,
        service: selectedService,
        created_at: createdAt
      });
      
      const insertResult = await cloudInsertBooking({
        id: safeId,
        date: normD,
        time: selT,
        service: encodeBookingCloudMeta(selectedService, selStudio, name)
      });

      if (insertResult === "taken") {
        // Otra persona tomó este horario en el mismo momento: se deshace la reserva local
        b[dStr] = b[dStr].filter(item => !(item && item.created_at === createdAt && item.time === selT));
        localStorage.setItem("bookedSlots", JSON.stringify(b));
        removePendingCloudBooking(safeId);
        alert("Lo sentimos, este turno acaba de ser reservado. Por favor, selecciona otro horario.");
        btn.disabled = false;
        btn.textContent = oldText;
        await syncBookingsFromCloud();
        if (window.__miriRenderCal) window.__miriRenderCal();
        return;
      }
      const success = insertResult === "ok";

      if (!success) {
        // Silencioso para clientes: solo notificamos si estamos en modo admin (MiriAdmin abierta)
        const isAdminPanelOpen = adminOverlay && adminOverlay.style.display === "flex";
        if (isAdminPanelOpen) {
          alert("Error de sincronización con la nube (Supabase). El turno se guardó localmente pero no en la base de datos central.");
        }
        // No bloqueamos al cliente, procedemos al pago de todas formas (el turno ya está en el localBookings)
      } else {
        removePendingCloudBooking(safeId);
      }
    }

    // --- Flujo de Redirección ---
    const waText = encodeURIComponent(`¡Hola! Quiero confirmar mi turno para ${selectedService} en ${selStudio}: ${dStr} a las ${selT} a nombre de ${name}.\n\nAqui adjunto el comprobante.`);
    const waUrl = `https://wa.me/${WHATSAPP_NUMBER}?text=${waText}`;

    // Pantalla de "turno reservado": guardar en el calendario y enviar la seña por WhatsApp
    btn.disabled = false;
    btn.textContent = oldText;
    showBookingDone({ date: dStr, time: selT, studio: selStudio, service: selectedService, waUrl });
  };
  renderCal();
}


// --- Edición y Sincronización ---
const enableVisualEditing = () => {
  document.body.classList.add('editing-mode');
  const bar = document.createElement('div'); bar.className='admin-alert';
  bar.innerHTML = `<span>MODO EDICIÓN</span><button id="adminSaveVisual">Guardar</button><button type="button" id="adminExitVisual">Salir</button>`;
  document.body.appendChild(bar);
  bar.querySelector("#adminExitVisual").addEventListener("click", () => location.reload());
  
  // Textos editables
  document.querySelectorAll('p, h1, h2, h3, span, strong, small, figcaption, .eyebrow, .button:not([href]), .service-card h3, .service-price, .price-list p, .price-list strong').forEach(el => { 
    if(!el.closest('.admin-overlay') && !el.closest('.admin-alert') && !el.closest('.calendar-grid') && !el.closest('.tabbar') && !el.closest('.nav') && !el.classList.contains('menu-toggle')) {
      el.contentEditable = "true";
      el.setAttribute('spellcheck', 'false');
    }
  });

  // Imágenes editables
  document.querySelectorAll('img, .collage-item, .gallery-item, .hero, .page-hero').forEach(el => {
    if (el.closest('.admin-overlay') || el.closest('.nav')) return;
    el.classList.add('editable-img');
    el.onclick = (e) => {
      if (e.target !== el && e.target.contentEditable === "true") return;
      e.preventDefault();
      
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      
      input.onchange = (ev) => {
        const file = ev.target.files[0];
        if (!file) return;

        // Comprimir imagen para que no pese tanto en la base de datos
        const reader = new FileReader();
        reader.onload = (event) => {
          const img = new Image();
          img.onload = () => {
            const canvas = document.createElement('canvas');
            let width = img.width;
            let height = img.height;
            const MAX_SIZE = 1600; // Alta definición (antes 800px, se veía pixelado)
            if (width > height) {
              if (width > MAX_SIZE) { height *= MAX_SIZE / width; width = MAX_SIZE; }
            } else {
              if (height > MAX_SIZE) { width *= MAX_SIZE / height; height = MAX_SIZE; }
            }
            canvas.width = width; canvas.height = height;
            const ctx = canvas.getContext('2d');
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(img, 0, 0, width, height);
            
            // Convertir a texto (Base64) para guardar en Supabase
            const base64 = canvas.toDataURL('image/jpeg', 0.82);
            if (el.tagName === 'IMG') el.src = base64;
            else el.style.backgroundImage = `url("${base64}")`;
          };
          img.src = event.target.result;
        };
        reader.readAsDataURL(file);
      };
      input.click();
    };
  });

  document.getElementById('adminSaveVisual').onclick = async () => { 
    await saveAllChanges(); 
    location.reload(); 
  };
};

const saveAllChanges = async () => {
  const pId = currentPage || 'global'; const changes = { texts: {}, images: {} };
  
  // Guardar textos
  document.querySelectorAll('[contenteditable="true"]').forEach(el => { 
    // Limpiar el HTML antes de guardar para evitar que se guarden atributos de edición
    let htmlToSave = el.innerHTML.trim().replace(/contenteditable="true"/g, '').replace(/contenteditable="false"/g, '');
    changes.texts[getElementPath(el)] = htmlToSave; 
  });

  // Guardar imágenes
  document.querySelectorAll('.editable-img').forEach(el => {
    const path = getElementPath(el);
    let src = "";
    if (el.tagName === 'IMG') {
      src = el.src;
    } else {
      // Intentar obtener la imagen desde style.backgroundImage (que es donde el editor la pone)
      const bgStyle = el.style.backgroundImage;
      const match = bgStyle.match(/url\(["']?(.*?)["']?\)/);
      if (match) {
        src = match[1];
      }
    }
    // Solo guardamos si es una imagen nueva (Base64)
    if (src && src.startsWith('data:image')) { 
      changes.images[path] = src;
    }
  });

  console.log("Guardando cambios para:", pId, changes);
  setPageChanges(pId, changes);
  if(isCloudEnabled()) {
    const res = await cloudUpsert("page_changes", {id:pId, data:changes});
    if(res) alert("¡Cambios guardados con éxito en la nube!");
    else alert("Error al guardar en la nube, se guardó localmente.");
  } else {
    alert("Guardado localmente (Nube no configurada).");
  }
};

const applySavedChanges = () => {
  // Actualizar número de WhatsApp en la UI si existe el elemento
  const displayNum = document.getElementById("display-number");
  if (displayNum) displayNum.textContent = `+${WHATSAPP_NUMBER}`;

  const isEditing = document.body.classList.contains('editing-mode');
  const d = getPageChanges(currentPage || 'global');
  if(!d) return;
  
  if (d.texts) Object.keys(d.texts).forEach(p => { 
    const el = document.querySelector(p); 
    
    // NO sobrescribir elementos dinámicos críticos
    if (el && (
      el.id === 'selectedDateText' || 
      el.id === 'summaryDate' || 
      el.id === 'summaryTime' || 
      el.id === 'currentMonth' ||
      el.id === 'clientName' ||
      el.closest('#slotsContainer') ||
      el.closest('#bookingSummary') ||
      el.classList.contains('studio-button') || 
      el.closest('.studio-selector') || 
      el.classList.contains('calendar-day')
    )) {
      if (!isEditing) return;
    }

    // Permitir editar textos de servicios incluso si son botones
    const isServiceText = el && (el.classList.contains('service-price') || (el.parentElement && el.parentElement.classList.contains('service-card') && el.tagName === 'H3') || el.closest('.price-list'));
    
    if (el && !el.classList.contains('menu-toggle') && (!el.classList.contains('button') || isServiceText) && d.texts[p] !== undefined && d.texts[p] !== null) {
      let cleanHtml = sanitizeEditableHtml(String(d.texts[p]).replace(/contenteditable="true"/g, '').replace(/contenteditable="false"/g, ''));
      if (el.innerHTML !== cleanHtml) el.innerHTML = cleanHtml; 
      if (!isEditing) el.contentEditable = "false";
    }
  });
  if (d.images) Object.keys(d.images).forEach(p => { 
    const el = document.querySelector(p); 
    if (el) {
      let src = d.images[p];
      if (typeof src === 'object' && src !== null && src.src) src = src.src;
      if (isSafeImageSrc(src)) {
        if (el.tagName === 'IMG') {
          if (el.src !== src) el.src = src;
        } else {
          const url = `url("${src}")`;
          if (el.style.backgroundImage !== url) el.style.backgroundImage = url;
        }
      }
    }
  });
};

const syncBookingsFromCloud = async () => {
  const d = await fetchBookedRows();
  if (!d) return false;
  console.log(`Sincronizando ${d.length} turnos desde la nube...`);
  const pendingCloudBookings = loadPendingCloudBookings();
  const cloudBookings = {};

  d.forEach(b => {
    const normalizedDate = normalizeDateStr(b.date);
    const cloudMeta = decodeBookingCloudMeta(b.service, b.id);
    if (!cloudBookings[normalizedDate]) cloudBookings[normalizedDate] = [];
    cloudBookings[normalizedDate].push({
      time: b.time,
      studio: cloudMeta.studio,
      name: cloudMeta.name,
      service: cloudMeta.service,
      created_at: cloudMeta.created_at
    });
  });

  // La nube es la fuente principal; solo mantenemos pendientes locales que aún no sincronizaron
  const mergedBookings = { ...cloudBookings };
  pendingCloudBookings.forEach(pending => {
    const pendingDate = normalizeDateStr(pending.date);
    if (!mergedBookings[pendingDate]) mergedBookings[pendingDate] = [];
    const alreadyInMerged = mergedBookings[pendingDate].some(item =>
      item.time === pending.time && isSameStudio(item.studio, pending.studio)
    );
    if (!alreadyInMerged) {
      mergedBookings[pendingDate].push({
        time: pending.time,
        studio: pending.studio,
        name: pending.name || "-",
        service: pending.service || null,
        created_at: pending.created_at || null
      });
    }
  });

  localStorage.setItem("bookedSlots", JSON.stringify(mergedBookings));
  if (currentPage === "reservar" && window.__miriRenderCal) window.__miriRenderCal();
  if (adminOverlay && adminOverlay.style.display === "flex") renderAdminBookings();
  return true;
};

const syncConfigFromCloud = async () => {
  const d = await cloudFetch("config");
  if (!(d && d[0])) return false;
  const cloudWa = sanitizeWhatsapp(d[0].wa);
  if (cloudWa) {
    localStorage.setItem("miri_wa_number", cloudWa);
    WHATSAPP_NUMBER = cloudWa;
  }
  if (d[0].mp) {
    localStorage.setItem("miri_mp_link", String(d[0].mp));
    BANK_ALIAS = String(d[0].mp);
  }
  const displayNum = document.getElementById("display-number");
  if (displayNum) displayNum.textContent = `+${WHATSAPP_NUMBER}`;
  return true;
};

// Solo baja las filas que necesita la página (antes bajaba TODAS, ~950 KB con imágenes, y por eso tardaba ~3 seg).
// Solo la fila de horarios/bloqueos (liviana): para que los desbloqueos de Miri se vean sin recargar
const syncScheduleFromCloud = async () => {
  const d = await cloudFetch("page_changes", "select=*&id=eq.schedule");
  if (!(d && d[0])) return false;
  applyScheduleData(d[0].data);
  if (currentPage === "reservar" && window.__miriRenderCal) window.__miriRenderCal();
  return true;
};

const syncPageChangesFromCloud = async (all = false) => {
  const ids = [...new Set([currentPage || "global", "global", "schedule"])];
  const d = await cloudFetch("page_changes", all ? "select=*" : `select=*&id=in.(${ids.join(",")})`);
  if (!d) return false;
  d.forEach(i => {
    if (i.id === "schedule") {
      applyScheduleData(i.data);
      return;
    }
    setPageChanges(i.id, i.data);
  });
  return true;
};

// Devuelve true si la nube respondió con los datos de la página. `timeout` (ms) limita cuánto se espera.
const syncWithCloud = async (manual = false, { timeout = 0, all = false } = {}) => {
  if (!isCloudEnabled()) {
    if (manual) alert("La nube no está configurada.");
    return false;
  }
  const needsBookings = currentPage === "reservar" || (adminOverlay && adminOverlay.style.display === "flex");
  const work = Promise.all([
    syncPageChangesFromCloud(all || manual),
    syncConfigFromCloud(),
    needsBookings ? syncBookingsFromCloud() : Promise.resolve(true)
  ]);
  const results = timeout ? await withTimeout(work, timeout) : await work;
  if (!results) return false;

  applySavedChanges();
  if (currentPage === "reservar" && window.__miriRenderCal) window.__miriRenderCal();
  if (manual) alert("Sincronización completada");
  return results[0];
};

const startCloudSyncPolling = () => {
  if (currentPage !== "reservar" || !isCloudEnabled() || cloudSyncIntervalId) return;
  // Solo turnos (liviano) y solo con la pestaña visible, para reflejar reservas de otros dispositivos
  cloudSyncIntervalId = setInterval(() => {
    if (document.visibilityState !== "visible") return;
    syncBookingsFromCloud();
    syncScheduleFromCloud();
  }, 8000);
};

const parseBookingDate = (d) => { const [dd, mm, yy] = d.split("/").map(Number); return new Date(yy, mm - 1, dd); };

// Vuelve a dibujar la sección visible del panel (se llama también al sincronizar turnos)
const renderAdminBookings = () => adminUI.render();

window.releaseSlot = (d, t, s) => {
  const b = JSON.parse(localStorage.getItem("bookedSlots") || "{}");
  if(b[d]) {
    b[d] = b[d].filter(booking => {
      const bTime = typeof booking === 'string' ? booking : booking.time;
      const bStudio = typeof booking === 'string' ? "Monserrat" : (booking.studio || "Monserrat");
      return !(bTime === t && isSameStudio(bStudio, s));
    }); 
    localStorage.setItem("bookedSlots", JSON.stringify(b));
    removePendingCloudBooking(getBookingCloudId(d, t, s));
    if(isCloudEnabled()) {
      const safeId = getBookingCloudId(d, t, s);
      cloudDelete("bookings", safeId).then(ok => {
        if (ok) adminToast("Turno liberado", "ok");
        else { adminToast("No se pudo liberar en la nube. Probá de nuevo.", "error"); syncBookingsFromCloud(); }
      });
    } else adminToast("Turno liberado", "ok");
    renderAdminBookings();
    if (window.__miriRenderCal) window.__miriRenderCal();
  }
};

document.addEventListener('DOMContentLoaded', async () => { 
  // --- Lógica del Menú Mobile ---
  const menuToggle = document.querySelector('.menu-toggle');
  const nav = document.querySelector('.header'); // Usamos el header para el estado nav-active
  
  if (menuToggle) {
    menuToggle.addEventListener('click', () => {
      const isOpen = document.body.classList.toggle('nav-active');
      menuToggle.setAttribute('aria-expanded', isOpen);
    });
  }

  // Cerrar menú al hacer clic en un link
  document.querySelectorAll('.nav a').forEach(link => {
    link.addEventListener('click', () => {
      document.body.classList.remove('nav-active');
      if (menuToggle) menuToggle.setAttribute('aria-expanded', 'false');
    });
  });

  // --- Aparición escalonada: cada tarjeta de una grilla entra un poquito después de la anterior ---
  document.querySelectorAll('.services-grid, .page-links-grid, .info-grid, .about-features, .hero-highlights, .hero-card-grid, .gallery-grid').forEach(grid => {
    [...grid.children].forEach((child, i) => child.style.setProperty('--i', Math.min(i, 8)));
  });

  // --- Encabezado de vidrio: cambia de aspecto al bajar ---
  const siteHeader = document.querySelector('.header');
  if (siteHeader) {
    const onScrollHeader = () => siteHeader.classList.toggle('is-scrolled', window.scrollY > 24);
    onScrollHeader();
    window.addEventListener('scroll', onScrollHeader, { passive: true });
  }

  // --- Navegación activa + barra inferior estilo app (móvil) ---
  const TAB_ICONS = {
    inicio: '<path d="M3 11.5 12 4l9 7.5"/><path d="M5 10v10h5v-6h4v6h5V10"/>',
    servicios: '<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
    galeria: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="1.6"/><path d="M21 16l-5-5-8 8"/>',
    opiniones: '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9 6.8 19.7l1-5.9L3.5 9.7l5.9-.8z"/>',
    contacto: '<path d="M4 5h16v11H9l-5 4z"/>',
    reservar: '<rect x="3.5" y="5" width="17" height="15" rx="3"/><path d="M8 3v4M16 3v4M3.5 10h17"/>'
  };
  const navLinks = [...document.querySelectorAll('.nav > a')];
  navLinks.forEach(a => {
    const key = a.dataset.nav || (a.getAttribute('href') || '').replace('.html', '');
    const page = key === 'index' ? 'inicio' : key;
    if (page === currentPage || (currentPage === 'inicio' && key === 'index')) a.classList.add('active');
  });
  if (navLinks.length && !document.querySelector('.tabbar')) {
    const tabbar = document.createElement('nav');
    tabbar.className = 'tabbar';
    tabbar.setAttribute('aria-label', 'Navegación principal');
    navLinks.forEach(a => {
      const isCta = a.classList.contains('button');
      const key = isCta ? 'reservar' : (a.dataset.nav || 'inicio');
      const label = a.textContent.trim().split(' ')[0];
      const tab = document.createElement('a');
      tab.href = a.getAttribute('href');
      if (isCta) tab.classList.add('tab-cta');
      if (a.classList.contains('active') || (isCta && currentPage === 'reservar')) tab.classList.add('active');
      tab.innerHTML = `<span class="tab-ico"><svg viewBox="0 0 24 24" aria-hidden="true">${TAB_ICONS[key] || TAB_ICONS.inicio}</svg></span><span class="tab-label">${escapeHtml(label)}</span>`;
      tabbar.appendChild(tab);
    });
    document.body.appendChild(tabbar);
  }

  // --- Botón de Admin en Móvil (Footer) ---
  const footerBottom = document.querySelector('.footer-bottom');
  if (footerBottom) {
    const adminBtn = document.createElement('button');
    adminBtn.innerHTML = '⚙️';
    adminBtn.style = 'position:fixed; bottom:10px; right:10px; width:50px; height:50px; background:transparent; border:0; z-index:9999; cursor:default; opacity:0;';
    adminBtn.onclick = () => {
      let c = parseInt(adminBtn.dataset.clicks || '0') + 1;
      adminBtn.dataset.clicks = c;
      if (c >= 5) {
        openAdminPanel();
        adminBtn.dataset.clicks = '0';
      }
      setTimeout(() => { adminBtn.dataset.clicks = '0'; }, 3000);
    };
    document.body.appendChild(adminBtn);
  }

  // Asegurar que nada sea editable al cargar la página
  document.querySelectorAll('[contenteditable]').forEach(el => el.contentEditable = "false");
  
  // La página sigue oculta hasta tener los datos actuales: se pide a la nube (solo lo necesario) y,
  // si no responde en 2.5 seg, se usa el caché local (y el JSON como último respaldo).
  applySavedChanges();
  const cloudOk = await syncWithCloud(false, { timeout: 2500 });
  if (!cloudOk) {
    await loadInitialData();
    applySavedChanges();
    if (currentPage === "reservar" && window.__miriRenderCal) window.__miriRenderCal();
  }
  revealPage();
  startCloudSyncPolling();
  
  // Refrescar cuando el usuario vuelve a la pestaña (botón atrás o cambiar de app)
   window.addEventListener('pageshow', (event) => {
     if (currentPage === "reservar") {
       if (window.__miriRenderCal) window.__miriRenderCal();
       syncWithCloud();
       startCloudSyncPolling();
     }
   });
});
