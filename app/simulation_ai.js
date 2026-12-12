import { applyChartTheme, getChartPalette } from "./theme.js";

const API_BASE_URL = window.location.origin === "http://localhost:8000"
  ? "http://localhost:8001"
  : "https://smart-child-health-monitor-lh70.onrender.com";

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
  const isRunning = Boolean(status.running && !status.paused);
  const isPaused = Boolean(status.running && status.paused);
  const stateWord = isRunning ? "Running" : isPaused ? "Paused" : "Stopped";
  if (globalBadge) {
    globalBadge.textContent = `Simulated (${stateWord} · ${status.speed}x · tick ${status.ticks_processed})`;
  }
  const stateBadge = document.querySelector("#sim-state-badge");
  if (stateBadge) {
    stateBadge.textContent = stateWord;
    stateBadge.className = `sim-state-pill ${isRunning ? "is-running" : isPaused ? "is-paused" : "is-stopped"}`;
  }
  const statusEl = document.querySelector("#sim-status-text");
  if (statusEl) {
    statusEl.textContent =
      `SIMULATED REAL-TIME (${status.mode}) · State: ${stateWord} · Speed: ${status.speed}x `
      + `(every ${status.tick_interval_seconds}s) · Slot: ${status.current_sim_slot || "—"} · `
      + `Ticks: ${status.ticks_processed} · Alerts: ${status.alerts_generated}`;
  }

  const startBtn = document.querySelector("#sim-start-btn");
  const pauseBtn = document.querySelector("#sim-pause-btn");
  const stopBtn = document.querySelector("#sim-stop-btn");
  const stepBtn = document.querySelector("#sim-step-btn");
  if (startBtn) {
    startBtn.disabled = isRunning;
    startBtn.textContent = isPaused ? "Resume" : "Start / Resume";
  }
  if (pauseBtn) pauseBtn.disabled = !isRunning;
  if (stopBtn) stopBtn.disabled = !status.running;
  if (stepBtn) {
    stepBtn.disabled = isRunning;
    stepBtn.title = isRunning ? "Pause simulation before stepping manually" : "Advance simulation by one step";
  }

  const speedSelect = document.querySelector("#sim-speed-select");
  if (speedSelect && [...speedSelect.options].some((o) => Number(o.value) === Number(status.speed))) {
    speedSelect.value = String(status.speed);
  }
}

function renderCohortGrid(children) {
  const grid = document.querySelector("#sim-cohort-grid");
  if (!grid) return;
  const activeChildId = document.querySelector("#rt-child-select")?.value || simAiState.selectedChildId;
  grid.replaceChildren();
  for (const child of children) {
    const tile = document.createElement("article");
    tile.className = `sim-child-tile${child.child_id === activeChildId ? " is-selected" : ""}`;
    tile.dataset.childId = child.child_id;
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
    const selectTile = () => {
      for (const el of grid.querySelectorAll(".sim-child-tile")) {
        el.classList.toggle("is-selected", el === tile);
      }
      simAiState.selectedChildId = child.child_id;
      const predSelect = document.querySelector("#pred-child-select");
      if (predSelect) {
        predSelect.value = child.child_id;
      }
      window.dispatchEvent(new CustomEvent("schm-select-child", {
        detail: { childId: child.child_id, animate: true, scrollToChart: true },
      }));
    };
    tile.addEventListener("click", selectTile);
    tile.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        selectTile();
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
  const trajShadePlugin = {
    id: "trajFeverZone",
    beforeDatasetsDraw(instance) {
      const { ctx, chartArea, scales } = instance;
      if (!chartArea || !scales?.x || !points.length) return;
      ctx.save();
      ctx.fillStyle = "rgba(192, 57, 43, 0.10)";
      const stepW = points.length > 1 ? (chartArea.right - chartArea.left) / (points.length - 1) : 20;
      for (let i = 0; i < points.length; i += 1) {
        if (Number(points[i].predicted_temp_c) >= 38.0 || Number(points[i].upper_c) >= 38.0) {
          const cx = scales.x.getPixelForValue(i);
          const left = Math.max(chartArea.left, cx - stepW / 2);
          const right = Math.min(chartArea.right, cx + stepW / 2);
          ctx.fillRect(left, chartArea.top, Math.max(2, right - left), chartArea.bottom - chartArea.top);
        }
      }
      ctx.restore();
    },
  };
  simAiState.trajectoryChart = new Chart(canvas, {
    type: "line",
    plugins: [trajShadePlugin],
    data: {
      labels,
      datasets: [
        {
          label: "Observed / Predicted temp (°C)",
          data: points.map((p) => p.predicted_temp_c),
          borderColor: palette.observed,
          backgroundColor: "transparent",
          borderWidth: 2.2,
          pointRadius: (ctx) => (Number(ctx.raw) >= 38.0 ? 5 : 0),
          pointBackgroundColor: palette.fever,
          pointHoverRadius: 5,
          tension: 0.18,
        },
        {
          label: "Expected baseline",
          data: points.map((p) => p.expected_baseline_c),
          borderColor: palette.expected,
          borderDash: [6, 4],
          borderWidth: 1.4,
          pointRadius: 0,
        },
        {
          label: "Lower uncertainty",
          data: points.map((p) => p.lower_c),
          borderColor: palette.limit,
          borderDash: [3, 3],
          borderWidth: 1,
          pointRadius: 0,
        },
        {
          label: "Personalized uncertainty band",
          data: points.map((p) => p.upper_c),
          borderColor: palette.limit,
          borderDash: [3, 3],
          borderWidth: 1,
          pointRadius: 0,
          fill: "-1",
          backgroundColor: "rgba(92,200,193,0.18)",
        },
        {
          label: "Fixed 38 °C rule",
          data: points.map(() => 38.0),
          borderColor: palette.fixed,
          borderDash: [6, 4],
          borderWidth: 1.5,
          pointRadius: 0,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 480, easing: "easeOutQuart" },
      interaction: { mode: "index", intersect: false },
      plugins: { legend: { position: "bottom", labels: { color: palette.text, boxWidth: 14, filter: (item) => item.text !== "Lower uncertainty" } } },
      scales: {
        x: { title: { display: true, text: "Forecast horizon", color: palette.muted }, grid: { color: palette.grid }, ticks: { color: palette.muted } },
        y: { title: { display: true, text: "Temperature (°C)", color: palette.muted }, grid: { color: palette.grid }, ticks: { color: palette.muted, stepSize: 0.5, callback: (v) => `${Number(v).toFixed(1)} °C` } },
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

let predRequestSeq = 0;
let predAbortController = null;

async function refreshPredictions() {
  if (!getAccessToken()) return;
  const horizon = Number(document.querySelector("#pred-horizon-select")?.value || 12);
  const childId = document.querySelector("#pred-child-select")?.value || simAiState.selectedChildId;
  const statusMsg = document.querySelector("#pred-status-msg");
  const loadingEl = document.querySelector("#pred-loading");
  const wrapEl = document.querySelector("#pred-results-wrap");
  const refreshBtn = document.querySelector("#pred-refresh-btn");

  predRequestSeq += 1;
  const mySeq = predRequestSeq;
  if (predAbortController) predAbortController.abort();
  predAbortController = new AbortController();
  const timeoutId = window.setTimeout(() => predAbortController?.abort(), 45000);

  if (loadingEl) loadingEl.hidden = false;
  if (wrapEl) wrapEl.classList.add("is-loading");
  if (refreshBtn) {
    refreshBtn.disabled = true;
    refreshBtn.textContent = "Predicting…";
  }
  if (statusMsg) statusMsg.textContent = `Calculating ${horizon}h fever risk forecast…`;

  try {
    const cohort = await apiRequest(`/api/predictions?horizon_hours=${horizon}`, {
      signal: predAbortController.signal,
    });
    if (mySeq !== predRequestSeq) return;
    simAiState.predictions = cohort;
    const selected = cohort.children.find((c) => c.child_id === childId) || cohort.children[0] || null;
    renderPredictionDetails(selected, cohort, cohort.validation);
    if (statusMsg) {
      statusMsg.textContent = selected?.status === "ok"
        ? `Updated ${horizon}h experimental forecast for ${selected.display_name}.`
        : selected?.reason || "Insufficient readings for forecast.";
    }
  } catch (error) {
    if (mySeq !== predRequestSeq) return;
    const msg = error.name === "AbortError" ? "Prediction request timed out." : error.message;
    renderPredictionDetails(
      {
        risk_category: "Unavailable",
        risk_percent: null,
        threshold_state: "—",
        predicted_range_c: null,
        confidence: "unavailable",
        reason: msg,
        contributing_factors: [],
      },
      null,
      null
    );
    if (statusMsg) statusMsg.textContent = `Prediction unavailable: ${msg}`;
  } finally {
    window.clearTimeout(timeoutId);
    if (mySeq === predRequestSeq) {
      if (loadingEl) loadingEl.hidden = true;
      if (wrapEl) wrapEl.classList.remove("is-loading");
      if (refreshBtn) {
        refreshBtn.disabled = false;
        refreshBtn.textContent = "Update forecast";
      }
    }
  }
}

function updateJarvisPresenceUI(processing = false) {
  const signedIn = Boolean(getAccessToken());
  const stateClass = processing ? "is-processing" : signedIn ? "is-online" : "is-offline";

  for (const containerSel of ["#jarvis-hero-card", "#jarvis-chat-header", "#assistant-fab"]) {
    const el = document.querySelector(containerSel);
    if (el) el.classList.toggle("is-processing", processing);
  }

  for (const dotSel of ["#jarvis-online-dot", "#jarvis-header-dot", "#jarvis-fab-dot"]) {
    const dot = document.querySelector(dotSel);
    if (dot) {
      dot.classList.remove("is-online", "is-offline", "is-processing");
      dot.classList.add(stateClass);
    }
  }

  const onlineText = document.querySelector("#jarvis-online-text");
  if (onlineText) {
    onlineText.textContent = processing
      ? "Processing monitoring query…"
      : signedIn
        ? "Online · Live backend connected"
        : "Offline · Sign in to activate";
  }

  const chatStatus = document.querySelector("#jarvis-chat-status");
  if (chatStatus) {
    chatStatus.textContent = processing
      ? "Querying live readings, alerts, and predictions…"
      : signedIn
        ? "Connected to live monitoring records"
        : "Sign in (or Demo Sign In) to query live records";
  }

  const langSelect = document.querySelector("#ai-lang-select");
  const langPill = document.querySelector("#jarvis-lang-pill");
  if (langSelect && langPill) {
    langPill.textContent = String(langSelect.value || "en").toUpperCase();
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
  const emptyState = document.querySelector("#jarvis-empty-state");
  if (emptyState) emptyState.hidden = true;

  const box = document.createElement("div");
  box.className = `ai-msg ai-msg-${role}`;

  const contentWrap = document.createElement("div");
  contentWrap.className = "ai-msg-content";

  if (role === "bot") {
    const botRow = document.createElement("div");
    botRow.className = "ai-msg-bot-row";
    const avatar = document.createElement("img");
    avatar.src = "icons/jarvis-ai.png";
    avatar.alt = "JARVIS";
    avatar.className = "ai-msg-avatar";
    const p = document.createElement("div");
    p.textContent = text;
    botRow.append(avatar, p);
    contentWrap.append(botRow);
  } else {
    const p = document.createElement("div");
    p.textContent = text;
    contentWrap.append(p);
  }

  box.append(contentWrap);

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
  const submitBtn = document.querySelector("#ai-submit-btn");
  if (!getAccessToken()) {
    updateJarvisPresenceUI(false);
    statusEl.textContent = "Please sign in (or use Demo Sign In) to query live child data.";
    return;
  }
  const language = document.querySelector("#ai-lang-select").value;
  const contextChild = document.querySelector("#rt-child-select")?.value || null;
  appendChatBubble("user", queryText);
  updateJarvisPresenceUI(true);
  if (submitBtn) submitBtn.disabled = true;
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
  } finally {
    if (submitBtn) submitBtn.disabled = false;
    updateJarvisPresenceUI(false);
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
    micBtn.textContent = "✦ Start voice input";
  };
  simAiState.recognition = recognition;
  recognition.start();
}

function bindSimulationAndAiControls() {
  let simActionBusy = false;
  const simAction = async (path, body, successLabel) => {
    const feedbackEl = document.querySelector("#sim-action-feedback");
    if (!getAccessToken()) {
      document.querySelector("#sim-status-text").textContent = "Sign in to control simulation playback.";
      if (feedbackEl) feedbackEl.textContent = "Sign in first to control simulation playback.";
      return;
    }
    if (simActionBusy) return;
    simActionBusy = true;
    const simButtons = [...document.querySelectorAll("#rt-simulation-card button")];
    simButtons.forEach((b) => { b.disabled = true; });
    try {
      const res = await apiRequest(path, {
        method: "POST",
        body: body ? JSON.stringify(body) : undefined,
      });
      const st = res.status || res;
      renderSimulationStatus(st);
      if (feedbackEl) {
        feedbackEl.textContent = successLabel
          ? `${successLabel} (slot: ${st.current_sim_slot || "—"}, tick: ${st.ticks_processed}).`
          : `Updated simulation (${st.current_sim_slot || "—"}).`;
      }
      window.dispatchEvent(
        new CustomEvent("schm-sim-updated", {
          detail: { path, status: st, resetCache: path.endsWith("/reset") || path.endsWith("/jump") },
        })
      );
      document.querySelector("#overview-refresh-btn")?.click();
    } catch (error) {
      if (feedbackEl) feedbackEl.textContent = `Simulation action failed: ${error.message}`;
      await refreshSimulationStatus();
    } finally {
      simActionBusy = false;
      simButtons.forEach((b) => { b.disabled = false; });
      await refreshSimulationStatus();
    }
  };

  document.querySelector("#sim-start-btn")?.addEventListener("click", () => {
    const isPaused = document.querySelector("#sim-state-badge")?.textContent === "Paused";
    void simAction(isPaused ? "/api/simulation/resume" : "/api/simulation/start", undefined, isPaused ? "Simulation resumed" : "Simulation started");
  });
  document.querySelector("#sim-pause-btn")?.addEventListener("click", () => void simAction("/api/simulation/pause", undefined, "Simulation paused"));
  document.querySelector("#sim-stop-btn")?.addEventListener("click", () => void simAction("/api/simulation/stop", undefined, "Simulation stopped"));
  document.querySelector("#sim-step-btn")?.addEventListener("click", () => void simAction("/api/simulation/step", { steps: 1 }, "Stepped +1 simulation slot"));
  document.querySelector("#sim-jump-fever-btn")?.addEventListener("click", () => void simAction("/api/simulation/jump", { target: "first_fever" }, "Jumped to fever window (paused — click Step +1 or Resume)"));
  document.querySelector("#sim-reset-btn")?.addEventListener("click", () => void simAction("/api/simulation/reset", undefined, "Simulation reset to start (tick 0)"));
  document.querySelector("#sim-speed-select")?.addEventListener("change", (e) => {
    void simAction("/api/simulation/speed", { speed: Number(e.currentTarget.value) }, `Playback speed set to ${e.currentTarget.value}x`);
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
  document.querySelector("#ai-lang-select")?.addEventListener("change", () => updateJarvisPresenceUI(false));

  window.addEventListener("schm-auth-change", () => updateJarvisPresenceUI(false));

  window.addEventListener("schm-platform-refresh", (event) => {
    updateJarvisPresenceUI(false);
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
updateJarvisPresenceUI(false);
void refreshSimulationStatus();
