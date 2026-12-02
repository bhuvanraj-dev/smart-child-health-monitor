import React, { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Text, View } from "react-native";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import {
  DarkTheme,
  DefaultTheme,
  NavigationContainer,
  useNavigationContainerRef,
} from "@react-navigation/native";
import * as Linking from "expo-linking";
import { useAuth } from "../context/AuthContext";
import { attachNotificationListeners } from "../services/notifications";
import { useTheme } from "../theme/ThemeProvider";
import { AlertsScreen } from "../screens/AlertsScreen";
import { ChildProfileScreen } from "../screens/ChildProfileScreen";
import { ForgotPasswordScreen } from "../screens/ForgotPasswordScreen";
import { HistoryScreen } from "../screens/HistoryScreen";
import { HomeScreen } from "../screens/HomeScreen";
import { LoginScreen } from "../screens/LoginScreen";
import { RegisterScreen } from "../screens/RegisterScreen";
import { ReportsScreen } from "../screens/ReportsScreen";
import { SettingsScreen } from "../screens/SettingsScreen";

export type MainTabParamList = {
  Home: undefined;
  History: undefined;
  Alerts: undefined;
  Profile: undefined;
  Reports: undefined;
  Settings: undefined;
};

const Tab = createBottomTabNavigator<MainTabParamList>();

export const AppNavigator: React.FC = () => {
  const { palette, isDark } = useTheme();
  const { loading, user, setSelectedChildId, refreshData } = useAuth();
  const [authScreen, setAuthScreen] = useState<"login" | "register" | "forgot">("login");
  const navRef = useNavigationContainerRef<MainTabParamList>();

  useEffect(() => {
    const detach = attachNotificationListeners(
      (title, body) => {
        Alert.alert(title, body);
        void refreshData();
      },
      (payload) => {
        if (payload.child_id) {
          setSelectedChildId(payload.child_id);
        }
        if (navRef.isReady()) {
          navRef.navigate("Alerts");
        }
      }
    );
    return detach;
  }, [navRef, refreshData, setSelectedChildId]);

  useEffect(() => {
    const handleUrl = (url: string | null) => {
      if (!url) return;
      const parsed = Linking.parse(url);
      if (parsed.path?.startsWith("child/")) {
        const childId = parsed.path.slice("child/".length);
        if (childId) {
          setSelectedChildId(childId);
          if (navRef.isReady()) {
            navRef.navigate("Profile");
          }
        }
      }
    };
    void Linking.getInitialURL().then(handleUrl);
    const sub = Linking.addEventListener("url", (ev) => handleUrl(ev.url));
    return () => sub.remove();
  }, [navRef, setSelectedChildId]);

  if (loading) {
    return (
      <View style={{ flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: palette.background }}>
        <ActivityIndicator size="large" color={palette.primary} />
      </View>
    );
  }

  if (!user) {
    if (authScreen === "register") {
      return <RegisterScreen onBack={() => setAuthScreen("login")} />;
    }
    if (authScreen === "forgot") {
      return <ForgotPasswordScreen onBack={() => setAuthScreen("login")} />;
    }
    return (
      <LoginScreen
        onNavigateRegister={() => setAuthScreen("register")}
        onNavigateForgot={() => setAuthScreen("forgot")}
      />
    );
  }

  const navTheme = {
    ...(isDark ? DarkTheme : DefaultTheme),
    colors: {
      ...(isDark ? DarkTheme.colors : DefaultTheme.colors),
      primary: palette.primary,
      background: palette.background,
      card: palette.surface,
      text: palette.text,
      border: palette.border,
    },
  };

  return (
    <NavigationContainer ref={navRef} theme={navTheme}>
      <Tab.Navigator
        screenOptions={{
          headerStyle: { backgroundColor: palette.surface },
          headerTintColor: palette.heading,
          tabBarStyle: { backgroundColor: palette.surface, borderTopColor: palette.border },
          tabBarActiveTintColor: palette.primary,
          tabBarInactiveTintColor: palette.muted,
        }}
      >
        <Tab.Screen
          name="Home"
          options={{
            title: "Monitor",
            tabBarIcon: ({ color }) => <Text style={{ color, fontWeight: "700" }}>♥</Text>,
          }}
        >
          {({ navigation }) => (
            <HomeScreen
              onOpenAlerts={() => navigation.navigate("Alerts")}
              onOpenProfile={() => navigation.navigate("Profile")}
            />
          )}
        </Tab.Screen>
        <Tab.Screen
          name="History"
          component={HistoryScreen}
          options={{
            title: "History",
            tabBarIcon: ({ color }) => <Text style={{ color, fontWeight: "700" }}>∿</Text>,
          }}
        />
        <Tab.Screen
          name="Alerts"
          component={AlertsScreen}
          options={{
            title: "Alerts",
            tabBarIcon: ({ color }) => <Text style={{ color, fontWeight: "700" }}>!</Text>,
          }}
        />
        <Tab.Screen
          name="Profile"
          component={ChildProfileScreen}
          options={{
            title: "Profile",
            tabBarIcon: ({ color }) => <Text style={{ color, fontWeight: "700" }}>☺</Text>,
          }}
        />
        <Tab.Screen
          name="Reports"
          component={ReportsScreen}
          options={{
            title: "Reports",
            tabBarIcon: ({ color }) => <Text style={{ color, fontWeight: "700" }}>▤</Text>,
          }}
        />
        <Tab.Screen
          name="Settings"
          component={SettingsScreen}
          options={{
            title: "Settings",
            tabBarIcon: ({ color }) => <Text style={{ color, fontWeight: "700" }}>⚙</Text>,
          }}
        />
      </Tab.Navigator>
    </NavigationContainer>
  );
};
