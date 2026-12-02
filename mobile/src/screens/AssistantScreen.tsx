import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import * as Speech from "expo-speech";
import { useAuth } from "../context/AuthContext";
import { api } from "../services/api";
import { useTheme } from "../theme/ThemeProvider";
import { AssistantLang, AssistantResponse } from "../types/health";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  bcp47?: string;
  nav?: AssistantResponse["suggested_navigation"];
}

const LANGUAGES: Array<{ code: AssistantLang; label: string }> = [
  { code: "en", label: "EN" },
  { code: "hi", label: "HI" },
  { code: "kn", label: "KN" },
  { code: "ta", label: "TA" },
  { code: "es", label: "ES" },
  { code: "fr", label: "FR" },
];

const QUICK_PROMPTS = [
  "Give me an overview of all 10 children.",
  "Which child has the highest fever risk?",
  "Which alerts are still unacknowledged?",
  "Summarize today's monitoring activity.",
];

export const AssistantScreen: React.FC<{
  autoSpeakSummary?: boolean;
  onConsumeAutoSpeak?: () => void;
  onNavigateTarget: (screen: string, childId?: string | null) => void;
}> = ({ autoSpeakSummary, onConsumeAutoSpeak, onNavigateTarget }) => {
  const { palette } = useTheme();
  const { selectedChildId, language, setLanguage } = useAuth();
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);

  const speakResponse = (text: string, bcp47 = "en-US") => {
    Speech.stop();
    Speech.speak(text, { language: bcp47 });
  };

  const ask = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    setError(null);
    setLoading(true);
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      text: trimmed,
    };
    setMessages((prev) => [...prev, userMsg]);
    try {
      const res = await api.queryAssistant({
        query: trimmed,
        language,
        child_id: selectedChildId,
      });
      const botMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: "assistant",
        text: res.answer,
        bcp47: res.bcp47,
        nav: res.suggested_navigation,
      };
      setMessages((prev) => [...prev, botMsg]);
      speakResponse(res.speech_text || res.answer, res.bcp47);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Assistant request failed.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (autoSpeakSummary) {
      void ask("Give me an overview of all 10 children.");
      onConsumeAutoSpeak?.();
    }
  }, [autoSpeakSummary]);

  return (
    <View style={[styles.container, { backgroundColor: palette.background }]}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <Text style={[styles.heading, { color: palette.heading }]}>AI Voice Assistant</Text>

        <View style={styles.langRow}>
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
                    backgroundColor: active ? palette.primary : palette.surface,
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

        <View style={styles.promptWrap}>
          {QUICK_PROMPTS.map((p) => (
            <TouchableOpacity
              key={p}
              onPress={() => void ask(p)}
              style={[styles.promptChip, { borderColor: palette.border, backgroundColor: palette.surface }]}
            >
              <Text style={{ color: palette.primary, fontSize: 12, fontWeight: "600" }}>{p}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <View style={styles.controlsRow}>
          <TouchableOpacity
            onPress={() => void ask("Give me an overview of all 10 children.")}
            style={[styles.voiceBtn, { backgroundColor: palette.primary }]}
          >
            <Text style={{ color: palette.primaryText, fontWeight: "700" }}>🎤 Spoken Quick Summary</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => Speech.stop()}
            style={[styles.stopBtn, { borderColor: palette.border, backgroundColor: palette.surface }]}
          >
            <Text style={{ color: palette.text, fontWeight: "700" }}>⏹ Stop</Text>
          </TouchableOpacity>
        </View>

        {loading && <ActivityIndicator color={palette.primary} />}
        {error && <Text style={{ color: palette.fever }}>{error}</Text>}

        {messages.map((msg) => (
          <View
            key={msg.id}
            style={[
              styles.bubble,
              msg.role === "user"
                ? { alignSelf: "flex-end", backgroundColor: palette.primary }
                : { alignSelf: "flex-start", backgroundColor: palette.surface, borderColor: palette.border, borderWidth: 1 },
            ]}
          >
            <Text style={{ color: msg.role === "user" ? palette.primaryText : palette.text, lineHeight: 20 }}>
              {msg.text}
            </Text>
            {msg.role === "assistant" && (
              <View style={styles.bubbleActions}>
                <TouchableOpacity onPress={() => speakResponse(msg.text, msg.bcp47)}>
                  <Text style={{ color: palette.primary, fontWeight: "700", fontSize: 12 }}>🔊 Speak</Text>
                </TouchableOpacity>
                {msg.nav?.mobile_screen && (
                  <TouchableOpacity
                    onPress={() => onNavigateTarget(msg.nav!.mobile_screen!, msg.nav?.child_id)}
                  >
                    <Text style={{ color: palette.primary, fontWeight: "700", fontSize: 12 }}>
                      Open {msg.nav.mobile_screen} →
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            )}
          </View>
        ))}
      </ScrollView>

      <View style={[styles.inputBar, { borderTopColor: palette.border, backgroundColor: palette.surface }]}>
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Ask about children, alerts, or predictions…"
          placeholderTextColor={palette.muted}
          style={[styles.input, { color: palette.text, borderColor: palette.border, backgroundColor: palette.surfaceSubtle }]}
        />
        <TouchableOpacity
          onPress={() => {
            const q = query;
            setQuery("");
            void ask(q);
          }}
          style={[styles.sendBtn, { backgroundColor: palette.primary }]}
        >
          <Text style={{ color: palette.primaryText, fontWeight: "700" }}>Ask</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { padding: 16, gap: 12 },
  heading: { fontSize: 24, fontWeight: "700" },
  langRow: { flexDirection: "row", gap: 6 },
  langPill: { flex: 1, borderWidth: 1, borderRadius: 999, paddingVertical: 7, alignItems: "center" },
  promptWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  promptChip: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6 },
  controlsRow: { flexDirection: "row", gap: 8 },
  voiceBtn: { flex: 1, borderRadius: 10, paddingVertical: 11, alignItems: "center" },
  stopBtn: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 11, alignItems: "center" },
  bubble: { maxWidth: "90%", borderRadius: 14, padding: 12, gap: 6 },
  bubbleActions: { flexDirection: "row", gap: 14, marginTop: 4 },
  inputBar: { flexDirection: "row", gap: 8, padding: 12, borderTopWidth: 1 },
  input: { flex: 1, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9 },
  sendBtn: { borderRadius: 10, paddingHorizontal: 16, justifyContent: "center" },
});
