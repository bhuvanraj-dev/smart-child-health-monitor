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
}

struct WidgetStorePayload: Codable {
  let generated_at: String?
  let children: [WidgetChildPayload]
}

enum SharedWidgetStore {
  static func loadChildren() -> [WidgetChildPayload] {
    guard
      let defaults = UserDefaults(suiteName: appGroupSuite),
      let raw = defaults.string(forKey: "widget_payload_json"),
      let data = raw.data(using: .utf8),
      let decoded = try? JSONDecoder().decode(WidgetStorePayload.self, from: data)
    else {
      return []
    }
    return decoded.children
  }

  static func fetchLatestFromBackend() async -> [WidgetChildPayload]? {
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
      let decoded = try JSONDecoder().decode(WidgetStorePayload.self, from: data)
      return decoded.children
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
    let all = SharedWidgetStore.loadChildren()
    return all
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
        last_updated: "Just now"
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
    let items = remote ?? SharedWidgetStore.loadChildren()
    let selected = items.first { $0.child_id == configuration.child?.id } ?? items.first
    let entry = ChildHealthEntry(date: Date(), child: selected)
    let nextRefresh = Calendar.current.date(byAdding: .minute, value: 15, to: Date()) ?? Date().addingTimeInterval(900)
    return Timeline(entries: [entry], policy: .after(nextRefresh))
  }
}

struct ChildHealthWidgetView: View {
  @Environment(\.colorScheme) var colorScheme
  @Environment(\.widgetFamily) var family
  let entry: ChildHealthEntry

  private var bgColor: Color {
    colorScheme == .dark ? Color(red: 0.043, green: 0.082, blue: 0.114) : Color(red: 0.965, green: 0.984, blue: 0.988)
  }

  private var textColor: Color {
    colorScheme == .dark ? Color(red: 0.910, green: 0.957, blue: 0.973) : Color(red: 0.071, green: 0.224, blue: 0.290)
  }

  private var mutedColor: Color {
    colorScheme == .dark ? Color(red: 0.576, green: 0.682, blue: 0.749) : Color(red: 0.357, green: 0.455, blue: 0.510)
  }

  private func statusColor(_ status: String) -> Color {
    switch status {
    case "Fever":
      return colorScheme == .dark ? Color(red: 1.0, green: 0.54, blue: 0.50) : Color(red: 0.75, green: 0.22, blue: 0.17)
    case "Watch", "Learning":
      return colorScheme == .dark ? Color(red: 1.0, green: 0.82, blue: 0.40) : Color(red: 0.54, green: 0.31, blue: 0.0)
    default:
      return colorScheme == .dark ? Color(red: 0.42, green: 0.88, blue: 0.61) : Color(red: 0.14, green: 0.47, blue: 0.29)
    }
  }

  var body: some View {
    Group {
      if let child = entry.child {
        VStack(alignment: .leading, spacing: 6) {
          HStack {
            Text(child.display_name)
              .font(.headline)
              .foregroundColor(textColor)
              .lineLimit(1)
            Spacer()
            Text(child.health_status)
              .font(.caption.bold())
              .foregroundColor(statusColor(child.health_status))
          }

          HStack(alignment: .firstTextBaseline) {
            Text(child.temperature_c.map { String(format: "%.1f °C", $0) } ?? "—")
              .font(.system(size: family == .systemSmall ? 26 : 32, weight: .bold))
              .foregroundColor(textColor)
            Spacer()
            Text(child.trend == "rising" ? "↑ Rising" : child.trend == "falling" ? "↓ Falling" : "→ Steady")
              .font(.caption)
              .foregroundColor(mutedColor)
          }

          if child.is_offline || child.is_stale {
            Text(child.is_offline ? "⚠ Offline — last synced reading" : "⚠ Stale data — not current")
              .font(.caption2.bold())
              .foregroundColor(statusColor("Watch"))
          }

          Spacer(minLength: 0)

          Text("Device: \(child.device_status)")
            .font(.caption2)
            .foregroundColor(mutedColor)
          Text("Updated: \(child.last_updated ?? "No data")")
            .font(.caption2)
            .foregroundColor(mutedColor)
            .lineLimit(1)
        }
        .padding(14)
        .widgetURL(URL(string: "childmonitor://child/\(child.child_id)"))
      } else {
        VStack(alignment: .leading, spacing: 6) {
          Text("Smart Child Monitor")
            .font(.headline)
            .foregroundColor(textColor)
          Text("Open the parent app to sign in and sync readings.")
            .font(.caption)
            .foregroundColor(mutedColor)
        }
        .padding(14)
      }
    }
    .containerBackground(bgColor, for: .widget)
  }
}

@main
struct ChildHealthWidgetBundle: WidgetBundle {
  var body: some Widget {
    ChildHealthWidget()
  }
}

struct ChildHealthWidget: Widget {
  let kind: String = "ChildHealthWidget"

  var body: some WidgetConfiguration {
    AppIntentConfiguration(
      kind: kind,
      intent: SelectChildIntent.self,
      provider: ChildHealthTimelineProvider()
    ) { entry in
      ChildHealthWidgetView(entry: entry)
    }
    .configurationDisplayName("Child Health Status")
    .description("Monitor your child's latest temperature, trend, and device status.")
    .supportedFamilies([.systemSmall, .systemMedium])
  }
}
