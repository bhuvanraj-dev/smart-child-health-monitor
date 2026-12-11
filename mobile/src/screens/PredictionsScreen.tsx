import React, { useEffect, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { TemperatureChart } from "../components/TemperatureChart";
import { useAuth } from "../context/AuthContext";
import { api } from "../services/api";
import { cardShadowStyle, useTheme } from "../theme/ThemeProvider";
import { CohortPredictionsResponse } from "../types/health";

export const PredictionsScreen: React.FC = () => {
  const { palette } = useTheme();
  const { selectedChildId, setSelectedChildId } = useAuth();
  const [horizon, setHorizon] = useState<6 | 12 | 24>(12);
  const [cohort, setCohort] = useState<CohortPredictionsResponse | null>(null);
  const [loadingPred, setLoadingPred] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shadow = cardShadowStyle(palette);

  const load = async (targetHorizon: 6 | 12 | 24 = horizon) => {
    setError(null);
    setLoadingPred(true);
    try {
      const res = await api.getPredictions(targetHorizon);
      setCohort(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load predictions.");
    } finally {
      setLoadingPred(false);
    }
  };

  useEffect(() => {
    void load(horizon);
  }, [horizon]);

  const active =
    cohort?.children.find((c) => c.child_id === selectedChildId) ||
    cohort?.highest_risk_child ||
    cohort?.children[0] ||
    null;

  const trajectoryPoints = (active?.trajectory || []).map((pt) => ({
    label: `+${pt.hours_ahead}h`,
    value: pt.predicted_temp_c,
    baseline: pt.expected_baseline_c,
  }));

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: palette.background }}
      contentContainerStyle={styles.container}
    >
      <Text style={[styles.heading, { color: palette.heading }]}>Fever Predictions</Text>

      <View style={[styles.notice, { backgroundColor: palette.watchTint, borderColor: palette.watch }]}>
        <Text style={{ color: palette.watch, fontSize: 12, fontWeight: "700" }}>
          Experimental Forecast (Not Clinically Validated): Chronologically validated on 10 synthetic children (Days 8–20 train → Days 21–30 test).
        </Text>
      </View>

      <View style={styles.horizonRow}>
        {([6, 12, 24] as const).map((h) => {
          const activeH = horizon === h;
          return (
            <TouchableOpacity
              key={h}
              onPress={() => setHorizon(h)}
              style={[
                styles.pill,
                {
                  borderColor: activeH ? palette.primary : palette.border,
                  backgroundColor: activeH ? palette.primary : palette.surface,
                },
              ]}
            >
              <Text style={{ color: activeH ? palette.primaryText : palette.text, fontWeight: "700" }}>
                {h}h Horizon
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {loadingPred && <ActivityIndicator size="small" color={palette.primary} />}
      {error && (
        <View style={[styles.notice, { backgroundColor: palette.feverTint, borderColor: palette.fever }]}>
          <Text style={{ color: palette.fever, fontWeight: "700" }}>{error}</Text>
          <TouchableOpacity onPress={() => void load(horizon)} style={{ marginTop: 4 }}>
            <Text style={{ color: palette.primary, fontWeight: "800" }}>Retry</Text>
          </TouchableOpacity>
        </View>
      )}

      {active && (
        <>
          <View style={[styles.card, shadow, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={[styles.cardTitle, { color: palette.heading }]}>
              {active.display_name} ({active.child_id})
            </Text>
            <Text style={[styles.riskBig, { color: active.risk_category === "High" || active.risk_category === "Elevated" ? palette.fever : palette.primary }]}>
              {active.risk_percent != null ? `${active.risk_percent}%` : "Insufficient"} · {active.risk_category}
            </Text>
            <Text style={{ color: palette.text }}>
              Threshold status: {active.threshold_state} • Trend: {active.current_trend}
            </Text>
            <Text style={{ color: palette.muted, fontSize: 12 }}>
              Predicted range: {active.predicted_range_c ? `${active.predicted_range_c[0]} – ${active.predicted_range_c[1]} °C` : "—"} (confidence: {active.confidence})
            </Text>
          </View>

          <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={[styles.cardTitle, { color: palette.heading }]}>Forecast Trajectory</Text>
            <TemperatureChart points={trajectoryPoints} />
          </View>

          <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={[styles.cardTitle, { color: palette.heading }]}>Contributing Factors</Text>
            {active.contributing_factors.length === 0 ? (
              <Text style={{ color: palette.muted }}>{active.reason || "Insufficient readings."}</Text>
            ) : (
              active.contributing_factors.map((f) => (
                <Text key={f.feature} style={{ color: palette.text, fontSize: 13 }}>
                  • {f.label}: {f.value} ({f.direction === "increases_risk" ? "↑" : "↓"})
                </Text>
              ))
            )}
            <Text style={{ color: palette.muted, fontSize: 12, marginTop: 4 }}>
              Historical episodes: {active.historical_episodes.count} (avg {active.historical_episodes.avg_duration_hours}h)
            </Text>
          </View>
        </>
      )}

      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.cardTitle, { color: palette.heading }]}>All Children Risk Ranking</Text>
        {(cohort?.children || []).map((c) => (
          <TouchableOpacity
            key={c.child_id}
            onPress={() => setSelectedChildId(c.child_id)}
            style={[styles.rankRow, { borderBottomColor: palette.border }]}
          >
            <Text style={{ color: palette.heading, fontWeight: "700" }}>{c.display_name}</Text>
            <Text style={{ color: palette.primary, fontWeight: "700" }}>
              {c.risk_percent != null ? `${c.risk_percent}% (${c.risk_category})` : "Insufficient"}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { padding: 16, gap: 14 },
  heading: { fontSize: 24, fontWeight: "700" },
  notice: { borderWidth: 1, borderRadius: 12, padding: 12 },
  horizonRow: { flexDirection: "row", gap: 10 },
  pill: { flex: 1, borderWidth: 1, borderRadius: 999, paddingVertical: 10, alignItems: "center" },
  card: { borderWidth: 1, borderRadius: 16, padding: 16, gap: 8 },
  cardTitle: { fontSize: 17, fontWeight: "700" },
  riskBig: { fontSize: 32, fontWeight: "700" },
  rankRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 8, borderBottomWidth: 1 },
});
