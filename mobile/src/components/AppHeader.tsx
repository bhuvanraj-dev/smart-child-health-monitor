import React from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { BrandHeartIcon, ChevronDownIcon, MenuIcon } from "./AppIcons";
import { WsConnectionState } from "../services/ws";
import { useTheme } from "../theme/ThemeProvider";

interface AppHeaderProps {
  screenTitle: string;
  activeChildName: string | null;
  wsState: WsConnectionState;
  onOpenDrawer: () => void;
  onOpenChildPicker: () => void;
}

export const AppHeader: React.FC<AppHeaderProps> = ({
  screenTitle,
  activeChildName,
  wsState,
  onOpenDrawer,
  onOpenChildPicker,
}) => {
  const { palette, isDark, setPreference } = useTheme();
  const isConnected = wsState === "connected";

  return (
    <View style={[styles.bar, { backgroundColor: palette.surface, borderBottomColor: palette.border }]}>
      <View style={styles.leftGroup}>
        <TouchableOpacity
          onPress={onOpenDrawer}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          style={[styles.iconBtn, { backgroundColor: palette.surfaceSubtle, borderColor: palette.border }]}
          accessibilityLabel="Open navigation menu"
          accessibilityRole="button"
        >
          <MenuIcon color={palette.heading} size={22} />
        </TouchableOpacity>
        <BrandHeartIcon color={palette.primary} size={24} />
        <View style={{ flexShrink: 1 }}>
          <Text numberOfLines={1} style={[styles.brandTitle, { color: palette.heading }]}>
            Smart Child Monitor
          </Text>
          <Text numberOfLines={1} style={[styles.subtitle, { color: palette.muted }]}>
            {screenTitle}
          </Text>
        </View>
      </View>

      <View style={styles.rightGroup}>
        {activeChildName && (
          <TouchableOpacity
            onPress={onOpenChildPicker}
            style={[styles.childPill, { backgroundColor: palette.sky, borderColor: palette.skyBorder }]}
            accessibilityLabel="Switch active child"
          >
            <Text numberOfLines={1} style={[styles.childPillText, { color: palette.headingStrong }]}>
              {activeChildName}
            </Text>
            <ChevronDownIcon color={palette.primary} size={14} />
          </TouchableOpacity>
        )}

        <View
          style={[
            styles.wsBadge,
            {
              backgroundColor: isConnected ? palette.normalTint : palette.surfaceSubtle,
              borderColor: isConnected ? palette.normal : palette.border,
            },
          ]}
        >
          <View
            style={[
              styles.wsDot,
              { backgroundColor: isConnected ? palette.normal : palette.muted },
            ]}
          />
          <Text style={{ color: isConnected ? palette.normal : palette.muted, fontSize: 10, fontWeight: "800" }}>
            {isConnected ? "LIVE" : wsState.toUpperCase()}
          </Text>
        </View>

        <TouchableOpacity
          onPress={() => void setPreference(isDark ? "light" : "dark")}
          style={[styles.themeBtn, { backgroundColor: palette.surfaceSubtle, borderColor: palette.border }]}
          accessibilityLabel={isDark ? "Switch to light theme" : "Switch to dark theme"}
        >
          <Text style={{ color: palette.heading, fontSize: 13, fontWeight: "700" }}>
            {isDark ? "☀" : "☾"}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    gap: 8,
  },
  leftGroup: { flexDirection: "row", alignItems: "center", gap: 10, flex: 1 },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  brandTitle: { fontSize: 15, fontWeight: "800" },
  subtitle: { fontSize: 11, fontWeight: "600" },
  rightGroup: { flexDirection: "row", alignItems: "center", gap: 6 },
  childPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    maxWidth: 98,
  },
  childPillText: { fontSize: 11, fontWeight: "700" },
  wsBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  wsDot: { width: 6, height: 6, borderRadius: 3 },
  themeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
});
