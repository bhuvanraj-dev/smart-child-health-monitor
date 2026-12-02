import React, { useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { useAuth } from "../context/AuthContext";
import { api } from "../services/api";
import { ThemePreference, useTheme } from "../theme/ThemeProvider";
import { AssistantLang } from "../types/health";

const LANGUAGES: Array<{ code: AssistantLang; label: string }> = [
  { code: "en", label: "English" },
  { code: "hi", label: "Hindi" },
  { code: "kn", label: "Kannada" },
  { code: "ta", label: "Tamil" },
  { code: "es", label: "Spanish" },
  { code: "fr", label: "French" },
];

export const SettingsScreen: React.FC = () => {
  const { palette, preference, setPreference } = useTheme();
  const {
    user,
    logout,
    pushMessage,
    registerPush,
    language,
    setLanguage,
    simulationStatus,
    refreshData,
  } = useAuth();
  const [serverUrl, setServerUrl] = useState(api.getBaseUrl());
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const saveServer = async () => {
    await api.setBaseUrl(serverUrl);
    setSavedNotice("Server URL updated.");
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: palette.background }}
      contentContainerStyle={styles.container}
    >
      <Text style={[styles.heading, { color: palette.heading }]}>Settings</Text>

      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.cardTitle, { color: palette.heading }]}>Appearance</Text>
        <View style={styles.themeRow}>
          {(["system", "light", "dark"] as ThemePreference[]).map((opt) => {
            const active = preference === opt;
            return (
              <TouchableOpacity
                key={opt}
                onPress={() => void setPreference(opt)}
                style={[
                  styles.themePill,
                  {
                    borderColor: active ? palette.primary : palette.border,
                    backgroundColor: active ? palette.primary : palette.surfaceSubtle,
                  },
                ]}
              >
                <Text
                  style={{
                    color: active ? palette.primaryText : palette.text,
                    fontWeight: "700",
                    textTransform: "capitalize",
                  }}
                >
                  {opt}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.cardTitle, { color: palette.heading }]}>Voice Assistant Language</Text>
        <View style={styles.langGrid}>
          {LANGUAGES.map((l) => {
            const active = language === l.code;
            return (
              <TouchableOpacity
                key={l.code}
                onPress={() => void setLanguage(l.code)}
                style={[
                  styles.langPill,
                  {
                    borderColor: active ? palette.primary : palette.border,
                    backgroundColor: active ? palette.primary : palette.surfaceSubtle,
                  },
                ]}
              >
                <Text style={{ color: active ? palette.primaryText : palette.text, fontWeight: "700", fontSize: 12 }}>
                  {l.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.cardTitle, { color: palette.heading }]}>Simulation Engine Controls</Text>
        <Text style={{ color: palette.muted, fontSize: 13 }}>
          {simulationStatus
            ? `Status: ${simulationStatus.running && !simulationStatus.paused ? "Running" : "Paused"} (${simulationStatus.speed}x) · Ticks: ${simulationStatus.ticks_processed}`
            : "Simulation status unavailable."}
        </Text>
        <View style={styles.themeRow}>
          <TouchableOpacity
            onPress={async () => {
              await api.stepSimulation(1);
              await refreshData();
            }}
            style={[styles.secondaryBtn, { flex: 1, borderColor: palette.primary }]}
          >
            <Text style={{ color: palette.primary, fontWeight: "700" }}>Step +1</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={async () => {
              if (simulationStatus?.running && !simulationStatus?.paused) {
                await api.pauseSimulation();
              } else {
                await api.resumeSimulation();
              }
              await refreshData();
            }}
            style={[styles.secondaryBtn, { flex: 1, borderColor: palette.primary }]}
          >
            <Text style={{ color: palette.primary, fontWeight: "700" }}>
              {simulationStatus?.running && !simulationStatus?.paused ? "Pause" : "Resume"}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.cardTitle, { color: palette.heading }]}>Push Notifications (FCM)</Text>
        <Text style={{ color: palette.muted, fontSize: 13 }}>
          {pushMessage || "Register this device to receive automatic fever and watch alerts."}
        </Text>
        <TouchableOpacity
          onPress={() => void registerPush()}
          style={[styles.secondaryBtn, { borderColor: palette.primary }]}
        >
          <Text style={{ color: palette.primary, fontWeight: "700" }}>Register / Refresh FCM Token</Text>
        </TouchableOpacity>
      </View>

      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.cardTitle, { color: palette.heading }]}>Backend Connection</Text>
        <TextInput
          value={serverUrl}
          onChangeText={setServerUrl}
          autoCapitalize="none"
          style={[styles.input, { color: palette.text, borderColor: palette.border, backgroundColor: palette.surfaceSubtle }]}
        />
        {savedNotice && <Text style={{ color: palette.normal }}>{savedNotice}</Text>}
        <TouchableOpacity
          onPress={() => void saveServer()}
          style={[styles.secondaryBtn, { borderColor: palette.primary }]}
        >
          <Text style={{ color: palette.primary, fontWeight: "700" }}>Save Server URL</Text>
        </TouchableOpacity>
      </View>

      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.cardTitle, { color: palette.heading }]}>Account</Text>
        <Text style={{ color: palette.text }}>
          {user ? `${user.full_name} (${user.email})` : "Not signed in"}
        </Text>
        <TouchableOpacity
          onPress={() => void logout()}
          style={[styles.logoutBtn, { borderColor: palette.fever, backgroundColor: palette.feverTint }]}
        >
          <Text style={{ color: palette.fever, fontWeight: "700" }}>Sign Out</Text>
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { padding: 16, gap: 14 },
  heading: { fontSize: 24, fontWeight: "700" },
  card: { borderWidth: 1, borderRadius: 16, padding: 16, gap: 10 },
  cardTitle: { fontSize: 17, fontWeight: "700" },
  themeRow: { flexDirection: "row", gap: 10 },
  themePill: { flex: 1, borderWidth: 1, borderRadius: 999, paddingVertical: 10, alignItems: "center" },
  langGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  langPill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  secondaryBtn: { borderWidth: 1, borderRadius: 10, paddingVertical: 11, alignItems: "center" },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
  logoutBtn: { borderWidth: 1, borderRadius: 10, paddingVertical: 12, alignItems: "center", marginTop: 4 },
});
