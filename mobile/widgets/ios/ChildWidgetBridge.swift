import Foundation
import WidgetKit

@objc(ChildWidgetBridge)
class ChildWidgetBridge: NSObject {
  private let appGroup = "group.com.smartchildmonitor.shared"

  @objc static func requiresMainQueueSetup() -> Bool {
    return false
  }

  @objc func saveWidgetPayload(
    _ jsonPayload: String,
    apiBaseUrl: String,
    accessToken: String?,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    guard let defaults = UserDefaults(suiteName: appGroup) else {
      reject("APP_GROUP_ERROR", "Unable to access App Group UserDefaults", nil)
      return
    }
    defaults.set(jsonPayload, forKey: "widget_payload_json")
    defaults.set(apiBaseUrl, forKey: "widget_api_url")
    if let token = accessToken {
      defaults.set(token, forKey: "widget_access_token")
    } else {
      defaults.removeObject(forKey: "widget_access_token")
    }
    defaults.synchronize()
    resolve(nil)
  }

  @objc func reloadWidgets(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    if #available(iOS 14.0, *) {
      WidgetCenter.shared.reloadAllTimelines()
    }
    resolve(nil)
  }
}
