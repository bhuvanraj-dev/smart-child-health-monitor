import React, { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { TemperatureChart } from "../components/TemperatureChart";
import { useAuth } from "../context/AuthContext";
import { api } from "../services/api";
import { useTheme } from "../theme/ThemeProvider";
import { AnalyticsResponse, ReadingEvaluation } from "../types/health";

export const HistoryScreen: React.FC = () => {
  const { palette } = useTheme();
  const { childrenList, selectedChildId } = useAuth();
  const childId = selectedChildId || childrenList[0]?.child_id || "";

  const [days, setDays] = useState<1 | 7 | 30>(7);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [readings, setReadings] = useState<ReadingEvaluation[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);

  const loadHistory = async () => {
    if (!childId) return;
    try {
      const period = days === 1 ? "daily" : days === 7 ? "daily" : "weekly";
      const startIso = startDate.trim() ? `${startDate.trim()}T00:00:00Z` : undefined;
      const endIso = endDate.trim() ? `${endDate.trim()}T23:59:59Z` : undefined;
      const [detail, an] = await Promise.all([
        api.getChildDetail(childId, days),
        api.getAnalytics(childId, period, startIso, endIso),
      ]);
      setReadings(detail.readings);
      setAnalytics(an);
    } catch {
      // Non-fatal.
    }
  };

  useEffect(() => {
    void loadHistory();
  }, [childId, days]);

  const filteredReadings = readings.filter((r) => {
    if (startDate && r.timestamp < `${startDate}T00:00:00`) return false;
    if (endDate && r.timestamp > `${endDate}T23:59:59`) return false;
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
      <Text style={[styles.heading, { color: palette.heading }]}>Health History</Text>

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

      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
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

      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.cardTitle, { color: palette.heading }]}>Temperature &amp; Baseline Trend</Text>
        <TemperatureChart points={chartPoints} />
      </View>

      {analytics && (
        <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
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
