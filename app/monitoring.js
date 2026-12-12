import { applyChartTheme, getChartPalette } from "./theme.js";

const API_BASE_URL = window.location.origin === "http://localhost:8000"
  ? "http://localhost:8001"
  : "https://smart-child-health-monitor-lh70.onrender.com";

const TOKEN_STORAGE_KEY = "schm_auth_tokens";

const monState = {
  accessToken: "",
  refreshToken: "",
  user: null,
  demoAuthEnabled: false,
  authMode: "login",
  children: [],
  selectedChildId: "",
  overview: null,
  liveDetail: null,
  analytics: null,
  alerts: [],
  devices: [],
  dataQuality: null,
  notifications: [],
  notificationSettings: null,
  sendingDemoNotif: false,
  ws: null,
  wsReconnectAttempts: 0,
  wsReconnectTimer: 0,
  seenEventIds: new Set(),
  charts: {
    live: null,
    trend: null,
    status: null,
    frequency: null,
  },
  liveRange: "6h",
  liveSeriesVisible: [true, true, true, true, true],
  liveChartSignature: "",
  animateLiveDraw: false,
  detailRequestSeq: 0,
  analyticsRangePreset: "all",
  previewBlobUrl: "",
  previewFileName: "",
  liveChartMeta: {
    childLabel: "",
    spanMs: 0,
    rangeLabel: "Last 6 Hours",
    rawCount: 0,
    shownCount: 0,
    feverSpans: [],
  },
};

function readStoredTokens() {
  try {
    const raw = window.localStorage.getItem(TOKEN_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function storeTokens(accessToken, refreshToken, user) {
  monState.accessToken = accessToken || "";
  monState.refreshToken = refreshToken || "";
  monState.user = user || null;
  try {
    if (accessToken) {
      window.localStorage.setItem(
        TOKEN_STORAGE_KEY,
        JSON.stringify({ accessToken, refreshToken, user })
      );
    } else {
      window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors.
  }
}

async function authFetch(path, options = {}, retryOn401 = true) {
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };
  if (monState.accessToken) {
    headers.Authorization = `Bearer ${monState.accessToken}`;
  }
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers,
  });
  if (response.status === 401 && retryOn401 && monState.refreshToken) {
    const refreshed = await refreshSession();
    if (refreshed) {
      return authFetch(path, options, false);
    }
  }
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    const message = typeof detail.detail === "string"
      ? detail.detail
      : `Request failed (${response.status}).`;
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/pdf")) {
    return response.blob();
  }
  return response.json();
}

async function refreshSession() {
  if (!monState.refreshToken) return false;
  try {
    const response = await fetch(`${API_BASE_URL}/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: monState.refreshToken }),
    });
    if (!response.ok) {
      signOutLocal();
      return false;
    }
    const data = await response.json();
    storeTokens(data.access_token, data.refresh_token, data.user);
    return true;
  } catch {
    return false;
  }
}

function formatDateTime(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.valueOf())
    ? String(value)
    : date.toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
}

function showMonToast(message) {
  const toast = document.querySelector("#toast");
  if (!toast) return;
  toast.textContent = message;
  toast.hidden = false;
  window.setTimeout(() => {
    toast.hidden = true;
  }, 5000);
}

function setWsPill(stateName, label) {
  const pill = document.querySelector("#ws-status-pill");
  if (pill) {
    pill.className = `ws-pill ws-${stateName}`;
    pill.textContent = label;
  }
  const settingsWs = document.querySelector("#settings-ws-summary");
  if (settingsWs) {
    settingsWs.textContent = `Real-time stream status: ${label}`;
  }
}

function getInitials(name) {
  const parts = String(name || "")
    .replace(/\(demo\)/gi, " ")
    .replace(/[^A-Za-z0-9\s]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return "GP";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function setDrawerOpen(open) {
  const drawer = document.querySelector("#nav-drawer");
  const backdrop = document.querySelector("#nav-drawer-backdrop");
  const toggle = document.querySelector("#nav-drawer-toggle");
  if (!drawer || !backdrop || !toggle) return;
  const shouldOpen = Boolean(open);
  drawer.classList.toggle("is-open", shouldOpen);
  drawer.setAttribute("aria-hidden", String(!shouldOpen));
  backdrop.hidden = !shouldOpen;
  toggle.setAttribute("aria-expanded", String(shouldOpen));
  toggle.setAttribute("aria-label", shouldOpen ? "Close navigation menu" : "Open navigation menu");
}

function setActiveDrawerItem(navKey) {
  for (const item of document.querySelectorAll(".drawer-nav-item")) {
    item.classList.toggle("is-active", item.dataset.navKey === navKey);
  }
}

function hideExtraDrawerPanels() {
  for (const id of ["panel-settings", "panel-upcoming"]) {
    const panel = document.querySelector(`#${id}`);
    if (panel) panel.hidden = true;
  }
}

function openExtraDrawerPanel(panelId, navKey) {
  for (const panel of document.querySelectorAll(".tab-panel")) {
    panel.hidden = true;
  }
  for (const btn of document.querySelectorAll(".tab-button")) {
    btn.setAttribute("aria-selected", "false");
    btn.tabIndex = -1;
  }
  const target = document.querySelector(`#${panelId}`);
  if (target) {
    target.hidden = false;
    window.requestAnimationFrame(() => target.scrollIntoView({ behavior: "smooth", block: "start" }));
  }
  if (navKey) setActiveDrawerItem(navKey);
  setDrawerOpen(false);
}

function updateAuthUI() {
  const signedIn = Boolean(monState.accessToken && monState.user);
  document.querySelector("#auth-callout").hidden = signedIn;
  document.querySelector("#overview-cards-wrap").hidden = !signedIn;
  document.querySelector("#rt-auth-required").hidden = signedIn;
  document.querySelector("#auth-open-btn").hidden = signedIn;
  document.querySelector("#auth-logout-btn").hidden = !signedIn;

  const userPill = document.querySelector("#auth-user-pill");
  if (signedIn) {
    userPill.hidden = false;
    userPill.textContent = `${monState.user.full_name} (${monState.user.role})`;
  } else {
    userPill.hidden = true;
    userPill.textContent = "";
  }

  const avatarEl = document.querySelector("#drawer-avatar");
  const nameEl = document.querySelector("#drawer-user-name");
  const metaEl = document.querySelector("#drawer-user-meta");
  const drawerAuthBtn = document.querySelector("#drawer-auth-btn");
  const settingsAccount = document.querySelector("#settings-account-summary");
  const settingsAuthBtn = document.querySelector("#settings-auth-btn");

  if (signedIn && monState.user) {
    if (avatarEl) avatarEl.textContent = getInitials(monState.user.full_name);
    if (nameEl) nameEl.textContent = monState.user.full_name;
    if (metaEl) metaEl.textContent = `${monState.user.email} · ${monState.user.role}`;
    if (drawerAuthBtn) drawerAuthBtn.textContent = "Sign out";
    if (settingsAccount) {
      settingsAccount.textContent = `Signed in as ${monState.user.full_name} (${monState.user.email}) · Role: ${monState.user.role}`;
    }
    if (settingsAuthBtn) settingsAuthBtn.textContent = "Sign out";
  } else {
    if (avatarEl) avatarEl.textContent = "GP";
    if (nameEl) nameEl.textContent = "Guest Parent";
    if (metaEl) metaEl.textContent = "Not signed in · Demo & simulation ready";
    if (drawerAuthBtn) drawerAuthBtn.textContent = "Sign in";
    if (settingsAccount) {
      settingsAccount.textContent = "Not signed in. Sign in to sync live child profiles, predictions, and mobile push tokens.";
    }
    if (settingsAuthBtn) settingsAuthBtn.textContent = "Sign in / Switch account";
  }
}

function openAuthModal(mode = null) {
  const effectiveMode = mode || (monState.demoAuthEnabled ? "demo" : "login");
  monState.authMode = effectiveMode;
  const isRegister = effectiveMode === "register";
  const isDemo = effectiveMode === "demo";
  document.querySelector("#auth-modal-title").textContent = isRegister
    ? "Create Parent Account"
    : isDemo
      ? "Demo Sign In (Parent or Clinical)"
      : "Account Sign In";
  document.querySelector("#auth-name-wrap").hidden = !isRegister;
  document.querySelector("#auth-children-wrap").hidden = !isRegister;
  const roleWrap = document.querySelector("#auth-role-wrap");
  if (roleWrap) roleWrap.hidden = !isDemo;
  document.querySelector("#auth-name").required = isRegister;
  const pwInput = document.querySelector("#auth-password");
  pwInput.minLength = isDemo ? 1 : 8;
  pwInput.placeholder = isDemo ? "Enter any password" : "At least 8 characters";
  document.querySelector("#auth-demo-note").hidden = !isDemo;
  document.querySelector("#auth-submit-btn").textContent = isRegister
    ? "Register & sign in"
    : isDemo
      ? "Sign in (Demo)"
      : "Sign in";
  document.querySelector("#auth-mode-login").className =
    effectiveMode === "login" ? "button button-primary btn-xs" : "button button-secondary btn-xs";
  document.querySelector("#auth-mode-register").className =
    isRegister ? "button button-primary btn-xs" : "button button-secondary btn-xs";
  document.querySelector("#auth-mode-demo").className =
    isDemo ? "button button-primary btn-xs" : "button button-secondary btn-xs";
  document.querySelector("#auth-error").hidden = true;
  document.querySelector("#auth-modal").hidden = false;
}

function closeAuthModal() {
  document.querySelector("#auth-modal").hidden = true;
}

function signOutLocal() {
  storeTokens("", "", null);
  monState.children = [];
  monState.selectedChildId = "";
  if (monState.ws) {
    monState.ws.close(1000, "Signed out");
    monState.ws = null;
  }
  window.clearTimeout(monState.wsReconnectTimer);
  setWsPill("offline", "WS: Offline");
  updateAuthUI();
  window.dispatchEvent(new CustomEvent("schm-auth-change", { detail: { signedIn: false } }));
}

function connectWebSocket() {
  if (!monState.accessToken) return;
  if (monState.ws && (monState.ws.readyState === WebSocket.OPEN || monState.ws.readyState === WebSocket.CONNECTING)) {
    return;
  }
  const base = API_BASE_URL || window.location.origin;
  const wsUrl = `${base.replace(/^http/i, "ws")}/ws?token=${encodeURIComponent(monState.accessToken)}`;
  setWsPill("reconnecting", "WS: Connecting…");
  const socket = new WebSocket(wsUrl);
  monState.ws = socket;

  socket.addEventListener("open", () => {
    monState.wsReconnectAttempts = 0;
    setWsPill("connected", "WS: Live");
  });

  socket.addEventListener("message", (event) => {
    let envelope;
    try {
      envelope = JSON.parse(event.data);
    } catch {
      return;
    }
    if (envelope.event_id) {
      if (monState.seenEventIds.has(envelope.event_id)) return;
      monState.seenEventIds.add(envelope.event_id);
      if (monState.seenEventIds.size > 400) {
        const first = monState.seenEventIds.values().next().value;
        monState.seenEventIds.delete(first);
      }
    }

    if (
      envelope.type === "reading.created" ||
      envelope.type === "status.changed" ||
      envelope.type === "alert.created" ||
      envelope.type === "alert.updated" ||
      envelope.type === "device.updated" ||
      envelope.type === "simulation.tick" ||
      envelope.type === "notification_settings.updated"
    ) {
      window.dispatchEvent(new CustomEvent("schm-ws-event", { detail: envelope }));
      if (
        envelope.type === "reading.created" &&
        envelope.child_id === monState.selectedChildId &&
        monState.liveDetail?.readings
      ) {
        const incoming = envelope.payload?.evaluation || envelope.payload?.reading || envelope.payload;
        const incomingTs = incoming?.timestamp ? Date.parse(incoming.timestamp) : NaN;
        if (!Number.isNaN(incomingTs) && incoming?.temperature_c != null) {
          const existingIdx = monState.liveDetail.readings.findIndex(
            (r) => Date.parse(r.timestamp) === incomingTs
          );
          if (existingIdx >= 0) {
            monState.liveDetail.readings[existingIdx] = {
              ...monState.liveDetail.readings[existingIdx],
              ...incoming,
            };
          } else {
            monState.liveDetail.readings.push(incoming);
          }
          renderRealtimeChart(true);
        }
      }
      schedulePlatformRefresh(envelope.type === "simulation.tick" ? 250 : 650);
      if (envelope.type === "alert.created" && envelope.payload?.level) {
        showMonToast(
          `${envelope.payload.level} alert for ${envelope.child_id}: ${Number(envelope.payload.temperature).toFixed(1)} C`
        );
      }
    }
  });

  socket.addEventListener("close", (event) => {
    monState.ws = null;
    if (!monState.accessToken || event.code === 4401) {
      setWsPill("offline", "WS: Offline");
      return;
    }
    monState.wsReconnectAttempts += 1;
    const delay = Math.min(30000, 1000 * Math.pow(2, monState.wsReconnectAttempts - 1));
    setWsPill("reconnecting", "WS: Reconnecting…");
    window.clearTimeout(monState.wsReconnectTimer);
    monState.wsReconnectTimer = window.setTimeout(connectWebSocket, delay);
  });
}

function deviceBadgeClass(statusText) {
  if (statusText === "Connected") return "device-badge device-connected";
  if (statusText === "Stale data") return "device-badge device-stale";
  if (statusText === "Disconnected") return "device-badge device-disconnected";
  return "device-badge device-nodata";
}

function statusBadgeClass(stateText) {
  const normalized = String(stateText || "").toLowerCase();
  if (normalized === "fever") return "status-badge status-fever";
  if (normalized === "watch") return "status-badge status-watch";
  return "status-badge status-normal";
}

function syncChildSelectors() {
  const selectors = [
    document.querySelector("#rt-child-select"),
    document.querySelector("#an-child-select"),
    document.querySelector("#dev-child-select"),
  ];
  if (!monState.selectedChildId && monState.children.length) {
    monState.selectedChildId = monState.children[0].child_id;
  }
  for (const select of selectors) {
    if (!select) continue;
    const current = select.value;
    const isDeviceSelect = select.id === "dev-child-select";
    select.replaceChildren();
    if (isDeviceSelect) {
      select.append(new Option("Unassigned", ""));
    } else if (!monState.children.length) {
      select.append(new Option("No linked children", ""));
    }
    for (const child of monState.children) {
      select.append(
        new Option(`${child.display_name} (${child.child_id})`, child.child_id)
      );
    }
    if (current && [...select.options].some((o) => o.value === current)) {
      select.value = current;
    } else if (!isDeviceSelect && monState.selectedChildId) {
      select.value = monState.selectedChildId;
    }
  }
}

function renderOverview() {
  const ov = monState.overview;
  if (!ov) return;
  document.querySelector("#ov-total-children").textContent = String(ov.total_children);
  document.querySelector("#ov-active-devices").textContent = String(ov.active_monitoring_devices);
  document.querySelector("#ov-online-devices").textContent = String(ov.online_devices);
  document.querySelector("#ov-offline-devices").textContent = String(ov.offline_devices + ov.stale_devices);
  document.querySelector("#ov-active-alerts").textContent = String(ov.active_alerts);
  document.querySelector("#ov-recent-readings").textContent = String(ov.recent_readings_count);
}

const LIVE_RANGE_MS = {
  "6h": 6 * 3600 * 1000,
  "12h": 12 * 3600 * 1000,
  "24h": 24 * 3600 * 1000,
  "7d": 7 * 24 * 3600 * 1000,
  all: null,
};

const LIVE_RANGE_LABELS = {
  "6h": "Last 6 Hours",
  "12h": "Last 12 Hours",
  "24h": "Last 24 Hours",
  "7d": "Last 7 Days",
  all: "All Data",
};

const LIVE_GAP_BREAK_MS = 6 * 3600 * 1000;

function formatXAxisTick(ms, spanMs) {
  const date = new Date(ms);
  if (Number.isNaN(date.valueOf())) return "";
  if (spanMs <= 36 * 3600 * 1000) {
    return date.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  }
  return date.toLocaleDateString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function formatTooltipDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.valueOf())
    ? String(value)
    : date.toLocaleString([], {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
}

/**
 * Downsample time-sorted readings to at most ~maxPoints while strictly
 * preserving actual temperature peaks, troughs, and Watch/Fever readings.
 */
function downsamplePreservingPeaks(sortedRows, maxPoints = 150) {
  const n = sortedRows.length;
  if (n <= maxPoints) return sortedRows;

  // Allocate buckets across actual observations rather than empty calendar gaps
  // so multi-day gaps do not starve dense monitoring sessions of curve detail.
  const bucketCount = Math.max(12, Math.floor(maxPoints / 3));
  const buckets = Array.from({ length: bucketCount }, () => []);

  for (let i = 0; i < n; i += 1) {
    const bIdx = Math.min(bucketCount - 1, Math.floor((i / n) * bucketCount));
    buckets[bIdx].push(i);
  }

  const chosen = new Set([0, n - 1]);
  for (const idxs of buckets) {
    if (!idxs.length) continue;
    let minIdx = idxs[0];
    let maxIdx = idxs[0];
    let abnormalPeakIdx = -1;
    for (const idx of idxs) {
      const row = sortedRows[idx];
      if (row.temp < sortedRows[minIdx].temp) minIdx = idx;
      if (row.temp > sortedRows[maxIdx].temp) maxIdx = idx;
      const isAbnormal =
        row.raw.personalized_state === "Fever" ||
        row.raw.personalized_state === "Watch" ||
        row.raw.fixed_state === "Fever";
      if (
        isAbnormal &&
        (abnormalPeakIdx < 0 || row.temp > sortedRows[abnormalPeakIdx].temp)
      ) {
        abnormalPeakIdx = idx;
      }
    }
    chosen.add(minIdx);
    chosen.add(maxIdx);
    if (abnormalPeakIdx >= 0) chosen.add(abnormalPeakIdx);
  }

  return Array.from(chosen)
    .sort((a, b) => a - b)
    .map((idx) => sortedRows[idx]);
}

function prepareLiveChartSeries(rawReadings, rangeKey, visibleFlags) {
  const parsed = [];
  for (const r of rawReadings || []) {
    if (r?.temperature_c == null) continue;
    const ms = Date.parse(r.timestamp);
    const temp = Number(r.temperature_c);
    if (Number.isNaN(ms) || !Number.isFinite(temp)) continue;
    parsed.push({ ms, temp, raw: r });
  }
  parsed.sort((a, b) => a.ms - b.ms);

  // Deduplicate identical millisecond timestamps by retaining the latest record.
  const deduped = [];
  for (const item of parsed) {
    if (deduped.length && deduped[deduped.length - 1].ms === item.ms) {
      deduped[deduped.length - 1] = item;
    } else {
      deduped.push(item);
    }
  }

  if (!deduped.length) {
    return {
      actual: [],
      expected: [],
      lowerLimit: [],
      limit: [],
      fixed: [],
      watchAlerts: [],
      feverAlerts: [],
      feverSpans: [],
      xMin: undefined,
      xMax: undefined,
      yMin: 35.5,
      yMax: 40.5,
      spanMs: 0,
      rawInWindow: 0,
      shownCount: 0,
      startIso: null,
      endIso: null,
    };
  }

  const latestMs = deduped[deduped.length - 1].ms;
  const durationMs = LIVE_RANGE_MS[rangeKey] ?? null;
  const filtered =
    durationMs == null
      ? deduped
      : deduped.filter((item) => item.ms >= latestMs - durationMs);

  const sampled = downsamplePreservingPeaks(filtered, 150);
  const actual = [];
  const expected = [];
  const lowerLimit = [];
  const limit = [];
  const watchAlerts = [];
  const feverAlerts = [];
  const feverSpans = [];
  let activeSpanStart = null;
  let prevState = "Normal";

  for (let i = 0; i < sampled.length; i += 1) {
    // Only split gaps on All Data view; 6h, 12h, 24h, and 7d remain gap-free continuous curves.
    if (rangeKey === "all" && i > 0 && sampled[i].ms - sampled[i - 1].ms > LIVE_GAP_BREAK_MS) {
      const gapMs = sampled[i - 1].ms + (sampled[i].ms - sampled[i - 1].ms) / 2;
      actual.push({ x: gapMs, y: null });
      expected.push({ x: gapMs, y: null });
      lowerLimit.push({ x: gapMs, y: null });
      limit.push({ x: gapMs, y: null });
    }
    const item = sampled[i];
    const r = item.raw;
    const exp = r.expected_temp != null ? Number(r.expected_temp) : null;
    const lim = r.personalized_limit != null ? Number(r.personalized_limit) : null;
    const lo = exp != null && lim != null ? Number((2 * exp - lim).toFixed(3)) : null;
    actual.push({ x: item.ms, y: item.temp, meta: r });
    expected.push({ x: item.ms, y: exp, meta: r });
    lowerLimit.push({ x: item.ms, y: lo, meta: r });
    limit.push({ x: item.ms, y: lim, meta: r });

    const pState = String(r.personalized_state || "Normal");
    const isFeverPoint = pState === "Fever" || item.temp >= 38.0;
    if (isFeverPoint && activeSpanStart == null) {
      activeSpanStart = item.ms;
    } else if (!isFeverPoint && activeSpanStart != null) {
      feverSpans.push({ start: activeSpanStart, end: sampled[i - 1].ms });
      activeSpanStart = null;
    }
    if (pState !== prevState) {
      if (pState === "Watch") watchAlerts.push({ x: item.ms, y: item.temp, meta: r });
      if (pState === "Fever") feverAlerts.push({ x: item.ms, y: item.temp, meta: r });
    }
    prevState = pState;
  }
  if (activeSpanStart != null && sampled.length) {
    feverSpans.push({ start: activeSpanStart, end: sampled[sampled.length - 1].ms });
  }

  const xMin = sampled[0].ms;
  const xMax = sampled[sampled.length - 1].ms === xMin ? xMin + 60_000 : sampled[sampled.length - 1].ms;
  const fixed = [
    { x: xMin, y: 38.0 },
    { x: xMax, y: 38.0 },
  ];

  const yVals = [];
  for (let i = 0; i < sampled.length; i += 1) {
    const r = sampled[i].raw;
    if (visibleFlags[0]) yVals.push(sampled[i].temp);
    if (visibleFlags[1] && r.expected_temp != null) yVals.push(Number(r.expected_temp));
    if (visibleFlags[2] && r.personalized_limit != null) {
      const up = Number(r.personalized_limit);
      yVals.push(up);
      if (r.expected_temp != null) yVals.push(2 * Number(r.expected_temp) - up);
    }
  }
  if (visibleFlags[4]) yVals.push(38.0);
  if (!yVals.length) yVals.push(36.0, 38.5);

  const rawMin = Math.min(...yVals);
  const rawMax = Math.max(...yVals);
  let yMin = Math.floor((rawMin - 0.35) * 2) / 2;
  let yMax = Math.ceil((rawMax + 0.35) * 2) / 2;
  if (yMax - yMin < 2.0) {
    const mid = (yMax + yMin) / 2;
    yMin = Math.floor((mid - 1.0) * 2) / 2;
    yMax = Math.ceil((mid + 1.0) * 2) / 2;
  }

  return {
    actual,
    expected,
    lowerLimit,
    limit,
    fixed,
    watchAlerts,
    feverAlerts,
    feverSpans,
    xMin,
    xMax,
    yMin,
    yMax,
    spanMs: Math.max(1, xMax - xMin),
    rawInWindow: filtered.length,
    shownCount: sampled.length,
    startIso: sampled[0].raw.timestamp,
    endIso: sampled[sampled.length - 1].raw.timestamp,
  };
}

const liveClinicalShadePlugin = {
  id: "liveClinicalShade",
  beforeDatasetsDraw(chart) {
    const spans = monState.liveChartMeta?.feverSpans || [];
    const { ctx, chartArea, scales } = chart;
    if (!spans.length || !chartArea || !scales?.x) return;
    ctx.save();
    ctx.fillStyle = "rgba(192, 57, 43, 0.10)";
    for (const span of spans) {
      const left = Math.max(chartArea.left, scales.x.getPixelForValue(span.start));
      const right = Math.min(chartArea.right, scales.x.getPixelForValue(span.end));
      if (right < chartArea.left || left > chartArea.right) continue;
      ctx.fillRect(left, chartArea.top, Math.max(6, right - left), chartArea.bottom - chartArea.top);
    }
    ctx.restore();
  },
  afterDatasetsDraw(chart) {
    if (!chart.isDatasetVisible(4)) return;
    const yScale = chart.scales?.y;
    const area = chart.chartArea;
    if (!yScale || !area) return;
    const yPx = yScale.getPixelForValue(38.0);
    if (yPx < area.top + 8 || yPx > area.bottom - 8) return;

    const palette = getChartPalette();
    const ctx = chart.ctx;
    const label = "Fixed 38 °C rule";
    ctx.save();
    ctx.font = "600 11px system-ui, -apple-system, sans-serif";
    const textWidth = ctx.measureText(label).width;
    const padX = 6;
    const boxW = textWidth + padX * 2;
    const boxH = 18;
    const boxX = Math.max(area.left + 6, area.right - boxW - 8);
    const boxY = Math.max(area.top + 2, yPx - boxH - 4);
    ctx.fillStyle = palette.surface;
    ctx.globalAlpha = 0.88;
    ctx.fillRect(boxX, boxY, boxW, boxH);
    ctx.globalAlpha = 1;
    ctx.fillStyle = palette.fixed;
    ctx.textBaseline = "middle";
    ctx.fillText(label, boxX + padX, boxY + boxH / 2);
    ctx.restore();
  },
};

function initRealtimeChart() {
  if (monState.charts.live) return monState.charts.live;
  const palette = getChartPalette();
  monState.charts.live = new Chart(document.querySelector("#rt-live-chart"), {
    type: "line",
    plugins: [liveClinicalShadePlugin],
    data: {
      datasets: [
        {
          label: "Observed temperature",
          data: [],
          borderColor: palette.observed,
          backgroundColor: "transparent",
          borderWidth: 2.2,
          pointRadius: (ctx) => {
            const src = ctx.raw?.meta?.source;
            return src && src !== "simulation" ? 4.5 : 0;
          },
          pointBackgroundColor: (ctx) => {
            const src = ctx.raw?.meta?.source;
            return src && src !== "simulation" ? palette.watch : palette.observed;
          },
          pointBorderColor: palette.surface,
          pointBorderWidth: 1.5,
          pointHoverRadius: 5,
          pointHoverBorderWidth: 2,
          pointHoverBackgroundColor: palette.surface,
          pointHoverBorderColor: palette.observed,
          pointHitRadius: 12,
          tension: 0.16,
          spanGaps: true,
        },
        {
          label: "Expected baseline",
          data: [],
          borderColor: palette.expected,
          backgroundColor: "transparent",
          borderWidth: 1.4,
          borderDash: [6, 4],
          pointRadius: 0,
          pointHoverRadius: 0,
          pointHitRadius: 8,
          tension: 0.16,
          spanGaps: true,
        },
        {
          label: "Personalized lower limit",
          data: [],
          borderColor: palette.limit,
          backgroundColor: "transparent",
          borderWidth: 1,
          borderDash: [3, 3],
          pointRadius: 0,
          pointHoverRadius: 0,
          pointHitRadius: 0,
          tension: 0.16,
          spanGaps: true,
        },
        {
          label: "Personalized limit band",
          data: [],
          borderColor: palette.limit,
          backgroundColor: "rgba(92,200,193,0.18)",
          fill: "-1",
          borderWidth: 1,
          borderDash: [3, 3],
          pointRadius: 0,
          pointHoverRadius: 0,
          pointHitRadius: 8,
          tension: 0.16,
          spanGaps: true,
        },
        {
          label: "Fixed 38 °C rule",
          data: [],
          borderColor: palette.fixed,
          backgroundColor: "transparent",
          borderWidth: 1.5,
          borderDash: [6, 4],
          pointRadius: 0,
          pointHoverRadius: 0,
          pointHitRadius: 0,
          tension: 0,
        },
        {
          label: "Personalized Watch alert",
          data: [],
          showLine: false,
          pointRadius: 6,
          pointStyle: "rectRot",
          backgroundColor: palette.watch,
          borderColor: palette.watch,
        },
        {
          label: "Fever alert",
          data: [],
          showLine: false,
          pointRadius: 6.5,
          pointStyle: "circle",
          backgroundColor: palette.fever,
          borderColor: palette.fever,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 480, easing: "easeOutQuart" },
      parsing: false,
      interaction: { mode: "index", axis: "x", intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          displayColors: true,
          padding: 10,
          callbacks: {
            title(items) {
              const metaItem = items.find((it) => it.raw?.meta)?.raw?.meta;
              const childLabel = monState.liveChartMeta.childLabel || "Child";
              const when = metaItem?.timestamp
                ? formatTooltipDate(metaItem.timestamp)
                : items[0]?.parsed?.x != null
                  ? formatTooltipDate(items[0].parsed.x)
                  : "";
              return `${childLabel} — ${when}`;
            },
            label(item) {
              if (item.datasetIndex === 2 || item.datasetIndex === 4 || item.parsed?.y == null) return null;
              return `${item.dataset.label}: ${Number(item.parsed.y).toFixed(2)} °C`;
            },
            afterBody(items) {
              const metaItem = items.find((it) => it.raw?.meta)?.raw?.meta;
              if (!metaItem) return [];
              const lines = [];
              if (!monState.liveSeriesVisible[0] && metaItem.temperature_c != null) {
                lines.push(`Observed temperature: ${Number(metaItem.temperature_c).toFixed(2)} °C`);
              }
              lines.push("Fixed 38 °C rule: 38.0 °C");
              const pState = metaItem.personalized_state || "Normal";
              const fState = metaItem.fixed_state ? ` · Fixed: ${metaItem.fixed_state}` : "";
              const srcLabel = metaItem.source === "simulation" ? "Simulated" : `Sensor / Live (${metaItem.source || "live"})`;
              lines.push(`Detector status: ${pState}${fState}`);
              lines.push(`Data source: ${srcLabel}`);
              return lines;
            },
          },
        },
      },
      scales: {
        x: {
          type: "linear",
          title: { display: true, text: "Simulated time", color: palette.muted },
          grid: { color: palette.grid },
          border: { color: palette.grid },
          ticks: {
            color: palette.muted,
            maxRotation: 20,
            minRotation: 0,
            autoSkip: true,
            maxTicksLimit: window.innerWidth <= 650 ? 4 : 6,
            callback: (val) => formatXAxisTick(Number(val), monState.liveChartMeta.spanMs),
          },
        },
        y: {
          title: { display: true, text: "Temperature (°C)", color: palette.muted },
          grid: { color: palette.grid },
          border: { display: false },
          ticks: {
            color: palette.muted,
            stepSize: 0.5,
            callback: (v) => `${Number(v).toFixed(1)} °C`,
          },
        },
      },
    },
  });
  return monState.charts.live;
}

function renderRealtimeChart(force = false) {
  const detail = monState.liveDetail;
  const childId = document.querySelector("#rt-child-select")?.value || monState.selectedChildId;
  const summary = monState.children.find((c) => c.child_id === childId);
  const rows = detail?.readings || [];
  const lastRow = rows.length ? rows[rows.length - 1] : null;
  const visSig = monState.liveSeriesVisible.map((v) => (v ? "1" : "0")).join("");
  const sig = `${childId}|${monState.liveRange}|${visSig}|${rows.length}|${lastRow?.timestamp || ""}|${lastRow?.temperature_c ?? ""}`;

  if (!force && sig === monState.liveChartSignature) {
    return;
  }
  monState.liveChartSignature = sig;

  const chart = initRealtimeChart();
  const palette = getChartPalette();
  const series = prepareLiveChartSeries(rows, monState.liveRange, monState.liveSeriesVisible);
  const childLabel = summary ? `${summary.display_name} (${summary.child_id})` : childId || "Child";
  const rangeLabel = LIVE_RANGE_LABELS[monState.liveRange] || "Last 6 Hours";

  monState.liveChartMeta = {
    childLabel,
    spanMs: series.spanMs,
    rangeLabel,
    rawCount: series.rawInWindow,
    shownCount: series.shownCount,
    feverSpans: series.feverSpans,
  };

  chart.data.datasets[0].borderColor = palette.observed;
  chart.data.datasets[0].pointHoverBackgroundColor = palette.surface;
  chart.data.datasets[0].pointHoverBorderColor = palette.observed;
  chart.data.datasets[0].spanGaps = monState.liveRange !== "all";
  chart.data.datasets[1].borderColor = palette.expected;
  chart.data.datasets[1].spanGaps = monState.liveRange !== "all";
  chart.data.datasets[2].borderColor = palette.limit;
  chart.data.datasets[2].spanGaps = monState.liveRange !== "all";
  chart.data.datasets[3].borderColor = palette.limit;
  chart.data.datasets[3].spanGaps = monState.liveRange !== "all";
  chart.data.datasets[4].borderColor = palette.fixed;

  chart.data.datasets[0].data = series.actual;
  chart.data.datasets[1].data = series.expected;
  chart.data.datasets[2].data = series.lowerLimit;
  chart.data.datasets[3].data = series.limit;
  chart.data.datasets[4].data = series.fixed;
  chart.data.datasets[5].data = series.watchAlerts;
  chart.data.datasets[6].data = series.feverAlerts;

  chart.setDatasetVisibility(0, Boolean(monState.liveSeriesVisible[0]));
  chart.setDatasetVisibility(1, Boolean(monState.liveSeriesVisible[1]));
  chart.setDatasetVisibility(2, Boolean(monState.liveSeriesVisible[2]));
  chart.setDatasetVisibility(3, Boolean(monState.liveSeriesVisible[2]));
  chart.setDatasetVisibility(4, Boolean(monState.liveSeriesVisible[4]));

  chart.options.scales.x.min = series.xMin;
  chart.options.scales.x.max = series.xMax;
  chart.options.scales.x.grid.color = palette.grid;
  chart.options.scales.x.border.color = palette.grid;
  chart.options.scales.x.ticks.color = palette.muted;
  chart.options.scales.x.ticks.maxTicksLimit = window.innerWidth <= 650 ? 4 : 6;

  chart.options.scales.y.min = series.yMin;
  chart.options.scales.y.max = series.yMax;
  chart.options.scales.y.grid.color = palette.grid;
  chart.options.scales.y.ticks.color = palette.muted;

  const headingEl = document.querySelector("#rt-chart-heading");
  if (headingEl) {
    headingEl.textContent = summary ? `Live Temperature Trend — ${summary.display_name}` : "Live Temperature Trend";
  }
  const metaEl = document.querySelector("#rt-chart-meta");
  if (metaEl) {
    metaEl.textContent = series.shownCount
      ? `${rangeLabel} · ${series.rawInWindow} simulated readings loaded (${formatTooltipDate(series.startIso)} – ${formatTooltipDate(series.endIso)})`
      : `${rangeLabel} · No readings recorded for this child yet.`;
  }

  const shouldAnimate = Boolean(monState.animateLiveDraw);
  monState.animateLiveDraw = false;
  chart.update(shouldAnimate ? undefined : "none");
}

function renderRealtimePanel() {
  const childId = document.querySelector("#rt-child-select").value || monState.selectedChildId;
  const detail = monState.liveDetail;
  const summary = monState.children.find((c) => c.child_id === childId);
  if (!summary) {
    document.querySelector("#rt-temp-value").textContent = "—";
    document.querySelector("#rt-temp-freshness").textContent = "No child selected.";
    document.querySelector("#rt-stale-warning").hidden = true;
    return;
  }

  const lastValid = summary.last_valid_reading;
  const isStale = summary.is_stale;
  document.querySelector("#rt-data-source").textContent = `Source: ${summary.data_source}`;
  const devBadge = document.querySelector("#rt-device-badge");
  devBadge.className = deviceBadgeClass(summary.device_status);
  devBadge.textContent = summary.device_status;

  document.querySelector("#rt-stale-warning").hidden = !(lastValid && isStale);

  const statusBadge = document.querySelector("#rt-status-badge");
  statusBadge.replaceChildren();
  const badgeSpan = document.createElement("span");
  badgeSpan.className = statusBadgeClass(summary.health_status);
  badgeSpan.textContent = summary.health_status;
  statusBadge.append(badgeSpan);

  if (lastValid) {
    document.querySelector("#rt-temp-value").textContent = Number(lastValid.temperature_c).toFixed(1);
    document.querySelector("#rt-temp-freshness").textContent = isStale
      ? "Last valid reading (stale — not live)"
      : "Current live reading";
    document.querySelector("#rt-last-ts").textContent = formatDateTime(lastValid.timestamp);
    document.querySelector("#rt-expected").textContent =
      lastValid.expected_temp != null ? `${Number(lastValid.expected_temp).toFixed(2)} C` : "Learning";
  } else {
    document.querySelector("#rt-temp-value").textContent = "—";
    document.querySelector("#rt-temp-freshness").textContent = "No readings received yet.";
    document.querySelector("#rt-last-ts").textContent = "—";
    document.querySelector("#rt-expected").textContent = "—";
  }

  document.querySelector("#rt-fixed-state").textContent = summary.fixed_status;
  document.querySelector("#rt-trend").textContent = summary.trend;
  document.querySelector("#rt-device-id").textContent = summary.device ? summary.device.device_id : "None linked";
  document.querySelector("#rt-device-status").textContent = summary.device_status;
  document.querySelector("#rt-baseline-status").textContent =
    summary.baseline_status === "ready"
      ? "Ready"
      : `Learning (${summary.baseline_progress.readings}/${summary.baseline_progress.required_readings})`;
  document.querySelector("#rt-active-alerts").textContent = String(summary.active_alerts_count);

  renderRealtimeChart();
}

function renderProfilesPanel() {
  const grid = document.querySelector("#profiles-grid");
  grid.replaceChildren();
  for (const child of monState.children) {
    const card = document.createElement("article");
    card.className = `card child-profile-card${child.child_id === monState.selectedChildId ? " selected" : ""}`;
    card.tabIndex = 0;

    const head = document.createElement("div");
    head.className = "child-card-head";
    const titleWrap = document.createElement("div");
    titleWrap.className = "child-card-title";
    const avatar = document.createElement("span");
    avatar.className = "child-avatar";
    avatar.style.background = child.avatar_color || "#0E6B7A";
    avatar.textContent = (child.display_name || child.child_id).slice(0, 2).toUpperCase();
    const titleText = document.createElement("div");
    const strong = document.createElement("strong");
    strong.textContent = child.display_name;
    const sub = document.createElement("div");
    sub.className = "field-help";
    sub.textContent = child.child_id;
    titleText.append(strong, sub);
    titleWrap.append(avatar, titleText);

    const badge = document.createElement("span");
    badge.className = statusBadgeClass(child.health_status);
    badge.textContent = child.health_status;
    head.append(titleWrap, badge);

    const meta = document.createElement("p");
    meta.className = "state-message";
    const tempText = child.last_valid_reading
      ? `${Number(child.last_valid_reading.temperature_c).toFixed(1)} C`
      : "No reading";
    meta.textContent = `Temp: ${tempText} • Device: ${child.device_status} • Alerts: ${child.active_alerts_count}`;

    card.append(head, meta);
    const selectFn = () => {
      monState.selectedChildId = child.child_id;
      void loadSelectedChildDetail();
      renderProfilesPanel();
    };
    card.addEventListener("click", selectFn);
    card.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        selectFn();
      }
    });
    grid.append(card);
  }

  const detail = monState.liveDetail;
  const detailCard = document.querySelector("#profile-detail-card");
  if (!detail) {
    detailCard.hidden = true;
    return;
  }
  detailCard.hidden = false;
  document.querySelector("#pf-detail-title").textContent = `${detail.display_name} (${detail.child_id})`;
  document.querySelector("#pf-detail-meta").textContent =
    `Age: ${detail.age_months != null ? `${detail.age_months} months` : "Not set"} • Readings: ${detail.readings_count} • Monitoring: ${detail.device_status}`;
  const detStatus = document.querySelector("#pf-detail-status");
  detStatus.className = statusBadgeClass(detail.health_status);
  detStatus.textContent = detail.health_status;

  document.querySelector("#pf-baseline-status").textContent = detail.baseline_status;
  document.querySelector("#pf-baseline-a").textContent =
    detail.baseline_model ? `${Number(detail.baseline_model.a).toFixed(2)} C` : "Learning";
  document.querySelector("#pf-baseline-sd").textContent =
    detail.baseline_model ? `${Number(detail.baseline_model.residual_sd).toFixed(2)} C` : "—";

  const dev = detail.devices?.[0];
  document.querySelector("#pf-device-id").textContent = dev ? dev.device_id : "None";
  document.querySelector("#pf-device-conn").textContent = dev ? dev.status : "No data received";
  document.querySelector("#pf-device-seen").textContent = dev ? formatDateTime(dev.last_seen_at) : "—";

  const guardians = (detail.guardians || []).map((g) => `${g.full_name} (${g.email})`).join(", ");
  document.querySelector("#pf-guardians-list").textContent = guardians
    ? `Linked guardians: ${guardians}`
    : "No guardians listed.";

  const readingsBody = document.querySelector("#pf-readings-body");
  readingsBody.replaceChildren();
  for (const r of [...(detail.readings || [])].reverse().slice(0, 15)) {
    const tr = document.createElement("tr");
    for (const text of [
      formatDateTime(r.timestamp),
      `${Number(r.temperature_c).toFixed(2)} C`,
      r.personalized_state,
      r.source,
    ]) {
      const td = document.createElement("td");
      td.textContent = text;
      tr.append(td);
    }
    readingsBody.append(tr);
  }

  const alertsBody = document.querySelector("#pf-alerts-body");
  alertsBody.replaceChildren();
  for (const a of (detail.alerts || []).slice(0, 10)) {
    const tr = document.createElement("tr");
    for (const text of [
      formatDateTime(a.timestamp),
      a.level,
      `${Number(a.temperature).toFixed(1)} C`,
      a.status || "active",
    ]) {
      const td = document.createElement("td");
      td.textContent = text;
      tr.append(td);
    }
    alertsBody.append(tr);
  }
}

function renderAnalyticsCharts() {
  const data = monState.analytics;
  if (!data) return;
  const palette = getChartPalette();

  for (const key of ["trend", "status", "frequency"]) {
    if (monState.charts[key]) {
      monState.charts[key].destroy();
      monState.charts[key] = null;
    }
  }

  const emptyEl = document.querySelector("#an-empty-state");
  const hasData = (data.trends && data.trends.length > 0 && data.total_readings > 0);
  if (emptyEl) emptyEl.hidden = hasData;

  const labels = (data.trends || []).map((t) => {
    if (data.period === "hourly" && typeof t.bucket === "string" && t.bucket.includes(" ")) {
      const iso = t.bucket.replace(" ", "T") + ":00Z";
      const d = new Date(iso);
      return Number.isNaN(d.valueOf())
        ? t.bucket
        : d.toLocaleString([], { month: "short", day: "numeric", hour: "numeric" });
    }
    return t.bucket;
  });

  const isGapFreeRange = (
    data.range_preset === "24h"
    || data.range_preset === "7d"
    || data.period === "hourly"
  );
  const anShadePlugin = {
    id: "anFeverShade",
    beforeDatasetsDraw(instance) {
      const rows = data.trends || [];
      const { ctx, chartArea, scales } = instance;
      if (!rows.length || !chartArea || !scales?.x) return;
      ctx.save();
      ctx.fillStyle = "rgba(192, 57, 43, 0.10)";
      const stepW = rows.length > 1 ? (chartArea.right - chartArea.left) / (rows.length - 1) : 24;
      for (let i = 0; i < rows.length; i += 1) {
        if ((rows[i].max_temp != null && Number(rows[i].max_temp) >= 38.0) || Number(rows[i].alert_count) > 0) {
          const cx = scales.x.getPixelForValue(i);
          const left = Math.max(chartArea.left, cx - stepW / 2);
          const right = Math.min(chartArea.right, cx + stepW / 2);
          ctx.fillRect(left, chartArea.top, Math.max(4, right - left), chartArea.bottom - chartArea.top);
        }
      }
      ctx.restore();
    },
  };

  monState.charts.trend = new Chart(document.querySelector("#an-trend-chart"), {
    type: "line",
    plugins: [anShadePlugin],
    data: {
      labels,
      datasets: [
        {
          label: "Observed avg temp (°C)",
          data: (data.trends || []).map((t) => t.avg_temp),
          borderColor: palette.observed,
          backgroundColor: "transparent",
          borderWidth: 2.2,
          pointRadius: (ctx) => {
            const idx = ctx.dataIndex;
            const row = data.trends?.[idx];
            if (row && Number(row.alert_count) > 0) return 5;
            return data.trends.length <= 14 ? 2.5 : 0;
          },
          pointBackgroundColor: (ctx) => {
            const row = data.trends?.[ctx.dataIndex];
            return row && Number(row.alert_count) > 0 ? palette.fever : palette.observed;
          },
          pointHoverRadius: 5,
          tension: 0.18,
          spanGaps: isGapFreeRange,
        },
        {
          label: "Min temp (°C)",
          data: (data.trends || []).map((t) => t.min_temp),
          borderColor: palette.limit,
          backgroundColor: "transparent",
          borderWidth: 1,
          borderDash: [3, 3],
          pointRadius: 0,
          pointHoverRadius: 4,
          tension: 0.15,
          spanGaps: isGapFreeRange,
        },
        {
          label: "Min–Max envelope (°C)",
          data: (data.trends || []).map((t) => t.max_temp),
          borderColor: palette.limit,
          backgroundColor: "rgba(92, 200, 193, 0.18)",
          fill: "-1",
          borderWidth: 1.2,
          borderDash: [3, 3],
          pointRadius: 0,
          pointHoverRadius: 4,
          tension: 0.15,
          spanGaps: isGapFreeRange,
        },
        {
          label: "Fixed 38 °C rule",
          data: labels.map(() => 38.0),
          borderColor: palette.fixed,
          borderWidth: 1.5,
          borderDash: [6, 4],
          pointRadius: 0,
          pointHoverRadius: 0,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 420, easing: "easeOutQuart" },
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { position: "bottom", labels: { color: palette.text, boxWidth: 14, filter: (item) => item.text !== "Min temp (°C)" } },
        tooltip: {
          callbacks: {
            afterBody(items) {
              const idx = items[0]?.dataIndex;
              const row = idx != null ? data.trends?.[idx] : null;
              if (!row) return [];
              if (row.reading_count === 0) return ["No readings recorded in this interval"];
              return [`Readings: ${row.reading_count} · Alerts: ${row.alert_count}`];
            },
          },
        },
      },
      scales: {
        x: {
          title: { display: true, text: "Time interval", color: palette.muted },
          grid: { color: palette.grid },
          ticks: { color: palette.muted, maxRotation: 20, autoSkip: true, maxTicksLimit: 8 },
        },
        y: {
          title: { display: true, text: "Temperature (°C)", color: palette.muted },
          grid: { color: palette.grid },
          ticks: { color: palette.muted, stepSize: 0.5, callback: (v) => `${Number(v).toFixed(1)} °C` },
        },
      },
    },
  });

  const dist = data.status_distribution || {};
  const distLabels = Object.keys(dist);
  monState.charts.status = new Chart(document.querySelector("#an-status-chart"), {
    type: "doughnut",
    data: {
      labels: distLabels.length ? distLabels : ["No data"],
      datasets: [
        {
          data: distLabels.length ? distLabels.map((k) => dist[k]) : [1],
          backgroundColor: distLabels.length
            ? distLabels.map((k) =>
                k === "Fever" ? palette.fever : k === "Watch" ? palette.watch : k === "Normal" ? palette.normal : palette.expected
              )
            : [palette.grid],
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: { legend: { position: "bottom", labels: { color: palette.text } } },
    },
  });

  monState.charts.frequency = new Chart(document.querySelector("#an-frequency-chart"), {
    type: "bar",
    data: {
      labels,
      datasets: [
        { label: "Readings", data: (data.trends || []).map((t) => t.reading_count), backgroundColor: palette.observed },
        { label: "Alerts", data: (data.trends || []).map((t) => t.alert_count), backgroundColor: palette.fever },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: { legend: { position: "bottom", labels: { color: palette.text } } },
      scales: {
        x: { grid: { display: false }, ticks: { color: palette.muted, maxRotation: 0, autoSkip: true, maxTicksLimit: 8 } },
        y: { beginAtZero: true, grid: { color: palette.grid }, ticks: { color: palette.muted } },
      },
    },
  });
}

function renderOperationsPanel() {
  const alertsBody = document.querySelector("#ops-alerts-body");
  alertsBody.replaceChildren();
  for (const alert of monState.alerts) {
    const tr = document.createElement("tr");
    const cells = [
      alert.child_name ? `${alert.child_name} (${alert.child_id})` : alert.child_id,
      alert.level,
      `${Number(alert.temperature).toFixed(1)} C`,
      formatDateTime(alert.timestamp),
    ];
    for (const val of cells) {
      const td = document.createElement("td");
      td.textContent = val;
      tr.append(td);
    }

    const statusTd = document.createElement("td");
    const pill = document.createElement("span");
    pill.className = `alert-status-pill alert-status-${alert.status || "active"}`;
    pill.textContent = alert.status || "active";
    statusTd.append(pill);
    tr.append(statusTd);

    const ackTd = document.createElement("td");
    ackTd.textContent = formatDateTime(alert.acknowledged_at);
    const resTd = document.createElement("td");
    resTd.textContent = formatDateTime(alert.resolved_at);
    tr.append(ackTd, resTd);

    const actionsTd = document.createElement("td");
    const wrap = document.createElement("div");
    wrap.className = "table-actions";
    if (alert.status === "active") {
      const ackBtn = document.createElement("button");
      ackBtn.type = "button";
      ackBtn.className = "button button-secondary btn-xs";
      ackBtn.textContent = "Acknowledge";
      ackBtn.addEventListener("click", async () => {
        await authFetch(`/api/alerts/${alert.id}/acknowledge`, { method: "POST" });
        await refreshPlatformData();
      });
      wrap.append(ackBtn);
    }
    if (alert.status !== "resolved") {
      const resBtn = document.createElement("button");
      resBtn.type = "button";
      resBtn.className = "button button-primary btn-xs";
      resBtn.textContent = "Resolve";
      resBtn.addEventListener("click", async () => {
        await authFetch(`/api/alerts/${alert.id}/resolve`, { method: "POST" });
        await refreshPlatformData();
      });
      wrap.append(resBtn);
    }
    actionsTd.append(wrap);
    tr.append(actionsTd);
    alertsBody.append(tr);
  }

  const devicesBody = document.querySelector("#ops-devices-body");
  devicesBody.replaceChildren();
  for (const dev of monState.devices) {
    const tr = document.createElement("tr");
    const idTd = document.createElement("td");
    idTd.textContent = `${dev.label} (${dev.device_id})`;
    const childTd = document.createElement("td");
    childTd.textContent = dev.child_id || "Unassigned";
    const statusTd = document.createElement("td");
    const badge = document.createElement("span");
    badge.className = deviceBadgeClass(dev.status);
    badge.textContent = dev.status;
    statusTd.append(badge);
    const seenTd = document.createElement("td");
    seenTd.textContent = formatDateTime(dev.last_seen_at);
    const validTd = document.createElement("td");
    validTd.textContent = dev.last_valid_reading
      ? `${Number(dev.last_valid_reading.temperature_c).toFixed(1)} C @ ${formatDateTime(dev.last_valid_reading.timestamp)}`
      : "None";
    const qualTd = document.createElement("td");
    qualTd.textContent = dev.sensor_error || (dev.is_stale ? "Stale data" : "Healthy");
    tr.append(idTd, childTd, statusTd, seenTd, validTd, qualTd);
    devicesBody.append(tr);
  }

  const dq = monState.dataQuality;
  if (dq) {
    document.querySelector("#dq-missing").textContent = String(dq.summary.missing_readings);
    document.querySelector("#dq-invalid").textContent = String(dq.summary.invalid_readings);
    document.querySelector("#dq-duplicate").textContent = String(dq.summary.duplicate_readings);
    document.querySelector("#dq-stale").textContent = String(dq.summary.stale_readings);
    document.querySelector("#dq-errors").textContent = String(dq.summary.sensor_errors);

    const dqBody = document.querySelector("#ops-dq-body");
    dqBody.replaceChildren();
    for (const ev of dq.events) {
      const tr = document.createElement("tr");
      for (const val of [
        formatDateTime(ev.created_at),
        ev.child_id || "—",
        ev.device_id || "—",
        ev.source || "—",
        ev.event_type,
        ev.temperature_c != null ? `${Number(ev.temperature_c).toFixed(1)} C` : "—",
        ev.detail,
      ]) {
        const td = document.createElement("td");
        td.textContent = val;
        tr.append(td);
      }
      dqBody.append(tr);
    }
  }

  const notifBody = document.querySelector("#ops-notif-body");
  if (notifBody) {
    notifBody.replaceChildren();
    for (const item of monState.notifications || []) {
      const tr = document.createElement("tr");
      for (const val of [
        formatDateTime(item.created_at),
        item.child_id || "—",
        item.alert_id != null ? `#${item.alert_id}` : "—",
        item.platform || "—",
        item.status,
        item.provider_message_id || item.detail || "—",
      ]) {
        const td = document.createElement("td");
        td.textContent = val;
        tr.append(td);
      }
      notifBody.append(tr);
    }
  }

  const ns = monState.notificationSettings;
  const ctrlStatus = document.querySelector("#ops-notif-control-status");
  const autoPill = document.querySelector("#ops-auto-notif-pill");
  const cooldownInput = document.querySelector("#ops-cooldown-input");
  if (ns && ctrlStatus && autoPill) {
    const simState = ns.simulation_running ? "Running" : "Paused";
    const autoState = ns.auto_notifications_enabled ? "Enabled" : "Paused";
    const fcmState = ns.push_enabled ? "Firebase Enabled" : "Firebase Disabled";
    ctrlStatus.textContent = `Simulation: ${simState} · Automatic Push: ${autoState} · Cooldown: ${ns.cooldown_minutes} min · Backend FCM: ${fcmState}`;
    autoPill.textContent = `Auto push: ${autoState}`;
    if (cooldownInput && document.activeElement !== cooldownInput) {
      cooldownInput.value = String(ns.cooldown_minutes);
    }
    const settingsPush = document.querySelector("#settings-push-summary");
    if (settingsPush) {
      settingsPush.textContent = `Automatic push: ${autoState} · Cooldown: ${ns.cooldown_minutes} min · Backend FCM: ${fcmState}`;
    }
  }
}

async function loadSelectedChildDetail() {
  const childId = monState.selectedChildId;
  monState.detailRequestSeq += 1;
  const reqSeq = monState.detailRequestSeq;
  if (!childId || !monState.accessToken) {
    monState.liveDetail = null;
    renderRealtimePanel();
    renderProfilesPanel();
    return;
  }
  const days = monState.liveRange === "all" ? 365 : 30;
  try {
    const detail = await authFetch(`/api/children/${encodeURIComponent(childId)}?days=${days}`);
    if (reqSeq !== monState.detailRequestSeq || childId !== monState.selectedChildId) {
      return;
    }
    monState.liveDetail = detail;
    renderRealtimePanel();
    renderProfilesPanel();
  } catch (error) {
    if (reqSeq === monState.detailRequestSeq) {
      showMonToast(error.message);
    }
  }
}

async function loadAnalyticsData() {
  const childId = document.querySelector("#an-child-select").value || monState.selectedChildId;
  const statusEl = document.querySelector("#an-status");
  if (!childId || !monState.accessToken) {
    if (statusEl) statusEl.textContent = "Sign in and select a child to view analytics.";
    return;
  }
  const period = document.querySelector("#an-period-select").value;
  const start = document.querySelector("#an-start-date").value;
  const end = document.querySelector("#an-end-date").value;
  if (start && end && start > end) {
    if (statusEl) statusEl.textContent = "Invalid date range: Start date must be on or before End date.";
    return;
  }
  const params = new URLSearchParams({ child_id: childId, period });
  if (monState.analyticsRangePreset && !start && !end) {
    params.set("range_preset", monState.analyticsRangePreset);
  }
  if (start) params.set("start_date", `${start}T00:00:00Z`);
  if (end) params.set("end_date", `${end}T23:59:59Z`);
  if (statusEl) statusEl.textContent = "Loading analytics…";
  try {
    monState.analytics = await authFetch(`/api/analytics?${params.toString()}`);
    const a = monState.analytics;
    const gapNote = a.missing_buckets > 0 ? ` · ${a.missing_buckets} empty interval(s) shown honestly` : "";
    const dupNote = a.duplicates_removed > 0 ? ` · ${a.duplicates_removed} duplicate timestamp(s) merged` : "";
    const srcNote = a.data_sources?.length ? ` · Sources: ${a.data_sources.join(", ")}` : "";
    if (statusEl) {
      statusEl.textContent = a.total_readings > 0
        ? `Loaded ${a.total_readings} reading(s) and ${a.total_alerts} alert(s)${gapNote}${dupNote}${srcNote}.`
        : "No valid readings recorded in the selected date range.";
    }
    renderAnalyticsCharts();
  } catch (error) {
    if (statusEl) statusEl.textContent = `Analytics unavailable: ${error.message}`;
  }
}

let refreshTimerId = null;
let refreshInFlight = null;
let refreshPending = false;
let lastRefreshFinishedAt = 0;

function schedulePlatformRefresh(delayMs = 350) {
  if (!monState.accessToken) return;
  if (refreshTimerId !== null) clearTimeout(refreshTimerId);
  const sinceLast = Date.now() - lastRefreshFinishedAt;
  const effectiveDelay = Math.max(delayMs, Math.max(0, 700 - sinceLast));
  refreshTimerId = setTimeout(() => {
    refreshTimerId = null;
    void refreshPlatformData();
  }, effectiveDelay);
}

async function refreshPlatformData() {
  if (!monState.accessToken) return;
  if (refreshInFlight) {
    refreshPending = true;
    return refreshInFlight;
  }
  refreshInFlight = (async () => {
    try {
      const statusFilter = document.querySelector("#ops-alert-status")?.value || "";
      const alertQuery = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : "";
      const [overview, children, alerts, devices, dq, notifications, notifSettings] = await Promise.all([
        authFetch("/api/overview"),
        authFetch("/api/children"),
        authFetch(`/api/alerts${alertQuery}`),
        authFetch("/api/devices"),
        authFetch("/api/data-quality"),
        authFetch("/api/notifications/history"),
        authFetch("/api/notifications/settings").catch(() => null),
      ]);
      monState.overview = overview;
      monState.children = children;
      monState.alerts = alerts;
      monState.devices = devices;
      monState.dataQuality = dq;
      monState.notifications = notifications;
      monState.notificationSettings = notifSettings;

      syncChildSelectors();
      renderOverview();
      renderOperationsPanel();
      await loadSelectedChildDetail();
      window.dispatchEvent(
        new CustomEvent("schm-platform-refresh", {
          detail: { children, overview, selectedChildId: monState.selectedChildId },
        })
      );
      if (!document.querySelector("#panel-analytics").hidden) {
        await loadAnalyticsData();
      }
    } catch (error) {
      if (error.status === 401) {
        signOutLocal();
      }
    } finally {
      lastRefreshFinishedAt = Date.now();
      refreshInFlight = null;
      if (refreshPending) {
        refreshPending = false;
        schedulePlatformRefresh(500);
      }
    }
  })();
  return refreshInFlight;
}

function closeReportPreviewModal() {
  const modal = document.querySelector("#report-preview-modal");
  const frame = document.querySelector("#report-preview-frame");
  if (modal) modal.hidden = true;
  if (frame) frame.src = "about:blank";
  if (monState.previewBlobUrl) {
    URL.revokeObjectURL(monState.previewBlobUrl);
    monState.previewBlobUrl = "";
  }
  monState.previewFileName = "";
}

function triggerReportDownload(blobUrl, filename) {
  if (!blobUrl) return;
  const link = document.createElement("a");
  link.href = blobUrl;
  link.download = filename || "health-report.pdf";
  link.style.display = "none";
  document.body.append(link);
  link.click();
  link.remove();
}

function selectChildAndAnimateGraph(childId, { scrollToChart = false } = {}) {
  if (!childId) return;
  monState.selectedChildId = childId;
  const rtSelect = document.querySelector("#rt-child-select");
  if (rtSelect) rtSelect.value = childId;
  for (const tile of document.querySelectorAll(".sim-child-tile")) {
    tile.classList.toggle("is-selected", tile.dataset.childId === childId);
  }
  monState.liveDetail = null;
  monState.liveChartSignature = "";
  monState.animateLiveDraw = true;
  renderRealtimePanel();
  const chartCard = document.querySelector("#rt-chart-card");
  if (chartCard) {
    chartCard.classList.remove("is-switching");
    void chartCard.offsetWidth;
    chartCard.classList.add("is-switching");
    if (scrollToChart) {
      chartCard.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }
  void loadSelectedChildDetail();
}

function bindEvents() {
  document.querySelector("#auth-open-btn").addEventListener("click", () => openAuthModal());
  document.querySelector("#auth-callout-btn").addEventListener("click", () => openAuthModal());
  document.querySelector("#auth-close-btn").addEventListener("click", closeAuthModal);
  document.querySelector("#auth-mode-login").addEventListener("click", () => openAuthModal("login"));
  document.querySelector("#auth-mode-register").addEventListener("click", () => openAuthModal("register"));
  document.querySelector("#auth-mode-demo").addEventListener("click", () => openAuthModal("demo"));
  document.querySelector("#auth-logout-btn").addEventListener("click", async () => {
    try {
      await authFetch("/auth/logout", { method: "POST" });
    } catch {
      // Ignore logout network error.
    }
    signOutLocal();
  });

  document.querySelector("#auth-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const errEl = document.querySelector("#auth-error");
    errEl.hidden = true;
    const email = document.querySelector("#auth-email").value.trim();
    const password = document.querySelector("#auth-password").value;
    const role = document.querySelector("#auth-role")?.value || "parent";
    try {
      let data;
      if (monState.authMode === "register") {
        const fullName = document.querySelector("#auth-name").value.trim();
        const rawChildren = document.querySelector("#auth-children").value;
        const childIds = rawChildren
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean);
        data = await authFetch("/auth/register", {
          method: "POST",
          body: JSON.stringify({ email, full_name: fullName, password, child_ids: childIds }),
        }, false);
      } else if (monState.authMode === "demo") {
        data = await authFetch("/auth/demo-login", {
          method: "POST",
          body: JSON.stringify({ email, password, role }),
        }, false);
      } else {
        data = await authFetch("/auth/login", {
          method: "POST",
          body: JSON.stringify({ email, password }),
        }, false);
      }
      storeTokens(data.access_token, data.refresh_token, data.user);
      closeAuthModal();
      updateAuthUI();
      connectWebSocket();
      window.dispatchEvent(new CustomEvent("schm-auth-change", { detail: { signedIn: true } }));
      await refreshPlatformData();
      showMonToast(`Signed in as ${data.user.full_name} (${data.user.role}).`);
    } catch (error) {
      errEl.textContent = error.message;
      errEl.hidden = false;
    }
  });

  document.querySelector("#overview-refresh-btn").addEventListener("click", () => {
    void refreshPlatformData();
  });

  document.querySelector("#rt-child-select").addEventListener("change", (event) => {
    selectChildAndAnimateGraph(event.currentTarget.value, { scrollToChart: false });
  });

  window.addEventListener("schm-select-child", (event) => {
    const { childId, scrollToChart } = event.detail || {};
    if (childId) {
      selectChildAndAnimateGraph(childId, { scrollToChart: Boolean(scrollToChart) });
    }
  });

  document.querySelector("#profile-create-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const msgEl = document.querySelector("#pf-form-msg");
    if (!monState.accessToken) {
      msgEl.textContent = "Please sign in first.";
      return;
    }
    const childId = document.querySelector("#pf-new-id").value.trim();
    const displayName = document.querySelector("#pf-new-name").value.trim();
    const ageVal = document.querySelector("#pf-new-age").value.trim();
    try {
      const created = await authFetch("/api/children", {
        method: "POST",
        body: JSON.stringify({
          child_id: childId,
          display_name: displayName,
          age_months: ageVal ? Number(ageVal) : null,
        }),
      });
      monState.selectedChildId = created.child_id;
      msgEl.textContent = `Child profile ${created.display_name} linked.`;
      event.currentTarget.reset();
      await refreshPlatformData();
    } catch (error) {
      msgEl.textContent = error.message;
    }
  });

  document.querySelector("#pf-invite-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const email = document.querySelector("#pf-invite-email").value.trim();
    if (!monState.selectedChildId) return;
    try {
      await authFetch(`/api/children/${encodeURIComponent(monState.selectedChildId)}/parents`, {
        method: "POST",
        body: JSON.stringify({ email }),
      });
      document.querySelector("#pf-invite-email").value = "";
      showMonToast(`Linked ${email} to ${monState.selectedChildId}.`);
      await loadSelectedChildDetail();
    } catch (error) {
      showMonToast(error.message);
    }
  });

  document.querySelector("#an-load-btn").addEventListener("click", () => {
    void loadAnalyticsData();
  });
  document.querySelector("#an-child-select")?.addEventListener("change", () => {
    void loadAnalyticsData();
  });
  document.querySelector("#an-period-select")?.addEventListener("change", () => {
    void loadAnalyticsData();
  });

  for (const presetBtn of document.querySelectorAll(".an-preset-btn")) {
    presetBtn.addEventListener("click", () => {
      const preset = presetBtn.dataset.anPreset || "all";
      for (const b of document.querySelectorAll(".an-preset-btn")) {
        b.classList.toggle("is-active", b === presetBtn);
      }
      document.querySelector("#an-start-date").value = "";
      document.querySelector("#an-end-date").value = "";
      const periodSelect = document.querySelector("#an-period-select");
      if (preset === "24h") {
        monState.analyticsRangePreset = "24h";
        if (periodSelect) periodSelect.value = "hourly";
      } else if (preset === "weekly") {
        monState.analyticsRangePreset = "7d";
        if (periodSelect) periodSelect.value = "daily";
      } else if (preset === "monthly") {
        monState.analyticsRangePreset = "all";
        if (periodSelect) periodSelect.value = "monthly";
      } else {
        monState.analyticsRangePreset = "all";
        if (periodSelect) periodSelect.value = "daily";
      }
      void loadAnalyticsData();
    });
  }

  document.querySelector("#an-pdf-btn").addEventListener("click", async (event) => {
    const btn = event.currentTarget;
    const statusEl = document.querySelector("#an-status");
    const childId = document.querySelector("#an-child-select").value || monState.selectedChildId;
    if (!childId || !monState.accessToken) {
      showMonToast("Sign in and select a child first.");
      if (statusEl) statusEl.textContent = "Sign in and select a child first to preview PDF report.";
      return;
    }
    const start = document.querySelector("#an-start-date").value;
    const end = document.querySelector("#an-end-date").value;
    if (start && end && start > end) {
      showMonToast("Start date must be on or before End date.");
      if (statusEl) statusEl.textContent = "Invalid date range: Start date must be on or before End date.";
      return;
    }
    const params = new URLSearchParams();
    if (start) params.set("start_date", `${start}T00:00:00Z`);
    if (end) params.set("end_date", `${end}T23:59:59Z`);
    const query = params.toString() ? `?${params.toString()}` : "";
    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Preparing preview…";
    if (statusEl) statusEl.textContent = `Generating PDF preview for ${childId}…`;
    const modal = document.querySelector("#report-preview-modal");
    const titleEl = document.querySelector("#report-preview-title");
    const metaEl = document.querySelector("#report-preview-meta");
    const frame = document.querySelector("#report-preview-frame");
    const dlBtn = document.querySelector("#report-preview-download-btn");
    const printBtn = document.querySelector("#report-preview-print-btn");
    if (monState.previewBlobUrl) {
      URL.revokeObjectURL(monState.previewBlobUrl);
      monState.previewBlobUrl = "";
    }
    if (dlBtn) dlBtn.disabled = true;
    if (printBtn) printBtn.disabled = true;
    if (titleEl) titleEl.textContent = `Health Report Preview — ${childId}`;
    if (metaEl) metaEl.textContent = "Generating PDF preview from verified backend records…";
    if (modal) modal.hidden = false;
    try {
      const blob = await authFetch(`/api/reports/child/${encodeURIComponent(childId)}/pdf${query}`);
      if (!blob || blob.size === 0) {
        throw new Error("Generated PDF file is empty.");
      }
      const filename = `health-report-${childId}.pdf`;
      const url = URL.createObjectURL(blob);
      monState.previewBlobUrl = url;
      monState.previewFileName = filename;
      if (frame) frame.src = `${url}#toolbar=1&navpanes=0`;
      if (dlBtn) dlBtn.disabled = false;
      if (printBtn) printBtn.disabled = false;
      const rangeSummary = start || end ? `${start || "Start"} to ${end || "Latest"}` : "All available records";
      if (metaEl) metaEl.textContent = `${filename} · ${(blob.size / 1024).toFixed(1)} KB · Range: ${rangeSummary}`;
      if (statusEl) statusEl.textContent = `Opened PDF preview for ${filename} (${(blob.size / 1024).toFixed(1)} KB).`;
    } catch (error) {
      closeReportPreviewModal();
      if (statusEl) statusEl.textContent = `PDF preview failed: ${error.message}`;
      showMonToast(`PDF preview failed: ${error.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = origText;
    }
  });

  document.querySelector("#report-preview-download-btn")?.addEventListener("click", () => {
    if (!monState.previewBlobUrl) return;
    triggerReportDownload(monState.previewBlobUrl, monState.previewFileName);
    showMonToast(`Downloaded ${monState.previewFileName}`);
  });
  document.querySelector("#report-preview-print-btn")?.addEventListener("click", () => {
    const frame = document.querySelector("#report-preview-frame");
    frame?.contentWindow?.print();
  });
  document.querySelector("#report-preview-close-btn")?.addEventListener("click", closeReportPreviewModal);
  document.querySelector("#report-preview-dismiss-btn")?.addEventListener("click", closeReportPreviewModal);

  document.querySelector("#ops-alert-status").addEventListener("change", () => {
    void refreshPlatformData();
  });
  document.querySelector("#ops-refresh-btn").addEventListener("click", () => {
    void refreshPlatformData();
  });

  const updateNotifControls = async (payload, label) => {
    const statusEl = document.querySelector("#ops-demo-notif-status");
    if (!monState.accessToken) {
      statusEl.textContent = "Sign in first to update notification settings.";
      return;
    }
    try {
      const updated = await authFetch("/api/notifications/settings", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      monState.notificationSettings = updated;
      renderOperationsPanel();
      statusEl.textContent = label;
    } catch (error) {
      statusEl.textContent = `Could not update settings: ${error.message}`;
    }
  };

  document.querySelector("#ops-sim-start-btn")?.addEventListener("click", async () => {
    if (!monState.accessToken) return;
    await authFetch("/api/simulation/start", { method: "POST" });
    await refreshPlatformData();
  });
  document.querySelector("#ops-sim-pause-btn")?.addEventListener("click", async () => {
    if (!monState.accessToken) return;
    await authFetch("/api/simulation/pause", { method: "POST" });
    await refreshPlatformData();
  });
  document.querySelector("#ops-auto-notif-enable-btn")?.addEventListener("click", () => {
    void updateNotifControls(
      { auto_notifications_enabled: true },
      "Automatic fever notifications enabled."
    );
  });
  document.querySelector("#ops-auto-notif-disable-btn")?.addEventListener("click", () => {
    void updateNotifControls(
      { auto_notifications_enabled: false },
      "Automatic push notifications paused (simulation and DB alerts remain active)."
    );
  });
  document.querySelector("#ops-cooldown-save-btn")?.addEventListener("click", () => {
    const raw = Number(document.querySelector("#ops-cooldown-input").value);
    if (!Number.isFinite(raw) || raw < 0 || raw > 1440) {
      document.querySelector("#ops-demo-notif-status").textContent = "Enter cooldown between 0 and 1440 minutes.";
      return;
    }
    void updateNotifControls(
      { cooldown_minutes: Math.round(raw) },
      `Saved alert push cooldown: ${Math.round(raw)} min.`
    );
  });
  document.querySelector("#ops-demo-notif-btn")?.addEventListener("click", async (event) => {
    const btn = event.currentTarget;
    const statusEl = document.querySelector("#ops-demo-notif-status");
    if (monState.sendingDemoNotif) return;
    if (!monState.accessToken) {
      statusEl.textContent = "Sign in first to send a demo notification.";
      return;
    }
    monState.sendingDemoNotif = true;
    btn.disabled = true;
    const origText = btn.textContent;
    btn.textContent = "Sending demo notification…";
    statusEl.textContent = "Dispatching Firebase Cloud Messaging demo notification…";
    try {
      const res = await authFetch("/api/notifications/demo", {
        method: "POST",
        body: JSON.stringify({
          title: "Smart Child Health Monitor",
          body: "Demo notification received successfully. Your mobile alert connection is active.",
          child_id: monState.selectedChildId || null,
        }),
      });
      if (res.sent) {
        statusEl.textContent = `Confirmed by backend: ${res.reason}`;
      } else {
        statusEl.textContent = `Not delivered: ${res.reason}`;
      }
      await refreshPlatformData();
    } catch (error) {
      statusEl.textContent = `Demo notification failed: ${error.message}`;
    } finally {
      monState.sendingDemoNotif = false;
      btn.disabled = false;
      btn.textContent = origText;
    }
  });

  document.querySelector("#ops-device-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const msgEl = document.querySelector("#ops-device-msg");
    if (!monState.accessToken) {
      msgEl.textContent = "Please sign in first.";
      return;
    }
    const deviceId = document.querySelector("#dev-id-input").value.trim();
    const childId = document.querySelector("#dev-child-select").value || null;
    const label = document.querySelector("#dev-label-input").value.trim();
    try {
      await authFetch("/api/devices", {
        method: "POST",
        body: JSON.stringify({ device_id: deviceId, child_id: childId, label }),
      });
      msgEl.textContent = `Device ${deviceId} saved.`;
      event.currentTarget.reset();
      await refreshPlatformData();
    } catch (error) {
      msgEl.textContent = error.message;
    }
  });

  const tabToDefaultNavKey = {
    "tab-parent": "parent",
    "tab-clinician": "clinician",
    "tab-live": "compare",
    "tab-evaluation": "compare",
    "tab-realtime": "monitoring",
    "tab-predictions": "predictions",
    "tab-assistant": "assistant",
    "tab-profiles": "profiles",
    "tab-analytics": "history",
    "tab-operations": "alerts",
    "tab-about": "about",
  };

  for (const tabBtn of document.querySelectorAll(".tab-button")) {
    tabBtn.addEventListener("click", () => {
      hideExtraDrawerPanels();
      if (!monState.drawerNavLock && tabToDefaultNavKey[tabBtn.id]) {
        setActiveDrawerItem(tabToDefaultNavKey[tabBtn.id]);
      }
      if (tabBtn.id === "tab-analytics") {
        void loadAnalyticsData();
      }
      if (tabBtn.id === "tab-realtime" || tabBtn.id === "tab-profiles" || tabBtn.id === "tab-operations") {
        void refreshPlatformData();
      }
      window.requestAnimationFrame(() => {
        Object.values(monState.charts).forEach((chart) => {
          if (chart) chart.resize();
        });
      });
    });
  }

  document.querySelector("#nav-drawer-toggle")?.addEventListener("click", () => {
    const drawer = document.querySelector("#nav-drawer");
    setDrawerOpen(!drawer?.classList.contains("is-open"));
  });

  document.querySelector("#nav-drawer-close")?.addEventListener("click", () => {
    setDrawerOpen(false);
  });

  document.querySelector("#nav-drawer-backdrop")?.addEventListener("click", () => {
    setDrawerOpen(false);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      const drawer = document.querySelector("#nav-drawer");
      if (drawer?.classList.contains("is-open")) {
        setDrawerOpen(false);
        document.querySelector("#nav-drawer-toggle")?.focus();
      }
    }
  });

  for (const item of document.querySelectorAll(".drawer-nav-item")) {
    item.addEventListener("click", () => {
      const { navKey, tabTarget, panelTarget, scrollTarget } = item.dataset;
      if (panelTarget) {
        openExtraDrawerPanel(panelTarget, navKey);
        return;
      }
      if (tabTarget) {
        hideExtraDrawerPanels();
        monState.drawerNavLock = true;
        try {
          document.querySelector(`#${tabTarget}`)?.click();
        } finally {
          monState.drawerNavLock = false;
        }
        if (navKey) setActiveDrawerItem(navKey);
        setDrawerOpen(false);
        if (scrollTarget) {
          window.requestAnimationFrame(() => {
            document.querySelector(`#${scrollTarget}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
          });
        }
      }
    });
  }

  document.querySelector("#drawer-profile-settings-btn")?.addEventListener("click", () => {
    openExtraDrawerPanel("panel-settings", "settings");
  });

  const handleDrawerOrSettingsAuth = () => {
    setDrawerOpen(false);
    if (monState.accessToken && monState.user) {
      document.querySelector("#auth-logout-btn")?.click();
    } else {
      openAuthModal();
    }
  };
  document.querySelector("#drawer-auth-btn")?.addEventListener("click", handleDrawerOrSettingsAuth);
  document.querySelector("#settings-auth-btn")?.addEventListener("click", handleDrawerOrSettingsAuth);

  const mainThemeSelect = document.querySelector("#theme-select");
  const settingsThemeSelect = document.querySelector("#settings-theme-select");
  if (mainThemeSelect && settingsThemeSelect) {
    settingsThemeSelect.value = mainThemeSelect.value;
    settingsThemeSelect.addEventListener("change", () => {
      mainThemeSelect.value = settingsThemeSelect.value;
      mainThemeSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });
    mainThemeSelect.addEventListener("change", () => {
      settingsThemeSelect.value = mainThemeSelect.value;
    });
  }

  const mainPresToggle = document.querySelector("#presentation-mode");
  const settingsPresToggle = document.querySelector("#settings-presentation-toggle");
  if (mainPresToggle && settingsPresToggle) {
    settingsPresToggle.checked = mainPresToggle.checked;
    settingsPresToggle.addEventListener("change", () => {
      mainPresToggle.checked = settingsPresToggle.checked;
      mainPresToggle.dispatchEvent(new Event("change", { bubbles: true }));
    });
    mainPresToggle.addEventListener("change", () => {
      settingsPresToggle.checked = mainPresToggle.checked;
    });
  }

  document.querySelector("#settings-open-notif-btn")?.addEventListener("click", () => {
    hideExtraDrawerPanels();
    monState.drawerNavLock = true;
    try {
      document.querySelector("#tab-operations")?.click();
    } finally {
      monState.drawerNavLock = false;
    }
    setActiveDrawerItem("notifications");
    window.requestAnimationFrame(() => {
      document.querySelector("#ops-notification-controls")?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });

  for (const rangeBtn of document.querySelectorAll(".rt-range-btn")) {
    rangeBtn.addEventListener("click", () => {
      const prevRange = monState.liveRange;
      const nextRange = rangeBtn.dataset.range || "6h";
      monState.liveRange = nextRange;
      for (const btn of document.querySelectorAll(".rt-range-btn")) {
        const active = btn === rangeBtn;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-pressed", String(active));
      }
      if ((nextRange === "all" || prevRange === "all") && nextRange !== prevRange) {
        monState.liveChartSignature = "";
        void loadSelectedChildDetail();
      } else {
        renderRealtimeChart(true);
      }
    });
  }

  window.addEventListener("schm-sim-updated", (event) => {
    if (event.detail?.resetCache) {
      monState.liveChartSignature = "";
    }
    void refreshPlatformData();
  });

  for (const toggleInput of document.querySelectorAll("#rt-series-controls input[type='checkbox']")) {
    toggleInput.addEventListener("change", () => {
      const idx = Number(toggleInput.dataset.seriesIdx);
      if (Number.isInteger(idx) && idx >= 0 && idx < 5) {
        monState.liveSeriesVisible[idx] = Boolean(toggleInput.checked);
        renderRealtimeChart(true);
      }
    });
  }

  window.addEventListener("resize", () => {
    if (monState.charts.live) {
      monState.charts.live.options.scales.x.ticks.maxTicksLimit = window.innerWidth <= 650 ? 5 : 7;
      monState.charts.live.update("none");
    }
  });

  window.addEventListener("schm-theme-change", () => {
    if (mainThemeSelect && settingsThemeSelect) {
      settingsThemeSelect.value = mainThemeSelect.value;
    }
    if (monState.charts.live) {
      renderRealtimeChart(true);
    }
    for (const key of ["trend", "status", "frequency"]) {
      if (monState.charts[key]) applyChartTheme(monState.charts[key]);
    }
    if (monState.analytics) renderAnalyticsCharts();
  });
}

async function bootstrap() {
  bindEvents();
  try {
    const health = await fetch(`${API_BASE_URL}/health`).then((r) => r.json());
    monState.demoAuthEnabled = Boolean(health.demo_auth_enabled);
    document.querySelector("#auth-mode-demo").hidden = !monState.demoAuthEnabled;
  } catch {
    // Ignore health probe errors on offline boot.
  }
  const saved = readStoredTokens();
  if (saved?.accessToken) {
    monState.accessToken = saved.accessToken;
    monState.refreshToken = saved.refreshToken || "";
    monState.user = saved.user || null;
    updateAuthUI();
    try {
      const me = await authFetch("/auth/me");
      monState.user = me.user;
      updateAuthUI();
      connectWebSocket();
      window.dispatchEvent(new CustomEvent("schm-auth-change", { detail: { signedIn: true } }));
      await refreshPlatformData();
    } catch {
      signOutLocal();
    }
  } else {
    updateAuthUI();
  }
}

void bootstrap();
