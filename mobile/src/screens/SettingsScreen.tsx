import React, { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { useAuth } from "../context/AuthContext";
import { api } from "../services/api";
import { cardShadowStyle, ThemePreference, useTheme } from "../theme/ThemeProvider";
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
    notificationSettings,
    updateNotificationSettings,
    wsState,
    refreshData,
    reconnectBackend,
  } = useAuth();
  const [serverUrl, setServerUrl] = useState(api.getBaseUrl());
  const [cooldownInput, setCooldownInput] = useState(
    String(notificationSettings?.cooldown_minutes ?? 30)
  );
  const [savedNotice, setSavedNotice] = useState<{ text: string; isError: boolean } | null>(null);
  const [notifNotice, setNotifNotice] = useState<string | null>(null);
  const [simBusy, setSimBusy] = useState(false);
  const [simNotice, setSimNotice] = useState<{ text: string; isError: boolean } | null>(null);
  const [serverBusy, setServerBusy] = useState(false);
  const shadow = cardShadowStyle(palette);

  useEffect(() => {
    if (notificationSettings) {
      setCooldownInput(String(notificationSettings.cooldown_minutes));
    }
  }, [notificationSettings?.cooldown_minutes]);

  const saveServer = async () => {
    const cleaned = serverUrl.trim().replace(/\/+$/, "");
    if (!/^https?:\/\/\S+/i.test(cleaned)) {
      setSavedNotice({ text: "Enter a valid http:// or https:// server URL.", isError: true });
      return;
    }
    setServerBusy(true);
    setSavedNotice(null);
    try {
      await api.setBaseUrl(cleaned);
      setServerUrl(cleaned);
      await reconnectBackend();
      setSavedNotice({ text: "Server URL saved and connection refreshed.", isError: false });
    } catch (err) {
      setSavedNotice({
        text: err instanceof Error ? err.message : "Saved URL, but could not reach the backend.",
        isError: true,
      });
    } finally {
      setServerBusy(false);
    }
  };

  const handleStepSimulation = async () => {
    if (simBusy) return;
    setSimBusy(true);
    setSimNotice(null);
    try {
      await api.stepSimulation(1);
      await refreshData();
      setSimNotice({ text: "Simulation advanced by 1 step.", isError: false });
    } catch (err) {
      setSimNotice({
        text: err instanceof Error ? err.message : "Could not step simulation.",
        isError: true,
      });
    } finally {
      setSimBusy(false);
    }
  };

  const handleToggleSimulation = async () => {
    if (simBusy) return;
    setSimBusy(true);
    setSimNotice(null);
    try {
      const runningNow = Boolean(simulationStatus?.running && !simulationStatus?.paused);
      if (runningNow) {
        await api.pauseSimulation();
        setSimNotice({ text: "Simulation paused.", isError: false });
      } else {
        await api.resumeSimulation();
        setSimNotice({ text: "Simulation resumed.", isError: false });
      }
      await refreshData();
    } catch (err) {
      setSimNotice({
        text: err instanceof Error ? err.message : "Failed to update simulation state.",
        isError: true,
      });
    } finally {
      setSimBusy(false);
    }
  };

  const toggleAutoPush = async (enabled: boolean) => {
    try {
      await updateNotificationSettings({ auto_notifications_enabled: enabled });
      setNotifNotice(
        enabled
          ? "Automatic fever notifications enabled."
          : "Automatic push notifications paused."
      );
    } catch (err) {
      setNotifNotice(err instanceof Error ? err.message : "Failed to update notification toggle.");
    }
  };

  const saveCooldown = async () => {
    const mins = Number(cooldownInput);
    if (!Number.isFinite(mins) || mins < 0 || mins > 1440) {
      setNotifNotice("Enter cooldown between 0 and 1440 minutes.");
      return;
    }
    try {
      await updateNotificationSettings({ cooldown_minutes: Math.round(mins) });
      setNotifNotice(`Cooldown updated to ${Math.round(mins)} minutes.`);
    } catch (err) {
      setNotifNotice(err instanceof Error ? err.message : "Failed to save cooldown.");
    }
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: palette.background }}
      contentContainerStyle={styles.container}
    >
      <Text style={[styles.eyebrow, { color: palette.primary }]}>PREFERENCES &amp; CONTROLS</Text>
      <Text style={[styles.heading, { color: palette.heading }]}>Settings</Text>

      <View style={[styles.card, shadow, { backgroundColor: palette.surface, borderColor: palette.border }]}>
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

      <View style={[styles.card, shadow, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.cardTitle, { color: palette.heading }]}>Push Notifications (FCM)</Text>
        <Text style={{ color: palette.muted, fontSize: 13 }}>
          {pushMessage || "Register this device to receive automatic fever and watch alerts."}
        </Text>
        {notificationSettings && (
          <Text style={{ color: palette.text, fontSize: 12, fontWeight: "700" }}>
            Auto Push: {notificationSettings.auto_notifications_enabled ? "Enabled" : "Paused"} · Cooldown:{" "}
            {notificationSettings.cooldown_minutes} min · Backend FCM:{" "}
            {notificationSettings.push_enabled ? "Enabled" : "Disabled"}
          </Text>
        )}
        <View style={styles.themeRow}>
          <TouchableOpacity
            onPress={() => void toggleAutoPush(true)}
            style={[
              styles.secondaryBtn,
              {
                flex: 1,
                borderColor: palette.primary,
                backgroundColor: notificationSettings?.auto_notifications_enabled ? palette.sky : "transparent",
              },
            ]}
          >
            <Text style={{ color: palette.primary, fontWeight: "700", fontSize: 12 }}>Enable Auto Push</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => void toggleAutoPush(false)}
            style={[
              styles.secondaryBtn,
              {
                flex: 1,
                borderColor: palette.watch,
                backgroundColor:
                  notificationSettings?.auto_notifications_enabled === false ? palette.watchTint : "transparent",
              },
            ]}
          >
            <Text style={{ color: palette.watch, fontWeight: "700", fontSize: 12 }}>Pause Auto Push</Text>
          </TouchableOpacity>
        </View>
        <View style={styles.cooldownRow}>
          <TextInput
            value={cooldownInput}
            onChangeText={setCooldownInput}
            keyboardType="numeric"
            placeholder="Cooldown (min)"
            placeholderTextColor={palette.muted}
            style={[
              styles.input,
              { flex: 1, color: palette.text, borderColor: palette.border, backgroundColor: palette.surfaceSubtle },
            ]}
          />
          <TouchableOpacity
            onPress={() => void saveCooldown()}
            style={[styles.secondaryBtn, { paddingHorizontal: 14, borderColor: palette.primary }]}
          >
            <Text style={{ color: palette.primary, fontWeight: "700" }}>Save Cooldown</Text>
          </TouchableOpacity>
        </View>
        {notifNotice && <Text style={{ color: palette.primary, fontSize: 12, fontWeight: "600" }}>{notifNotice}</Text>}
        <TouchableOpacity
          onPress={() => void registerPush()}
          style={[styles.secondaryBtn, { borderColor: palette.primary }]}
        >
          <Text style={{ color: palette.primary, fontWeight: "700" }}>Register / Refresh FCM Token</Text>
        </TouchableOpacity>
      </View>

      <View style={[styles.card, shadow, { backgroundColor: palette.surface, borderColor: palette.border }]}>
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

      <View style={[styles.card, shadow, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.cardTitle, { color: palette.heading }]}>Simulation Engine Controls</Text>
        <Text style={{ color: palette.muted, fontSize: 13 }}>
          {simulationStatus
            ? `Status: ${simulationStatus.running && !simulationStatus.paused ? "Running" : "Paused"} (${simulationStatus.speed}x) · Ticks: ${simulationStatus.ticks_processed}`
            : "Simulation status unavailable."}
        </Text>
        <View style={styles.themeRow}>
          <TouchableOpacity
            disabled={simBusy}
            onPress={() => void handleStepSimulation()}
            style={[styles.secondaryBtn, { flex: 1, borderColor: palette.primary, opacity: simBusy ? 0.6 : 1 }]}
          >
            <Text style={{ color: palette.primary, fontWeight: "700" }}>Step +1</Text>
          </TouchableOpacity>
          <TouchableOpacity
            disabled={simBusy}
            onPress={() => void handleToggleSimulation()}
            style={[styles.secondaryBtn, { flex: 1, borderColor: palette.primary, opacity: simBusy ? 0.6 : 1 }]}
          >
            <Text style={{ color: palette.primary, fontWeight: "700" }}>
              {simulationStatus?.running && !simulationStatus?.paused ? "Pause" : "Resume"}
            </Text>
          </TouchableOpacity>
        </View>
        {simNotice && (
          <Text style={{ color: simNotice.isError ? palette.fever : palette.normal, fontSize: 12, fontWeight: "600" }}>
            {simNotice.text}
          </Text>
        )}
      </View>

      <View style={[styles.card, shadow, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.cardTitle, { color: palette.heading }]}>Backend Connection</Text>
        <Text style={{ color: palette.muted, fontSize: 12 }}>
          WebSocket: {wsState}
        </Text>
        <TextInput
          value={serverUrl}
          onChangeText={setServerUrl}
          autoCapitalize="none"
          style={[styles.input, { color: palette.text, borderColor: palette.border, backgroundColor: palette.surfaceSubtle }]}
        />
        {savedNotice && (
          <Text style={{ color: savedNotice.isError ? palette.fever : palette.normal, fontSize: 12, fontWeight: "600" }}>
            {savedNotice.text}
          </Text>
        )}
        <TouchableOpacity
          disabled={serverBusy}
          onPress={() => void saveServer()}
          style={[styles.secondaryBtn, { borderColor: palette.primary, opacity: serverBusy ? 0.6 : 1 }]}
        >
          <Text style={{ color: palette.primary, fontWeight: "700" }}>
            {serverBusy ? "Reconnecting…" : "Save Server URL"}
          </Text>
        </TouchableOpacity>
      </View>

      <View style={[styles.card, shadow, { backgroundColor: palette.surface, borderColor: palette.border }]}>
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
  eyebrow: { fontSize: 10, fontWeight: "800", letterSpacing: 1 },
  heading: { fontSize: 22, fontWeight: "800" },
  card: { borderWidth: 1, borderRadius: 14, padding: 16, gap: 10 },
  cardTitle: { fontSize: 16, fontWeight: "800" },
  themeRow: { flexDirection: "row", gap: 10 },
  cooldownRow: { flexDirection: "row", gap: 10, alignItems: "center" },
  themePill: { flex: 1, borderWidth: 1, borderRadius: 999, paddingVertical: 10, alignItems: "center" },
  langGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  langPill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  secondaryBtn: { borderWidth: 1, borderRadius: 10, paddingVertical: 11, alignItems: "center", justifyContent: "center" },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
  logoutBtn: { borderWidth: 1, borderRadius: 10, paddingVertical: 12, alignItems: "center", marginTop: 4 },
});
