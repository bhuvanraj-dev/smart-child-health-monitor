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
  NotificationSettingsRecord,
  DemoNotificationResponse,
  SimulationStatus,
  UserProfile,
  WidgetSummaryPayload,
} from "../types/health";

const ACCESS_KEY = "schm_access_token";
const REFRESH_KEY = "schm_refresh_token";
const USER_KEY = "schm_user_profile";
const API_URL_OVERRIDE_KEY = "schm_api_url";
export const DEFAULT_API_TIMEOUT_MS = 45_000;

export function getDefaultApiBaseUrl(): string {
  const envUrl = process.env.EXPO_PUBLIC_API_URL;
  if (envUrl && envUrl.trim()) return envUrl.replace(/\/+$/, "");
  const extraUrl = Constants.expoConfig?.extra?.apiBaseUrl;
  if (typeof extraUrl === "string" && extraUrl.trim()) {
    return extraUrl.replace(/\/+$/, "");
  }
  return "https://smart-child-health-monitor-ya3b.onrender.com";
}

export type ApiErrorCode = "http" | "timeout" | "network";

export class ApiError extends Error {
  status: number;
  code: ApiErrorCode;
  constructor(message: string, status: number, code: ApiErrorCode = "http") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function isAuthRejectionError(error: unknown): boolean {
  return (
    error instanceof ApiError
    && error.code === "http"
    && (error.status === 401 || error.status === 403)
  );
}

type RefreshOutcome = "ok" | "invalid" | "transient";

class ApiClient {
  private baseUrl: string = getDefaultApiBaseUrl();
  private timeoutMs: number = DEFAULT_API_TIMEOUT_MS;
  private accessToken: string | null = null;
  private refreshToken: string | null = null;
  private onUnauthorized: (() => void) | null = null;
  private refreshInFlight: Promise<RefreshOutcome> | null = null;

  setUnauthorizedHandler(handler: (() => void) | null) {
    this.onUnauthorized = handler;
  }

  getRequestTimeoutMs(): number {
    return this.timeoutMs;
  }

  setRequestTimeoutMs(ms: number) {
    this.timeoutMs = Math.max(100, Math.round(ms));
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

  async loadSession(): Promise<{
    accessToken: string | null;
    refreshToken: string | null;
    cachedUser: UserProfile | null;
  }> {
    const [savedUrl, access, refresh, rawUser] = await Promise.all([
      SecureStore.getItemAsync(API_URL_OVERRIDE_KEY),
      SecureStore.getItemAsync(ACCESS_KEY),
      SecureStore.getItemAsync(REFRESH_KEY),
      SecureStore.getItemAsync(USER_KEY),
    ]);
    const normalizedSavedUrl = savedUrl?.trim().replace(/\/+$/, "");
    const savedUrlIsLocal = Boolean(
      normalizedSavedUrl &&
      /^(https?:\/\/)?(localhost|127\.0\.0\.1|10\.0\.2\.2)(:\d+)?$/i.test(normalizedSavedUrl)
    );
    if (normalizedSavedUrl && !savedUrlIsLocal) {
      this.baseUrl = normalizedSavedUrl;
    } else {
      this.baseUrl = getDefaultApiBaseUrl();
      if (savedUrlIsLocal) {
        await SecureStore.setItemAsync(API_URL_OVERRIDE_KEY, this.baseUrl);
      }
    }
    this.accessToken = access;
    this.refreshToken = refresh;
    let cachedUser: UserProfile | null = null;
    if (rawUser) {
      try {
        cachedUser = JSON.parse(rawUser) as UserProfile;
      } catch {
        cachedUser = null;
      }
    }
    return { accessToken: access, refreshToken: refresh, cachedUser };
  }

  async saveTokens(access: string, refresh: string, user?: UserProfile | null): Promise<void> {
    this.accessToken = access;
    this.refreshToken = refresh;
    const ops: Array<Promise<void>> = [
      SecureStore.setItemAsync(ACCESS_KEY, access),
      SecureStore.setItemAsync(REFRESH_KEY, refresh),
    ];
    if (user !== undefined) {
      if (user) {
        ops.push(SecureStore.setItemAsync(USER_KEY, JSON.stringify(user)));
      } else {
        ops.push(SecureStore.deleteItemAsync(USER_KEY));
      }
    }
    await Promise.all(ops);
  }

  async saveCachedUser(user: UserProfile): Promise<void> {
    await SecureStore.setItemAsync(USER_KEY, JSON.stringify(user));
  }

  async clearTokens(): Promise<void> {
    this.accessToken = null;
    this.refreshToken = null;
    await Promise.all([
      SecureStore.deleteItemAsync(ACCESS_KEY),
      SecureStore.deleteItemAsync(REFRESH_KEY),
      SecureStore.deleteItemAsync(USER_KEY),
    ]);
  }

  private async fetchWithTimeout(
    url: string,
    init: RequestInit = {},
    timeoutMs: number = this.timeoutMs
  ): Promise<Response> {
    const controller = new AbortController();
    let timedOut = false;
    const upstreamSignal = init.signal;
    const onUpstreamAbort = () => controller.abort();

    if (upstreamSignal) {
      if (upstreamSignal.aborted) {
        controller.abort();
      } else {
        upstreamSignal.addEventListener("abort", onUpstreamAbort, { once: true });
      }
    }

    const effectiveTimeout = Math.max(100, timeoutMs);
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, effectiveTimeout);

    try {
      return await fetch(url, {
        ...init,
        signal: controller.signal,
      });
    } catch (error) {
      if (timedOut) {
        throw new ApiError(
          "Request timed out. Please check your connection and try again.",
          408,
          "timeout"
        );
      }
      if (error instanceof ApiError) {
        throw error;
      }
      throw new ApiError(
        "Unable to reach the server. Check your network connection.",
        0,
        "network"
      );
    } finally {
      clearTimeout(timer);
      if (upstreamSignal) {
        upstreamSignal.removeEventListener("abort", onUpstreamAbort);
      }
    }
  }

  async request<T>(
    path: string,
    init: RequestInit = {},
    retryOn401 = true,
    timeoutMs: number = this.timeoutMs
  ): Promise<T> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...((init.headers as Record<string, string>) || {}),
    };
    if (this.accessToken) {
      headers.Authorization = `Bearer ${this.accessToken}`;
    }

    const response = await this.fetchWithTimeout(`${this.baseUrl}${path}`, {
      ...init,
      headers,
    }, timeoutMs);

    if (response.status === 401) {
      if (retryOn401 && this.refreshToken) {
        const outcome = await this.tryRefresh();
        if (outcome === "ok") {
          return this.request<T>(path, init, false, timeoutMs);
        }
        if (outcome === "transient") {
          throw new ApiError(
            "Unable to refresh session due to a temporary connection issue.",
            503,
            "network"
          );
        }
      }
      await this.clearTokens();
      this.onUnauthorized?.();
      throw new ApiError("Authentication expired or invalid. Please sign in again.", 401, "http");
    }

    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      const msg =
        typeof body.detail === "string"
          ? body.detail
          : `Request failed (${response.status})`;
      throw new ApiError(msg, response.status, "http");
    }

    return (await response.json()) as T;
  }

  private async tryRefresh(): Promise<RefreshOutcome> {
    if (!this.refreshToken) return "invalid";
    if (this.refreshInFlight) return this.refreshInFlight;

    const run = (async (): Promise<RefreshOutcome> => {
      try {
        const response = await this.fetchWithTimeout(
          `${this.baseUrl}/auth/refresh`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ refresh_token: this.refreshToken }),
          },
          this.timeoutMs
        );
        if (response.status === 401 || response.status === 403) {
          return "invalid";
        }
        if (!response.ok) {
          return "transient";
        }
        const data = (await response.json()) as AuthResponse;
        await this.saveTokens(data.access_token, data.refresh_token, data.user);
        return "ok";
      } catch {
        return "transient";
      } finally {
        this.refreshInFlight = null;
      }
    })();

    this.refreshInFlight = run;
    return run;
  }

  async getHealth(
    baseUrlOverride?: string
  ): Promise<{ status: string; demo_auth_enabled?: boolean; simulation_running?: boolean }> {
    const targetBase = (baseUrlOverride ?? this.baseUrl).trim().replace(/\/+$/, "");
    const response = await this.fetchWithTimeout(`${targetBase}/health`, {}, this.timeoutMs);
    if (!response.ok) {
      throw new ApiError(`Request failed (${response.status})`, response.status, "http");
    }
    return (await response.json()) as {
      status: string;
      demo_auth_enabled?: boolean;
      simulation_running?: boolean;
    };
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
    await this.saveTokens(data.access_token, data.refresh_token, data.user);
    return data;
  }

  async login(email: string, password: string): Promise<AuthResponse> {
    const data = await this.request<AuthResponse>(
      "/auth/login",
      { method: "POST", body: JSON.stringify({ email, password }) },
      false
    );
    await this.saveTokens(data.access_token, data.refresh_token, data.user);
    return data;
  }

  async demoLogin(email: string, password: string): Promise<AuthResponse> {
    const data = await this.request<AuthResponse>(
      "/auth/demo-login",
      { method: "POST", body: JSON.stringify({ email, password }) },
      false
    );
    await this.saveTokens(data.access_token, data.refresh_token, data.user);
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

  getNotificationSettings(): Promise<NotificationSettingsRecord> {
    return this.request<NotificationSettingsRecord>("/api/notifications/settings");
  }

  updateNotificationSettings(payload: {
    auto_notifications_enabled?: boolean;
    cooldown_minutes?: number;
  }): Promise<NotificationSettingsRecord> {
    return this.request<NotificationSettingsRecord>("/api/notifications/settings", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  sendDemoNotification(payload: {
    title?: string;
    body?: string;
    child_id?: string | null;
  }): Promise<DemoNotificationResponse> {
    return this.request<DemoNotificationResponse>("/api/notifications/demo", {
      method: "POST",
      body: JSON.stringify(payload),
    });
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

  async downloadReportPdf(
    childId: string,
    targetUri: string,
    downloader: (
      url: string,
      uri: string,
      options: { headers: Record<string, string> }
    ) => Promise<{ status: number; uri: string }>,
    startDate?: string,
    endDate?: string
  ): Promise<string> {
    const url = this.getReportPdfUrl(childId, startDate, endDate);
    const runDownload = () =>
      downloader(url, targetUri, {
        headers: this.accessToken ? { Authorization: `Bearer ${this.accessToken}` } : {},
      });

    let download = await runDownload();
    if (download.status === 401) {
      if (this.refreshToken) {
        const outcome = await this.tryRefresh();
        if (outcome === "ok") {
          download = await runDownload();
        } else if (outcome === "transient") {
          throw new ApiError(
            "Unable to refresh session due to a temporary connection issue.",
            503,
            "network"
          );
        }
      }
      if (download.status === 401) {
        await this.clearTokens();
        this.onUnauthorized?.();
        throw new ApiError("Authentication expired or invalid. Please sign in again.", 401, "http");
      }
    }

    if (download.status < 200 || download.status >= 300) {
      throw new ApiError(`Report download failed (HTTP ${download.status}).`, download.status, "http");
    }
    return download.uri;
  }
}

export const api = new ApiClient();

