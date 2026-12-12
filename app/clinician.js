import { applyChartTheme } from "./theme.js";

const API_BASE = window.location.origin === "http://localhost:8000" ? "http://localhost:8001" : "https://smart-child-health-monitor-lh70.onrender.com";

const clinician = {
  children: [],
  readings: [],
  residualSd: 0,
  chart: null,
  config: null,
  alerts: [],
  sortAscending: false
};

async function clinicianRequest(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers }
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.detail || `Request failed (${response.status}).`);
  }
  return response.json();
}

function formatTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? String(value) : date.toLocaleString([], {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit"
  });
}

function levelBadge(level) {
  const normalized = String(level).toLowerCase();
  return `<span class="level-badge status-${normalized}">${normalized === "normal" ? "✓" : normalized === "watch" ? "△" : "!"} ${level}</span>`;
}

function episodeSpans(readings) {
  const spans = [];
  let start = null;
  readings.forEach((reading, index) => {
    if (reading.fever_label === 1 && start === null) start = index;
    if (reading.fever_label !== 1 && start !== null) {
      spans.push({ start, end: index - 1 });
      start = null;
    }
  });
  if (start !== null) spans.push({ start, end: readings.length - 1 });
  return spans;
}

function initializeChart() {
  if (clinician.chart) return;
  const plugin = {
    id: "clinicianEpisodes",
    beforeDatasetsDraw(chart) {
      const spans = chart.options.plugins.clinicianEpisodes?.spans || [];
      const { ctx, chartArea, scales } = chart;
      ctx.save();
      ctx.fillStyle = "rgba(192,57,43,0.10)";
      spans.forEach(span => {
        const left = Math.max(chartArea.left, scales.x.getPixelForValue(span.start));
        const right = Math.min(chartArea.right, scales.x.getPixelForValue(span.end));
        if (right >= chartArea.left && left <= chartArea.right) {
          ctx.fillRect(left, chartArea.top, Math.max(right - left, 2), chartArea.bottom - chartArea.top);
        }
      });
      ctx.restore();
    }
  };
  clinician.chart = new Chart(document.querySelector("#clinician-trend-chart"), {
    type: "line",
    plugins: [plugin],
    data: { datasets: [
      { key: "observed", label: "Observed", data: [], borderColor: "#0E6B7A", borderWidth: 2, pointRadius: 2 },
      { key: "expected", label: "Expected", data: [], borderColor: "#7A8FA0", borderWidth: 2, borderDash: [7,5], pointRadius: 0 },
      { key: "range-upper", label: "Usual range", data: [], borderColor: "#5CC8C1", borderWidth: 1, borderDash: [4,4], pointRadius: 0, fill: "-1", backgroundColor: "rgba(92,200,193,0.18)" },
      { key: "range-lower", label: "Usual lower bound", data: [], borderColor: "#5CC8C1", borderWidth: 1, borderDash: [4,4], pointRadius: 0 },
      { key: "fixed-line", label: "38.0 C", data: [], borderColor: "rgba(192,57,43,0.70)", borderWidth: 1.5, borderDash: [6,5], pointRadius: 0 },
      { key: "fixed-alert", label: "Fixed alert", data: [], showLine: false, pointStyle: "triangle", pointRadius: 7, backgroundColor: "#C0392B", borderColor: "#C0392B" },
      { key: "personalized-alert", label: "Personalized alert", data: [], showLine: false, pointStyle: "rectRot", pointRadius: 7, backgroundColor: "#B26A00", borderColor: "#B26A00" }
    ] },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      interaction: { intersect: false, mode: "index" },
      plugins: { legend: { display: false }, clinicianEpisodes: { spans: [] } },
      scales: {
        x: { type: "linear", title: { display: true, text: "Reading time" }, grid: { color: "#E3EEF2" }, ticks: { font: { family: '-apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif' }, maxTicksLimit: 8, callback: value => formatTime(clinician.readings[Math.round(value)]?.timestamp) } },
        y: { title: { display: true, text: "Temperature (C)" }, grid: { color: "#E3EEF2" }, ticks: { font: { family: '-apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif' }, callback: value => `${Number(value).toFixed(1)} C` } }
      }
    }
  });
  const legend = document.querySelector("#clinician-legend");
  legend.replaceChildren();
  for (const dataset of clinician.chart.data.datasets) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "legend-button";
    button.dataset.key = dataset.key;
    button.setAttribute("aria-pressed", "true");
    button.textContent = dataset.label;
    button.addEventListener("click", () => {
      const index = clinician.chart.data.datasets.indexOf(dataset);
      const visible = button.getAttribute("aria-pressed") !== "true";
      button.setAttribute("aria-pressed", String(visible));
      clinician.chart.setDatasetVisibility(index, visible);
      clinician.chart.update("none");
    });
    legend.append(button);
  }
}

function updateChart() {
  initializeChart();
  const readings = clinician.readings;
  const datasets = new Map(clinician.chart.data.datasets.map(item => [item.key, item]));
  datasets.get("observed").data = readings.map((row, index) => ({ x: index, y: row.temperature_c }));
  datasets.get("expected").data = readings.map((row, index) => ({ x: index, y: row.expected_temp }));
  datasets.get("range-upper").data = readings.map((row, index) => ({ x: index, y: row.expected_temp + 3 * clinician.residualSd }));
  datasets.get("range-lower").data = readings.map((row, index) => ({ x: index, y: row.expected_temp - 3 * clinician.residualSd }));
  datasets.get("fixed-line").data = readings.map((_, index) => ({ x: index, y: 38 }));
  const fixed = [], personalized = [];
  readings.forEach((row, index) => {
    if (index === 0) return;
    if (row.fixed_state === "Fever" && readings[index - 1].fixed_state !== "Fever") fixed.push({ x: index, y: row.temperature_c });
    const previous = readings[index - 1].personalized_state;
    if ((previous === "Normal" && ["Watch","Fever"].includes(row.personalized_state)) || (previous === "Watch" && row.personalized_state === "Fever")) {
      personalized.push({ x: index, y: row.temperature_c });
    }
  });
  datasets.get("fixed-alert").data = fixed;
  datasets.get("personalized-alert").data = personalized;
  clinician.chart.options.scales.x.max = Math.max(readings.length - 1, 1);
  clinician.chart.options.plugins.clinicianEpisodes.spans = episodeSpans(readings);
  clinician.chart.update("none");
}

function runIsAtOrAbove(values, threshold) {
  return values.filter(value => value >= threshold).length;
}

function firstGroundTruthAlert(readings, detector) {
  const firstFeverIndex = readings.findIndex(row => row.fever_label === 1);
  if (firstFeverIndex < 0) return null;
  for (let index = firstFeverIndex; index < readings.length; index += 1) {
    const row = readings[index];
    if (detector === "fixed" && row.fixed_state === "Fever") return (new Date(row.timestamp) - new Date(readings[firstFeverIndex].timestamp)) / 60000;
    if (detector === "personalized" && ["Watch","Fever"].includes(row.personalized_state)) return (new Date(row.timestamp) - new Date(readings[firstFeverIndex].timestamp)) / 60000;
  }
  return null;
}

function tile(title, value) {
  return `<article class="card clinician-tile"><span>${title}</span><strong>${value}</strong></article>`;
}

function renderSummary() {
  const readings = clinician.readings;
  const max = readings.length ? Math.max(...readings.map(row => row.temperature_c)) : 0;
  const feverHours = runIsAtOrAbove(readings.map(row => row.temperature_c), 38) * 0.5;
  const outside = readings.filter(row => Math.abs(row.z) > clinician.config?.watch_z).length * 0.5;
  const watchEvents = readings.filter((row, index) => index && row.personalized_state === "Watch" && readings[index - 1].personalized_state !== "Watch").length;
  const feverEvents = readings.filter((row, index) => index && row.personalized_state === "Fever" && readings[index - 1].personalized_state !== "Fever").length;
  let groundTruth = "";
  if (readings.some(row => Object.prototype.hasOwnProperty.call(row, "fever_label"))) {
    const fixed = firstGroundTruthAlert(readings, "fixed");
    const personalized = firstGroundTruthAlert(readings, "personalized");
    groundTruth = tile("Time to alert", `Fixed ${fixed == null ? "—" : `${fixed.toFixed(0)} min`}<br>Personalized ${personalized == null ? "—" : `${personalized.toFixed(0)} min`}`);
  }
  document.querySelector("#clinician-summary-tiles").innerHTML =
    tile("Maximum temperature", `${max.toFixed(1)} C`) +
    tile("Hours ≥ 38.0 C", `${feverHours.toFixed(1)} h`) +
    tile("Hours outside usual range", `${outside.toFixed(1)} h`) +
    tile("Watch events", String(watchEvents)) +
    tile("Fever events", String(feverEvents)) +
    groundTruth;
}

async function deliverAlertLog(reading, level, detector) {
  const key = `${reading.timestamp}:${level}:${detector}`;
  try {
    const result = await clinicianRequest("/alert", {
      method: "POST",
      body: JSON.stringify({
        child_id: document.querySelector("#clinician-child").value,
        level,
        temperature: reading.temperature_c,
        message: `${level} state detected for this monitoring window.`,
        timestamp: reading.timestamp
      })
    });
    return `${result.sent ? "Sent" : "Not sent"}: ${result.reason}`;
  } catch (error) {
    return `Error: ${error.message}`;
  }
}

async function renderAlertLog() {
  const readings = clinician.readings;
  const alerts = [];
  readings.forEach((reading, index) => {
    if (index === 0) return;
    if (reading.fixed_state === "Fever" && readings[index - 1].fixed_state !== "Fever") alerts.push({ reading, level: "Fever", detector: "Fixed 38 C" });
    const previous = readings[index - 1].personalized_state;
    if ((previous === "Normal" && ["Watch","Fever"].includes(reading.personalized_state)) || (previous === "Watch" && reading.personalized_state === "Fever")) {
      alerts.push({ reading, level: reading.personalized_state, detector: "Personalized" });
    }
  });
  const sorted = [...alerts].sort((a, b) => clinician.sortAscending
    ? new Date(a.reading.timestamp) - new Date(b.reading.timestamp)
    : new Date(b.reading.timestamp) - new Date(a.reading.timestamp));
  clinician.alerts = sorted;
  const body = document.querySelector("#clinician-alert-log");
  body.replaceChildren();
  for (const alert of sorted) {
    const row = document.createElement("tr");
    const difference = alert.reading.temperature_c - alert.reading.expected_temp;
    row.innerHTML = `<td>${formatTime(alert.reading.timestamp)}</td><td>${levelBadge(alert.level)}</td><td>${alert.reading.temperature_c.toFixed(1)} C</td><td>${difference >= 0 ? "+" : ""}${difference.toFixed(2)} C</td><td>${alert.detector}</td><td class="clinician-delivery">Not requested</td>`;
    body.append(row);
  }
}

async function loadClinician() {
  const child = document.querySelector("#clinician-child").value;
  const start = Number(document.querySelector("#clinician-start").value);
  const days = Number(document.querySelector("#clinician-length").value);
  const error = document.querySelector("#clinician-error");
  error.hidden = true;
  try {
    const result = await clinicianRequest(`/readings?child_id=${encodeURIComponent(child)}&start_day=${start}&days=${days}`);
    clinician.readings = result.readings;
    clinician.residualSd = result.residual_sd;
    document.querySelector("#clinician-patient").textContent = `Patient: ${child}`;
    document.querySelector("#clinician-source").textContent = "Simulated dataset";
    document.querySelector("#clinician-window").textContent = `Window: days ${start}–${start + days - 1}`;
    renderSummary();
    updateChart();
    await renderAlertLog();
  } catch (cause) {
    error.textContent = cause.message;
    error.hidden = false;
  }
}

async function initializeClinician() {
  const childSelect = document.querySelector("#clinician-child");
  const startSelect = document.querySelector("#clinician-start");
  for (let day = 8; day <= 30; day += 1) startSelect.append(new Option(`Day ${day}`, String(day)));
  startSelect.value = "8";
  try {
    clinician.children = await clinicianRequest("/children");
    childSelect.replaceChildren();
    clinician.children.forEach(child => childSelect.append(new Option(child.child_id, child.child_id)));
    childSelect.value = clinician.children[0]?.child_id || "";
    clinician.config = await clinicianRequest("/config/detector");
    document.querySelector("#clinician-config").innerHTML =
      `<p><strong>Fixed rule:</strong> Fever at 38.0 C or higher.</p>` +
      `<p><strong>Watch:</strong> z-score at least ${clinician.config.watch_z} and difference at least ${clinician.config.watch_min_dev_c} C.</p>` +
      `<p><strong>Fever:</strong> z-score at least ${clinician.config.fever_z} and difference at least ${clinician.config.fever_min_dev_c} C for ${clinician.config.consecutive_readings} readings.</p>` +
      `<p><strong>Rise:</strong> increase of at least ${clinician.config.rise_threshold_c} C over ${clinician.config.rise_hours} hours can trigger Watch.</p>`;
  } catch (error) {
    document.querySelector("#clinician-error").textContent = error.message;
    document.querySelector("#clinician-error").hidden = false;
  }
  await loadClinician();
}

document.querySelector("#clinician-child").addEventListener("change", () => void loadClinician());
document.querySelector("#clinician-start").addEventListener("change", () => void loadClinician());
document.querySelector("#clinician-length").addEventListener("change", () => void loadClinician());
document.querySelector("#clinician-sort-time").addEventListener("click", () => {
  clinician.sortAscending = !clinician.sortAscending;
  void renderAlertLog();
});
document.querySelector("#clinician-print").addEventListener("click", () => window.print());
window.addEventListener("clinician-resize", () => {
  if (clinician.chart) clinician.chart.resize();
});

initializeChart();
applyChartTheme(clinician.chart);
window.addEventListener("schm-theme-change", () => applyChartTheme(clinician.chart));
void initializeClinician();
