import React, { useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { api } from "../services/api";
import { useTheme } from "../theme/ThemeProvider";

export const ForgotPasswordScreen: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const { palette } = useTheme();
  const [email, setEmail] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [step, setStep] = useState<"request" | "confirm">("request");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleRequest = async () => {
    setError(null);
    setMessage(null);
    try {
      const res = await api.requestPasswordReset(email.trim());
      setMessage(res.message);
      if (res.reset_token) {
        setResetToken(res.reset_token);
      }
      setStep("confirm");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed.");
    }
  };

  const handleConfirm = async () => {
    setError(null);
    setMessage(null);
    try {
      await api.confirmPasswordReset({
        email: email.trim(),
        reset_token: resetToken.trim(),
        new_password: newPassword,
      });
      setMessage("Password updated. You can now sign in.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Reset failed.");
    }
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: palette.background }}
      contentContainerStyle={styles.scroll}
    >
      <Text style={[styles.title, { color: palette.heading }]}>Password Recovery</Text>
      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.label, { color: palette.text }]}>Account email</Text>
        <TextInput
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          keyboardType="email-address"
          placeholder="parent@example.com"
          placeholderTextColor={palette.muted}
          style={[styles.input, { color: palette.text, borderColor: palette.border, backgroundColor: palette.surfaceSubtle }]}
        />

        {step === "confirm" && (
          <>
            <Text style={[styles.label, { color: palette.text }]}>Reset token</Text>
            <TextInput
              value={resetToken}
              onChangeText={setResetToken}
              autoCapitalize="none"
              placeholder="Paste reset token"
              placeholderTextColor={palette.muted}
              style={[styles.input, { color: palette.text, borderColor: palette.border, backgroundColor: palette.surfaceSubtle }]}
            />
            <Text style={[styles.label, { color: palette.text }]}>New password</Text>
            <TextInput
              value={newPassword}
              onChangeText={setNewPassword}
              secureTextEntry
              placeholder="Minimum 8 characters"
              placeholderTextColor={palette.muted}
              style={[styles.input, { color: palette.text, borderColor: palette.border, backgroundColor: palette.surfaceSubtle }]}
            />
          </>
        )}

        {message && <Text style={{ color: palette.normal, fontWeight: "600" }}>{message}</Text>}
        {error && <Text style={{ color: palette.fever, fontWeight: "600" }}>{error}</Text>}

        <TouchableOpacity
          onPress={step === "request" ? handleRequest : handleConfirm}
          style={[styles.primaryBtn, { backgroundColor: palette.primary }]}
        >
          <Text style={[styles.primaryBtnText, { color: palette.primaryText }]}>
            {step === "request" ? "Request Reset Token" : "Confirm New Password"}
          </Text>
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
