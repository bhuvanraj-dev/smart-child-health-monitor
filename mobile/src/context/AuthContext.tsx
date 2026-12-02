import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { api } from "../services/api";
import { registerDevicePushToken } from "../services/notifications";
import { MobileRealtimeClient, WsConnectionState } from "../services/ws";
import { syncWidgetData } from "../services/widgetBridge";
import { AlertRecord, ChildSummary, UserProfile } from "../types/health";

interface AuthContextValue {
  loading: boolean;
  user: UserProfile | null;
  childrenList: ChildSummary[];
  selectedChildId: string | null;
  alerts: AlertRecord[];
  wsState: WsConnectionState;
  pushToken: string | null;
  pushMessage: string | null;
  setSelectedChildId: (childId: string | null) => void;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, fullName: string, password: string, childIds: string[]) => Promise<void>;
  logout: () => Promise<void>;
  refreshData: () => Promise<void>;
  acknowledgeAlert: (alertId: number) => Promise<void>;
  resolveAlert: (alertId: number) => Promise<void>;
  registerPush: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [childrenList, setChildrenList] = useState<ChildSummary[]>([]);
  const [selectedChildId, setSelectedChildId] = useState<string | null>(null);
  const [alerts, setAlerts] = useState<AlertRecord[]>([]);
  const [wsState, setWsState] = useState<WsConnectionState>("offline");
  const [pushToken, setPushToken] = useState<string | null>(null);
  const [pushMessage, setPushMessage] = useState<string | null>(null);

  const wsRef = useRef<MobileRealtimeClient | null>(null);

  const refreshData = useCallback(async () => {
    if (!api.getAccessToken()) return;
    const [fetchedChildren, fetchedAlerts, widgetSummary] = await Promise.all([
      api.getChildren(),
      api.getAlerts(),
      api.getWidgetSummary(),
    ]);
    setChildrenList(fetchedChildren);
    setAlerts(fetchedAlerts);
    setSelectedChildId((prev) => {
      if (prev && fetchedChildren.some((c) => c.child_id === prev)) return prev;
      return fetchedChildren[0]?.child_id ?? null;
    });
    await syncWidgetData(
      widgetSummary.children,
      api.getBaseUrl(),
      api.getAccessToken()
    );
  }, []);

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
          envelope.type === "device.updated"
        ) {
          void refreshData();
        }
      },
      setWsState
    );
    wsRef.current = client;
    client.connect();
  }, [refreshData]);

  const registerPush = useCallback(async () => {
    const result = await registerDevicePushToken();
    if (result.registered && result.token) {
      setPushToken(result.token);
      setPushMessage("Push notifications registered for this device.");
    } else {
      setPushMessage(result.reason || "Push registration skipped.");
    }
  }, []);

  useEffect(() => {
    api.setUnauthorizedHandler(() => {
      wsRef.current?.disconnect();
      setUser(null);
      setChildrenList([]);
      setAlerts([]);
      setSelectedChildId(null);
    });

    (async () => {
      try {
        const session = await api.loadSession();
        if (session.accessToken) {
          const me = await api.getMe();
          setUser(me.user);
          await refreshData();
          connectRealtime();
        }
      } catch {
        await api.clearTokens();
      } finally {
        setLoading(false);
      }
    })();

    return () => {
      wsRef.current?.disconnect();
    };
  }, [connectRealtime, refreshData]);

  const login = async (email: string, password: string) => {
    const res = await api.login(email, password);
    setUser(res.user);
    await refreshData();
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
    await refreshData();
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
    setUser(null);
    setChildrenList([]);
    setAlerts([]);
    setSelectedChildId(null);
    setPushToken(null);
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
        wsState,
        pushToken,
        pushMessage,
        setSelectedChildId,
        login,
        register,
        logout,
        refreshData,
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
