import * as SecureStore from "expo-secure-store";
import Constants from "expo-constants";
import {
  AlertRecord,
  AnalyticsResponse,
  AssistantLang,
  AssistantResponse,
  AuthResponse,
  ChildDetail,
  ChildPrediction,
  ChildSummary,
  CohortPredictionsResponse,
  DeviceRecord,
  NotificationLogRecord,
  SimulationStatus,
  WidgetSummaryPayload,
} from "../types/health";

const ACCESS_KEY = "schm_access_token";
const REFRESH_KEY = "schm_refresh_token";
const API_URL_OVERRIDE_KEY = "schm_api_url";

export function getDefaultApiBaseUrl(): string {
  const envUrl = process.env.EXPO_PUBLIC_API_URL;
  if (envUrl && envUrl.trim()) return envUrl.replace(/\/+$/, "");
  const extraUrl = Constants.expoConfig?.extra?.apiBaseUrl;
  if (typeof extraUrl === "string" && extraUrl.trim()) {
    return extraUrl.replace(/\/+$/, "");
  }
  return "http://localhost:8001";
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

class ApiClient {
  private baseUrl: string = getDefaultApiBaseUrl();
  private accessToken: string | null = null;
  private refreshToken: string | null = null;
  private onUnauthorized: (() => void) | null = null;

  setUnauthorizedHandler(handler: (() => void) | null) {
    this.onUnauthorized = handler;
  }

  getBaseUrl(): string {
    return this.baseUrl;
  }

  getAccessToken(): string | null {
    return this.accessToken;
  }

  async setBaseUrl(url: string): Promise<void> {
    const cleaned = url.trim().replace(/\/+$/, "") || getDefaultApiBaseUrl();
    this.baseUrl = cleaned;
    await SecureStore.setItemAsync(API_URL_OVERRIDE_KEY, cleaned);
  }

  async loadSession(): Promise<{ accessToken: string | null; refreshToken: string | null }> {
    const [savedUrl, access, refresh] = await Promise.all([
      SecureStore.getItemAsync(API_URL_OVERRIDE_KEY),
      SecureStore.getItemAsync(ACCESS_KEY),
      SecureStore.getItemAsync(REFRESH_KEY),
    ]);
    if (savedUrl) this.baseUrl = savedUrl;
    this.accessToken = access;
    this.refreshToken = refresh;
    return { accessToken: access, refreshToken: refresh };
  }

  async saveTokens(access: string, refresh: string): Promise<void> {
    this.accessToken = access;
    this.refreshToken = refresh;
    await Promise.all([
      SecureStore.setItemAsync(ACCESS_KEY, access),
      SecureStore.setItemAsync(REFRESH_KEY, refresh),
    ]);
  }

  async clearTokens(): Promise<void> {
    this.accessToken = null;
    this.refreshToken = null;
    await Promise.all([
      SecureStore.deleteItemAsync(ACCESS_KEY),
      SecureStore.deleteItemAsync(REFRESH_KEY),
    ]);
  }

  async request<T>(path: string, init: RequestInit = {}, retryOn401 = true): Promise<T> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...((init.headers as Record<string, string>) || {}),
    };
    if (this.accessToken) {
      headers.Authorization = `Bearer ${this.accessToken}`;
    }

    const response = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers,
    });

    if (response.status === 401 && retryOn401 && this.refreshToken) {
      const refreshed = await this.tryRefresh();
      if (refreshed) {
        return this.request<T>(path, init, false);
      }
      await this.clearTokens();
      this.onUnauthorized?.();
    }

    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      const msg =
        typeof body.detail === "string"
          ? body.detail
          : `Request failed (${response.status})`;
      throw new ApiError(msg, response.status);
    }

    return (await response.json()) as T;
  }

  private async tryRefresh(): Promise<boolean> {
    if (!this.refreshToken) return false;
    try {
      const response = await fetch(`${this.baseUrl}/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: this.refreshToken }),
      });
      if (!response.ok) return false;
      const data = (await response.json()) as AuthResponse;
      await this.saveTokens(data.access_token, data.refresh_token);
      return true;
    } catch {
      return false;
    }
  }

  getHealth(): Promise<{ status: string; demo_auth_enabled?: boolean; simulation_running?: boolean }> {
    return this.request("/health", {}, false);
  }

  async register(payload: {
    email: string;
    full_name: string;
    password: string;
    child_ids?: string[];
  }): Promise<AuthResponse> {
    const data = await this.request<AuthResponse>(
      "/auth/register",
      { method: "POST", body: JSON.stringify(payload) },
      false
    );
    await this.saveTokens(data.access_token, data.refresh_token);
    return data;
  }

  async login(email: string, password: string): Promise<AuthResponse> {
    const data = await this.request<AuthResponse>(
      "/auth/login",
      { method: "POST", body: JSON.stringify({ email, password }) },
      false
    );
    await this.saveTokens(data.access_token, data.refresh_token);
    return data;
  }

  async demoLogin(email: string, password: string): Promise<AuthResponse> {
    const data = await this.request<AuthResponse>(
      "/auth/demo-login",
      { method: "POST", body: JSON.stringify({ email, password }) },
      false
    );
    await this.saveTokens(data.access_token, data.refresh_token);
    return data;
  }

  async logout(): Promise<void> {
    try {
      if (this.accessToken) {
        await this.request("/auth/logout", { method: "POST" }, false);
      }
    } finally {
      await this.clearTokens();
    }
  }

  async requestPasswordReset(email: string): Promise<{ accepted: boolean; message: string; reset_token?: string }> {
    return this.request(
      "/auth/password-reset/request",
      { method: "POST", body: JSON.stringify({ email }) },
      false
    );
  }

  async confirmPasswordReset(payload: {
    email: string;
    reset_token: string;
    new_password: string;
  }): Promise<{ reset: boolean }> {
    return this.request(
      "/auth/password-reset/confirm",
      { method: "POST", body: JSON.stringify(payload) },
      false
    );
  }

  getMe() {
    return this.request<{ user: AuthResponse["user"]; child_ids: string[] }>("/auth/me");
  }

  getChildren(): Promise<ChildSummary[]> {
    return this.request<ChildSummary[]>("/api/children");
  }

  createOrLinkChild(payload: {
    child_id: string;
    display_name: string;
    age_months?: number | null;
  }): Promise<ChildSummary> {
    return this.request<ChildSummary>("/api/children", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  getChildDetail(childId: string, days = 30): Promise<ChildDetail> {
    return this.request<ChildDetail>(
      `/api/children/${encodeURIComponent(childId)}?days=${days}`
    );
  }

  getAnalytics(
    childId: string,
    period: "daily" | "weekly" | "monthly",
    startDate?: string,
    endDate?: string
  ): Promise<AnalyticsResponse> {
    const params = new URLSearchParams({ child_id: childId, period });
    if (startDate) params.set("start_date", startDate);
    if (endDate) params.set("end_date", endDate);
    return this.request<AnalyticsResponse>(`/api/analytics?${params.toString()}`);
  }

  getAlerts(childId?: string, statusFilter?: string): Promise<AlertRecord[]> {
    const params = new URLSearchParams();
    if (childId) params.set("child_id", childId);
    if (statusFilter) params.set("status", statusFilter);
    const qs = params.toString() ? `?${params.toString()}` : "";
    return this.request<AlertRecord[]>(`/api/alerts${qs}`);
  }

  acknowledgeAlert(alertId: number): Promise<AlertRecord> {
    return this.request<AlertRecord>(`/api/alerts/${alertId}/acknowledge`, {
      method: "POST",
    });
  }

  resolveAlert(alertId: number): Promise<AlertRecord> {
    return this.request<AlertRecord>(`/api/alerts/${alertId}/resolve`, {
      method: "POST",
    });
  }

  getNotificationHistory(): Promise<NotificationLogRecord[]> {
    return this.request<NotificationLogRecord[]>("/api/notifications/history");
  }

  getDevices(childId?: string): Promise<DeviceRecord[]> {
    const qs = childId ? `?child_id=${encodeURIComponent(childId)}` : "";
    return this.request<DeviceRecord[]>(`/api/devices${qs}`);
  }

  registerNotificationToken(payload: {
    token: string;
    platform: "android" | "ios" | "web";
    device_label?: string;
    child_id?: string | null;
  }) {
    return this.request("/api/notifications/tokens", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  removeNotificationToken(token: string) {
    return this.request("/api/notifications/tokens", {
      method: "DELETE",
      body: JSON.stringify({ token }),
    });
  }

  getSimulationStatus(): Promise<SimulationStatus> {
    return this.request("/api/simulation/status");
  }

  stepSimulation(steps = 1): Promise<{ status: SimulationStatus }> {
    return this.request("/api/simulation/step", {
      method: "POST",
      body: JSON.stringify({ steps }),
    });
  }

  pauseSimulation(): Promise<SimulationStatus> {
    return this.request("/api/simulation/pause", { method: "POST" });
  }

  resumeSimulation(): Promise<SimulationStatus> {
    return this.request("/api/simulation/resume", { method: "POST" });
  }

  getPredictions(horizonHours: 6 | 12 | 24 = 12): Promise<CohortPredictionsResponse> {
    return this.request(`/api/predictions?horizon_hours=${horizonHours}`);
  }

  getChildPrediction(childId: string, horizonHours: 6 | 12 | 24 = 12): Promise<ChildPrediction> {
    return this.request(
      `/api/predictions/${encodeURIComponent(childId)}?horizon_hours=${horizonHours}`
    );
  }

  queryAssistant(payload: {
    query: string;
    language: AssistantLang;
    child_id?: string | null;
  }): Promise<AssistantResponse> {
    return this.request("/api/assistant/query", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  getWidgetSummary(): Promise<WidgetSummaryPayload> {
    return this.request("/api/widget/summary");
  }

  getReportPdfUrl(childId: string, startDate?: string, endDate?: string): string {
    const params = new URLSearchParams();
    if (startDate) params.set("start_date", startDate);
    if (endDate) params.set("end_date", endDate);
    const qs = params.toString() ? `?${params.toString()}` : "";
    return `${this.baseUrl}/api/reports/child/${encodeURIComponent(childId)}/pdf${qs}`;
  }
}

export const api = new ApiClient();
