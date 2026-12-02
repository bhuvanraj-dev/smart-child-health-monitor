import { applyChartTheme, getChartPalette } from "./theme.js";

const API_BASE_URL = window.location.origin === "http://localhost:8000"
  ? "http://localhost:8001"
  : "";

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
  if (!pill) return;
  pill.className = `ws-pill ws-${stateName}`;
  pill.textContent = label;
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
}

function openAuthModal(mode = "login") {
  monState.authMode = mode;
  const isRegister = mode === "register";
  const isDemo = mode === "demo";
  document.querySelector("#auth-modal-title").textContent = isRegister
    ? "Create parent account"
    : isDemo
      ? "Development Demo Sign In"
      : "Parent account sign in";
  document.querySelector("#auth-name-wrap").hidden = !isRegister;
  document.querySelector("#auth-children-wrap").hidden = !isRegister;
  document.querySelector("#auth-name").required = isRegister;
  document.querySelector("#auth-password").minLength = isDemo ? 1 : 8;
  document.querySelector("#auth-demo-note").hidden = !isDemo;
  document.querySelector("#auth-submit-btn").textContent = isRegister
    ? "Register & sign in"
    : isDemo
      ? "Enter Demo Mode"
      : "Sign in";
  document.querySelector("#auth-mode-login").className =
    mode === "login" ? "button button-primary btn-xs" : "button button-secondary btn-xs";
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
      envelope.type === "simulation.tick"
    ) {
      window.dispatchEvent(new CustomEvent("schm-ws-event", { detail: envelope }));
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

function initRealtimeChart() {
  if (monState.charts.live) return monState.charts.live;
  const palette = getChartPalette();
  monState.charts.live = new Chart(document.querySelector("#rt-live-chart"), {
    type: "line",
    data: {
      labels: [],
      datasets: [
        { label: "Temperature (C)", data: [], borderColor: palette.observed, borderWidth: 2, pointRadius: 3, tension: 0.15 },
        { label: "Expected baseline", data: [], borderColor: palette.expected, borderWidth: 2, borderDash: [6, 4], pointRadius: 0 },
        { label: "Personalized limit", data: [], borderColor: palette.limit, borderWidth: 1.5, borderDash: [3, 4], pointRadius: 0 },
        { label: "38.0 C fixed", data: [], borderColor: palette.fixed, borderWidth: 1.5, borderDash: [5, 5], pointRadius: 0 },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: { legend: { position: "bottom", labels: { color: palette.text } } },
      scales: {
        x: { grid: { color: palette.grid }, ticks: { color: palette.muted, maxTicksLimit: 8 } },
        y: { grid: { color: palette.grid }, ticks: { color: palette.muted, callback: (v) => `${Number(v).toFixed(1)} C` } },
      },
    },
  });
  return monState.charts.live;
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

  const chart = initRealtimeChart();
  const rows = detail?.readings || [];
  chart.data.labels = rows.map((r) => formatDateTime(r.timestamp));
  chart.data.datasets[0].data = rows.map((r) => r.temperature_c);
  chart.data.datasets[1].data = rows.map((r) => r.expected_temp);
  chart.data.datasets[2].data = rows.map((r) => r.personalized_limit);
  chart.data.datasets[3].data = rows.map(() => 38.0);
  applyChartTheme(chart);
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

  const labels = data.trends.map((t) => t.bucket);
  monState.charts.trend = new Chart(document.querySelector("#an-trend-chart"), {
    type: "line",
    data: {
      labels,
      datasets: [
        { label: "Avg temp (C)", data: data.trends.map((t) => t.avg_temp), borderColor: palette.observed, borderWidth: 2, tension: 0.2 },
        { label: "Max temp (C)", data: data.trends.map((t) => t.max_temp), borderColor: palette.fever, borderWidth: 1.5, borderDash: [4, 4] },
        { label: "Min temp (C)", data: data.trends.map((t) => t.min_temp), borderColor: palette.normal, borderWidth: 1.5, borderDash: [4, 4] },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { position: "bottom", labels: { color: palette.text } } },
      scales: {
        x: { grid: { color: palette.grid }, ticks: { color: palette.muted } },
        y: { grid: { color: palette.grid }, ticks: { color: palette.muted } },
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
      plugins: { legend: { position: "bottom", labels: { color: palette.text } } },
    },
  });

  monState.charts.frequency = new Chart(document.querySelector("#an-frequency-chart"), {
    type: "bar",
    data: {
      labels,
      datasets: [
        { label: "Readings", data: data.trends.map((t) => t.reading_count), backgroundColor: palette.observed },
        { label: "Alerts", data: data.trends.map((t) => t.alert_count), backgroundColor: palette.fever },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { position: "bottom", labels: { color: palette.text } } },
      scales: {
        x: { grid: { color: palette.grid }, ticks: { color: palette.muted } },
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
}

async function loadSelectedChildDetail() {
  const childId = monState.selectedChildId;
  if (!childId || !monState.accessToken) {
    monState.liveDetail = null;
    renderRealtimePanel();
    renderProfilesPanel();
    return;
  }
  try {
    monState.liveDetail = await authFetch(`/api/children/${encodeURIComponent(childId)}?days=30`);
    renderRealtimePanel();
    renderProfilesPanel();
  } catch (error) {
    showMonToast(error.message);
  }
}

async function loadAnalyticsData() {
  const childId = document.querySelector("#an-child-select").value || monState.selectedChildId;
  if (!childId || !monState.accessToken) return;
  const period = document.querySelector("#an-period-select").value;
  const start = document.querySelector("#an-start-date").value;
  const end = document.querySelector("#an-end-date").value;
  const params = new URLSearchParams({ child_id: childId, period });
  if (start) params.set("start_date", `${start}T00:00:00Z`);
  if (end) params.set("end_date", `${end}T23:59:59Z`);
  try {
    monState.analytics = await authFetch(`/api/analytics?${params.toString()}`);
    document.querySelector("#an-status").textContent =
      `Loaded ${monState.analytics.total_readings} reading(s) and ${monState.analytics.total_alerts} alert(s).`;
    renderAnalyticsCharts();
  } catch (error) {
    document.querySelector("#an-status").textContent = `Analytics unavailable: ${error.message}`;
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
      const [overview, children, alerts, devices, dq, notifications] = await Promise.all([
        authFetch("/api/overview"),
        authFetch("/api/children"),
        authFetch(`/api/alerts${alertQuery}`),
        authFetch("/api/devices"),
        authFetch("/api/data-quality"),
        authFetch("/api/notifications/history"),
      ]);
      monState.overview = overview;
      monState.children = children;
      monState.alerts = alerts;
      monState.devices = devices;
      monState.dataQuality = dq;
      monState.notifications = notifications;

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

function bindEvents() {
  document.querySelector("#auth-open-btn").addEventListener("click", () => openAuthModal("login"));
  document.querySelector("#auth-callout-btn").addEventListener("click", () => openAuthModal("login"));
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
          body: JSON.stringify({ email, password }),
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
      showMonToast(`Signed in as ${data.user.full_name}.`);
    } catch (error) {
      errEl.textContent = error.message;
      errEl.hidden = false;
    }
  });

  document.querySelector("#overview-refresh-btn").addEventListener("click", () => {
    void refreshPlatformData();
  });

  document.querySelector("#rt-child-select").addEventListener("change", (event) => {
    monState.selectedChildId = event.currentTarget.value;
    void loadSelectedChildDetail();
  });

  document.querySelector("#rt-ingest-btn").addEventListener("click", async () => {
    const childId = document.querySelector("#rt-child-select").value;
    const temp = Number(document.querySelector("#rt-ingest-temp").value);
    const source = document.querySelector("#rt-ingest-source").value;
    const statusEl = document.querySelector("#rt-ingest-status");
    if (!childId) {
      statusEl.textContent = "Create or select a child profile first.";
      return;
    }
    if (!Number.isFinite(temp) || temp < 34 || temp > 42) {
      statusEl.textContent = "Enter a valid temperature between 34.0 and 42.0 C.";
      return;
    }
    try {
      const res = await authFetch("/live/readings", {
        method: "POST",
        body: JSON.stringify({
          child_id: childId,
          temperature_c: temp,
          timestamp: new Date().toISOString(),
          source,
        }),
      });
      statusEl.textContent = `Recorded ${res.reading.temperature_c.toFixed(1)} C (${res.evaluation.personalized_state}).`;
      document.querySelector("#rt-ingest-temp").value = "";
      await refreshPlatformData();
    } catch (error) {
      statusEl.textContent = `Could not record reading: ${error.message}`;
      await refreshPlatformData();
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

  document.querySelector("#an-pdf-btn").addEventListener("click", async () => {
    const childId = document.querySelector("#an-child-select").value || monState.selectedChildId;
    if (!childId || !monState.accessToken) {
      showMonToast("Sign in and select a child first.");
      return;
    }
    const start = document.querySelector("#an-start-date").value;
    const end = document.querySelector("#an-end-date").value;
    const params = new URLSearchParams();
    if (start) params.set("start_date", `${start}T00:00:00Z`);
    if (end) params.set("end_date", `${end}T23:59:59Z`);
    const query = params.toString() ? `?${params.toString()}` : "";
    try {
      const blob = await authFetch(`/api/reports/child/${encodeURIComponent(childId)}/pdf${query}`);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `health-report-${childId}.pdf`;
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      showMonToast(`PDF download failed: ${error.message}`);
    }
  });

  document.querySelector("#ops-alert-status").addEventListener("change", () => {
    void refreshPlatformData();
  });
  document.querySelector("#ops-refresh-btn").addEventListener("click", () => {
    void refreshPlatformData();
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

  for (const tabBtn of document.querySelectorAll(".tab-button")) {
    tabBtn.addEventListener("click", () => {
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

  window.addEventListener("schm-theme-change", () => {
    Object.values(monState.charts).forEach((chart) => {
      if (chart) applyChartTheme(chart);
    });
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
