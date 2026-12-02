import AppIntents
import SwiftUI
import WidgetKit

private let appGroupSuite = "group.com.smartchildmonitor.shared"

struct WidgetChildPayload: Codable, Hashable {
  let child_id: String
  let display_name: String
  let temperature_c: Double?
  let is_current: Bool
  let is_stale: Bool
  let is_offline: Bool
  let health_status: String
  let trend: String
  let device_status: String
  let last_updated: String?
  let risk_percent: Double?
  let risk_category: String?
  let forecast_horizon_hours: Int?
  let prediction_summary: String?
}

struct WidgetStorePayload: Codable {
  let generated_at: String?
  let overall_status: String?
  let total_children: Int?
  let total_active_alerts: Int?
  let highest_temp_child: WidgetChildPayload?
  let highest_risk_child: WidgetChildPayload?
  let children: [WidgetChildPayload]
}

enum SharedWidgetStore {
  static func loadSnapshot() -> WidgetStorePayload? {
    guard
      let defaults = UserDefaults(suiteName: appGroupSuite),
      let raw = defaults.string(forKey: "widget_payload_json"),
      let data = raw.data(using: .utf8),
      let decoded = try? JSONDecoder().decode(WidgetStorePayload.self, from: data)
    else {
      return nil
    }
    return decoded
  }

  static func loadChildren() -> [WidgetChildPayload] {
    loadSnapshot()?.children ?? []
  }

  static func fetchLatestFromBackend() async -> WidgetStorePayload? {
    guard
      let defaults = UserDefaults(suiteName: appGroupSuite),
      let baseUrl = defaults.string(forKey: "widget_api_url"),
      let token = defaults.string(forKey: "widget_access_token"),
      let url = URL(string: "\(baseUrl.trimmingCharacters(in: CharacterSet(charactersIn: "/")))/api/widget/summary")
    else {
      return nil
    }
    var req = URLRequest(url: url)
    req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    req.timeoutInterval = 8
    do {
      let (data, response) = try await URLSession.shared.data(for: req)
      guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
        return nil
      }
      if let raw = String(data: data, encoding: .utf8) {
        defaults.set(raw, forKey: "widget_payload_json")
      }
      return try JSONDecoder().decode(WidgetStorePayload.self, from: data)
    } catch {
      return nil
    }
  }
}

struct ChildEntity: AppEntity {
  static var typeDisplayRepresentation: TypeDisplayRepresentation = "Child"
  static var defaultQuery = ChildEntityQuery()

  var id: String
  var displayName: String

  var displayRepresentation: DisplayRepresentation {
    DisplayRepresentation(title: "\(displayName)")
  }
}

struct ChildEntityQuery: EntityQuery {
  func entities(for identifiers: [ChildEntity.ID]) async throws -> [ChildEntity] {
    SharedWidgetStore.loadChildren()
      .filter { identifiers.contains($0.child_id) }
      .map { ChildEntity(id: $0.child_id, displayName: $0.display_name) }
  }

  func suggestedEntities() async throws -> [ChildEntity] {
    SharedWidgetStore.loadChildren().map {
      ChildEntity(id: $0.child_id, displayName: $0.display_name)
    }
  }

  func defaultResult() async -> ChildEntity? {
    SharedWidgetStore.loadChildren().first.map {
      ChildEntity(id: $0.child_id, displayName: $0.display_name)
    }
  }
}

struct SelectChildIntent: WidgetConfigurationIntent {
  static var title: LocalizedStringResource = "Select Child"
  static var description = IntentDescription("Choose which child to monitor on this widget.")

  @Parameter(title: "Child")
  var child: ChildEntity?
}

struct ChildHealthEntry: TimelineEntry {
  let date: Date
  let child: WidgetChildPayload?
}

struct CohortWidgetEntry: TimelineEntry {
  let date: Date
  let snapshot: WidgetStorePayload?
}

struct ChildHealthTimelineProvider: AppIntentTimelineProvider {
  func placeholder(in context: Context) -> ChildHealthEntry {
    ChildHealthEntry(
      date: Date(),
      child: WidgetChildPayload(
        child_id: "child_1",
        display_name: "Child 1",
        temperature_c: 36.7,
        is_current: true,
        is_stale: false,
        is_offline: false,
        health_status: "Normal",
        trend: "steady",
        device_status: "Connected",
        last_updated: "Just now",
        risk_percent: 12.0,
        risk_category: "Low",
        forecast_horizon_hours: 12,
        prediction_summary: "12% (Low) in 12h"
      )
    )
  }

  func snapshot(for configuration: SelectChildIntent, in context: Context) async -> ChildHealthEntry {
    let items = SharedWidgetStore.loadChildren()
    let selected = items.first { $0.child_id == configuration.child?.id } ?? items.first
    return ChildHealthEntry(date: Date(), child: selected)
  }

  func timeline(for configuration: SelectChildIntent, in context: Context) async -> Timeline<ChildHealthEntry> {
    let remote = await SharedWidgetStore.fetchLatestFromBackend()
    let items = remote?.children ?? SharedWidgetStore.loadChildren()
    let selected = items.first { $0.child_id == configuration.child?.id } ?? items.first
    let entry = ChildHealthEntry(date: Date(), child: selected)
    let nextRefresh = Calendar.current.date(byAdding: .minute, value: 15, to: Date()) ?? Date().addingTimeInterval(900)
    return Timeline(entries: [entry], policy: .after(nextRefresh))
  }
}

struct CohortTimelineProvider: TimelineProvider {
  func placeholder(in context: Context) -> CohortWidgetEntry {
    CohortWidgetEntry(date: Date(), snapshot: nil)
  }

  func getSnapshot(in context: Context, completion: @escaping (CohortWidgetEntry) -> Void) {
    completion(CohortWidgetEntry(date: Date(), snapshot: SharedWidgetStore.loadSnapshot()))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<CohortWidgetEntry>) -> Void) {
    Task {
      let remote = await SharedWidgetStore.fetchLatestFromBackend()
      let snap = remote ?? SharedWidgetStore.loadSnapshot()
      let nextRefresh = Calendar.current.date(byAdding: .minute, value: 15, to: Date()) ?? Date().addingTimeInterval(900)
      completion(Timeline(entries: [CohortWidgetEntry(date: Date(), snapshot: snap)], policy: .after(nextRefresh)))
    }
  }
}

private func widgetBg(_ scheme: ColorScheme) -> Color {
  scheme == .dark ? Color(red: 0.043, green: 0.082, blue: 0.114) : Color(red: 0.965, green: 0.984, blue: 0.988)
}

private func widgetText(_ scheme: ColorScheme) -> Color {
  scheme == .dark ? Color(red: 0.910, green: 0.957, blue: 0.973) : Color(red: 0.071, green: 0.224, blue: 0.290)
}

private func widgetMuted(_ scheme: ColorScheme) -> Color {
  scheme == .dark ? Color(red: 0.576, green: 0.682, blue: 0.749) : Color(red: 0.357, green: 0.455, blue: 0.510)
}

private func widgetStatusColor(_ status: String, _ scheme: ColorScheme) -> Color {
  switch status {
  case "Fever", "High", "Elevated":
    return scheme == .dark ? Color(red: 1.0, green: 0.54, blue: 0.50) : Color(red: 0.75, green: 0.22, blue: 0.17)
  case "Watch", "Learning", "Moderate":
    return scheme == .dark ? Color(red: 1.0, green: 0.82, blue: 0.40) : Color(red: 0.54, green: 0.31, blue: 0.0)
  default:
    return scheme == .dark ? Color(red: 0.42, green: 0.88, blue: 0.61) : Color(red: 0.14, green: 0.47, blue: 0.29)
  }
}

struct ChildHealthWidgetView: View {
  @Environment(\.colorScheme) var colorScheme
  @Environment(\.widgetFamily) var family
  let entry: ChildHealthEntry

  var body: some View {
    Group {
      if let child = entry.child {
        VStack(alignment: .leading, spacing: 5) {
          HStack {
            Text(child.display_name).font(.headline).foregroundColor(widgetText(colorScheme)).lineLimit(1)
            Spacer()
            Text(child.health_status).font(.caption.bold()).foregroundColor(widgetStatusColor(child.health_status, colorScheme))
          }
          HStack(alignment: .firstTextBaseline) {
            Text(child.temperature_c.map { String(format: "%.1f °C", $0) } ?? "—")
              .font(.system(size: family == .systemSmall ? 24 : 30, weight: .bold))
              .foregroundColor(widgetText(colorScheme))
            Spacer()
            Text(child.trend == "rising" ? "↑ Rising" : child.trend == "falling" ? "↓ Falling" : "→ Steady")
              .font(.caption).foregroundColor(widgetMuted(colorScheme))
          }
          if let predSummary = child.prediction_summary {
            Text("Risk (\(child.forecast_horizon_hours ?? 12)h): \(predSummary)")
              .font(.caption2.bold())
              .foregroundColor(widgetStatusColor(child.risk_category ?? "Low", colorScheme))
          }
          if child.is_offline || child.is_stale {
            Text(child.is_offline ? "⚠ Offline — last synced reading" : "⚠ Stale data — not current")
              .font(.caption2.bold()).foregroundColor(widgetStatusColor("Watch", colorScheme))
          }
          Spacer(minLength: 0)
          Text("Updated: \(child.last_updated ?? "No data")")
            .font(.caption2).foregroundColor(widgetMuted(colorScheme)).lineLimit(1)
        }
        .padding(14)
        .widgetURL(URL(string: "childmonitor://child/\(child.child_id)"))
      } else {
        VStack(alignment: .leading, spacing: 6) {
          Text("Smart Child Monitor").font(.headline).foregroundColor(widgetText(colorScheme))
          Text("Open the parent app to sign in and sync readings.").font(.caption).foregroundColor(widgetMuted(colorScheme))
        }
        .padding(14)
      }
    }
    .containerBackground(widgetBg(colorScheme), for: .widget)
  }
}

struct MainMonitorWidgetView: View {
  @Environment(\.colorScheme) var colorScheme
  let entry: CohortWidgetEntry

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      let snap = entry.snapshot
      HStack {
        Text("Cohort Monitor (\(snap?.total_children ?? 0))")
          .font(.headline).foregroundColor(widgetText(colorScheme))
        Spacer()
        Text(snap?.overall_status ?? "No data")
          .font(.caption.bold())
          .foregroundColor(widgetStatusColor(snap?.overall_status ?? "Normal", colorScheme))
      }
      if let ht = snap?.highest_temp_child, let temp = ht.temperature_c {
        Text("Highest temp: \(ht.display_name) (\(String(format: "%.1f °C", temp)))")
          .font(.subheadline.bold()).foregroundColor(widgetText(colorScheme))
      } else {
        Text("No synchronized readings yet.").font(.caption).foregroundColor(widgetMuted(colorScheme))
      }
      Text("Active alerts: \(snap?.total_active_alerts ?? 0)")
        .font(.caption.bold())
        .foregroundColor((snap?.total_active_alerts ?? 0) > 0 ? widgetStatusColor("Fever", colorScheme) : widgetStatusColor("Normal", colorScheme))
      if let hr = snap?.highest_risk_child {
        Text("Highest risk: \(hr.display_name) — \(hr.prediction_summary ?? "Insufficient data")")
          .font(.caption2).foregroundColor(widgetMuted(colorScheme)).lineLimit(1)
      }
      Spacer(minLength: 0)
      Text("Updated: \(snap?.generated_at ?? "Not synced")")
        .font(.caption2).foregroundColor(widgetMuted(colorScheme))
    }
    .padding(14)
    .widgetURL(URL(string: "childmonitor://alerts"))
    .containerBackground(widgetBg(colorScheme), for: .widget)
  }
}

struct PredictionWidgetView: View {
  @Environment(\.colorScheme) var colorScheme
  let entry: CohortWidgetEntry

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text("Fever Forecast (Experimental)")
        .font(.caption.bold()).foregroundColor(widgetMuted(colorScheme))
      if let hr = entry.snapshot?.highest_risk_child, let pct = hr.risk_percent {
        Text("\(hr.display_name): \(String(format: "%.0f%%", pct))")
          .font(.title3.bold())
          .foregroundColor(widgetStatusColor(hr.risk_category ?? "Low", colorScheme))
        Text("\(hr.risk_category ?? "") risk • \(hr.forecast_horizon_hours ?? 12)h horizon")
          .font(.caption).foregroundColor(widgetText(colorScheme))
        Text(hr.prediction_summary ?? "")
          .font(.caption2).foregroundColor(widgetMuted(colorScheme)).lineLimit(2)
      } else {
        Text("Insufficient data for forecast.")
          .font(.caption).foregroundColor(widgetMuted(colorScheme))
      }
      Spacer(minLength: 0)
      Text("Updated: \(entry.snapshot?.generated_at ?? "Not synced")")
        .font(.caption2).foregroundColor(widgetMuted(colorScheme))
    }
    .padding(14)
    .widgetURL(URL(string: "childmonitor://predictions"))
    .containerBackground(widgetBg(colorScheme), for: .widget)
  }
}

struct AssistantShortcutWidgetView: View {
  @Environment(\.colorScheme) var colorScheme
  let entry: CohortWidgetEntry

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text("AI Health Assistant")
        .font(.headline).foregroundColor(widgetText(colorScheme))
      Link(destination: URL(string: "childmonitor://assistant")!) {
        Text("Open Assistant")
          .font(.caption.bold())
          .frame(maxWidth: .infinity)
          .padding(.vertical, 6)
          .background(Color.accentColor.opacity(0.2))
          .cornerRadius(8)
      }
      Link(destination: URL(string: "childmonitor://assistant?autospeak=1")!) {
        Text("Quick Voice Summary")
          .font(.caption.bold())
          .frame(maxWidth: .infinity)
          .padding(.vertical, 6)
          .background(Color.accentColor.opacity(0.14))
          .cornerRadius(8)
      }
    }
    .padding(14)
    .widgetURL(URL(string: "childmonitor://assistant"))
    .containerBackground(widgetBg(colorScheme), for: .widget)
  }
}

@main
struct ChildHealthWidgetBundle: WidgetBundle {
  var body: some Widget {
    MainMonitorWidget()
    ChildHealthWidget()
    PredictionWidget()
    AssistantShortcutWidget()
  }
}

struct MainMonitorWidget: Widget {
  let kind: String = "MainMonitorWidget"
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: CohortTimelineProvider()) { entry in
      MainMonitorWidgetView(entry: entry)
    }
    .configurationDisplayName("Main Monitoring Overview")
    .description("Overall child monitoring status, highest temp, active alerts, and highest-risk child.")
    .supportedFamilies([.systemSmall, .systemMedium])
  }
}

struct ChildHealthWidget: Widget {
  let kind: String = "ChildHealthWidget"
  var body: some WidgetConfiguration {
    AppIntentConfiguration(kind: kind, intent: SelectChildIntent.self, provider: ChildHealthTimelineProvider()) { entry in
      ChildHealthWidgetView(entry: entry)
    }
    .configurationDisplayName("Child Health Status")
    .description("Monitor a selected child's temperature, trend, fever risk, and connectivity.")
    .supportedFamilies([.systemSmall, .systemMedium])
  }
}

struct PredictionWidget: Widget {
  let kind: String = "PredictionWidget"
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: CohortTimelineProvider()) { entry in
      PredictionWidgetView(entry: entry)
    }
    .configurationDisplayName("Fever Prediction")
    .description("Highest predicted fever risk, forecast horizon, and experimental summary.")
    .supportedFamilies([.systemSmall, .systemMedium])
  }
}

struct AssistantShortcutWidget: Widget {
  let kind: String = "AssistantShortcutWidget"
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: CohortTimelineProvider()) { entry in
      AssistantShortcutWidgetView(entry: entry)
    }
    .configurationDisplayName("AI Assistant Shortcut")
    .description("Quickly open the AI Voice Assistant or trigger a spoken summary.")
    .supportedFamilies([.systemSmall, .systemMedium])
  }
}
