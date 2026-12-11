import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Animated, BackHandler, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Linking from "expo-linking";
import { AppHeader } from "../components/AppHeader";
import { ChildSelectorModal } from "../components/ChildSelectorModal";
import { AppRoute, SideDrawer } from "../components/SideDrawer";
import { useAuth } from "../context/AuthContext";
import { attachNotificationListeners } from "../services/notifications";
import { useTheme } from "../theme/ThemeProvider";
import { AlertsScreen } from "../screens/AlertsScreen";
import { AssistantScreen } from "../screens/AssistantScreen";
import { ChildProfileScreen } from "../screens/ChildProfileScreen";
import { ForgotPasswordScreen } from "../screens/ForgotPasswordScreen";
import { HistoryScreen } from "../screens/HistoryScreen";
import { HomeScreen } from "../screens/HomeScreen";
import { LoginScreen } from "../screens/LoginScreen";
import { PredictionsScreen } from "../screens/PredictionsScreen";
import { RegisterScreen } from "../screens/RegisterScreen";
import { ReportsScreen } from "../screens/ReportsScreen";
import { SettingsScreen } from "../screens/SettingsScreen";
import { UpcomingFeaturesScreen } from "../screens/UpcomingFeaturesScreen";

const ROUTE_TITLES: Record<AppRoute, string> = {
  Home: "Monitoring",
  Predictions: "Prediction",
  Assistant: "AI Assistant",
  Alerts: "Alerts",
  History: "History",
  Reports: "Reports",
  Settings: "Settings",
  Upcoming: "Upcoming Features",
  Profile: "Child Profiles",
};

export const AppNavigator: React.FC = () => {
  const { palette } = useTheme();
  const insets = useSafeAreaInsets();
  const {
    loading,
    user,
    childrenList,
    selectedChildId,
    setSelectedChildId,
    alerts,
    wsState,
    refreshData,
  } = useAuth();

  const [authScreen, setAuthScreen] = useState<"login" | "register" | "forgot">("login");
  const [activeRoute, setActiveRoute] = useState<AppRoute>("Home");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [autoSpeakAssistant, setAutoSpeakAssistant] = useState(false);
  const screenFade = useRef(new Animated.Value(1)).current;

  const navigateTo = (next: AppRoute) => {
    setActiveRoute(next);
  };

  useEffect(() => {
    screenFade.setValue(0.35);
    Animated.timing(screenFade, {
      toValue: 1,
      duration: 180,
      useNativeDriver: true,
    }).start();
  }, [activeRoute, screenFade]);

  useEffect(() => {
    if (!user) return undefined;
    const detach = attachNotificationListeners(
      (title, body) => {
        Alert.alert(title, body);
        void refreshData().catch(() => {});
      },
      (payload) => {
        if (payload.child_id) {
          setSelectedChildId(payload.child_id);
        }
        setActiveRoute("Alerts");
      }
    );
    return detach;
  }, [refreshData, setSelectedChildId, user]);

  useEffect(() => {
    const handleUrl = (url: string | null) => {
      if (!url) return;
      const parsed = Linking.parse(url);
      const path = parsed.path || "";
      if (path.startsWith("child/")) {
        const childId = path.slice("child/".length);
        if (childId) {
          setSelectedChildId(childId);
          setActiveRoute("Profile");
        }
      } else if (path === "assistant") {
        if (parsed.queryParams?.autospeak === "1") {
          setAutoSpeakAssistant(true);
        }
        setActiveRoute("Assistant");
      } else if (path === "predictions") {
        setActiveRoute("Predictions");
      } else if (path === "alerts") {
        setActiveRoute("Alerts");
      }
    };
    void Linking.getInitialURL().then(handleUrl);
    const sub = Linking.addEventListener("url", (ev) => handleUrl(ev.url));
    return () => sub.remove();
  }, [setSelectedChildId]);

  useEffect(() => {
    if (!user) return undefined;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (drawerOpen) {
        setDrawerOpen(false);
        return true;
      }
      if (pickerOpen) {
        setPickerOpen(false);
        return true;
      }
      if (activeRoute !== "Home") {
        setActiveRoute("Home");
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [activeRoute, drawerOpen, pickerOpen, user]);

  if (loading) {
    return (
      <View
        style={{
          flex: 1,
          justifyContent: "center",
          alignItems: "center",
          backgroundColor: palette.background,
        }}
      >
        <ActivityIndicator size="large" color={palette.primary} />
      </View>
    );
  }

  if (!user) {
    if (authScreen === "register") {
      return (
        <View style={{ flex: 1, paddingTop: insets.top, backgroundColor: palette.background }}>
          <RegisterScreen onBack={() => setAuthScreen("login")} />
        </View>
      );
    }
    if (authScreen === "forgot") {
      return (
        <View style={{ flex: 1, paddingTop: insets.top, backgroundColor: palette.background }}>
          <ForgotPasswordScreen onBack={() => setAuthScreen("login")} />
        </View>
      );
    }
    return (
      <View style={{ flex: 1, paddingTop: insets.top, backgroundColor: palette.background }}>
        <LoginScreen
          onNavigateRegister={() => setAuthScreen("register")}
          onNavigateForgot={() => setAuthScreen("forgot")}
        />
      </View>
    );
  }

  const activeChild =
    childrenList.find((c) => c.child_id === selectedChildId) || childrenList[0] || null;
  const activeAlertsCount = alerts.filter((a) => a.status === "active").length;

  const renderScreen = () => {
    switch (activeRoute) {
      case "Home":
        return (
          <HomeScreen
            onOpenAlerts={() => navigateTo("Alerts")}
            onOpenProfile={() => navigateTo("Profile")}
            onOpenPredictions={() => navigateTo("Predictions")}
            onOpenAssistant={() => navigateTo("Assistant")}
            onOpenChildPicker={() => setPickerOpen(true)}
          />
        );
      case "Predictions":
        return <PredictionsScreen />;
      case "Assistant":
        return (
          <AssistantScreen
            autoSpeakSummary={autoSpeakAssistant}
            onConsumeAutoSpeak={() => setAutoSpeakAssistant(false)}
            onNavigateTarget={(screen, childId) => {
              if (childId) setSelectedChildId(childId);
              if (
                screen === "Alerts" ||
                screen === "Predictions" ||
                screen === "Profile" ||
                screen === "Home"
              ) {
                navigateTo(screen as AppRoute);
              }
            }}
          />
        );
      case "Alerts":
        return <AlertsScreen />;
      case "History":
        return <HistoryScreen />;
      case "Reports":
        return <ReportsScreen />;
      case "Profile":
        return <ChildProfileScreen />;
      case "Settings":
        return <SettingsScreen />;
      case "Upcoming":
        return <UpcomingFeaturesScreen />;
      default:
        return null;
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: palette.background, paddingTop: insets.top }}>
      <AppHeader
        screenTitle={ROUTE_TITLES[activeRoute]}
        activeChildName={activeChild ? activeChild.display_name : null}
        wsState={wsState}
        onOpenDrawer={() => setDrawerOpen(true)}
        onOpenChildPicker={() => setPickerOpen(true)}
      />

      <Animated.View style={{ flex: 1, opacity: screenFade }}>{renderScreen()}</Animated.View>

      <ChildSelectorModal
        visible={pickerOpen}
        childrenList={childrenList}
        selectedChildId={activeChild?.child_id ?? null}
        onSelect={(id) => setSelectedChildId(id)}
        onClose={() => setPickerOpen(false)}
      />

      <SideDrawer
        visible={drawerOpen}
        activeRoute={activeRoute}
        user={user}
        activeAlertsCount={activeAlertsCount}
        selectedChildLabel={activeChild ? activeChild.display_name : null}
        onSelectRoute={navigateTo}
        onClose={() => setDrawerOpen(false)}
      />
    </View>
  );
};
