import React, { useEffect, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { TemperatureChart } from "../components/TemperatureChart";
import { useAuth } from "../context/AuthContext";
import { api } from "../services/api";
import { cardShadowStyle, useTheme } from "../theme/ThemeProvider";
import { AnalyticsResponse, ReadingEvaluation } from "../types/health";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const HistoryScreen: React.FC = () => {
  const { palette } = useTheme();
  const { childrenList, selectedChildId } = useAuth();
  const activeChild = childrenList.find((c) => c.child_id === selectedChildId) || childrenList[0] || null;
  const childId = activeChild?.child_id || "";

  const [days, setDays] = useState<1 | 7 | 30>(7);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [loadingHist, setLoadingHist] = useState(false);
  const [histError, setHistError] = useState<string | null>(null);
  const [readings, setReadings] = useState<ReadingEvaluation[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);
  const shadow = cardShadowStyle(palette);

  const loadHistory = async () => {
    if (!childId) return;
    const startTrimmed = startDate.trim();
    const endTrimmed = endDate.trim();
    if (startTrimmed && !DATE_RE.test(startTrimmed)) {
      setHistError("Enter Start Date in YYYY-MM-DD format.");
      return;
    }
    if (endTrimmed && !DATE_RE.test(endTrimmed)) {
      setHistError("Enter End Date in YYYY-MM-DD format.");
      return;
    }
    if (startTrimmed && endTrimmed && startTrimmed > endTrimmed) {
      setHistError("Start Date must be on or before End Date.");
      return;
    }

    setLoadingHist(true);
    setHistError(null);
    try {
      const hasCustomRange = Boolean(startTrimmed || endTrimmed);
      const effectiveDays = hasCustomRange ? 365 : days;
      const period = effectiveDays === 1 ? "daily" : effectiveDays <= 7 ? "daily" : "weekly";
      const startIso = startTrimmed ? `${startTrimmed}T00:00:00Z` : undefined;
      const endIso = endTrimmed ? `${endTrimmed}T23:59:59Z` : undefined;
      const [detail, an] = await Promise.all([
        api.getChildDetail(childId, effectiveDays),
        api.getAnalytics(childId, period, startIso, endIso),
      ]);
      setReadings(detail.readings);
      setAnalytics(an);
    } catch (err) {
      setHistError(err instanceof Error ? err.message : "Could not load history.");
    } finally {
      setLoadingHist(false);
    }
  };

  useEffect(() => {
    void loadHistory();
  }, [childId, days]);

  const startValid = DATE_RE.test(startDate.trim());
  const endValid = DATE_RE.test(endDate.trim());
  const filteredReadings = readings.filter((r) => {
    if (startValid && r.timestamp < `${startDate.trim()}T00:00:00`) return false;
    if (endValid && r.timestamp > `${endDate.trim()}T23:59:59`) return false;
    return true;
  });

  const temps = filteredReadings.map((r) => r.temperature_c);
  const minTemp = temps.length ? Math.min(...temps).toFixed(1) : "—";
  const maxTemp = temps.length ? Math.max(...temps).toFixed(1) : "—";
  const avgTemp = temps.length
    ? (temps.reduce((a, b) => a + b, 0) / temps.length).toFixed(2)
    : "—";

  const chartPoints = filteredReadings.map((r) => ({
    label: new Date(r.timestamp).toLocaleDateString([], { month: "short", day: "numeric" }),
    value: r.temperature_c,
    baseline: r.expected_temp,
  }));

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: palette.background }}
      contentContainerStyle={styles.container}
    >
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <View>
          <Text style={{ color: palette.primary, fontSize: 10, fontWeight: "800", letterSpacing: 1 }}>
            HISTORICAL TEMPERATURE LOGS
          </Text>
          <Text style={[styles.heading, { color: palette.heading }]}>
            {activeChild ? `${activeChild.display_name} History` : "Health History"}
          </Text>
        </View>
        {loadingHist && <ActivityIndicator size="small" color={palette.primary} />}
      </View>
      {histError && (
        <View style={[styles.card, { backgroundColor: palette.feverTint, borderColor: palette.fever }]}>
          <Text style={{ color: palette.fever, fontWeight: "700" }}>{histError}</Text>
          <TouchableOpacity onPress={() => void loadHistory()}>
            <Text style={{ color: palette.primary, fontWeight: "800" }}>Retry</Text>
          </TouchableOpacity>
        </View>
      )}

      <View style={styles.rangeRow}>
        {([
          [1, "24 Hours"],
          [7, "7 Days"],
          [30, "30 Days"],
        ] as const).map(([val, label]) => {
          const active = days === val;
          return (
            <TouchableOpacity
              key={val}
              onPress={() => setDays(val)}
              style={[
                styles.pill,
                {
                  borderColor: active ? palette.primary : palette.border,
                  backgroundColor: active ? palette.primary : palette.surface,
                },
              ]}
            >
              <Text style={{ color: active ? palette.primaryText : palette.text, fontWeight: "700" }}>
                {label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <View style={[styles.card, shadow, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.cardTitle, { color: palette.heading }]}>Date Filters (YYYY-MM-DD)</Text>
        <View style={styles.filterInputs}>
          <TextInput
            value={startDate}
            onChangeText={setStartDate}
            placeholder="Start YYYY-MM-DD"
            placeholderTextColor={palette.muted}
            style={[styles.input, { color: palette.text, borderColor: palette.border, backgroundColor: palette.surfaceSubtle }]}
          />
          <TextInput
            value={endDate}
            onChangeText={setEndDate}
            placeholder="End YYYY-MM-DD"
            placeholderTextColor={palette.muted}
            style={[styles.input, { color: palette.text, borderColor: palette.border, backgroundColor: palette.surfaceSubtle }]}
          />
        </View>
        <TouchableOpacity
          onPress={loadHistory}
          style={[styles.applyBtn, { backgroundColor: palette.primary }]}
        >
          <Text style={{ color: palette.primaryText, fontWeight: "700" }}>Apply Filters</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.statsRow}>
        {[
          ["Min", `${minTemp} °C`],
          ["Mean", `${avgTemp} °C`],
          ["Max", `${maxTemp} °C`],
          ["Readings", String(filteredReadings.length)],
        ].map(([label, val]) => (
          <View key={label} style={[styles.statBox, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={{ color: palette.muted, fontSize: 12 }}>{label}</Text>
            <Text style={{ color: palette.heading, fontSize: 16, fontWeight: "700" }}>{val}</Text>
          </View>
        ))}
      </View>

      <View style={[styles.card, shadow, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.cardTitle, { color: palette.heading }]}>Temperature &amp; Baseline Trend</Text>
        <TemperatureChart points={chartPoints} />
      </View>

      {analytics && (
        <View style={[styles.card, shadow, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <Text style={[styles.cardTitle, { color: palette.heading }]}>Status Summary</Text>
          <Text style={{ color: palette.text }}>
            Normal: {analytics.status_distribution.Normal ?? 0} • Watch: {analytics.status_distribution.Watch ?? 0} • Fever: {analytics.status_distribution.Fever ?? 0}
          </Text>
          <Text style={{ color: palette.muted, fontSize: 12 }}>
            Total alerts in range: {analytics.total_alerts}
          </Text>
        </View>
      )}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { padding: 16, gap: 14 },
  heading: { fontSize: 24, fontWeight: "700" },
  rangeRow: { flexDirection: "row", gap: 10 },
  pill: { flex: 1, borderWidth: 1, borderRadius: 999, paddingVertical: 10, alignItems: "center" },
  card: { borderWidth: 1, borderRadius: 16, padding: 16, gap: 10 },
  cardTitle: { fontSize: 16, fontWeight: "700" },
  filterInputs: { flexDirection: "row", gap: 10 },
  input: { flex: 1, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 9, fontSize: 13 },
  applyBtn: { borderRadius: 10, paddingVertical: 10, alignItems: "center" },
  statsRow: { flexDirection: "row", gap: 8 },
  statBox: { flex: 1, borderWidth: 1, borderRadius: 12, padding: 10, alignItems: "center", gap: 4 },
});
