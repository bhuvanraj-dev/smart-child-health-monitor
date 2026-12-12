import { applyChartTheme } from "./theme.js";

const API_BASE_URL = window.location.origin === "http://localhost:8000"
  ? "http://localhost:8001"
  : "https://smart-child-health-monitor-lh70.onrender.com";

const state = {
  children: [],
  presets: [],
  readings: [],
  residualSd: 0,
  position: 0,
  playing: false,
  timer: 0,
  chart: null,
  pushToken: "",
  pushEnabled: false,
  pushMessaging: null,
  alertDeliveries: new Map()
};

async function request(path, options = {}) {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers }
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw new Error(detail.detail || `Request failed (${response.status}).`);
  }
  return response.json();
}

function formatTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? String(value) : date.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function statusBadge(stateName) {
  const normalized = stateName.toLowerCase();
  const shape = normalized === "normal" ? "✓" : normalized === "watch" ? "△" : "!";
  return `<span class="status-badge status-${normalized}" aria-label="${stateName} status"><span aria-hidden="true">${shape}</span>${stateName}</span>`;
}

function levelBadge(level) {
  const normalized = String(level).toLowerCase();
  const shape = normalized === "normal" ? "✓" : normalized === "watch" ? "△" : "!";
  return `<span class="level-badge status-${normalized}" aria-label="${level}"><span aria-hidden="true">${shape}</span>${level}</span>`;
}

async function loadChildren() {
  const childSelect = document.querySelector("#parent-child");
  const presetSelect = document.querySelector("#parent-scenario");
  const error = document.querySelector("#parent-error");
  try {
    const [children, presets] = await Promise.all([
      request("/children"),
      request("/demo-presets")
    ]);
    state.children = children;
    state.presets = presets.presets;

    childSelect.replaceChildren();
    for (const child of children) {
      childSelect.append(new Option(
        `${child.child_id} — usual ${child.mean_healthy_temp.toFixed(2)} C`,
        child.child_id
      ));
    }
    presetSelect.replaceChildren();
    for (const [index, preset] of state.presets.entries()) {
      presetSelect.append(new Option(preset.label, String(index)));
    }
    if (state.presets.length) {
      applyPreset(state.presets[0]);
    } else if (children.length) {
      await loadReadings(children[0].child_id, 8, 7);
    }
  } catch (cause) {
    error.textContent = `Could not load Parent view: ${cause.message}`;
    error.hidden = false;
  }
}

async function applyPreset(preset) {
  if (!preset) return;
  document.querySelector("#parent-child").value = preset.child_id;
  await loadReadings(preset.child_id, preset.start_day, preset.days);
}

async function loadReadings(childId, startDay, days) {
  const error = document.querySelector("#parent-error");
  error.hidden = true;
  try {
    const result = await request(
      `/readings?child_id=${encodeURIComponent(childId)}&start_day=${startDay}&days=${days}`
    );
    state.readings = result.readings;
    state.residualSd = result.residual_sd;
    state.position = 0;
    const slider = document.querySelector("#parent-slider");
    slider.max = String(Math.max(state.readings.length - 1, 0));
    slider.value = "0";
    if (!state.readings.length) {
      error.textContent = "No readings are available for this selection.";
      error.hidden = false;
    }
    update();
  } catch (cause) {
    state.readings = [];
    error.textContent = cause.message;
    error.hidden = false;
  }
}

function createChart() {
  if (state.chart) return;
  const feverPlugin = {
    id: "parentFeverEpisodes",
    beforeDatasetsDraw(chart) {
      const spans = chart.options.plugins.parentFeverEpisodes?.spans || [];
      const { ctx, chartArea, scales } = chart;
      ctx.save();
      ctx.fillStyle = "rgba(192,57,43,0.10)";
      for (const span of spans) {
        const left = Math.max(chartArea.left, scales.x.getPixelForValue(span.start));
        const right = Math.min(chartArea.right, scales.x.getPixelForValue(span.end));
        if (right >= chartArea.left && left <= chartArea.right) {
          ctx.fillRect(left, chartArea.top, Math.max(right - left, 2), chartArea.bottom - chartArea.top);
        }
      }
      ctx.restore();
    }
  };
  state.chart = new Chart(document.querySelector("#parent-temperature-chart"), {
    type: "line",
    data: {
      datasets: [
        { label: "Temperature", data: [], borderColor: "#0E6B7A", borderWidth: 2, pointRadius: 2, tension: 0.12 },
        { label: "Usual range", data: [], borderColor: "#5CC8C1", borderWidth: 1, borderDash: [4, 4], pointRadius: 0, fill: "-1", backgroundColor: "rgba(92,200,193,0.18)" },
        { label: "Usual lower range", data: [], borderColor: "#5CC8C1", borderWidth: 1, borderDash: [4, 4], pointRadius: 0 },
        { label: "38.0 C", data: [], borderColor: "rgba(192,57,43,0.70)", borderWidth: 1.5, borderDash: [6, 5], pointRadius: 0 }
      ]
    },
    plugins: [feverPlugin],
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { intersect: false, mode: "index" },
      plugins: {
        legend: { position: "bottom" },
        parentFeverEpisodes: { spans: [] },
        tooltip: {
          callbacks: {
            title: items => formatTime(state.readings[Math.round(items[0]?.parsed.x)]?.timestamp)
          }
        }
      },
      scales: {
        x: {
          type: "linear",
          title: { display: true, text: "Reading in window" },
          grid: { color: "#E3EEF2" },
          ticks: {
            font: { family: '-apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif' },
            maxTicksLimit: 7,
            callback: value => {
              const reading = state.readings[Math.round(value)];
              return reading ? formatTime(reading.timestamp) : "";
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
}

function findFeverSpans(readings) {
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

function updateChart() {
  createChart();
  const visible = state.readings.slice(0, state.position + 1);
  const datasets = state.chart.data.datasets;
  datasets[0].data = visible.map((reading, index) => ({ x: index, y: reading.temperature_c }));
  datasets[1].data = visible.map((reading, index) => ({ x: index, y: reading.expected_temp + 3 * state.residualSd }));
  datasets[2].data = visible.map((reading, index) => ({ x: index, y: reading.expected_temp - 3 * state.residualSd }));
  datasets[3].data = visible.map((_, index) => ({ x: index, y: 38 }));
  state.chart.options.scales.x.max = Math.max(state.readings.length - 1, 1);
  state.chart.options.plugins.parentFeverEpisodes.spans = findFeverSpans(visible);
  state.chart.update("none");
}

function getTrend(currentIndex) {
  if (currentIndex === 0) return "steady";
  const current = state.readings[currentIndex].temperature_c;
  const previous = state.readings[currentIndex - 1].temperature_c;
  if (current > previous + 0.1) return "rising";
  if (current < previous - 0.1) return "falling";
  return "steady";
}

async function updateAdvice(reading) {
  const textNode = document.querySelector("#parent-advice-text");
  const sourceNode = document.querySelector("#parent-advice-source");
  const safetyNode = document.querySelector("#parent-advice-safety");
  const stateName = reading.personalized_state;
  if (stateName === "Normal") {
    textNode.textContent = "Keep the normal routine and monitor if anything changes.";
    sourceNode.textContent = "Neutral guidance";
    safetyNode.textContent = "No alert: this reading is within the simulated detector's Normal state.";
    return;
  }
  const hour = new Date(reading.timestamp).getHours();
  const timeOfDay = hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening";
  const index = state.position;
  const deviation = reading.temperature_c - reading.expected_temp;
  try {
    const advice = await request(
      `/advice?level=${encodeURIComponent(stateName)}&temperature=${reading.temperature_c}`
      + `&deviation=${deviation}&expected_temp=${reading.expected_temp}`
      + `&time_of_day=${timeOfDay}&trend=${getTrend(index)}`
    );
    textNode.textContent = advice.text;
    sourceNode.textContent = advice.source === "llm" ? "LLM, safety-checked" : "Template";
    safetyNode.textContent = advice.fallback_reason
      ? `Fallback: ${advice.fallback_reason}`
      : advice.source === "llm"
        ? "Safety checks passed."
        : "Template guidance. Safety checks passed.";
  } catch (cause) {
    textNode.textContent = "Could not load guidance.";
    sourceNode.textContent = "Unavailable";
    safetyNode.textContent = cause.message;
  }
}

function renderAlerts() {
  const list = document.querySelector("#parent-alerts");
  const empty = document.querySelector("#parent-alerts-empty");
  list.replaceChildren();
  const alerts = [];
  for (let index = 1; index <= state.position; index += 1) {
    const previous = state.readings[index - 1].personalized_state;
    const current = state.readings[index].personalized_state;
    if (
      (previous === "Normal" && ["Watch", "Fever"].includes(current))
      || (previous === "Watch" && current === "Fever")
    ) {
      alerts.push({ index, reading: state.readings[index], level: current });
    }
  }
  empty.hidden = alerts.length > 0;
  for (const alert of alerts.reverse()) {
    const item = document.createElement("li");
    item.className = "alert-item";
    const heading = document.createElement("div");
    heading.className = "alert-heading";
    const time = document.createElement("strong");
    time.textContent = formatTime(alert.reading.timestamp);
    heading.append(time);
    heading.insertAdjacentHTML("beforeend", levelBadge(alert.level));
    const temp = document.createElement("span");
    temp.textContent = `${alert.reading.temperature_c.toFixed(1)} C`;
    heading.append(temp);
    item.append(heading);

    const message = document.createElement("p");
    message.className = "alert-message";
    const key = `${alert.reading.timestamp}:${alert.level}`;
    message.textContent = state.alertDeliveries.get(key)?.message || "Personalized detector alert.";
    item.append(message);

    if (document.querySelector("#parent-push-toggle").checked) {
      const delivery = document.createElement("p");
      delivery.className = "delivery-result";
      delivery.textContent = state.alertDeliveries.get(key)?.delivery || "Push request pending.";
      item.append(delivery);
    }
    list.append(item);
  }
  for (const alert of alerts) void deliverAlert(alert);
}

async function deliverAlert(alert) {
  const key = `${alert.reading.timestamp}:${alert.level}`;
  if (state.alertDeliveries.has(key)) return;
  try {
    const advice = await request(
      `/advice?level=${encodeURIComponent(alert.level)}`
      + `&temperature=${alert.reading.temperature_c}`
      + `&deviation=${alert.reading.temperature_c - alert.reading.expected_temp}`
      + `&expected_temp=${alert.reading.expected_temp}`
      + `&time_of_day=unspecified&trend=${getTrend(alert.index)}`
    );
    const result = document.querySelector("#parent-push-toggle").checked
      ? await request("/alert", {
          method: "POST",
          body: JSON.stringify({
            child_id: document.querySelector("#parent-child").value,
            level: alert.level,
            temperature: alert.reading.temperature_c,
            message: advice.text,
            timestamp: alert.reading.timestamp
          })
        })
      : null;
    state.alertDeliveries.set(key, {
      message: advice.text,
      delivery: result ? `${result.sent ? "Sent" : "Not sent"}: ${result.reason}` : "Push not requested."
    });
  } catch (cause) {
    state.alertDeliveries.set(key, { message: "Alert message unavailable.", delivery: `Error: ${cause.message}` });
  }
  renderAlerts();
}

function update() {
  if (!state.readings.length) return;
  state.position = Math.min(Number(document.querySelector("#parent-slider").value), state.readings.length - 1);
  const reading = state.readings[state.position];
  const status = document.querySelector("#parent-status-badge");
  status.innerHTML = statusBadge(reading.personalized_state);
  document.querySelector("#parent-temperature").textContent = reading.temperature_c.toFixed(1);
  document.querySelector("#parent-usual").textContent = `${reading.expected_temp.toFixed(2)} C`;
  const difference = reading.temperature_c - reading.expected_temp;
  document.querySelector("#parent-difference").textContent =
    `${difference >= 0 ? "+" : ""}${difference.toFixed(2)} C`;
  document.querySelector("#parent-reading-time").textContent = formatTime(reading.timestamp);
  document.querySelector("#parent-fixed-state").textContent =
    `Fixed 38 C rule: ${reading.fixed_state}`;
  document.querySelector("#parent-summary").textContent =
    Math.abs(difference) < 0.4
      ? "Within this child's usual pattern."
      : difference > 0
        ? "Higher than this child's usual pattern."
        : "Lower than this child's usual pattern.";
  document.querySelector("#parent-time").textContent =
    `${state.position + 1} of ${state.readings.length} · ${formatTime(reading.timestamp)}`;
  updateChart();
  void updateAdvice(reading);
  renderAlerts();
}

function stopPlayback() {
  state.playing = false;
  window.clearInterval(state.timer);
  document.querySelector("#parent-play").textContent = "Play";
}

function startPlayback() {
  if (!state.readings.length) return;
  if (state.position >= state.readings.length - 1) {
    state.position = 0;
  }
  state.playing = true;
  document.querySelector("#parent-play").textContent = "Pause";
  state.timer = window.setInterval(() => {
    if (!state.playing) return;
    const slider = document.querySelector("#parent-slider");
    if (state.position >= state.readings.length - 1) {
      stopPlayback();
      return;
    }
    state.position += 1;
    slider.value = String(state.position);
    update();
  }, window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 1500 : 800);
}

async function enablePush() {
  const childId = document.querySelector("#parent-child").value;
  const status = document.querySelector("#parent-push-status");
  if (!childId) throw new Error("Choose a child before enabling push notifications.");
  if (!("Notification" in window) || !("serviceWorker" in navigator)) {
    throw new Error("This browser does not support web push notifications.");
  }
  status.textContent = "Requesting notification permission…";
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error(`Notification permission ${permission}.`);
  const registration = await navigator.serviceWorker.register("./firebase-messaging-sw.js");
  await navigator.serviceWorker.ready;
  if (typeof firebaseConfig === "undefined" || !window.VAPID_KEY) {
    throw new Error("Firebase configuration and VAPID key are required.");
  }
  const [{ initializeApp, getApp }, { getMessaging, getToken }] = await Promise.all([
    import("https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js"),
    import("https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging.js")
  ]);
  let app;
  try {
    app = getApp();
  } catch (error) {
    app = initializeApp(firebaseConfig);
  }
  const messaging = getMessaging(app);
  const token = await getToken(messaging, {
    vapidKey: window.VAPID_KEY,
    serviceWorkerRegistration: registration
  });
  if (!token) throw new Error("Firebase did not return a registration token.");
  state.pushToken = token;
  state.pushMessaging = messaging;
  state.pushEnabled = true;
  await request("/register-token", {
    method: "POST",
    body: JSON.stringify({ child_id: childId, token })
  });
  status.textContent = `Push enabled for ${childId}.`;
}

document.querySelector("#parent-slider").addEventListener("input", () => {
  stopPlayback();
  update();
});
document.querySelector("#parent-play").addEventListener("click", () => {
  state.playing ? stopPlayback() : startPlayback();
});
document.querySelector("#parent-child").addEventListener("change", async event => {
  const preset = state.presets.find(item => item.child_id === event.currentTarget.value);
  if (preset) {
    document.querySelector("#parent-scenario").value = String(state.presets.indexOf(preset));
  }
  const selectedPreset = preset || { start_day: 8, days: 7 };
  await loadReadings(event.currentTarget.value, selectedPreset.start_day, selectedPreset.days);
});
document.querySelector("#parent-scenario").addEventListener("change", event => {
  void applyPreset(state.presets[Number(event.currentTarget.value)]);
});
document.querySelector("#parent-enable-push").addEventListener("click", async event => {
  event.currentTarget.disabled = true;
  try {
    await enablePush();
  } catch (cause) {
    document.querySelector("#parent-push-status").textContent = `Push setup failed: ${cause.message}`;
  } finally {
    event.currentTarget.disabled = false;
  }
});
document.querySelector("#parent-push-toggle").addEventListener("change", () => {
  renderAlerts();
});

createChart();
applyChartTheme(state.chart);
window.addEventListener("schm-theme-change", () => applyChartTheme(state.chart));
void loadChildren();
