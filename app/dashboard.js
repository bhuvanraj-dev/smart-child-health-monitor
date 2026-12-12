import { applyChartTheme, getChartPalette } from "./theme.js";

const API_BASE_URL = window.location.origin === "http://localhost:8000"
  ? "http://localhost:8001"
  : "https://smart-child-health-monitor-ya3b.onrender.com";
const DATA_SOURCE = "Simulated dataset";

const state = {
  children: [],
  presets: [],
  readings: [],
  childId: "",
  revealed: 0,
  playing: false,
  lastFrame: 0,
  frameId: 0,
  chart: null,
  charts: {},
  counters: { raised: 0, sent: 0, blocked: 0, falseAlarms: 0, episodes: 0 },
  replayAlerts: [],
  alertTransitions: [],
  episodeWindows: [],
  detectedEpisodes: new Set(),
  replayGeneration: 0,
  latestAdviceTimestamp: 0,
  push: { enabled: false, token: "", messaging: null },
  historyTimer: 0,
  toastTimer: 0,
  activeTab: "parent",
  liveChildId: "",
  liveChildren: [],
  liveReadings: [],
  liveStatus: null,
  liveAlerts: [],
  liveChart: null
};

const elements = {
  child: document.querySelector("#child-select"),
  presets: document.querySelector("#demo-presets"),
  presetsState: document.querySelector("#demo-presets-state"),
  startDay: document.querySelector("#start-day"),
  days: document.querySelector("#window-days"),
  windowNote: document.querySelector("#window-note"),
  detector: document.querySelector("#detector-mode"),
  speed: document.querySelector("#replay-speed"),
  speedOutput: document.querySelector("#speed-output"),
  pushCheck: document.querySelector("#send-push"),
  start: document.querySelector("#start-replay"),
  pause: document.querySelector("#pause-replay"),
  reset: document.querySelector("#reset-replay"),
  skip: document.querySelector("#skip-replay"),
  readingsState: document.querySelector("#readings-state"),
  readingsError: document.querySelector("#readings-error"),
  childrenState: document.querySelector("#children-state"),
  offline: document.querySelector("#backend-offline"),
  replayState: document.querySelector("#replay-state"),
  pushStatus: document.querySelector("#push-status"),
  historyState: document.querySelector("#server-alerts-state"),
  replayAlerts: document.querySelector("#replay-alerts"),
  history: document.querySelector("#server-alerts"),
  summaryState: document.querySelector("#summary-state"),
  summaryError: document.querySelector("#summary-error"),
  toast: document.querySelector("#toast")
};

const chartStyles = {
  observed: { label: "Observed temperature", color: "#0E6B7A", width: 2 },
  expected: { label: "Expected baseline", color: "#7A8FA0", width: 2, dash: [7, 5] },
  fixed: { label: "Fixed 38 C rule", color: "rgba(192,57,43,0.70)", width: 1.5, dash: [5, 5] },
  lower: { label: "Personalized lower limit", color: "#5CC8C1", width: 1, dash: [3, 4] },
  upper: { label: "Personalized upper limit", color: "#5CC8C1", width: 1, dash: [3, 4] }
};

function api() {
  async function request(path, options = {}) {
    try {
      const response = await fetch(`${API_BASE_URL}${path}`, {
        ...options,
        headers: { "Content-Type": "application/json", ...options.headers }
      });
      if (!response.ok) {
        const detail = await response.json().catch(() => ({}));
        const error = new Error(detail.detail || `Request failed (${response.status}).`);
        error.status = response.status;
        throw error;
      }
      elements.offline.hidden = true;
      return await response.json();
    } catch (error) {
      if (error instanceof TypeError) {
        elements.offline.hidden = false;
        throw new Error("Backend is unavailable. Start it with: python -m uvicorn backend.main:app --port 8001");
      }
      throw error;
    }
  }

  return {
    getChildren: () => request("/children"),
    getDemoPresets: () => request("/demo-presets"),
    getReadings: (childId, startDay, days) => request(
      `/readings?child_id=${encodeURIComponent(childId)}&start_day=${startDay}&days=${days}`
    ),
    getSummary: () => request("/summary"),
    getRobustness: () => request("/results/robustness"),
    getRealResults: () => request("/results/real"),
    getAlerts: childId => request(`/alerts?child_id=${encodeURIComponent(childId)}`),
    getMessage: (level, temperature) => request(
      `/message?level=${encodeURIComponent(level)}&temperature=${encodeURIComponent(temperature)}`
    ),
    getAdvice: payload => request(
      `/advice?level=${encodeURIComponent(payload.level)}`
      + `&temperature=${encodeURIComponent(payload.temperature)}`
      + `&deviation=${encodeURIComponent(payload.deviation)}`
      + `&expected_temp=${encodeURIComponent(payload.expectedTemp)}`
      + `&time_of_day=${encodeURIComponent(payload.timeOfDay)}`
      + `&trend=${encodeURIComponent(payload.trend)}`
    ),
    postAlert: payload => request("/alert", { method: "POST", body: JSON.stringify(payload) }),
    registerToken: payload => request("/register-token", { method: "POST", body: JSON.stringify(payload) }),
    getLiveChildren: () => request("/live/children"),
    getLiveStatus: childId => request(`/live/status?child_id=${encodeURIComponent(childId)}`),
    getLiveReadings: childId => request(`/live/readings?child_id=${encodeURIComponent(childId)}&days=365`),
    postLiveReading: payload => request("/live/readings", { method: "POST", body: JSON.stringify(payload) })
  };
}

const service = api();

function isAlertTransition(previous, current) {
  return (previous === "Normal" && ["Watch", "Fever"].includes(current))
    || (previous === "Watch" && current === "Fever");
}

function ui() {
  function setStatus(node, text, isError = false) {
    node.textContent = text;
    node.classList.toggle("error-text", isError);
  }

  function showToast(message) {
    elements.toast.textContent = message;
    elements.toast.hidden = false;
    window.clearTimeout(state.toastTimer);
    state.toastTimer = window.setTimeout(() => { elements.toast.hidden = true; }, 6000);
  }

  function setBadge(node, value) {
    node.replaceChildren();
    const badge = document.createElement("span");
    const normalized = value.toLowerCase();
    badge.className = `status-badge status-${normalized}`;
    badge.textContent = value;
    node.append(badge);
  }

  function renderAlertList(node, alerts, emptyNode) {
    node.replaceChildren();
    if (!alerts.length) {
      if (emptyNode) emptyNode.hidden = false;
      return;
    }
    if (emptyNode) emptyNode.hidden = true;
    for (const alert of alerts) {
      const item = document.createElement("li");
      item.className = "alert-item";
      const heading = document.createElement("div");
      heading.className = "alert-heading";
      const time = document.createElement("strong");
      time.textContent = formatTime(alert.timestamp);
      heading.append(time);
      if (alert.detector) {
        const source = document.createElement("span");
        source.textContent = alert.detector;
        heading.append(source);
      }
      const level = document.createElement("span");
      level.className = `level-badge status-${String(alert.level || "").toLowerCase()}`;
      level.textContent = alert.level || "Notification";
      heading.append(level);
      if (Number.isFinite(Number(alert.temperature))) {
        const temperature = document.createElement("span");
        temperature.textContent = `${Number(alert.temperature).toFixed(1)} C`;
        heading.append(temperature);
      }
      item.append(heading);
      if (alert.message) {
        const message = document.createElement("p");
        message.className = "alert-message";
        message.textContent = alert.message;
        item.append(message);
      }
      if (alert.delivery) {
        const result = document.createElement("p");
        result.className = "delivery-result";
        result.textContent = alert.delivery;
        item.append(result);
      }
      node.append(item);
    }
  }

  function formatTime(value) {
    if (!value) return "Time unavailable";
    const date = new Date(value);
    return Number.isNaN(date.valueOf()) ? String(value) : date.toLocaleString();
  }

  return { setStatus, showToast, setBadge, renderAlertList, formatTime };
}

const view = ui();

function chart() {
  const groundTruthPlugin = {
    id: "simulatedGroundTruth",
    beforeDatasetsDraw(instance) {
      const pluginState = instance.options.plugins.simulatedGroundTruth;
      if (!pluginState.visible || !pluginState.spans.length) return;
      const { ctx, chartArea, scales } = instance;
      ctx.save();
      ctx.fillStyle = "rgba(192,57,43,0.10)";
      for (const span of pluginState.spans) {
        const left = Math.max(chartArea.left, scales.x.getPixelForValue(span.start));
        const right = Math.min(chartArea.right, scales.x.getPixelForValue(span.end));
        if (right < chartArea.left || left > chartArea.right || right < left) continue;
        ctx.fillRect(left, chartArea.top, Math.max(right - left, 2), chartArea.bottom - chartArea.top);
      }
      ctx.restore();
    }
  };

  const x = (reading, index) => ({ x: index, y: reading.temperature_c });
  const datasets = [
    { key: "observed", label: chartStyles.observed.label, data: [], borderColor: chartStyles.observed.color, borderWidth: chartStyles.observed.width, pointRadius: 0, tension: 0.12 },
    { key: "expected", label: chartStyles.expected.label, data: [], borderColor: chartStyles.expected.color, borderWidth: chartStyles.expected.width, borderDash: chartStyles.expected.dash, pointRadius: 0 },
    { key: "fixed", label: chartStyles.fixed.label, data: [], borderColor: chartStyles.fixed.color, borderWidth: chartStyles.fixed.width, borderDash: chartStyles.fixed.dash, pointRadius: 0 },
    { key: "lower", label: chartStyles.lower.label, data: [], borderColor: chartStyles.lower.color, borderWidth: chartStyles.lower.width, borderDash: chartStyles.lower.dash, pointRadius: 0 },
    { key: "upper", label: "Personalized limit band", data: [], borderColor: chartStyles.upper.color, borderWidth: chartStyles.upper.width, borderDash: chartStyles.upper.dash, pointRadius: 0, fill: "-1", backgroundColor: "rgba(92,200,193,0.18)" },
    { key: "fixed-alerts", label: "Fixed Fever alert", data: [], showLine: false, pointRadius: 7, pointStyle: "triangle", backgroundColor: "#C0392B", borderColor: "#C0392B" },
    { key: "watch-alerts", label: "Personalized Watch alert", data: [], showLine: false, pointRadius: 7, pointStyle: "rectRot", backgroundColor: "#B26A00", borderColor: "#B26A00" },
    { key: "personalized-fever-alerts", label: "Personalized Fever alert", data: [], showLine: false, pointRadius: 7, pointStyle: "circle", backgroundColor: "#C0392B", borderColor: "#C0392B" }
  ];

  state.chart = new Chart(document.querySelector("#temperature-chart"), {
    type: "line",
    data: { datasets },
    plugins: [groundTruthPlugin],
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      normalized: true,
      interaction: { intersect: false, mode: "index" },
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { title: items => formatIndex(items[0]?.parsed.x) } },
        simulatedGroundTruth: { visible: true, spans: [] }
      },
      scales: {
        x: {
          type: "linear",
          title: { display: true, text: "Simulated time" },
          min: 0,
          grid: { color: "#E3EEF2" },
          ticks: { font: { family: '-apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif' }, maxTicksLimit: 7, callback: value => formatIndex(value) }
        },
        y: {
          title: { display: true, text: "Temperature (C)" },
          grid: { color: "#E3EEF2" },
          ticks: { font: { family: '-apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif' }, callback: value => `${Number(value).toFixed(1)} C` }
        }
      }
    }
  });
  createLegend();

  function formatIndex(index) {
    const reading = state.readings[Math.round(index)];
    if (!reading) return "";
    return new Date(reading.timestamp).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  }

  function createLegend() {
    const legend = document.querySelector("#chart-legend");
    const toggles = [
      ["observed", "Observed temperature", "#0E6B7A"],
      ["expected", "Expected baseline", "#7A8FA0"],
      ["fixed", "Fixed 38 C rule", "rgba(192,57,43,0.70)"],
      ["limit", "Personalized limit", "#5CC8C1"],
      ["ground-truth", "Simulated fever episode (ground truth)", "#C0392B"],
      ["fixed-alerts", "Fixed Fever alert", "#C0392B"],
      ["watch-alerts", "Personalized Watch alert", "#B26A00"],
      ["personalized-fever-alerts", "Personalized Fever alert", "#C0392B"]
    ];
    for (const [key, label, color] of toggles) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "legend-button";
      button.dataset.key = key;
      button.setAttribute("aria-pressed", "true");
      const swatch = document.createElement("span");
      swatch.className = "legend-swatch";
      swatch.style.setProperty("--swatch", color);
      if (key === "ground-truth") swatch.style.height = "11px";
      button.append(swatch, document.createTextNode(label));
      button.addEventListener("click", () => toggleLegend(button));
      legend.append(button);
    }
  }

  function toggleLegend(button) {
    const visible = button.getAttribute("aria-pressed") !== "true";
    button.setAttribute("aria-pressed", String(visible));
    const key = button.dataset.key;
    const indexes = key === "limit" ? [3, 4] : state.chart.data.datasets
      .map((dataset, index) => dataset.key === key ? index : -1)
      .filter(index => index >= 0);
    for (const index of indexes) state.chart.setDatasetVisibility(index, visible);
    if (key === "ground-truth") state.chart.options.plugins.simulatedGroundTruth.visible = visible;
    state.chart.update("none");
  }

  function setMarkers(readings) {
    const mode = elements.detector.value;
    const showFixed = mode === "fixed" || mode === "compare";
    const showPersonalized = mode === "personalized" || mode === "compare";
    const fixedPoints = [];
    const watchPoints = [];
    const feverPoints = [];
    for (let index = 0; index < readings.length; index += 1) {
      const reading = readings[index];
      if (index === 0) continue;
      const previousFixed = index ? readings[index - 1].fixed_state : "Normal";
      const previousPersonalized = index ? readings[index - 1].personalized_state : "Normal";
      if (showFixed && isAlertTransition(previousFixed, reading.fixed_state)) {
        fixedPoints.push({ x: index, y: reading.temperature_c });
      }
      if (showPersonalized && isAlertTransition(previousPersonalized, reading.personalized_state)) {
        if (reading.personalized_state === "Watch") watchPoints.push({ x: index, y: reading.temperature_c });
        if (reading.personalized_state === "Fever") feverPoints.push({ x: index, y: reading.temperature_c });
      }
    }
    const datasetsByKey = new Map(state.chart.data.datasets.map(item => [item.key, item]));
    datasetsByKey.get("fixed-alerts").data = fixedPoints;
    datasetsByKey.get("watch-alerts").data = watchPoints;
    datasetsByKey.get("personalized-fever-alerts").data = feverPoints;
  }

  function update(readings, revealed) {
    const visible = readings.slice(0, revealed);
    const sd = state.residualSd || 0;
    const chartData = state.chart.data.datasets;
    const byKey = new Map(chartData.map(item => [item.key, item]));
    byKey.get("observed").data = visible.map(x);
    byKey.get("expected").data = visible.map((reading, index) => ({ x: index, y: reading.expected_temp }));
    byKey.get("fixed").data = visible.map((_, index) => ({ x: index, y: 38 }));
    byKey.get("lower").data = visible.map((reading, index) => ({ x: index, y: reading.expected_temp - 3 * sd }));
    byKey.get("upper").data = visible.map((reading, index) => ({ x: index, y: reading.expected_temp + 3 * sd }));
    setMarkers(visible);
    state.chart.options.scales.x.min = 0;
    state.chart.options.scales.x.max = Math.max(readings.length - 1, 1);
    state.chart.options.plugins.simulatedGroundTruth.spans = episodeSpans(visible);
    state.chart.update("none");
  }

  function episodeSpans(readings) {
    const spans = [];
    let start = -1;
    readings.forEach((reading, index) => {
      if (reading.fever_label === 1 && start < 0) start = index;
      if (reading.fever_label !== 1 && start >= 0) {
        spans.push({ start, end: index - 1 });
        start = -1;
      }
    });
    if (start >= 0) spans.push({ start, end: readings.length - 1 });
    return spans;
  }

  function reset() {
    update(state.readings, 0);
  }

  return { update, reset };
}

function replay() {
  function activeDetectors() {
    if (elements.detector.value === "fixed") return ["fixed"];
    if (elements.detector.value === "personalized") return ["personalized"];
    return ["fixed", "personalized"];
  }

  function stateFor(reading, detector) {
    return detector === "fixed" ? reading.fixed_state : reading.personalized_state;
  }

  function shouldAlert(previous, current) {
    return isAlertTransition(previous, current);
  }

  function resetCounters() {
    state.replayGeneration += 1;
    state.latestAdviceTimestamp = 0;
    state.counters = { raised: 0, sent: 0, blocked: 0, falseAlarms: 0, episodes: 0 };
    state.replayAlerts = [];
    state.alertTransitions = [];
    state.detectedEpisodes = new Set();
    for (const id of ["counter-alerts", "counter-push-sent", "counter-blocked", "counter-false", "counter-episodes"]) {
      document.querySelector(`#${id}`).textContent = "0";
    }
    view.renderAlertList(elements.replayAlerts, [], document.querySelector("#replay-alerts-empty"));
    document.querySelector("#advice-message").textContent = "No alert message yet.";
    document.querySelector("#advice-source-badge").textContent = "Template";
    document.querySelector("#advice-safety-details").textContent = "No advice checks yet.";
  }

  function updateCounters() {
    document.querySelector("#counter-alerts").textContent = String(state.counters.raised);
    document.querySelector("#counter-push-sent").textContent = String(state.counters.sent);
    document.querySelector("#counter-blocked").textContent = String(state.counters.blocked);
    document.querySelector("#counter-false").textContent = String(state.counters.falseAlarms);
    document.querySelector("#counter-episodes").textContent = String(state.counters.episodes);
  }

  function updateReading(reading, index) {
    document.querySelector("#current-time").textContent = view.formatTime(reading.timestamp);
    document.querySelector("#current-temperature").textContent = `${reading.temperature_c.toFixed(2)} C`;
    document.querySelector("#current-expected").textContent = `${reading.expected_temp.toFixed(2)} C`;
    document.querySelector("#current-z").textContent = `${reading.z.toFixed(2)} SD`;
    const fixed = document.querySelector("#fixed-state");
    const personalized = document.querySelector("#personalized-state");
    view.setBadge(fixed, reading.fixed_state);
    view.setBadge(personalized, reading.personalized_state);
    const detectors = activeDetectors();
    document.querySelector("#fixed-status-card").hidden = !detectors.includes("fixed");
    document.querySelector("#personalized-status-card").hidden = !detectors.includes("personalized");

    for (const detector of detectors) {
      const current = stateFor(reading, detector);
      const previous = index ? stateFor(state.readings[index - 1], detector) : "Normal";
      if (shouldAlert(previous, current)) {
        const mode = elements.detector.value;
        const previousTemperature = index
          ? state.readings[index - 1].temperature_c
          : reading.temperature_c;
        const deviation = reading.temperature_c - reading.expected_temp;
        const hour = new Date(reading.timestamp).getHours();
        const timeOfDay = hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening";
        const trend = reading.temperature_c > previousTemperature + 0.1
          ? "rising"
          : reading.temperature_c < previousTemperature - 0.1
            ? "falling"
            : "steady";
        const alert = {
          timestamp: reading.timestamp,
          detector: detector === "fixed" ? "Fixed 38 C" : "Personalized",
          level: current,
          temperature: reading.temperature_c,
          expectedTemp: reading.expected_temp,
          deviation,
          timeOfDay,
          trend,
          index,
          generation: state.replayGeneration,
          shouldSend: mode === "fixed" ? detector === "fixed" : detector === "personalized",
          message: "Preparing alert message…",
          delivery: elements.pushCheck.checked && state.push.enabled
            && (mode === "fixed" ? detector === "fixed" : detector === "personalized")
            ? "Sending push request…"
            : "Push not requested."
        };
        state.counters.raised += 1;
        state.alertTransitions.push(alert);
        // Match metrics.py: an alert is false when it falls outside each episode's -3h/+2h match window.
        const alertTime = new Date(alert.timestamp).valueOf();
        const matchedEpisode = state.episodeWindows.some(episode => (
          alertTime >= new Date(episode.start).valueOf() - 3 * 60 * 60 * 1000
          && alertTime <= new Date(episode.end).valueOf() + 2 * 60 * 60 * 1000
        ));
        if (reading.fever_label === 0 && !matchedEpisode) state.counters.falseAlarms += 1;
        state.replayAlerts.unshift(alert);
        void handleAlert(alert);
      }
    }
    const now = new Date(reading.timestamp).valueOf();
    for (const [episodeIndex, episode] of state.episodeWindows.entries()) {
      if (state.detectedEpisodes.has(episodeIndex) || new Date(episode.end).valueOf() > now) continue;
      const start = new Date(episode.start).valueOf() - 3 * 60 * 60 * 1000;
      const end = new Date(episode.end).valueOf();
      const detected = state.alertTransitions.some(alert => {
        const time = new Date(alert.timestamp).valueOf();
        return time >= start && time <= end;
      });
      if (detected) {
        state.detectedEpisodes.add(episodeIndex);
        state.counters.episodes += 1;
      }
    }
    updateCounters();
    view.renderAlertList(elements.replayAlerts, state.replayAlerts, document.querySelector("#replay-alerts-empty"));
  }

  async function handleAlert(alert) {
    try {
      const response = await service.getAdvice({
        level: alert.level,
        temperature: alert.temperature,
        deviation: alert.deviation,
        expectedTemp: alert.expectedTemp,
        timeOfDay: alert.timeOfDay,
        trend: alert.trend
      });
      if (alert.generation !== state.replayGeneration) return;
      alert.message = response.text;
      const alertTime = new Date(alert.timestamp).valueOf();
      if (alertTime >= state.latestAdviceTimestamp) {
        state.latestAdviceTimestamp = alertTime;
        document.querySelector("#advice-message").textContent = response.text;
        document.querySelector("#advice-source-badge").textContent =
          response.source === "llm" ? "LLM, safety-checked" : "Template";
        document.querySelector("#advice-disclaimer").textContent =
          "This is not a medical diagnosis.";
        document.querySelector("#advice-safety-details").textContent =
          response.fallback_reason
            ? `Fallback: ${response.fallback_reason}`
            : response.source === "llm"
              ? "Safety checks passed."
              : "Template advice. Safety checks passed.";
      }
      if (elements.pushCheck.checked && state.push.enabled && alert.shouldSend) {
        const delivery = await service.postAlert({
          child_id: state.childId,
          level: alert.level,
          temperature: alert.temperature,
          message: alert.message,
          timestamp: alert.timestamp
        });
        if (alert.generation !== state.replayGeneration) return;
        alert.delivery = `${delivery.sent ? "Sent" : "Not sent"}: ${delivery.reason}`;
        if (delivery.sent) state.counters.sent += 1;
        else if (delivery.reason.toLowerCase().includes("cooldown")) state.counters.blocked += 1;
      } else {
        alert.delivery = "Push not requested.";
      }
    } catch (error) {
      if (alert.generation !== state.replayGeneration) return;
      alert.message = alert.message === "Preparing alert message…" ? "Alert message could not be loaded." : alert.message;
      alert.delivery = `Error: ${error.message}`;
      view.showToast(`Alert could not be delivered: ${error.message}`);
    } finally {
      view.renderAlertList(elements.replayAlerts, state.replayAlerts, document.querySelector("#replay-alerts-empty"));
      updateCounters();
    }
  }

  function frame(timestamp) {
    if (!state.playing) return;
    if (!state.lastFrame) state.lastFrame = timestamp;
    const elapsed = timestamp - state.lastFrame;
    state.readingAccumulator += elapsed * Number(elements.speed.value) / 1000;
    const batchSize = Math.min(120, Math.floor(state.readingAccumulator));
    const next = Math.min(state.readings.length, state.revealed + batchSize);
    if (next > state.revealed) {
      for (let index = state.revealed; index < next; index += 1) updateReading(state.readings[index], index);
      state.readingAccumulator -= next - state.revealed;
      state.revealed = next;
      chartInstance.update(state.readings, state.revealed);
      if (state.revealed >= state.readings.length) {
        state.playing = false;
        elements.start.disabled = false;
        elements.pause.disabled = true;
        view.setStatus(elements.replayState, "Replay complete.");
      }
    }
    state.lastFrame = timestamp;
    if (state.playing) state.frameId = requestAnimationFrame(frame);
  }

  function start() {
    if (!state.readings.length) return;
    if (state.revealed >= state.readings.length) reset();
    state.playing = true;
    state.lastFrame = 0;
    state.readingAccumulator = 0;
    elements.start.disabled = true;
    elements.pause.disabled = false;
    view.setStatus(elements.replayState, "Replay running.");
    state.frameId = requestAnimationFrame(frame);
  }

  function pause() {
    state.playing = false;
    cancelAnimationFrame(state.frameId);
    elements.start.disabled = !state.readings.length;
    elements.pause.disabled = true;
    view.setStatus(elements.replayState, "Replay paused.");
  }

  function reset() {
    pause();
    state.revealed = 0;
    resetCounters();
    chartInstance.reset();
    for (const id of ["current-time", "current-temperature", "current-expected", "current-z"]) {
      document.querySelector(`#${id}`).textContent = "—";
    }
    document.querySelector("#fixed-state").textContent = "Waiting for replay";
    document.querySelector("#personalized-state").textContent = "Waiting for replay";
    elements.skip.disabled = !state.readings.length;
    view.setStatus(elements.replayState, "Replay reset.");
  }

  function skip() {
    pause();
    for (let index = state.revealed; index < state.readings.length; index += 1) updateReading(state.readings[index], index);
    state.revealed = state.readings.length;
    chartInstance.update(state.readings, state.revealed);
    elements.start.disabled = false;
    elements.skip.disabled = false;
    view.setStatus(elements.replayState, "Replay complete.");
  }

  const chartInstance = chart();
  return {
    start,
    pause,
    reset,
    skip,
    activeDetectors,
    refresh: () => chartInstance.update(state.readings, state.revealed)
  };
}

let replayController;

function push() {
  let listening = false;

  async function enable() {
    const liveMode = state.activeTab === "live-data";
    const pushStatus = liveMode
      ? document.querySelector("#live-push-status")
      : elements.pushStatus;
    const targetChild = liveMode ? state.liveChildId : state.childId;
    if (liveMode && !targetChild) {
      throw new Error("Select a live child id before enabling push notifications.");
    }
    if (!("Notification" in window) || !("serviceWorker" in navigator)) {
      throw new Error("This browser does not support web push notifications.");
    }
    view.setStatus(pushStatus, "Requesting notification permission…");
    const permission = await Notification.requestPermission();
    if (permission !== "granted") throw new Error(`Notification permission ${permission}.`);
    view.setStatus(pushStatus, "Registering notification service worker…");
    const registration = await navigator.serviceWorker.register("./firebase-messaging-sw.js");
    await navigator.serviceWorker.ready;
    view.setStatus(pushStatus, "Connecting to Firebase messaging…");
    if (typeof firebaseConfig === "undefined" || !window.VAPID_KEY) {
      throw new Error("Firebase configuration and VAPID key are required in firebase-config.js.");
    }
    const [{ initializeApp, getApp }, { getMessaging, getToken, onMessage }] = await Promise.all([
      import("https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js"),
      import("https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging.js")
    ]);
    let app;
    try {
      app = getApp();
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      app = initializeApp(firebaseConfig);
    }
    const messaging = getMessaging(app);
    const token = await getToken(messaging, {
      vapidKey: window.VAPID_KEY,
      serviceWorkerRegistration: registration
    });
    if (!token) throw new Error("Firebase did not return a registration token.");
    state.push = { enabled: false, token, messaging };
    await registerForChild(targetChild);
    state.push.enabled = true;
    if (!listening) {
      onMessage(messaging, payload => {
        const notification = payload.notification || {};
        const foreground = {
          timestamp: new Date().toISOString(),
          level: payload.data?.level || "Notification",
          temperature: payload.data?.temperature,
          message: notification.body || payload.data?.message || "A simulated push notification was received.",
          delivery: "Foreground push received."
        };
        if (
          state.activeTab === "live-data"
          && (!payload.data?.child_id || payload.data.child_id === state.liveChildId)
        ) {
          state.liveAlerts.unshift(foreground);
          view.renderAlertList(
            document.querySelector("#live-alerts"),
            state.liveAlerts,
            document.querySelector("#live-alerts-empty")
          );
        } else {
          state.replayAlerts.unshift(foreground);
          view.renderAlertList(elements.replayAlerts, state.replayAlerts, document.querySelector("#replay-alerts-empty"));
        }
        view.showToast(notification.title ? `${notification.title}: ${foreground.message}` : foreground.message);
      });
      listening = true;
    }
    view.setStatus(pushStatus, `Push enabled for ${targetChild || state.childId}. This browser can receive notifications.`);
  }

  async function registerForChild(childId = state.childId) {
    if (!state.push.token || !childId) return;
    const statusNode = state.activeTab === "live-data"
      ? document.querySelector("#live-push-status")
      : elements.pushStatus;
    view.setStatus(statusNode, `Registering this browser for ${childId}…`);
    const result = await service.registerToken({ child_id: childId, token: state.push.token });
    view.setStatus(statusNode, `Push token registered for ${result.child_id}.`);
  }

  return { enable, registerForChild };
}

const pushController = push();

async function loadChildren() {
  elements.childrenState.textContent = "Loading children…";
  elements.child.disabled = true;
  try {
    state.children = await service.getChildren();
    if (!state.children.length) {
      elements.childrenState.textContent = "No simulated children are available.";
      return;
    }
    elements.child.replaceChildren();
    for (const child of state.children) {
      const option = document.createElement("option");
      option.value = child.child_id;
      option.textContent = `${child.child_id} — mean healthy ${child.mean_healthy_temp.toFixed(2)} C`;
      elements.child.append(option);
    }
    elements.child.disabled = false;
    elements.childrenState.textContent = "";
    state.childId = elements.child.value;
    await loadDemoPresets();
    await loadReadings();
    await loadHistory();
    state.historyTimer = window.setInterval(() => { void loadHistory(); }, 10000);
  } catch (error) {
    elements.childrenState.textContent = `Could not load children: ${error.message}`;
  }
}

async function loadDemoPresets() {
  elements.presetsState.textContent = "Loading demo presets…";
  elements.presets.disabled = true;
  try {
    const result = await service.getDemoPresets();
    state.presets = result.presets;
    elements.presets.replaceChildren(new Option("Choose a demo preset…", ""));
    for (const [index, preset] of state.presets.entries()) {
      elements.presets.append(new Option(preset.label, String(index)));
    }
    elements.presets.disabled = false;
    elements.presetsState.textContent = "";
  } catch (error) {
    elements.presets.replaceChildren(new Option("Demo presets unavailable", ""));
    elements.presetsState.textContent = `Could not load demo presets: ${error.message}`;
  }
}

async function loadReadings() {
  elements.readingsState.textContent = "Loading readings…";
  elements.readingsError.hidden = true;
  elements.start.disabled = true;
  try {
    const startDay = Number(elements.startDay.value);
    let days = Number(elements.days.value);
    if (!Number.isInteger(startDay) || startDay < 8 || startDay > 30) {
      throw new Error("Start day must be between 8 and 30.");
    }
    if (!Number.isInteger(days) || days < 1 || days > 14) {
      throw new Error("Window length must be between 1 and 14 days.");
    }
    const availableDays = 31 - startDay;
    if (days > availableDays) {
      days = availableDays;
      const hasOption = [...elements.days.options].some(option => option.value === String(days));
      if (!hasOption) {
        const shortenedOption = document.createElement("option");
        shortenedOption.value = String(days);
        shortenedOption.textContent = `${days} day${days === 1 ? "" : "s"} (available)`;
        elements.days.append(shortenedOption);
      }
      elements.days.value = String(days);
      elements.windowNote.textContent =
        `Window shortened to ${days} day${days === 1 ? "" : "s"} (data ends at day 30).`;
    } else {
      elements.windowNote.textContent = "";
    }
    const result = await service.getReadings(state.childId, startDay, days);
    state.readings = result.readings;
    state.residualSd = result.residual_sd;
    replayController.reset();
    elements.start.disabled = !state.readings.length;
    elements.reset.disabled = !state.readings.length;
    elements.skip.disabled = !state.readings.length;
    elements.readingsState.textContent = state.readings.length
      ? `${state.readings.length} simulated readings loaded.`
      : "No readings are available for this child and window.";
    state.episodeWindows = findEpisodes(state.readings);
    if (state.readings.length) chartInstanceReset();
  } catch (error) {
    elements.readingsState.textContent = "Readings could not be loaded.";
    elements.readingsError.textContent = error.status === 422
      ? "Allowed range: start day 8–30, window 1–14 days, and the window must end by day 30."
      : error.message;
    elements.readingsError.hidden = false;
    state.readings = [];
    replayController.reset();
  }
}

function findEpisodes(readings) {
  const episodes = [];
  let start = null;
  readings.forEach((reading, index) => {
    if (reading.fever_label === 1 && start === null) start = index;
    if (reading.fever_label !== 1 && start !== null) {
      episodes.push({ start: readings[start].timestamp, end: readings[index - 1].timestamp });
      start = null;
    }
  });
  if (start !== null) episodes.push({ start: readings[start].timestamp, end: readings[readings.length - 1].timestamp });
  return episodes;
}

function chartInstanceReset() {
  state.chart.options.scales.x.max = Math.max(state.readings.length - 1, 1);
  state.chart.update("none");
}

async function loadHistory() {
  if (!state.childId) return;
  elements.historyState.textContent = "Loading alert history…";
  try {
    const alerts = await service.getAlerts(state.childId);
    view.setStatus(elements.historyState, alerts.length ? `${alerts.length} server alert(s).` : "No alerts for this child.");
    view.renderAlertList(elements.history, alerts.map(alert => ({
      ...alert,
      detector: "Server",
      delivery: "Stored by backend."
    })));
  } catch (error) {
    elements.historyState.textContent = `Alert history could not be loaded: ${error.message}`;
    elements.history.replaceChildren();
  }
}

function validLiveChildId(value) {
  return /^[A-Za-z0-9_]{1,30}$/.test(value);
}

function initializeLiveChart() {
  if (state.liveChart) return;
  const liveChart = new Chart(document.querySelector("#live-temperature-chart"), {
    type: "line",
    data: {
      datasets: [
        { label: "Live temperature", data: [], borderColor: "#0E6B7A", borderWidth: 2, pointRadius: 3, tension: 0.1 },
        { label: "Expected baseline", data: [], borderColor: "#7A8FA0", borderWidth: 2, borderDash: [7, 5], pointRadius: 0 },
        { label: "Personalized limit", data: [], borderColor: "#5CC8C1", borderWidth: 1.5, borderDash: [3, 4], pointRadius: 0, backgroundColor: "rgba(92,200,193,0.18)", fill: "-1" },
        { label: "38.0 C fixed rule", data: [], borderColor: "rgba(192,57,43,0.70)", borderWidth: 1.5, borderDash: [5, 5], pointRadius: 0 }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { intersect: false, mode: "index" },
      plugins: { legend: { position: "bottom" } },
      scales: {
        x: {
          type: "linear",
          title: { display: true, text: "Reading time" },
          grid: { color: "#E3EEF2" },
          ticks: {
            font: { family: '-apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif' },
            maxTicksLimit: 7,
            callback: value => {
              const reading = state.liveReadings[Math.round(value)];
              return reading ? new Date(reading.timestamp).toLocaleString([], {
                month: "short", day: "numeric", hour: "2-digit", minute: "2-digit"
              }) : "";
            }
          }
        },
        y: {
          title: { display: true, text: "Temperature (C)" },
          grid: { color: "#E3EEF2" },
          ticks: { font: { family: '-apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif' }, callback: value => `${Number(value).toFixed(1)} C` }
        }
      }
    }
  });
  state.liveChart = liveChart;
}

function updateLiveChart() {
  initializeLiveChart();
  const readings = state.liveReadings;
  const datasets = state.liveChart.data.datasets;
  datasets[0].data = readings.map((reading, index) => ({ x: index, y: reading.temperature_c }));
  datasets[1].data = readings
    .filter(reading => reading.expected_temp !== null)
    .map(reading => ({ x: readings.indexOf(reading), y: reading.expected_temp }));
  datasets[2].data = readings
    .filter(reading => reading.personalized_limit !== null)
    .map(reading => ({ x: readings.indexOf(reading), y: reading.personalized_limit }));
  datasets[3].data = readings.map((_, index) => ({ x: index, y: 38.0 }));
  state.liveChart.options.scales.x.min = 0;
  state.liveChart.options.scales.x.max = Math.max(readings.length - 1, 1);
  state.liveChart.update("none");
}

function renderLiveStatus() {
  const status = state.liveStatus;
  const progress = status?.baseline_progress;
  const progressElement = document.querySelector("#live-baseline-progress");
  const progressLabel = document.querySelector("#live-baseline-label");
  progressElement.max = progress?.required_readings || 18;
  progressElement.value = Math.min(progress?.readings || 0, progressElement.max);
  progressLabel.textContent = status?.baseline_status === "ready"
    ? "Baseline ready"
    : `Learning ${progress?.readings || 0}/${progress?.required_readings || 18}`;
  document.querySelector("#live-status-count").textContent =
    `${status?.readings_count || 0} reading(s)`;
  document.querySelector("#live-days-covered").textContent =
    `Days covered: ${status?.days_covered || 0}`;
  const current = status?.current;
  const fixed = document.querySelector("#live-fixed-state");
  const personalized = document.querySelector("#live-personalized-state");
  if (current) {
    view.setBadge(fixed, current.fixed_state);
    view.setBadge(personalized, current.personalized_state);
    document.querySelector("#live-current-temp").textContent =
      `Temperature: ${Number(current.temperature_c).toFixed(1)} C`;
    document.querySelector("#live-expected-temp").textContent =
      current.expected_temp === null
        ? "Expected baseline: learning"
        : `Expected baseline: ${Number(current.expected_temp).toFixed(2)} C`;
  } else {
    fixed.textContent = "Waiting for readings";
    personalized.textContent = "Learning";
    document.querySelector("#live-current-temp").textContent = "Temperature: —";
    document.querySelector("#live-expected-temp").textContent = "Expected baseline: —";
  }
  state.liveAlerts = status?.alerts || [];
  view.renderAlertList(
    document.querySelector("#live-alerts"),
    state.liveAlerts,
    document.querySelector("#live-alerts-empty")
  );
}

async function loadLiveChildren(refreshSelection = true) {
  const childInput = document.querySelector("#live-child-id");
  try {
    state.liveChildren = await service.getLiveChildren();
    const options = document.querySelector("#live-child-options");
    options.replaceChildren();
    for (const child of state.liveChildren) {
      options.append(new Option("", child.child_id));
    }
  } catch (error) {
    document.querySelector("#live-offline").textContent =
      `Live children could not be loaded: ${error.message}`;
    document.querySelector("#live-offline").hidden = false;
  }
  if (refreshSelection && childInput.value.trim()) {
    state.liveChildId = childInput.value.trim();
    await loadLiveData();
  }
}

async function loadLiveData() {
  const childId = document.querySelector("#live-child-id").value.trim();
  state.liveChildId = childId;
  const errorNode = document.querySelector("#live-offline");
  if (!childId) {
    state.liveReadings = [];
    state.liveStatus = null;
    renderLiveStatus();
    updateLiveChart();
    document.querySelector("#live-readings-state").textContent =
      "Choose a child id to load readings.";
    return;
  }
  if (!validLiveChildId(childId)) {
    document.querySelector("#live-form-error").textContent =
      "Use 1–30 letters, digits, or underscores for the child id.";
    document.querySelector("#live-form-error").hidden = false;
    return;
  }
  errorNode.hidden = true;
  try {
    state.liveStatus = await service.getLiveStatus(childId);
    try {
      const result = await service.getLiveReadings(childId);
      state.liveReadings = result.readings;
    } catch (error) {
      if (error.status !== 404) throw error;
      state.liveReadings = [];
    }
    renderLiveStatus();
    updateLiveChart();
    document.querySelector("#live-readings-state").textContent =
      state.liveReadings.length
        ? `${state.liveReadings.length} live reading(s) loaded.`
        : "No live readings for this child yet.";
    if (state.push.enabled) {
      await pushController.registerForChild(childId);
      document.querySelector("#live-push-status").textContent =
        `Push token registered for ${childId}.`;
    }
  } catch (error) {
    errorNode.textContent = `Live data could not be loaded: ${error.message}`;
    errorNode.hidden = false;
  }
}

function localDateTimeValue(date = new Date()) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}

async function submitLiveReading(event) {
  event.preventDefault();
  const childId = document.querySelector("#live-child-id").value.trim();
  const temperature = Number(document.querySelector("#live-temperature").value);
  const timestampValue = document.querySelector("#live-timestamp").value;
  const errorNode = document.querySelector("#live-form-error");
  errorNode.hidden = true;
  if (!validLiveChildId(childId)) {
    errorNode.textContent = "Use 1–30 letters, digits, or underscores for the child id.";
    errorNode.hidden = false;
    return;
  }
  if (!Number.isFinite(temperature) || temperature < 34 || temperature > 42) {
    errorNode.textContent = "Temperature must be between 34.0 and 42.0 C.";
    errorNode.hidden = false;
    return;
  }
  if (!timestampValue || Number.isNaN(new Date(timestampValue).valueOf())) {
    errorNode.textContent = "Enter a valid date and time.";
    errorNode.hidden = false;
    return;
  }
  const payload = {
    child_id: childId,
    temperature_c: temperature,
    timestamp: new Date(timestampValue).toISOString(),
    source: document.querySelector("#live-source").value,
    note: document.querySelector("#live-note").value.trim() || null
  };
  try {
    const result = await service.postLiveReading(payload);
    state.liveChildId = childId;
    await loadLiveChildren(false);
    await loadLiveData();
    document.querySelector("#live-temperature").value = "";
    document.querySelector("#live-note").value = "";
    document.querySelector("#live-timestamp").value = localDateTimeValue();
    document.querySelector("#live-form-error").textContent =
      result.alerts.length ? `${result.alerts.length} alert transition(s) processed.` : "";
    document.querySelector("#live-form-error").hidden = !result.alerts.length;
  } catch (error) {
    errorNode.textContent = error.message;
    errorNode.hidden = false;
  }
}

function formatMetric(value, percent = false) {
  if (value === null || value === undefined || value === "") return "—";
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  return percent ? `${number * 100}%` : String(number);
}

function detectorLabel(value) {
  return ({
    fixed: "Fixed 38 C",
    personalized_fever_only: "Personalized — Fever only",
    personalized_watch_or_fever: "Personalized — Watch or Fever"
  })[value] || value;
}

async function loadSummary() {
  elements.summaryState.textContent = "Loading evaluation…";
  elements.summaryError.hidden = true;
  try {
    const [summary, children, robustness, real] = await Promise.all([
      service.getSummary(),
      service.getChildren(),
      service.getRobustness(),
      service.getRealResults()
    ]);
    renderSummary(summary, children);
    document.querySelector("#robustness-results").innerHTML = robustness.available
      ? `<p>${robustness.rows.length} scenario rows. This card summarizes the separate robustness study; see the generated CSV for full values.</p>`
      : `<p class="state-message">Robustness results are not generated. Run python detector/robustness.py.</p>`;
    document.querySelector("#real-results").innerHTML = real.available
      ? `<p>${real.rows.find(row => row.scope === "real_cohort")?.share_reaching_38 ? "Real-data summary available." : "Real-data summary loaded."}</p>`
      : `<p class="state-message">Real-data results are not generated. Run the real-data scripts.</p>`;
    elements.summaryState.textContent = `${summary.cohort.length} cohort detector modes and ${summary.per_child.length} per-child results loaded.`;
  } catch (error) {
    elements.summaryState.textContent = "Evaluation could not be loaded.";
    elements.summaryError.textContent = error.message;
    elements.summaryError.hidden = false;
  }
}

function renderSummary(summary, children) {
  const fixed = summary.cohort.find(row => row.detector === "fixed");
  const personalized = summary.cohort.find(row => row.detector === "personalized_watch_or_fever");
  function metricText(row) {
    if (!row) return "<p>No result.</p>";
    return `<dl><dt>False alarms / child / day</dt><dd>${formatMetric(row.false_alarms_per_child_per_day)}</dd><dt>Sensitivity</dt><dd>${formatMetric(row.sensitivity, true)}</dd><dt>Precision</dt><dd>${formatMetric(row.precision, true)}</dd><dt>Median delay</dt><dd>${formatMetric(row.median_detection_delay_minutes)} min</dd></dl>`;
  }
  document.querySelector("#fixed-metrics").innerHTML = metricText(fixed);
  document.querySelector("#personalized-metrics").innerHTML = metricText(personalized);
  const cohortTable = document.querySelector("#cohort-table");
  cohortTable.replaceChildren();
  for (const row of summary.cohort) {
    const tr = document.createElement("tr");
    const cells = [
      detectorLabel(row.detector),
      formatMetric(row.false_alarms_per_child_per_day),
      formatMetric(row.sensitivity, true),
      formatMetric(row.precision, true),
      formatMetric(row.median_detection_delay_minutes),
      formatMetric(row.p90_detection_delay_minutes),
      String(row.missed_episodes)
    ];
    for (const value of cells) {
      const td = document.createElement("td");
      td.textContent = value;
      tr.append(td);
    }
    cohortTable.append(tr);
  }

  const ranked = [...children].sort((a, b) => a.mean_healthy_temp - b.mean_healthy_temp);
  const tags = new Map();
  ranked.slice(0, 2).forEach(item => tags.set(item.child_id, "Low baseline"));
  ranked.slice(-2).forEach(item => tags.set(item.child_id, "High baseline"));
  const childTable = document.querySelector("#per-child-table");
  childTable.replaceChildren();
  for (const row of summary.per_child) {
    const tr = document.createElement("tr");
    const childCell = document.createElement("td");
    childCell.append(document.createTextNode(row.child_id));
    const tag = tags.get(row.child_id);
    if (tag) {
      const badge = document.createElement("span");
      badge.className = `baseline-tag ${tag.startsWith("High") ? "baseline-high" : "baseline-low"}`;
      badge.textContent = tag;
      childCell.append(badge);
    }
    tr.append(childCell);
    for (const value of [
      detectorLabel(row.detector),
      formatMetric(row.false_alarms_per_child_per_day),
      formatMetric(row.sensitivity, true),
      formatMetric(row.precision, true),
      formatMetric(row.median_detection_delay_minutes),
      formatMetric(row.p90_detection_delay_minutes),
      String(row.missed_episodes)
    ]) {
      const td = document.createElement("td");
      td.textContent = value;
      tr.append(td);
    }
    childTable.append(tr);
  }
  renderEvaluationCharts(summary.cohort);
}

function renderEvaluationCharts(rows) {
  for (const chartId of Object.keys(state.charts)) state.charts[chartId].destroy();
  const fixed = rows.find(row => row.detector === "fixed");
  const personalized = rows.find(row => row.detector === "personalized_watch_or_fever");
  const selected = [fixed, personalized].filter(Boolean);
  const labels = selected.map(row => detectorLabel(row.detector));
  const createBar = (canvasId, label, field, color, percent = false) => {
    state.charts[canvasId] = new Chart(document.querySelector(`#${canvasId}`), {
      type: "bar",
      data: {
        labels,
        datasets: [{
          label,
          data: selected.map(row => Number.isFinite(Number(row[field])) ? Number(row[field]) * (percent ? 100 : 1) : 0),
          backgroundColor: color,
          borderRadius: 5
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          y: { beginAtZero: true, grid: { color: "#E3EEF2" }, title: { display: true, text: percent ? "Percent" : label }, ticks: { font: { family: '-apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif' } } },
          x: { grid: { color: "#E3EEF2" }, ticks: { font: { family: '-apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif' }, autoSkip: false, maxRotation: 25, minRotation: 0 } }
        }
      }
    });
  };
  createBar("false-alarms-chart", "False alarms per child per day", "false_alarms_per_child_per_day", ["#0E6B7A", "#23794A"]);
  createBar("sensitivity-chart", "Sensitivity", "sensitivity", ["#0E6B7A", "#23794A"], true);
  applyChartTheme(state.charts["false-alarms-chart"]);
  applyChartTheme(state.charts["sensitivity-chart"]);
}

function tabs() {
  const buttons = [...document.querySelectorAll(".tab-button")];
  for (const button of buttons) {
    button.addEventListener("click", () => activate(button));
    button.addEventListener("keydown", event => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const current = buttons.indexOf(button);
      const next = event.key === "Home" ? 0
        : event.key === "End" ? buttons.length - 1
          : (current + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
      activate(buttons[next]);
      buttons[next].focus();
    });
  }

  function activate(button) {
    for (const item of buttons) {
      const selected = item === button;
      item.setAttribute("aria-selected", String(selected));
      item.tabIndex = selected ? 0 : -1;
      document.querySelector(`#${item.getAttribute("aria-controls")}`).hidden = !selected;
    }
    state.activeTab = button.id === "tab-parent" ? "parent"
      : button.id === "tab-clinician" ? "clinician"
      : button.id === "tab-live" ? "live"
      : button.id === "tab-evaluation" ? "evaluation"
      : button.id === "tab-live-data" ? "live-data" : "about";
    if (state.activeTab === "evaluation" && !document.querySelector("#cohort-table").children.length) void loadSummary();
    if (state.activeTab === "live-data") void loadLiveChildren();
    if (state.chart) requestAnimationFrame(() => state.chart.resize());
    if (state.liveChart) requestAnimationFrame(() => state.liveChart.resize());
    for (const item of Object.values(state.charts)) requestAnimationFrame(() => item.resize());
  }
}

function bindControls() {
  document.querySelector("#presentation-mode").addEventListener("change", event => {
    document.body.classList.toggle("presentation-mode", event.currentTarget.checked);
    window.requestAnimationFrame(() => {
      if (state.chart) state.chart.resize();
      if (state.liveChart) state.liveChart.resize();
      if (state.charts) Object.values(state.charts).forEach(item => item.resize());
      window.dispatchEvent(new Event("clinician-resize"));
    });
  });
  document.querySelector("#open-sensor-input").addEventListener("click", () => {
    for (const panel of document.querySelectorAll(".tab-panel")) panel.hidden = true;
    document.querySelector("#panel-live-data").hidden = false;
    for (const button of document.querySelectorAll(".tab-button")) {
      button.setAttribute("aria-selected", "false");
      button.tabIndex = -1;
    }
    state.activeTab = "live-data";
    void loadLiveChildren();
  });
  elements.start.addEventListener("click", () => replayController.start());
  elements.pause.addEventListener("click", () => replayController.pause());
  elements.reset.addEventListener("click", () => replayController.reset());
  elements.skip.addEventListener("click", () => replayController.skip());
  elements.speed.addEventListener("input", () => {
    updateSpeedOutput();
  });
  elements.detector.addEventListener("change", () => {
    document.querySelector("#fixed-status-card").hidden = !replayController.activeDetectors().includes("fixed");
    document.querySelector("#personalized-status-card").hidden = !replayController.activeDetectors().includes("personalized");
    replayController.refresh();
  });
  elements.child.addEventListener("change", async () => {
    state.childId = elements.child.value;
    await loadReadings();
    await loadHistory();
    try {
      await pushController.registerForChild();
    } catch (error) {
      view.setStatus(elements.pushStatus, `Could not register push token: ${error.message}`, true);
    }
  });
  elements.presets.addEventListener("change", async () => {
    const preset = state.presets[Number(elements.presets.value)];
    if (!preset) return;
    elements.child.value = preset.child_id;
    state.childId = preset.child_id;
    elements.startDay.value = String(preset.start_day);
    elements.days.value = String(preset.days);
    elements.detector.value = preset.detector;
    elements.speed.value = "30";
    updateSpeedOutput();
    await loadReadings();
    await loadHistory();
    try {
      await pushController.registerForChild();
    } catch (error) {
      view.setStatus(elements.pushStatus, `Could not register push token: ${error.message}`, true);
    }
  });
  elements.startDay.addEventListener("change", () => { if (state.childId) void loadReadings(); });
  elements.days.addEventListener("change", () => { if (state.childId) void loadReadings(); });
  document.querySelector("#enable-push").addEventListener("click", async event => {
    event.currentTarget.disabled = true;
    try {
      await pushController.enable();
    } catch (error) {
      view.setStatus(elements.pushStatus, `Push setup failed: ${error.message}`, true);
      view.showToast(`Push setup failed: ${error.message}`);
    } finally {
      event.currentTarget.disabled = false;
    }
  });
  document.querySelector("#live-child-id").addEventListener("change", async event => {
    state.liveChildId = event.currentTarget.value.trim();
    await loadLiveData();
  });
  document.querySelector("#live-reading-form").addEventListener("submit", submitLiveReading);
  document.querySelector("#live-enable-push").addEventListener("click", async event => {
    event.currentTarget.disabled = true;
    try {
      await pushController.enable();
    } catch (error) {
      view.setStatus(document.querySelector("#live-push-status"), `Push setup failed: ${error.message}`, true);
      view.showToast(`Push setup failed: ${error.message}`);
    } finally {
      event.currentTarget.disabled = false;
    }
  });
}

function updateSpeedOutput() {
  elements.speedOutput.value = `${elements.speed.value} readings/sec`;
  elements.speedOutput.textContent = `${elements.speed.value} readings/sec`;
}

for (const badge of document.querySelectorAll(".data-source-badge")) {
  if (badge.id !== "live-data-source-badge") badge.textContent = DATA_SOURCE;
}

initializeLiveChart();
document.querySelector("#live-timestamp").value = localDateTimeValue();
renderLiveStatus();
replayController = replay();
tabs();
bindControls();
window.addEventListener("schm-theme-change", () => {
  applyChartTheme(state.chart);
  applyChartTheme(state.liveChart);
  for (const item of Object.values(state.charts)) applyChartTheme(item);
});
applyChartTheme(state.chart);
applyChartTheme(state.liveChart);
void loadChildren();
void loadLiveChildren();
