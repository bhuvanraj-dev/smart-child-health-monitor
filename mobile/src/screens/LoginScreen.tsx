import React, { useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useAuth } from "../context/AuthContext";
import { api } from "../services/api";
import { useTheme } from "../theme/ThemeProvider";

export const LoginScreen: React.FC<{
  onNavigateRegister: () => void;
  onNavigateForgot: () => void;
}> = ({ onNavigateRegister, onNavigateForgot }) => {
  const { palette } = useTheme();
  const { login } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [serverUrl, setServerUrl] = useState(api.getBaseUrl());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async () => {
    setError(null);
    if (!email.trim() || !password) {
      setError("Enter both email and password.");
      return;
    }
    setSubmitting(true);
    try {
      await api.setBaseUrl(serverUrl);
      await login(email.trim(), password);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign in failed.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: palette.background }]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView contentContainerStyle={styles.scroll}>
        <Text style={[styles.eyebrow, { color: palette.primary }]}>SMART CHILD HEALTH MONITOR</Text>
        <Text style={[styles.title, { color: palette.heading }]}>Parent Sign In</Text>
        <Text style={[styles.subtitle, { color: palette.muted }]}>
          Monitor your linked children in real time. Not a medical diagnostic tool.
        </Text>

        <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <Text style={[styles.label, { color: palette.text }]}>Email</Text>
          <TextInput
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            keyboardType="email-address"
            placeholder="parent@example.com"
            placeholderTextColor={palette.muted}
            style={[styles.input, { color: palette.text, borderColor: palette.border, backgroundColor: palette.surfaceSubtle }]}
          />

          <Text style={[styles.label, { color: palette.text }]}>Password</Text>
          <TextInput
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            placeholder="Your password"
            placeholderTextColor={palette.muted}
            style={[styles.input, { color: palette.text, borderColor: palette.border, backgroundColor: palette.surfaceSubtle }]}
          />

          <Text style={[styles.label, { color: palette.text }]}>Backend Server URL</Text>
          <TextInput
            value={serverUrl}
            onChangeText={setServerUrl}
            autoCapitalize="none"
            placeholder="http://10.0.2.2:8001"
            placeholderTextColor={palette.muted}
            style={[styles.input, { color: palette.text, borderColor: palette.border, backgroundColor: palette.surfaceSubtle }]}
          />

          {error && (
            <View style={[styles.errorBox, { backgroundColor: palette.feverTint, borderColor: palette.fever }]}>
              <Text style={{ color: palette.fever, fontWeight: "600" }}>{error}</Text>
            </View>
          )}

          <TouchableOpacity
            onPress={handleSubmit}
            disabled={submitting}
            style={[styles.primaryBtn, { backgroundColor: palette.primary }]}
          >
            {submitting ? (
              <ActivityIndicator color={palette.primaryText} />
            ) : (
              <Text style={[styles.primaryBtnText, { color: palette.primaryText }]}>Sign In</Text>
            )}
          </TouchableOpacity>

          <View style={styles.linkRow}>
            <TouchableOpacity onPress={onNavigateForgot}>
              <Text style={{ color: palette.primary, fontWeight: "600" }}>Forgot password?</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={onNavigateRegister}>
              <Text style={{ color: palette.primary, fontWeight: "600" }}>Create account</Text>
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { flexGrow: 1, justifyContent: "center", padding: 20 },
  eyebrow: { fontSize: 12, fontWeight: "700", letterSpacing: 1.2, marginBottom: 6 },
  title: { fontSize: 28, fontWeight: "700", marginBottom: 6 },
  subtitle: { fontSize: 14, lineHeight: 20, marginBottom: 20 },
  card: { borderWidth: 1, borderRadius: 16, padding: 18, gap: 10 },
  label: { fontSize: 13, fontWeight: "700", marginTop: 4 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 11, fontSize: 15 },
  errorBox: { borderWidth: 1, borderRadius: 10, padding: 10, marginTop: 4 },
  primaryBtn: { borderRadius: 12, paddingVertical: 14, alignItems: "center", marginTop: 8 },
  primaryBtnText: { fontSize: 15, fontWeight: "700" },
  linkRow: { flexDirection: "row", justifyContent: "space-between", marginTop: 12 },
});
