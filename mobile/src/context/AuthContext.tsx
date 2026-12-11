import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { api, isAuthRejectionError } from "../services/api";
import { registerDevicePushToken } from "../services/notifications";
import { MobileRealtimeClient, WsConnectionState } from "../services/ws";
import { syncWidgetData, clearWidgetData } from "../services/widgetBridge";
import {
  AlertRecord,
  AssistantLang,
  ChildSummary,
  CohortPredictionsResponse,
  NotificationLogRecord,
  NotificationSettingsRecord,
  SimulationStatus,
  UserProfile,
} from "../types/health";

const LANG_STORAGE_KEY = "schm_mobile_language";
const SELECTED_CHILD_STORAGE_KEY = "schm_selected_child_id";

interface AuthContextValue {
  loading: boolean;
  user: UserProfile | null;
  childrenList: ChildSummary[];
  selectedChildId: string | null;
  alerts: AlertRecord[];
  notificationHistory: NotificationLogRecord[];
  notificationSettings: NotificationSettingsRecord | null;
  simulationStatus: SimulationStatus | null;
  predictions: CohortPredictionsResponse | null;
  language: AssistantLang;
  wsState: WsConnectionState;
  pushToken: string | null;
  pushMessage: string | null;
  sessionNotice: string | null;
  setSelectedChildId: (childId: string | null) => void;
  setLanguage: (lang: AssistantLang) => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  demoLogin: (email: string, password: string) => Promise<void>;
  register: (email: string, fullName: string, password: string, childIds: string[]) => Promise<void>;
  logout: () => Promise<void>;
  refreshData: () => Promise<void>;
  retrySession: () => Promise<void>;
  reconnectBackend: () => Promise<void>;
  updateNotificationSettings: (payload: {
    auto_notifications_enabled?: boolean;
    cooldown_minutes?: number;
  }) => Promise<NotificationSettingsRecord>;
  acknowledgeAlert: (alertId: number) => Promise<void>;
  resolveAlert: (alertId: number) => Promise<void>;
  registerPush: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export interface StartupSessionCallbacks {
  loadSession: () => Promise<{
    accessToken: string | null;
    refreshToken: string | null;
    cachedUser: UserProfile | null;
  }>;
  getMe: () => Promise<{ user: UserProfile }>;
  saveCachedUser: (user: UserProfile) => Promise<void>;
  clearTokens: () => Promise<void>;
  refreshData: () => Promise<void>;
  setUser: (user: UserProfile | null) => void;
  setSessionNotice: (notice: string | null) => void;
  connectRealtime: () => void;
  registerPush: () => void;
}

export async function restoreStartupSession(cb: StartupSessionCallbacks): Promise<void> {
  const session = await cb.loadSession();
  if (!session.accessToken) {
    cb.setUser(null);
    cb.setSessionNotice(null);
    return;
  }

  let validatedUser: UserProfile | null = null;
  try {
    const me = await cb.getMe();
    validatedUser = me.user;
    cb.setUser(me.user);
    cb.setSessionNotice(null);
    await cb.saveCachedUser(me.user).catch(() => {});
  } catch (err) {
    if (isAuthRejectionError(err)) {
      await cb.clearTokens();
      cb.setUser(null);
      cb.setSessionNotice(null);
      return;
    }
    // Preserve valid stored tokens on transient network errors, timeouts, or 5xx responses.
    if (session.cachedUser) {
      cb.setUser(session.cachedUser);
      cb.setSessionNotice("Offline or server unreachable. Showing cached session — tap Retry to sync.");
    } else {
      cb.setUser(null);
      cb.setSessionNotice("Server temporarily unreachable. Your saved session is preserved — tap Retry.");
    }
    return;
  }

  try {
    await cb.refreshData();
  } catch (err) {
    if (isAuthRejectionError(err)) {
      await cb.clearTokens();
      cb.setUser(null);
      cb.setSessionNotice(null);
      return;
    }
    if (validatedUser) {
      cb.setSessionNotice("Signed in, but live readings could not refresh right now. Pull or tap Retry.");
    }
  }
  cb.connectRealtime();
  cb.registerPush();
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [childrenList, setChildrenList] = useState<ChildSummary[]>([]);
  const [selectedChildId, setSelectedChildIdState] = useState<string | null>(null);
  const [alerts, setAlerts] = useState<AlertRecord[]>([]);
  const [notificationHistory, setNotificationHistory] = useState<NotificationLogRecord[]>([]);
  const [notificationSettings, setNotificationSettings] =
    useState<NotificationSettingsRecord | null>(null);
  const [simulationStatus, setSimulationStatus] = useState<SimulationStatus | null>(null);
  const [predictions, setPredictions] = useState<CohortPredictionsResponse | null>(null);
  const [language, setLanguageState] = useState<AssistantLang>("en");
  const [wsState, setWsState] = useState<WsConnectionState>("offline");
  const [pushToken, setPushToken] = useState<string | null>(null);
  const [pushMessage, setPushMessage] = useState<string | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  const wsRef = useRef<MobileRealtimeClient | null>(null);
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshInFlightRef = useRef<Promise<void> | null>(null);

  const setSelectedChildId = useCallback((childId: string | null) => {
    setSelectedChildIdState(childId);
    if (childId) {
      AsyncStorage.setItem(SELECTED_CHILD_STORAGE_KEY, childId).catch(() => {});
    } else {
      AsyncStorage.removeItem(SELECTED_CHILD_STORAGE_KEY).catch(() => {});
    }
  }, []);

  useEffect(() => {
    AsyncStorage.getItem(LANG_STORAGE_KEY)
      .then((saved) => {
        if (saved && ["en", "hi", "kn", "ta", "es", "fr"].includes(saved)) {
          setLanguageState(saved as AssistantLang);
        }
      })
      .catch(() => {});
    AsyncStorage.getItem(SELECTED_CHILD_STORAGE_KEY)
      .then((savedChild) => {
        if (savedChild) {
          setSelectedChildIdState((prev) => prev || savedChild);
        }
      })
      .catch(() => {});
  }, []);

  const setLanguage = async (lang: AssistantLang) => {
    setLanguageState(lang);
    try {
      await AsyncStorage.setItem(LANG_STORAGE_KEY, lang);
    } catch {
      // Ignore storage error.
    }
  };

  const refreshData = useCallback(async () => {
    if (!api.getAccessToken()) return;
    if (refreshInFlightRef.current) {
      return refreshInFlightRef.current;
    }
    const run = (async () => {
      try {
        const [
          fetchedChildren,
          fetchedAlerts,
          fetchedNotifs,
          simStat,
          cohortPred,
          widgetSummary,
          notifSettingsRes,
        ] = await Promise.all([
          api.getChildren(),
          api.getAlerts(),
          api.getNotificationHistory(),
          api.getSimulationStatus(),
          api.getPredictions(12),
          api.getWidgetSummary(),
          api.getNotificationSettings().catch(() => null),
        ]);
        setChildrenList(fetchedChildren);
        setAlerts(fetchedAlerts);
        setNotificationHistory(fetchedNotifs);
        setSimulationStatus(simStat);
        setPredictions(cohortPred);
        setNotificationSettings(notifSettingsRes);
        setSelectedChildIdState((prev) => {
          const valid = prev && fetchedChildren.some((c) => c.child_id === prev);
          const nextId = valid ? prev : fetchedChildren[0]?.child_id ?? null;
          if (nextId && nextId !== prev) {
            AsyncStorage.setItem(SELECTED_CHILD_STORAGE_KEY, nextId).catch(() => {});
          }
          return nextId;
        });
        await syncWidgetData(widgetSummary, api.getBaseUrl(), api.getAccessToken());
      } finally {
        refreshInFlightRef.current = null;
      }
    })();
    refreshInFlightRef.current = run;
    return run;
  }, []);

  const scheduleRealtimeRefresh = useCallback(() => {
    if (refreshTimerRef.current) {
      clearTimeout(refreshTimerRef.current);
    }
    refreshTimerRef.current = setTimeout(() => {
      refreshTimerRef.current = null;
      void refreshData().catch((err) => {
        const message =
          err instanceof Error ? err.message : 'Unable to refresh monitoring data.';
        setSessionNotice(message);
      });
    }, 450);
  }, [refreshData]);

  const connectRealtime = useCallback(() => {
    if (wsRef.current) {
      wsRef.current.disconnect();
    }
    const client = new MobileRealtimeClient(
      () => api.getBaseUrl(),
      () => api.getAccessToken(),
      (envelope) => {
        if (
          envelope.type === "reading.created" ||
          envelope.type === "status.changed" ||
          envelope.type === "alert.created" ||
          envelope.type === "alert.updated" ||
          envelope.type === "device.updated" ||
          envelope.type === "simulation.tick" ||
          envelope.type === "notification_settings.updated"
        ) {
          if (envelope.type === "notification_settings.updated" && envelope.payload) {
            setNotificationSettings(envelope.payload as unknown as NotificationSettingsRecord);
          }
          scheduleRealtimeRefresh();
        }
      },
      setWsState
    );
    wsRef.current = client;
    client.connect();
  }, [scheduleRealtimeRefresh]);

  const registerPush = useCallback(async () => {
    const result = await registerDevicePushToken();
    if (result.registered && result.token) {
      setPushToken(result.token);
      setPushMessage("Push notifications registered for this device.");
    } else {
      setPushMessage(result.reason || "Push registration skipped.");
    }
  }, []);

  const runStartupRestore = useCallback(async () => {
    try {
      await restoreStartupSession({
        loadSession: () => api.loadSession(),
        getMe: () => api.getMe(),
        saveCachedUser: (u) => api.saveCachedUser(u),
        clearTokens: () => api.clearTokens(),
        refreshData,
        setUser,
        setSessionNotice,
        connectRealtime,
        registerPush: () => {
          void registerPush();
        },
      });
    } finally {
      setLoading(false);
    }
  }, [connectRealtime, refreshData, registerPush]);

  const retrySession = useCallback(async () => {
    setLoading(true);
    await runStartupRestore();
  }, [runStartupRestore]);

  const reconnectBackend = useCallback(async () => {
    connectRealtime();
    await refreshData();
  }, [connectRealtime, refreshData]);

  useEffect(() => {
    api.setUnauthorizedHandler(() => {
      wsRef.current?.disconnect();
      void clearWidgetData();
      setUser(null);
      setSessionNotice(null);
      setChildrenList([]);
      setAlerts([]);
      setNotificationHistory([]);
      setSelectedChildId(null);
    });

    void runStartupRestore();

    return () => {
      wsRef.current?.disconnect();
    };
  }, [runStartupRestore, setSelectedChildId]);

  const login = async (email: string, password: string) => {
    const res = await api.login(email, password);
    setUser(res.user);
    setSessionNotice(null);
    await refreshData().catch(() => {});
    connectRealtime();
    void registerPush();
  };

  const demoLogin = async (email: string, password: string) => {
    const res = await api.demoLogin(email, password);
    setUser(res.user);
    setSessionNotice(null);
    await refreshData().catch(() => {});
    connectRealtime();
    void registerPush();
  };

  const register = async (
    email: string,
    fullName: string,
    password: string,
    childIds: string[]
  ) => {
    const res = await api.register({
      email,
      full_name: fullName,
      password,
      child_ids: childIds,
    });
    setUser(res.user);
    setSessionNotice(null);
    await refreshData().catch(() => {});
    connectRealtime();
    void registerPush();
  };

  const logout = async () => {
    if (pushToken) {
      try {
        await api.removeNotificationToken(pushToken);
      } catch {
        // Ignore cleanup failure.
      }
    }
    wsRef.current?.disconnect();
    await api.logout();
    void clearWidgetData();
    setUser(null);
    setSessionNotice(null);
    setChildrenList([]);
    setAlerts([]);
    setNotificationHistory([]);
    setSelectedChildId(null);
    setNotificationSettings(null);
    setPushToken(null);
  };

  const updateNotificationSettings = async (payload: {
    auto_notifications_enabled?: boolean;
    cooldown_minutes?: number;
  }) => {
    const updated = await api.updateNotificationSettings(payload);
    setNotificationSettings(updated);
    return updated;
  };

  const acknowledgeAlert = async (alertId: number) => {
    await api.acknowledgeAlert(alertId);
    await refreshData();
  };

  const resolveAlert = async (alertId: number) => {
    await api.resolveAlert(alertId);
    await refreshData();
  };

  return (
    <AuthContext.Provider
      value={{
        loading,
        user,
        childrenList,
        selectedChildId,
        alerts,
        notificationHistory,
        notificationSettings,
        simulationStatus,
        predictions,
        language,
        wsState,
        pushToken,
        pushMessage,
        sessionNotice,
        setSelectedChildId,
        setLanguage,
        login,
        demoLogin,
        register,
        logout,
        refreshData,
        retrySession,
        reconnectBackend,
        updateNotificationSettings,
        acknowledgeAlert,
        resolveAlert,
        registerPush,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider.");
  }
  return ctx;
}
