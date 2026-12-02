import { DARK_PALETTE, LIGHT_PALETTE, resolvePalette } from "../src/theme/ThemeProvider";
import { api } from "../src/services/api";
import { MobileRealtimeClient } from "../src/services/ws";
import { syncWidgetData } from "../src/services/widgetBridge";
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

describe("Phase 5 Native Widget Assets & Bridge", () => {
  test("Android Glance, WorkManager, and iOS WidgetKit files exist and bridge degrades gracefully", async () => {
    const root = path.resolve(__dirname, "..");
    const requiredFiles = [
      "widgets/android/ChildHealthGlanceWidget.kt",
      "widgets/android/ChildWidgetConfigureActivity.kt",
      "widgets/android/WidgetSyncWorker.kt",
      "widgets/android/ChildWidgetBridgeModule.kt",
      "widgets/android/res/xml/child_health_widget_info.xml",
      "widgets/ios/ChildHealthWidget.swift",
      "widgets/ios/ChildWidgetBridge.swift",
      "widgets/ios/ChildWidgetBridge.m",
      "plugins/withChildHealthWidgets.js",
    ];
    for (const rel of requiredFiles) {
      expect(fs.existsSync(path.join(root, rel))).toBe(true);
    }

    await expect(
      syncWidgetData(
        [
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
            data_source: "test",
            active_alerts_count: 0,
          },
        ],
        "http://localhost:8001",
        "tok"
      )
    ).resolves.toBeUndefined();
  });
});
