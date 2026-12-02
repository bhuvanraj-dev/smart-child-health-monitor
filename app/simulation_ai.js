import { applyChartTheme, getChartPalette } from "./theme.js";

const API_BASE_URL = window.location.origin === "http://localhost:8000"
  ? "http://localhost:8001"
  : "";

const TOKEN_STORAGE_KEY = "schm_auth_tokens";

const simAiState = {
  children: [],
  selectedChildId: "",
  predictions: null,
  validation: null,
  trajectoryChart: null,
  recognition: null,
  recognizing: false,
  chatHistory: [],
};

function getAccessToken() {
  try {
    const raw = window.localStorage.getItem(TOKEN_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed?.accessToken || "";
  } catch {
    return "";
  }
}

async function apiRequest(path, options = {}) {
  const token = getAccessToken();
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const response = await fetch(`${API_BASE_URL}${path}`, { ...options, headers });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(typeof body.detail === "string" ? body.detail : `Request failed (${response.status})`);
  }
  return response.json();
}

function activateTab(tabId) {
  const target = document.querySelector(`#${tabId}`);
  if (target) {
    target.click();
    target.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
}

function renderSimulationStatus(status) {
  if (!status) return;
  const globalBadge = document.querySelector("#sim-global-badge");
  const stateWord = status.running ? (status.paused ? "Paused" : "Running") : "Stopped";
  if (globalBadge) {
    globalBadge.textContent = `Simulated (${stateWord} · ${status.speed}x · tick ${status.ticks_processed})`;
  }
  const statusEl = document.querySelector("#sim-status-text");
  if (statusEl) {
    statusEl.textContent =
      `SIMULATED REAL-TIME (${status.mode}) · State: ${stateWord} · Speed: ${status.speed}x `
      + `(every ${status.tick_interval_seconds}s) · Slot: ${status.current_sim_slot || "—"} · `
      + `Ticks: ${status.ticks_processed} · Alerts: ${status.alerts_generated}`;
  }
  const speedSelect = document.querySelector("#sim-speed-select");
  if (speedSelect && [...speedSelect.options].some((o) => Number(o.value) === Number(status.speed))) {
    speedSelect.value = String(status.speed);
  }
}

function renderCohortGrid(children) {
  const grid = document.querySelector("#sim-cohort-grid");
  if (!grid) return;
  grid.replaceChildren();
  for (const child of children) {
    const tile = document.createElement("article");
    tile.className = "sim-child-tile";
    tile.tabIndex = 0;

    const head = document.createElement("div");
    head.className = "sim-child-tile-head";
    const name = document.createElement("strong");
    name.textContent = child.display_name || child.child_id;
    const badge = document.createElement("span");
    const norm = String(child.health_status || "normal").toLowerCase();
    badge.className = `level-badge status-${norm === "fever" ? "fever" : norm === "watch" ? "watch" : "normal"}`;
    badge.textContent = child.health_status;
    head.append(name, badge);

    const temp = document.createElement("div");
    temp.className = "sim-child-temp";
    const lv = child.last_valid_reading;
    temp.textContent = lv ? `${Number(lv.temperature_c).toFixed(2)} °C` : "—";

    const sub = document.createElement("div");
    sub.className = "field-help";
    if (lv && lv.expected_temp != null) {
      const diff = Number(lv.temperature_c) - Number(lv.expected_temp);
      sub.textContent = `Base ${Number(lv.expected_temp).toFixed(2)} (${diff >= 0 ? "+" : ""}${diff.toFixed(2)}) · ${child.trend}`;
    } else {
      sub.textContent = `Source: ${child.data_source || "simulation"}`;
    }

    tile.append(head, temp, sub);
    tile.addEventListener("click", () => {
      const rtSelect = document.querySelector("#rt-child-select");
      if (rtSelect) {
        rtSelect.value = child.child_id;
        rtSelect.dispatchEvent(new Event("change"));
      }
      const predSelect = document.querySelector("#pred-child-select");
      if (predSelect) {
        predSelect.value = child.child_id;
        simAiState.selectedChildId = child.child_id;
      }
    });
    grid.append(tile);
  }
}

async function refreshSimulationStatus() {
  try {
    const status = await apiRequest("/api/simulation/status");
    renderSimulationStatus(status);
  } catch {
    // Non-fatal if offline.
  }
}

function syncPredictionChildOptions(children) {
  const select = document.querySelector("#pred-child-select");
  if (!select) return;
  const current = select.value;
  select.replaceChildren();
  if (!children.length) {
    select.append(new Option("No children", ""));
    return;
  }
  for (const c of children) {
    select.append(new Option(`${c.display_name} (${c.child_id})`, c.child_id));
  }
  if (current && [...select.options].some((o) => o.value === current)) {
    select.value = current;
  } else {
    select.value = children[0].child_id;
  }
  simAiState.selectedChildId = select.value;
}

function renderTrajectoryChart(prediction) {
  const canvas = document.querySelector("#pred-trajectory-chart");
  if (!canvas) return;
  if (simAiState.trajectoryChart) {
    simAiState.trajectoryChart.destroy();
    simAiState.trajectoryChart = null;
  }
  const palette = getChartPalette();
  const points = prediction?.trajectory || [];
  const labels = points.map((p) => `+${p.hours_ahead}h`);
  simAiState.trajectoryChart = new Chart(canvas, {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          label: "Predicted trajectory (°C)",
          data: points.map((p) => p.predicted_temp_c),
          borderColor: palette.observed,
          borderWidth: 2.5,
          tension: 0.2,
        },
        {
          label: "Upper uncertainty",
          data: points.map((p) => p.upper_c),
          borderColor: palette.limit,
          borderDash: [4, 4],
          borderWidth: 1,
          pointRadius: 0,
        },
        {
          label: "Lower uncertainty",
          data: points.map((p) => p.lower_c),
          borderColor: palette.limit,
          borderDash: [4, 4],
          borderWidth: 1,
          pointRadius: 0,
          fill: "-1",
          backgroundColor: "rgba(92,200,193,0.16)",
        },
        {
          label: "Personal baseline (°C)",
          data: points.map((p) => p.expected_baseline_c),
          borderColor: palette.expected,
          borderDash: [6, 4],
          borderWidth: 1.5,
          pointRadius: 0,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { position: "bottom", labels: { color: palette.text } } },
      scales: {
        x: { grid: { color: palette.grid }, ticks: { color: palette.muted } },
        y: { grid: { color: palette.grid }, ticks: { color: palette.muted, callback: (v) => `${Number(v).toFixed(1)} C` } },
      },
    },
  });
  applyChartTheme(simAiState.trajectoryChart);
}

function renderPredictionDetails(prediction, cohortPayload, validationPayload) {
  const badgeWrap = document.querySelector("#pred-risk-badge");
  badgeWrap.replaceChildren();
  const badge = document.createElement("span");
  const cat = String(prediction?.risk_category || "Insufficient data").toLowerCase();
  const cls = cat === "high" || cat === "elevated" ? "fever" : cat === "moderate" ? "watch" : "normal";
  badge.className = `status-badge status-${cls}`;
  badge.textContent = prediction?.risk_category || "Insufficient data";
  badgeWrap.append(badge);

  document.querySelector("#pred-risk-percent").textContent =
    prediction?.risk_percent != null ? String(prediction.risk_percent) : "—";
  document.querySelector("#pred-threshold-state").textContent =
    prediction?.threshold_state || "—";
  document.querySelector("#pred-range").textContent =
    prediction?.predicted_range_c
      ? `${prediction.predicted_range_c[0]} – ${prediction.predicted_range_c[1]} °C`
      : "Insufficient data";
  document.querySelector("#pred-confidence").textContent =
    prediction?.confidence || "insufficient";
  document.querySelector("#pred-last-updated").textContent =
    prediction?.last_updated ? new Date(prediction.last_updated).toLocaleString() : "—";

  const factorsList = document.querySelector("#pred-factors-list");
  factorsList.replaceChildren();
  if (prediction?.contributing_factors?.length) {
    for (const f of prediction.contributing_factors) {
      const li = document.createElement("li");
      li.className = "alert-item";
      li.textContent = `${f.label}: ${f.value} (${f.direction === "increases_risk" ? "↑ risk" : "↓ risk"})`;
      factorsList.append(li);
    }
  } else {
    const li = document.createElement("li");
    li.className = "alert-item";
    li.textContent = prediction?.reason || "At least 6 sequential readings needed.";
    factorsList.append(li);
  }

  const hist = prediction?.historical_episodes;
  document.querySelector("#pred-hist-compare").textContent = hist
    ? `Historical dataset episodes: ${hist.count} recorded (avg duration ${hist.avg_duration_hours}h, peak ${hist.max_peak_temp_c ?? "—"} °C).`
    : "";

  const valDiv = document.querySelector("#pred-validation-summary");
  if (validationPayload?.available) {
    const h12 = validationPayload.horizons?.["12h"] || {};
    valDiv.textContent =
      `${validationPayload.scheme}. 12h AUROC: ${h12.auroc ?? "—"}, `
      + `Brier: ${h12.brier_score ?? "—"}, Trajectory RMSE: ${h12.trajectory_rmse_c ?? "—"} °C `
      + `(eval samples: ${h12.eval_samples ?? 0}).`;
  }

  const tbody = document.querySelector("#pred-cohort-body");
  tbody.replaceChildren();
  for (const item of cohortPayload?.children || []) {
    const tr = document.createElement("tr");
    const h6 = item.horizons?.["6h"]?.risk_percent;
    const h12 = item.horizons?.["12h"]?.risk_percent;
    const h24 = item.horizons?.["24h"]?.risk_percent;
    const horizonsText = h6 != null ? `${h6}% / ${h12}% / ${h24}%` : "Insufficient";
    for (const cell of [
      `${item.display_name} (${item.child_id})`,
      item.current_temperature_c != null ? `${Number(item.current_temperature_c).toFixed(2)} °C` : "—",
      item.threshold_state,
      item.risk_percent != null ? `${item.risk_percent}%` : "—",
      item.risk_category,
      horizonsText,
      String(item.historical_episodes?.count ?? 0),
    ]) {
      const td = document.createElement("td");
      td.textContent = cell;
      tr.append(td);
    }
    tbody.append(tr);
  }

  renderTrajectoryChart(prediction);
}

async function refreshPredictions() {
  if (!getAccessToken()) return;
  const horizon = Number(document.querySelector("#pred-horizon-select")?.value || 12);
  const childId = document.querySelector("#pred-child-select")?.value || simAiState.selectedChildId;
  const statusMsg = document.querySelector("#pred-status-msg");
  try {
    const cohort = await apiRequest(`/api/predictions?horizon_hours=${horizon}`);
    simAiState.predictions = cohort;
    const selected = cohort.children.find((c) => c.child_id === childId) || cohort.children[0] || null;
    renderPredictionDetails(selected, cohort, cohort.validation);
    if (statusMsg) {
      statusMsg.textContent = selected?.status === "ok"
        ? `Updated ${horizon}h experimental forecast for ${selected.display_name}.`
        : selected?.reason || "Insufficient readings for forecast.";
    }
  } catch (error) {
    if (statusMsg) statusMsg.textContent = `Prediction unavailable: ${error.message}`;
  }
}

function speakText(text, bcp47) {
  if (!("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = bcp47 || "en-US";
  window.speechSynthesis.speak(utterance);
}

function appendChatBubble(role, text, nav = null, bcp47 = "en-US") {
  const log = document.querySelector("#ai-chat-log");
  if (!log) return;
  const box = document.createElement("div");
  box.className = `ai-msg ai-msg-${role}`;
  const p = document.createElement("div");
  p.textContent = text;
  box.append(p);

  if (role === "bot") {
    const actions = document.createElement("div");
    actions.className = "ai-msg-actions";
    const speakBtn = document.createElement("button");
    speakBtn.type = "button";
    speakBtn.className = "button button-secondary btn-xs";
    speakBtn.textContent = "🔊 Speak";
    speakBtn.addEventListener("click", () => speakText(text, bcp47));
    actions.append(speakBtn);

    if (nav?.tab) {
      const navBtn = document.createElement("button");
      navBtn.type = "button";
      navBtn.className = "button button-secondary btn-xs";
      navBtn.textContent = nav.child_id ? `Open (${nav.child_id})` : "Open section";
      navBtn.addEventListener("click", () => {
        if (nav.child_id) {
          const rtSelect = document.querySelector("#rt-child-select");
          if (rtSelect) {
            rtSelect.value = nav.child_id;
            rtSelect.dispatchEvent(new Event("change"));
          }
          const predSelect = document.querySelector("#pred-child-select");
          if (predSelect) predSelect.value = nav.child_id;
        }
        activateTab(nav.tab);
      });
      actions.append(navBtn);
    }
    box.append(actions);
  }
  log.append(box);
  log.scrollTop = log.scrollHeight;
}

async function submitAssistantQuery(queryText) {
  const statusEl = document.querySelector("#ai-status");
  if (!getAccessToken()) {
    statusEl.textContent = "Please sign in (or use Demo Sign In) to query live child data.";
    return;
  }
  const language = document.querySelector("#ai-lang-select").value;
  const contextChild = document.querySelector("#rt-child-select")?.value || null;
  appendChatBubble("user", queryText);
  statusEl.textContent = "Querying live readings, alerts, and predictions…";
  try {
    const res = await apiRequest("/api/assistant/query", {
      method: "POST",
      body: JSON.stringify({
        query: queryText,
        language,
        child_id: contextChild || null,
        history: simAiState.chatHistory.slice(-6),
      }),
    });
    simAiState.chatHistory.push({ role: "user", text: queryText }, { role: "assistant", text: res.answer });
    appendChatBubble("bot", res.answer, res.suggested_navigation, res.bcp47);
    statusEl.textContent = `Answered (${res.intent}) using ${res.simulated_data ? "simulated real-time" : "live"} records.`;
    if (document.querySelector("#ai-tts-toggle").checked) {
      speakText(res.speech_text || res.answer, res.bcp47);
    }
  } catch (error) {
    statusEl.textContent = `Assistant error: ${error.message}`;
  }
}

function toggleMicrophone() {
  const statusEl = document.querySelector("#ai-status");
  const micBtn = document.querySelector("#ai-mic-btn");
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    statusEl.textContent = "Browser speech recognition is unavailable here. Use the text input below.";
    return;
  }
  if (simAiState.recognizing && simAiState.recognition) {
    simAiState.recognition.stop();
    return;
  }
  const recognition = new SpeechRec();
  const langSelect = document.querySelector("#ai-lang-select");
  const langMap = { en: "en-US", hi: "hi-IN", kn: "kn-IN", ta: "ta-IN", es: "es-ES", fr: "fr-FR" };
  recognition.lang = langMap[langSelect.value] || "en-US";
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;

  recognition.onstart = () => {
    simAiState.recognizing = true;
    micBtn.textContent = "⏹ Listening…";
    statusEl.textContent = "Listening for voice command…";
  };
  recognition.onresult = (event) => {
    const transcript = event.results?.[0]?.[0]?.transcript || "";
    if (transcript) {
      document.querySelector("#ai-query-input").value = transcript;
      void submitAssistantQuery(transcript);
    }
  };
  recognition.onerror = (event) => {
    statusEl.textContent = `Microphone error: ${event.error}. You can type your question below.`;
  };
  recognition.onend = () => {
    simAiState.recognizing = false;
    micBtn.textContent = "🎤 Start voice input";
  };
  simAiState.recognition = recognition;
  recognition.start();
}

function bindSimulationAndAiControls() {
  const simAction = async (path, body) => {
    if (!getAccessToken()) {
      document.querySelector("#sim-status-text").textContent = "Sign in to control simulation playback.";
      return;
    }
    try {
      const res = await apiRequest(path, {
        method: "POST",
        body: body ? JSON.stringify(body) : undefined,
      });
      renderSimulationStatus(res.status || res);
      if (path.endsWith("/step")) {
        document.querySelector("#overview-refresh-btn")?.click();
      }
    } catch (error) {
      document.querySelector("#sim-status-text").textContent = error.message;
    }
  };

  document.querySelector("#sim-start-btn")?.addEventListener("click", () => void simAction("/api/simulation/start"));
  document.querySelector("#sim-pause-btn")?.addEventListener("click", () => void simAction("/api/simulation/pause"));
  document.querySelector("#sim-step-btn")?.addEventListener("click", () => void simAction("/api/simulation/step", { steps: 1 }));
  document.querySelector("#sim-jump-fever-btn")?.addEventListener("click", () => void simAction("/api/simulation/jump", { target: "first_fever" }));
  document.querySelector("#sim-reset-btn")?.addEventListener("click", () => void simAction("/api/simulation/reset"));
  document.querySelector("#sim-speed-select")?.addEventListener("change", (e) => {
    void simAction("/api/simulation/speed", { speed: Number(e.currentTarget.value) });
  });

  document.querySelector("#pred-refresh-btn")?.addEventListener("click", () => void refreshPredictions());
  document.querySelector("#pred-child-select")?.addEventListener("change", () => void refreshPredictions());
  document.querySelector("#pred-horizon-select")?.addEventListener("change", () => void refreshPredictions());
  document.querySelector("#tab-predictions")?.addEventListener("click", () => void refreshPredictions());

  document.querySelector("#ai-chat-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const input = document.querySelector("#ai-query-input");
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    void submitAssistantQuery(text);
  });

  document.querySelector("#ai-mic-btn")?.addEventListener("click", toggleMicrophone);
  document.querySelector("#ai-stop-speech-btn")?.addEventListener("click", () => {
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  });
  for (const chip of document.querySelectorAll(".ai-prompt-chip")) {
    chip.addEventListener("click", () => {
      const prompt = chip.dataset.prompt || chip.textContent;
      if (prompt) void submitAssistantQuery(prompt);
    });
  }

  document.querySelector("#assistant-fab")?.addEventListener("click", () => activateTab("tab-assistant"));

  window.addEventListener("schm-platform-refresh", (event) => {
    const detail = event.detail || {};
    simAiState.children = detail.children || [];
    renderCohortGrid(simAiState.children);
    syncPredictionChildOptions(simAiState.children);
    void refreshSimulationStatus();
    if (!document.querySelector("#panel-predictions")?.hidden) {
      const now = Date.now();
      if (!simAiState.lastPredFetchMs || now - simAiState.lastPredFetchMs > 4000) {
        simAiState.lastPredFetchMs = now;
        void refreshPredictions();
      }
    }
  });

  window.addEventListener("schm-ws-event", (event) => {
    if (event.detail?.type === "simulation.tick") {
      renderSimulationStatus(event.detail.payload);
    }
  });

  window.addEventListener("schm-theme-change", () => {
    if (simAiState.trajectoryChart) applyChartTheme(simAiState.trajectoryChart);
  });
}

bindSimulationAndAiControls();
void refreshSimulationStatus();
