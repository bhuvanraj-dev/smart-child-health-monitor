import React, { useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../theme/ThemeProvider";

export const RegisterScreen: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const { palette } = useTheme();
  const { register } = useAuth();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [childIdsRaw, setChildIdsRaw] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleRegister = async () => {
    setError(null);
    if (fullName.trim().length < 2 || !email.includes("@") || password.length < 8) {
      setError("Enter a name, valid email, and password (at least 8 characters).");
      return;
    }
    setSubmitting(true);
    try {
      const childIds = childIdsRaw
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean);
      await register(email.trim(), fullName.trim(), password, childIds);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Registration failed.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: palette.background }}
      contentContainerStyle={styles.scroll}
    >
      <Text style={[styles.title, { color: palette.heading }]}>Create Parent Account</Text>
      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.label, { color: palette.text }]}>Full name</Text>
        <TextInput
          value={fullName}
          onChangeText={setFullName}
          placeholder="Alex Morgan"
          placeholderTextColor={palette.muted}
          style={[styles.input, { color: palette.text, borderColor: palette.border, backgroundColor: palette.surfaceSubtle }]}
        />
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
          placeholder="Minimum 8 characters"
          placeholderTextColor={palette.muted}
          style={[styles.input, { color: palette.text, borderColor: palette.border, backgroundColor: palette.surfaceSubtle }]}
        />
        <Text style={[styles.label, { color: palette.text }]}>Child IDs (optional, comma-separated)</Text>
        <TextInput
          value={childIdsRaw}
          onChangeText={setChildIdsRaw}
          autoCapitalize="none"
          placeholder="live_1, child_maya"
          placeholderTextColor={palette.muted}
          style={[styles.input, { color: palette.text, borderColor: palette.border, backgroundColor: palette.surfaceSubtle }]}
        />
        {error && <Text style={{ color: palette.fever, fontWeight: "600" }}>{error}</Text>}

        <TouchableOpacity
          onPress={handleRegister}
          disabled={submitting}
          style={[styles.primaryBtn, { backgroundColor: palette.primary }]}
        >
          {submitting ? (
            <ActivityIndicator color={palette.primaryText} />
          ) : (
            <Text style={[styles.primaryBtnText, { color: palette.primaryText }]}>Register</Text>
          )}
        </TouchableOpacity>
        <TouchableOpacity onPress={onBack} style={{ alignItems: "center", marginTop: 10 }}>
          <Text style={{ color: palette.primary, fontWeight: "600" }}>Back to Sign In</Text>
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  scroll: { flexGrow: 1, justifyContent: "center", padding: 20 },
  title: { fontSize: 26, fontWeight: "700", marginBottom: 14 },
  card: { borderWidth: 1, borderRadius: 16, padding: 18, gap: 10 },
  label: { fontSize: 13, fontWeight: "700" },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 11, fontSize: 15 },
  primaryBtn: { borderRadius: 12, paddingVertical: 14, alignItems: "center", marginTop: 8 },
  primaryBtnText: { fontSize: 15, fontWeight: "700" },
});
