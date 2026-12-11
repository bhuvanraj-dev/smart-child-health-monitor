jest.mock("../src/services/notifications", () => ({
  registerDevicePushToken: jest.fn(async () => ({ registered: false })),
}));
jest.mock("react-native-svg", () => ({
  __esModule: true,
  default: "Svg",
  Circle: "Circle",
  Line: "Line",
  Polyline: "Polyline",
  Text: "SvgText",
}));

import * as ThemeModule from "../src/theme/ThemeProvider";
import { DARK_PALETTE, LIGHT_PALETTE, resolvePalette } from "../src/theme/ThemeProvider";
import { api, ApiError, DEFAULT_API_TIMEOUT_MS, isAuthRejectionError } from "../src/services/api";
import { restoreStartupSession } from "../src/context/AuthContext";
import { ErrorBoundary } from "../src/components/ErrorBoundary";
import { TemperatureChart } from "../src/components/TemperatureChart";
import { MobileRealtimeClient } from "../src/services/ws";
import { clearWidgetData, syncWidgetData } from "../src/services/widgetBridge";
import * as fs from "fs";
import * as path from "path";

describe("Mobile Theme & Palette", () => {
  test("resolves system theme and explicit dark/light overrides", () => {
    expect(resolvePalette("system", "light")).toBe(LIGHT_PALETTE);
    expect(resolvePalette("system", "dark")).toBe(DARK_PALETTE);
    expect(resolvePalette("dark", "light")).toBe(DARK_PALETTE);
    expect(resolvePalette("light", "dark")).toBe(LIGHT_PALETTE);
  });
});

describe("Mobile API Client Auth & Refresh", () => {
  test("login persists tokens, refreshes on 401, and logout clears tokens", async () => {
    const calls: string[] = [];
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith("/auth/login")) {
        return new Response(
          JSON.stringify({
            access_token: "access-1",
            refresh_token: "refresh-1",
            token_type: "bearer",
            user: { id: 1, email: "p@example.com", full_name: "Parent", role: "parent", created_at: "2026-01-01" },
            child_ids: ["child_1"],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.endsWith("/api/children") && init?.headers && (init.headers as Record<string, string>).Authorization === "Bearer access-1") {
        return new Response(JSON.stringify({ detail: "expired" }), { status: 401 });
      }
      if (url.endsWith("/auth/refresh")) {
        return new Response(
          JSON.stringify({
            access_token: "access-2",
            refresh_token: "refresh-2",
            token_type: "bearer",
            user: { id: 1, email: "p@example.com", full_name: "Parent", role: "parent", created_at: "2026-01-01" },
            child_ids: ["child_1"],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.endsWith("/api/children") && init?.headers && (init.headers as Record<string, string>).Authorization === "Bearer access-2") {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response(JSON.stringify({ logged_out: true }), { status: 200 });
    }) as jest.Mock;

    await api.login("p@example.com", "Password123!");
    expect(api.getAccessToken()).toBe("access-1");

    const children = await api.getChildren();
    expect(children).toEqual([]);
    expect(api.getAccessToken()).toBe("access-2");
    expect(calls.some((c) => c.endsWith("/auth/refresh"))).toBe(true);

    await api.logout();
    expect(api.getAccessToken()).toBeNull();
  });
});

describe("Mobile WebSocket Client Deduplication", () => {
  test("ignores duplicate event_ids and tracks connection states", () => {
    const events: string[] = [];
    const states: string[] = [];
    let latestSocket: any = null;

    (global as any).WebSocket = class MockWS {
      static OPEN = 1;
      static CONNECTING = 0;
      readyState = 1;
      onopen: (() => void) | null = null;
      onmessage: ((e: { data: string }) => void) | null = null;
      onclose: ((e: { code: number }) => void) | null = null;
      constructor(_url: string) {
        latestSocket = this;
      }
      close() {}
    };

    const client = new MobileRealtimeClient(
      () => "http://localhost:8001",
      () => "tok-1",
      (env) => events.push(env.event_id),
      (st) => states.push(st)
    );
    client.connect();
    latestSocket.onopen();
    latestSocket.onmessage({ data: JSON.stringify({ event_id: "evt-1", sequence: 1, type: "reading.created", child_id: "c1", timestamp: "now", payload: {} }) });
    latestSocket.onmessage({ data: JSON.stringify({ event_id: "evt-1", sequence: 1, type: "reading.created", child_id: "c1", timestamp: "now", payload: {} }) });

    expect(events).toEqual(["evt-1"]);
    expect(states).toContain("connected");
    client.disconnect();
    expect(states[states.length - 1]).toBe("offline");
  });
});

describe("Phase 5-7 Master APIs & Native Widget Assets", () => {
  test("Android Glance, WorkManager, and iOS WidgetKit files exist and bridge degrades gracefully", async () => {
    const root = path.resolve(__dirname, "..");
    const requiredFiles = [
      "widgets/android/ChildWidgetModels.kt",
      "widgets/android/ChildHealthGlanceWidget.kt",
      "widgets/android/ChildWidgetConfigureActivity.kt",
      "widgets/android/WidgetSyncWorker.kt",
      "widgets/android/ChildWidgetBridgeModule.kt",
      "widgets/android/res/xml/child_health_widget_info.xml",
      "widgets/android/res/xml/main_monitor_widget_info.xml",
      "widgets/android/res/xml/prediction_widget_info.xml",
      "widgets/android/res/xml/assistant_widget_info.xml",
      "widgets/ios/ChildHealthWidget.swift",
      "widgets/ios/ChildWidgetBridge.swift",
      "widgets/ios/ChildWidgetBridge.m",
      "plugins/withChildHealthWidgets.js",
    ];
    for (const rel of requiredFiles) {
      expect(fs.existsSync(path.join(root, rel))).toBe(true);
    }

    const swiftSource = fs.readFileSync(path.join(root, "widgets/ios/ChildHealthWidget.swift"), "utf8");
    expect(swiftSource).toContain("MainMonitorWidget");
    expect(swiftSource).toContain("PredictionWidget");
    expect(swiftSource).toContain("AssistantShortcutWidget");

    await expect(
      syncWidgetData(
        {
          generated_at: "2026-12-02T00:00:00Z",
          simulation_active: true,
          overall_status: "Normal",
          total_children: 1,
          total_active_alerts: 0,
          children: [
            {
              child_id: "child_1",
              display_name: "Child 1",
              avatar_color: "#0E6B7A",
              temperature_c: 36.8,
              is_current: true,
              is_stale: false,
              is_offline: false,
              health_status: "Normal",
              trend: "steady",
              device_status: "Connected",
              last_updated: "2026-12-02T00:00:00Z",
              data_source: "simulation",
              active_alerts_count: 0,
              fever_risk: 0.12,
              risk_percent: 12,
              risk_category: "Low",
              forecast_horizon_hours: 12,
            },
          ],
        },
        "http://localhost:8001",
        "tok"
      )
    ).resolves.toBeUndefined();
  });

  test("demoLogin, getSimulationStatus, getPredictions, and queryAssistant hit expected endpoints", async () => {
    const calledUrls: string[] = [];
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.endsWith("/auth/demo-login")) {
        return new Response(
          JSON.stringify({
            access_token: "demo-access",
            refresh_token: "demo-refresh",
            token_type: "bearer",
            demo_mode: true,
            user: { id: 9, email: "demo@example.com", full_name: "Demo Parent", role: "parent", created_at: "2026-01-01" },
            child_ids: ["child_1", "child_2"],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.endsWith("/api/simulation/status")) {
        return new Response(JSON.stringify({ running: true, paused: false, cohort_size: 10 }), { status: 200 });
      }
      if (url.includes("/api/predictions?horizon_hours=12")) {
        return new Response(JSON.stringify({ experimental: true, horizon_hours: 12, children: [] }), { status: 200 });
      }
      if (url.endsWith("/api/assistant/query")) {
        return new Response(
          JSON.stringify({
            answer: "Child 1 is normal.",
            speech_text: "Child 1 is normal.",
            language: "en",
            bcp47: "en-US",
            intent: "status",
            child_id: "child_1",
            suggested_navigation: { tab: "realtime" },
            data_snapshot: {},
            simulated_data: true,
            timestamp: "2026-12-02T00:00:00Z",
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as jest.Mock;

    const auth = await api.demoLogin("demo@example.com", "demo123");
    expect(auth.child_ids).toEqual(["child_1", "child_2"]);
    expect(api.getAccessToken()).toBe("demo-access");

    const sim = await api.getSimulationStatus();
    expect(sim.cohort_size).toBe(10);

    const preds = await api.getPredictions(12);
    expect(preds.experimental).toBe(true);

    const assistant = await api.queryAssistant({ query: "How is Child 1?", language: "en", child_id: "child_1" });
    expect(assistant.simulated_data).toBe(true);
    expect(assistant.bcp47).toBe("en-US");

    expect(calledUrls.some((u) => u.endsWith("/auth/demo-login"))).toBe(true);
    expect(calledUrls.some((u) => u.includes("/api/predictions?horizon_hours=12"))).toBe(true);
    expect(calledUrls.some((u) => u.endsWith("/api/assistant/query"))).toBe(true);

    await api.logout();
  });
});


describe("Notification Settings, Demo Push & Web Theme Parity", () => {
  test("mobile theme tokens match web dashboard light and dark tokens", () => {
    expect(LIGHT_PALETTE.primary).toBe("#0E6B7A");
    expect(LIGHT_PALETTE.background).toBe("#F6FBFC");
    expect(LIGHT_PALETTE.headingStrong).toBe("#1F3864");
    expect(LIGHT_PALETTE.sky).toBe("#E6F2FB");
    expect(DARK_PALETTE.background).toBe("#0B151D");
    expect(DARK_PALETTE.primary).toBe("#39B4C6");
  });

  test("notification settings and demo push endpoints are called cleanly", async () => {
    const called: Array<{ url: string; method?: string }> = [];
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      called.push({ url, method: init?.method });
      if (url.endsWith("/api/notifications/settings")) {
        return new Response(
          JSON.stringify({
            auto_notifications_enabled: false,
            cooldown_minutes: 15,
            cooldown_source: "override",
            push_enabled: true,
            push_error: null,
            simulation_running: true,
            simulation_paused: false,
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/notifications/demo")) {
        return new Response(
          JSON.stringify({
            sent: true,
            sent_count: 1,
            total_tokens: 1,
            reason: "Sent demo FCM notification to 1 registered device(s).",
            deliveries: [{ platform: "android", token_hint: "...123456", sent: true, message_id: "msg-1" }],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as jest.Mock;

    const settings = await api.updateNotificationSettings({
      auto_notifications_enabled: false,
      cooldown_minutes: 15,
    });
    expect(settings.auto_notifications_enabled).toBe(false);
    expect(settings.cooldown_minutes).toBe(15);

    const demo = await api.sendDemoNotification({ child_id: "child_1" });
    expect(demo.sent).toBe(true);
    expect(demo.sent_count).toBe(1);
    expect(called.some((c) => c.url.endsWith("/api/notifications/demo") && c.method === "POST")).toBe(true);
  });
});

describe("Phase 3A Stability, Timeouts & ErrorBoundary", () => {
  afterEach(async () => {
    api.setRequestTimeoutMs(DEFAULT_API_TIMEOUT_MS);
    await api.clearTokens();
  });

  test("valid stored tokens survive temporary network, 5xx, and refresh failures", async () => {
    const userObj = {
      id: 7,
      email: "offline_parent@example.com",
      full_name: "Offline Parent",
      role: "parent" as const,
      created_at: "2026-01-01",
    };
    await api.saveTokens("valid-access", "valid-refresh", userObj);

    const calls: string[] = [];
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith("/auth/me")) {
        throw new TypeError("Network request failed");
      }
      return new Response(JSON.stringify({}), { status: 503 });
    }) as jest.Mock;

    let updatedUser: unknown = null;
    let notice: string | null = null;
    let cleared = false;
    await restoreStartupSession({
      loadSession: () => api.loadSession(),
      getMe: () => api.getMe(),
      saveCachedUser: (u) => api.saveCachedUser(u),
      clearTokens: async () => {
        cleared = true;
        await api.clearTokens();
      },
      refreshData: async () => {},
      setUser: (u) => {
        updatedUser = u;
      },
      setSessionNotice: (msg) => {
        notice = msg;
      },
      connectRealtime: () => {},
      registerPush: () => {},
    });

    expect(cleared).toBe(false);
    expect(api.getAccessToken()).toBe("valid-access");
    expect(updatedUser).toEqual(userObj);
    expect(notice).toMatch(/Offline|unreachable/i);
    expect(calls.some((u) => u.endsWith("/auth/me"))).toBe(true);

    // Also verify transient 503 during /auth/refresh after 401 does NOT wipe tokens
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/children")) {
        return new Response(JSON.stringify({ detail: "expired" }), { status: 401 });
      }
      if (url.endsWith("/auth/refresh")) {
        return new Response(JSON.stringify({ detail: "upstream busy" }), { status: 503 });
      }
      return new Response(JSON.stringify({}), { status: 500 });
    }) as jest.Mock;

    await expect(api.getChildren()).rejects.toThrow(/temporary connection/i);
    expect(api.getAccessToken()).toBe("valid-access");
  });

  test("invalid 401/403 authentication clears stored tokens without infinite refresh loops", async () => {
    await api.saveTokens("bad-access", "bad-refresh");
    let refreshCalls = 0;

    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/auth/refresh")) {
        refreshCalls += 1;
        return new Response(JSON.stringify({ detail: "invalid refresh" }), { status: 401 });
      }
      return new Response(JSON.stringify({ detail: "unauthorized" }), { status: 401 });
    }) as jest.Mock;

    let cleared = false;
    let finalUser: unknown = "unset";
    await restoreStartupSession({
      loadSession: () => api.loadSession(),
      getMe: () => api.getMe(),
      saveCachedUser: (u) => api.saveCachedUser(u),
      clearTokens: async () => {
        cleared = true;
        await api.clearTokens();
      },
      refreshData: async () => {},
      setUser: (u) => {
        finalUser = u;
      },
      setSessionNotice: () => {},
      connectRealtime: () => {},
      registerPush: () => {},
    });

    expect(refreshCalls).toBe(1);
    expect(cleared).toBe(true);
    expect(finalUser).toBeNull();
    expect(api.getAccessToken()).toBeNull();
  });

  test("API timeout aborts stalled fetch cleanly without clearing valid tokens", async () => {
    await api.saveTokens("tok-keep", "ref-keep");
    api.setRequestTimeoutMs(120);

    global.fetch = jest.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        });
      });
    }) as jest.Mock;

    let caught: unknown = null;
    try {
      await api.getChildren();
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ApiError);
    expect((caught as ApiError).status).toBe(408);
    expect((caught as ApiError).code).toBe("timeout");
    expect(isAuthRejectionError(caught)).toBe(false);
    expect(api.getAccessToken()).toBe("tok-keep");
  });

  test("ErrorBoundary shows safe fallback without internal details and recovers on retry", () => {
    const derived = ErrorBoundary.getDerivedStateFromError(
      new Error("secret_token=abc123 stack frame internal")
    );
    expect(derived.hasError).toBe(true);

    let resetCalled = 0;
    const Child = () => "ChildContent";
    const boundary = new ErrorBoundary({
      children: Child(),
      onReset: () => {
        resetCalled += 1;
      },
    });
    boundary.state = { hasError: true, resetCounter: 0 };

    const rendered = boundary.render();
    const serialized = JSON.stringify(rendered);
    expect(serialized).toContain("Display Temporarily Interrupted");
    expect(serialized).toContain("Reload Screen");
    expect(serialized).not.toContain("secret_token");
    expect(serialized).not.toContain("stack frame");

    boundary.setState = ((updater: unknown) => {
      const next =
        typeof updater === "function"
          ? (updater as (s: typeof boundary.state) => Partial<typeof boundary.state>)(boundary.state)
          : updater;
      boundary.state = { ...boundary.state, ...(next as Partial<typeof boundary.state>) };
    }) as typeof boundary.setState;

    boundary.handleRetry();
    expect(boundary.state.hasError).toBe(false);
    expect(boundary.state.resetCounter).toBe(1);
    expect(resetCalled).toBe(1);
    const recovered = boundary.render();
    expect(JSON.stringify(recovered)).toContain("ChildContent");
  });
});

describe("Phase 2 Bug Fixes — PDF Refresh, Widget Cleanup, Health Probe & Chart Guard", () => {
  afterEach(async () => {
    jest.restoreAllMocks();
    await api.clearTokens();
  });

  test("downloadReportPdf refreshes expired token on 401 and clears tokens on invalid refresh", async () => {
    await api.saveTokens("expired-access", "valid-refresh");

    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/auth/refresh")) {
        return new Response(
          JSON.stringify({
            access_token: "fresh-access",
            refresh_token: "fresh-refresh",
            token_type: "bearer",
            user: { id: 1, email: "p@example.com", full_name: "Parent", role: "parent", created_at: "2026-01-01" },
            child_ids: ["child_1"],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({}), { status: 401 });
    }) as jest.Mock;

    const seenHeaders: string[] = [];
    const saved = await api.downloadReportPdf(
      "child_1",
      "file:///tmp/report.pdf",
      async (_url, uri, opts) => {
        seenHeaders.push(opts.headers.Authorization || "");
        return opts.headers.Authorization === "Bearer fresh-access"
          ? { status: 200, uri }
          : { status: 401, uri };
      }
    );

    expect(saved).toBe("file:///tmp/report.pdf");
    expect(seenHeaders).toEqual(["Bearer expired-access", "Bearer fresh-access"]);
    expect(api.getAccessToken()).toBe("fresh-access");

    // Permanent 401 when refresh is rejected clears tokens
    global.fetch = jest.fn(async () =>
      new Response(JSON.stringify({ detail: "invalid" }), { status: 401 })
    ) as jest.Mock;

    await expect(
      api.downloadReportPdf("child_1", "file:///tmp/report.pdf", async (_u, uri) => ({
        status: 401,
        uri,
      }))
    ).rejects.toThrow(/Authentication expired/i);
    expect(api.getAccessToken()).toBeNull();
  });

  test("clearWidgetData clears native widget storage cleanly and Kotlin copies stay synced", async () => {
    const clearCalls: string[] = [];
    await clearWidgetData({
      clearWidgetPayload: async () => {
        clearCalls.push("nativeClear");
      },
    });
    expect(clearCalls).toEqual(["nativeClear"]);

    // Legacy native bridge fallback wipes payload + null token + reloads widgets
    const fallbackCalls: Array<{ payload: string; url: string; token: string | null }> = [];
    let reloaded = false;
    await clearWidgetData({
      saveWidgetPayload: async (payload, url, token) => {
        fallbackCalls.push({ payload, url, token });
      },
      reloadWidgets: async () => {
        reloaded = true;
      },
    });
    expect(fallbackCalls).toHaveLength(1);
    expect(fallbackCalls[0].token).toBeNull();
    expect(fallbackCalls[0].url).toBe("");
    expect(reloaded).toBe(true);

    const root = path.resolve(__dirname, "..");
    for (const rel of ["ChildWidgetModels.kt", "ChildWidgetBridgeModule.kt"]) {
      const src = fs.readFileSync(path.join(root, "widgets/android", rel), "utf8");
      const gen = fs.readFileSync(
        path.join(root, "android/app/src/main/java/com/smartchildmonitor/parent/widget", rel),
        "utf8"
      );
      expect(src).toBe(gen);
    }
  });

  test("getHealth probes override URL without overwriting stored baseUrl", async () => {
    const original = api.getBaseUrl();
    let requested = "";
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      requested = String(input);
      return new Response(JSON.stringify({ status: "ok", demo_auth_enabled: true }), { status: 200 });
    }) as jest.Mock;

    const health = await api.getHealth("https://probe.example.com/");
    expect(requested).toBe("https://probe.example.com/health");
    expect(health.demo_auth_enabled).toBe(true);
    expect(api.getBaseUrl()).toBe(original);
  });

  test("TemperatureChart filters non-finite points and renders legend on valid series", () => {
    jest.spyOn(ThemeModule, "useTheme").mockReturnValue({
      palette: LIGHT_PALETTE,
      isDark: false,
      preference: "light",
      setPreference: async () => {},
    });

    const emptyOut = JSON.stringify(
      TemperatureChart({
        points: [{ label: "10:00", value: Number.NaN }],
      })
    );
    expect(emptyOut).toContain("No readings in this window.");

    const chartOut = JSON.stringify(
      TemperatureChart({
        points: [
          { label: "10:00", value: 36.8, baseline: 36.7 },
          { label: "11:00", value: 38.2, baseline: 36.8 },
        ],
      })
    );
    expect(chartOut).toContain("Actual");
    expect(chartOut).toContain("Baseline");
    expect(chartOut).toContain("38.0 °C threshold");
  });
});
