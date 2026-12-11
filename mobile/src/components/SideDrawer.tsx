import React, { useEffect, useRef, useState } from "react";
import {
  Animated,
  BackHandler,
  Dimensions,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  AlertsIcon,
  AssistantIcon,
  BrandHeartIcon,
  CloseIcon,
  HistoryIcon,
  MonitorIcon,
  PredictionIcon,
  ReportsIcon,
  SettingsIcon,
  UpcomingIcon,
  UserIcon,
} from "./AppIcons";
import { cardShadowStyle, useTheme } from "../theme/ThemeProvider";
import { UserProfile } from "../types/health";

export type AppRoute =
  | "Home"
  | "Predictions"
  | "Assistant"
  | "Alerts"
  | "History"
  | "Reports"
  | "Settings"
  | "Upcoming"
  | "Profile";

interface NavItem {
  route: AppRoute;
  label: string;
  renderIcon: (color: string) => React.ReactNode;
  badgeCount?: number;
}

interface SideDrawerProps {
  visible: boolean;
  activeRoute: AppRoute;
  user: UserProfile | null;
  activeAlertsCount: number;
  selectedChildLabel: string | null;
  onSelectRoute: (route: AppRoute) => void;
  onClose: () => void;
}

const DRAWER_WIDTH = Math.min(312, Math.round(Dimensions.get("window").width * 0.82));

export const SideDrawer: React.FC<SideDrawerProps> = ({
  visible,
  activeRoute,
  user,
  activeAlertsCount,
  selectedChildLabel,
  onSelectRoute,
  onClose,
}) => {
  const { palette } = useTheme();
  const insets = useSafeAreaInsets();
  const [rendered, setRendered] = useState(visible);
  const progress = useRef(new Animated.Value(visible ? 1 : 0)).current;

  useEffect(() => {
    if (visible) {
      setRendered(true);
      Animated.timing(progress, {
        toValue: 1,
        duration: 220,
        useNativeDriver: true,
      }).start();
    } else {
      Animated.timing(progress, {
        toValue: 0,
        duration: 180,
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished) setRendered(false);
      });
    }
  }, [progress, visible]);

  useEffect(() => {
    if (!visible) return undefined;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [onClose, visible]);

  if (!rendered) return null;

  const translateX = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [-DRAWER_WIDTH - 12, 0],
  });

  const navItems: NavItem[] = [
    { route: "Home", label: "Monitoring", renderIcon: (c) => <MonitorIcon color={c} /> },
    { route: "Predictions", label: "Prediction", renderIcon: (c) => <PredictionIcon color={c} /> },
    { route: "Assistant", label: "AI Assistant", renderIcon: (c) => <AssistantIcon color={c} /> },
    {
      route: "Alerts",
      label: "Alerts",
      renderIcon: (c) => <AlertsIcon color={c} />,
      badgeCount: activeAlertsCount,
    },
    { route: "History", label: "History", renderIcon: (c) => <HistoryIcon color={c} /> },
    { route: "Reports", label: "Reports", renderIcon: (c) => <ReportsIcon color={c} /> },
    { route: "Settings", label: "Settings", renderIcon: (c) => <SettingsIcon color={c} /> },
    { route: "Upcoming", label: "Upcoming Features", renderIcon: (c) => <UpcomingIcon color={c} /> },
  ];

  const initials = (user?.full_name || "Parent")
    .split(" ")
    .map((p) => p[0] || "")
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <Animated.View style={[styles.backdrop, { opacity: progress }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
      </Animated.View>

      <Animated.View
        style={[
          styles.drawer,
          cardShadowStyle(palette),
          {
            width: DRAWER_WIDTH,
            paddingTop: Math.max(insets.top, 16),
            paddingBottom: Math.max(insets.bottom, 16),
            backgroundColor: palette.surface,
            borderRightColor: palette.border,
            transform: [{ translateX }],
          },
        ]}
      >
        <View style={[styles.brandRow, { borderBottomColor: palette.border }]}>
          <View style={styles.brandLeft}>
            <BrandHeartIcon color={palette.primary} size={26} />
            <View>
              <Text style={[styles.brandName, { color: palette.heading }]}>Smart Child Monitor</Text>
              <Text style={{ color: palette.muted, fontSize: 11, fontWeight: "600" }}>
                Real-Time Parent Platform
              </Text>
            </View>
          </View>
          <TouchableOpacity
            onPress={onClose}
            style={[styles.closeBtn, { backgroundColor: palette.surfaceSubtle, borderColor: palette.border }]}
            accessibilityLabel="Close menu"
          >
            <CloseIcon color={palette.text} size={18} />
          </TouchableOpacity>
        </View>

        <ScrollView contentContainerStyle={styles.scroll}>
          {/* User Profile Section */}
          <View style={[styles.userCard, { backgroundColor: palette.sky, borderColor: palette.skyBorder }]}>
            <View style={styles.userTop}>
              <View style={[styles.userAvatar, { backgroundColor: palette.primary }]}>
                <Text style={styles.userAvatarText}>{initials}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text numberOfLines={1} style={[styles.userName, { color: palette.headingStrong }]}>
                  {user?.full_name || "Parent Account"}
                </Text>
                <Text numberOfLines={1} style={{ color: palette.muted, fontSize: 12 }}>
                  {user?.email || "Not signed in"}
                </Text>
                <Text style={{ color: palette.primary, fontSize: 11, fontWeight: "700", marginTop: 2 }}>
                  Role: {user?.role || "parent"}
                  {selectedChildLabel ? ` · Active: ${selectedChildLabel}` : ""}
                </Text>
              </View>
            </View>
            <View style={styles.userQuickRow}>
              <TouchableOpacity
                onPress={() => {
                  onSelectRoute("Profile");
                  onClose();
                }}
                style={[
                  styles.userPillBtn,
                  {
                    backgroundColor: activeRoute === "Profile" ? palette.primary : palette.surface,
                    borderColor: palette.skyBorder,
                  },
                ]}
              >
                <UserIcon color={activeRoute === "Profile" ? palette.primaryText : palette.primary} size={14} />
                <Text
                  style={{
                    color: activeRoute === "Profile" ? palette.primaryText : palette.heading,
                    fontSize: 12,
                    fontWeight: "700",
                  }}
                >
                  Child Profiles
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  onSelectRoute("Settings");
                  onClose();
                }}
                style={[styles.userPillBtn, { backgroundColor: palette.surface, borderColor: palette.skyBorder }]}
              >
                <SettingsIcon color={palette.primary} size={14} />
                <Text style={{ color: palette.heading, fontSize: 12, fontWeight: "700" }}>Account</Text>
              </TouchableOpacity>
            </View>
          </View>

          <Text style={[styles.sectionLabel, { color: palette.muted }]}>NAVIGATION</Text>

          {navItems.map((item) => {
            const active = activeRoute === item.route;
            const iconColor = active ? palette.primary : palette.muted;
            return (
              <TouchableOpacity
                key={item.route}
                onPress={() => {
                  onSelectRoute(item.route);
                  onClose();
                }}
                style={[
                  styles.navItem,
                  {
                    backgroundColor: active ? palette.mint : "transparent",
                    borderColor: active ? palette.primary : "transparent",
                  },
                ]}
              >
                <View style={styles.navItemLeft}>
                  {item.renderIcon(iconColor)}
                  <Text
                    style={{
                      color: active ? palette.heading : palette.text,
                      fontSize: 15,
                      fontWeight: active ? "800" : "600",
                    }}
                  >
                    {item.label}
                  </Text>
                </View>
                {item.badgeCount != null && item.badgeCount > 0 && (
                  <View style={[styles.badge, { backgroundColor: palette.fever }]}>
                    <Text style={styles.badgeText}>{item.badgeCount}</Text>
                  </View>
                )}
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(9, 24, 36, 0.52)",
  },
  drawer: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    borderRightWidth: 1,
  },
  brandRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 14,
    borderBottomWidth: 1,
  },
  brandLeft: { flexDirection: "row", alignItems: "center", gap: 10 },
  brandName: { fontSize: 16, fontWeight: "800" },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  scroll: { padding: 14, gap: 6 },
  userCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    gap: 10,
    marginBottom: 10,
  },
  userTop: { flexDirection: "row", alignItems: "center", gap: 10 },
  userAvatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  userAvatarText: { color: "#FFFFFF", fontSize: 14, fontWeight: "800" },
  userName: { fontSize: 15, fontWeight: "800" },
  userQuickRow: { flexDirection: "row", gap: 8 },
  userPillBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 1,
    paddingHorizontal: 6,
    marginBottom: 4,
  },
  navItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1,
  },
  navItemLeft: { flexDirection: "row", alignItems: "center", gap: 12 },
  badge: {
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    paddingHorizontal: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: { color: "#FFFFFF", fontSize: 11, fontWeight: "800" },
});
