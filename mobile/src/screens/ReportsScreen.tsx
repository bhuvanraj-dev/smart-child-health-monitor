import React, { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import * as FileSystem from "expo-file-system";
import * as Sharing from "expo-sharing";
import { useAuth } from "../context/AuthContext";
import { api } from "../services/api";
import { useTheme } from "../theme/ThemeProvider";

interface ReportSummary {
  child_id: string;
  display_name: string;
  generated_at: string;
  reading_count: number;
  min_temp: number | null;
  mean_temp: number | null;
  max_temp: number | null;
  sources: string[];
  alerts: Array<{ id: number }>;
}

export const ReportsScreen: React.FC = () => {
  const { palette } = useTheme();
  const { childrenList, selectedChildId } = useAuth();
  const childId = selectedChildId || childrenList[0]?.child_id || "";

  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [summary, setSummary] = useState<ReportSummary | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadSummary = async () => {
    if (!childId) return;
    const params = new URLSearchParams();
    if (startDate.trim()) params.set("start_date", `${startDate.trim()}T00:00:00Z`);
    if (endDate.trim()) params.set("end_date", `${endDate.trim()}T23:59:59Z`);
    const qs = params.toString() ? `?${params.toString()}` : "";
    try {
      const res = await api.request<ReportSummary>(
        `/api/reports/child/${encodeURIComponent(childId)}/summary${qs}`
      );
      setSummary(res);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Could not load summary.");
    }
  };

  useEffect(() => {
    void loadSummary();
  }, [childId]);

  const handleDownloadAndShare = async () => {
    if (!childId) return;
    setStatusMsg("Downloading PDF report…");
    try {
      const url = api.getReportPdfUrl(
        childId,
        startDate.trim() ? `${startDate.trim()}T00:00:00Z` : undefined,
        endDate.trim() ? `${endDate.trim()}T23:59:59Z` : undefined
      );
      const token = api.getAccessToken();
      const targetUri = `${FileSystem.documentDirectory}health-report-${childId}.pdf`;
      const download = await FileSystem.downloadAsync(url, targetUri, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (download.status !== 200) {
        throw new Error(`Report download failed (HTTP ${download.status}).`);
      }
      setStatusMsg(`Saved to ${download.uri}`);
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(download.uri, {
          mimeType: "application/pdf",
          dialogTitle: `Health Report - ${childId}`,
        });
      }
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "PDF download failed.");
    }
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: palette.background }}
      contentContainerStyle={styles.container}
    >
      <Text style={[styles.heading, { color: palette.heading }]}>Health Reports</Text>

      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.cardTitle, { color: palette.heading }]}>Report Date Range</Text>
        <View style={styles.row}>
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
          onPress={loadSummary}
          style={[styles.secondaryBtn, { borderColor: palette.primary }]}
        >
          <Text style={{ color: palette.primary, fontWeight: "700" }}>Refresh Report Preview</Text>
        </TouchableOpacity>
      </View>

      {summary && (
        <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <Text style={[styles.cardTitle, { color: palette.heading }]}>
            {summary.display_name} ({summary.child_id})
          </Text>
          <Text style={{ color: palette.text }}>Stored readings: {summary.reading_count}</Text>
          <Text style={{ color: palette.text }}>
            Min / Mean / Max: {summary.min_temp ?? "—"} / {summary.mean_temp ?? "—"} / {summary.max_temp ?? "—"} °C
          </Text>
          <Text style={{ color: palette.text }}>Alerts in window: {summary.alerts.length}</Text>
          <Text style={{ color: palette.muted, fontSize: 12 }}>
            Data sources: {summary.sources.join(", ") || "None"}
          </Text>
          <TouchableOpacity
            onPress={handleDownloadAndShare}
            style={[styles.primaryBtn, { backgroundColor: palette.primary }]}
          >
            <Text style={{ color: palette.primaryText, fontWeight: "700" }}>
              Download &amp; Share PDF Report
            </Text>
          </TouchableOpacity>
        </View>
      )}

      {statusMsg && (
        <Text style={{ color: palette.muted, fontSize: 13 }}>{statusMsg}</Text>
      )}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { padding: 16, gap: 14 },
  heading: { fontSize: 24, fontWeight: "700" },
  card: { borderWidth: 1, borderRadius: 16, padding: 16, gap: 10 },
  cardTitle: { fontSize: 17, fontWeight: "700" },
  row: { flexDirection: "row", gap: 10 },
  input: { flex: 1, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 9, fontSize: 13 },
  secondaryBtn: { borderWidth: 1, borderRadius: 10, paddingVertical: 10, alignItems: "center" },
  primaryBtn: { borderRadius: 12, paddingVertical: 13, alignItems: "center", marginTop: 4 },
});
