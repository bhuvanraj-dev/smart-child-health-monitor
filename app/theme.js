/**
 * Centralized theme manager for Smart Child Health Monitor dashboard.
 * Supports "light", "dark", and "system" (prefers-color-scheme) with localStorage persistence.
 */

const STORAGE_KEY = "schm_theme";
const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");

export function getSavedThemePreference() {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === "light" || saved === "dark" || saved === "system") {
      return saved;
    }
  } catch {
    // Ignore storage errors in restricted contexts.
  }
  return "system";
}

export function resolveEffectiveTheme(preference = getSavedThemePreference()) {
  if (preference === "light" || preference === "dark") {
    return preference;
  }
  return mediaQuery.matches ? "dark" : "light";
}

export function getChartPalette() {
  const styles = getComputedStyle(document.documentElement);
  const read = (name, fallback) => styles.getPropertyValue(name).trim() || fallback;
  return {
    text: read("--text", "#1E3A4A"),
    muted: read("--muted", "#5B7482"),
    grid: read("--chart-grid", "#E3EEF2"),
    observed: read("--chart-observed", "#0E6B7A"),
    expected: read("--chart-expected", "#7A8FA0"),
    limit: read("--accent", "#5CC8C1"),
    fixed: read("--chart-fixed", "rgba(192,57,43,0.70)"),
    normal: read("--normal", "#23794A"),
    watch: read("--watch", "#B26A00"),
    fever: read("--fever", "#C0392B"),
    surface: read("--card", "#FFFFFF"),
  };
}

export function applyTheme(preference = getSavedThemePreference(), persist = false) {
  const effective = resolveEffectiveTheme(preference);
  document.documentElement.setAttribute("data-theme", effective);
  document.documentElement.setAttribute("data-theme-preference", preference);

  if (persist) {
    try {
      window.localStorage.setItem(STORAGE_KEY, preference);
    } catch {
      // Ignore storage errors.
    }
  }

  const select = document.querySelector("#theme-select");
  if (select && select.value !== preference) {
    select.value = preference;
  }

  const toggleBtn = document.querySelector("#theme-toggle");
  if (toggleBtn) {
    const isDark = effective === "dark";
    toggleBtn.setAttribute("aria-pressed", String(isDark));
    toggleBtn.textContent = isDark ? "☀ Light mode" : "☾ Dark mode";
  }

  window.dispatchEvent(
    new CustomEvent("schm-theme-change", {
      detail: { preference, effective, palette: getChartPalette() },
    })
  );
  return effective;
}

export function applyChartTheme(chartInstance) {
  if (!chartInstance) return;
  const palette = getChartPalette();
  const scales = chartInstance.options?.scales || {};
  for (const axis of Object.values(scales)) {
    if (!axis) continue;
    if (axis.grid) axis.grid.color = palette.grid;
    if (axis.ticks) axis.ticks.color = palette.muted;
    if (axis.title) axis.title.color = palette.text;
  }
  const legendLabels = chartInstance.options?.plugins?.legend?.labels;
  if (legendLabels) {
    legendLabels.color = palette.text;
  }
  chartInstance.update("none");
}

function initThemeControls() {
  applyTheme(getSavedThemePreference(), false);

  const select = document.querySelector("#theme-select");
  if (select) {
    select.addEventListener("change", (event) => {
      applyTheme(event.currentTarget.value, true);
    });
  }

  const toggleBtn = document.querySelector("#theme-toggle");
  if (toggleBtn) {
    toggleBtn.addEventListener("click", () => {
      const current = resolveEffectiveTheme();
      applyTheme(current === "dark" ? "light" : "dark", true);
    });
  }

  const handleSystemChange = () => {
    if (getSavedThemePreference() === "system") {
      applyTheme("system", false);
    }
  };
  if (typeof mediaQuery.addEventListener === "function") {
    mediaQuery.addEventListener("change", handleSystemChange);
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initThemeControls);
} else {
  initThemeControls();
}
