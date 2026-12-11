import React, { useEffect, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import * as FileSystem from "expo-file-system/legacy";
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

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const ReportsScreen: React.FC = () => {
  const { palette } = useTheme();
  const { childrenList, selectedChildId } = useAuth();
  const childId = selectedChildId || childrenList[0]?.child_id || "";

  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [summary, setSummary] = useState<ReportSummary | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const validateDateRange = (): { startIso?: string; endIso?: string } | null => {
    const start = startDate.trim();
    const end = endDate.trim();
    if (start && !DATE_RE.test(start)) {
      setErrorMsg("Enter Start Date in YYYY-MM-DD format.");
      return null;
    }
    if (end && !DATE_RE.test(end)) {
      setErrorMsg("Enter End Date in YYYY-MM-DD format.");
      return null;
    }
    if (start && end && start > end) {
      setErrorMsg("Start Date must be on or before End Date.");
      return null;
    }
    return {
      startIso: start ? `${start}T00:00:00Z` : undefined,
      endIso: end ? `${end}T23:59:59Z` : undefined,
    };
  };

  const loadSummary = async () => {
    if (!childId) return;
    setErrorMsg(null);
    const parsed = validateDateRange();
    if (!parsed) return;

    const params = new URLSearchParams();
    if (parsed.startIso) params.set("start_date", parsed.startIso);
    if (parsed.endIso) params.set("end_date", parsed.endIso);
    const qs = params.toString() ? `?${params.toString()}` : "";

    setLoadingSummary(true);
    try {
      const res = await api.request<ReportSummary>(
        `/api/reports/child/${encodeURIComponent(childId)}/summary${qs}`
      );
      setSummary(res);
    } catch (err) {
      setSummary(null);
      setErrorMsg(err instanceof Error ? err.message : "Could not load summary.");
    } finally {
      setLoadingSummary(false);
    }
  };

  useEffect(() => {
    setSummary(null);
    setStatusMsg(null);
    setErrorMsg(null);
    void loadSummary();
  }, [childId]);

  const handleDownloadAndShare = async () => {
    if (!childId || downloading) return;
    setErrorMsg(null);
    const parsed = validateDateRange();
    if (!parsed) return;

    const baseDir = FileSystem.documentDirectory || FileSystem.cacheDirectory;
    if (!baseDir) {
      setErrorMsg("Local device storage is unavailable for saving PDF reports.");
      return;
    }

    setDownloading(true);
    setStatusMsg("Downloading PDF report…");
    try {
      const targetUri = `${baseDir}health-report-${childId}.pdf`;
      const savedUri = await api.downloadReportPdf(
        childId,
        targetUri,
        (url, uri, opts) => FileSystem.downloadAsync(url, uri, opts),
        parsed.startIso,
        parsed.endIso
      );
      setStatusMsg(`Saved to ${savedUri}`);
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(savedUri, {
          mimeType: "application/pdf",
          dialogTitle: `Health Report - ${childId}`,
        });
      }
    } catch (err) {
      setStatusMsg(null);
      setErrorMsg(err instanceof Error ? err.message : "PDF download failed.");
    } finally {
      setDownloading(false);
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
          disabled={loadingSummary}
          onPress={() => void loadSummary()}
          style={[styles.secondaryBtn, { borderColor: palette.primary, opacity: loadingSummary ? 0.6 : 1 }]}
        >
          <Text style={{ color: palette.primary, fontWeight: "700" }}>
            {loadingSummary ? "Refreshing Preview…" : "Refresh Report Preview"}
          </Text>
        </TouchableOpacity>
      </View>

      {loadingSummary && !summary && <ActivityIndicator size="small" color={palette.primary} />}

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
            disabled={downloading}
            onPress={() => void handleDownloadAndShare()}
            style={[styles.primaryBtn, { backgroundColor: palette.primary, opacity: downloading ? 0.6 : 1 }]}
          >
            <Text style={{ color: palette.primaryText, fontWeight: "700" }}>
              {downloading ? "Downloading PDF…" : "Download & Share PDF Report"}
            </Text>
          </TouchableOpacity>
        </View>
      )}

      {errorMsg && (
        <View style={[styles.card, { backgroundColor: palette.feverTint, borderColor: palette.fever }]}>
          <Text style={{ color: palette.fever, fontWeight: "700" }}>{errorMsg}</Text>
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
