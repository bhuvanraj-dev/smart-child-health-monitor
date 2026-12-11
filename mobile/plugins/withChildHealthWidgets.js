const fs = require("fs");
const path = require("path");
const {
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  withEntitlementsPlist,
  withMainApplication,
} = require("expo/config-plugins");

const WIDGET_PKG_PATH = "com/smartchildmonitor/parent/widget";

function copyRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

const withChildHealthWidgets = (config) => {
  // 1. Android Manifest: register Glance widget receiver & configuration activity
  config = withAndroidManifest(config, (cfg) => {
    const app = cfg.modResults.manifest.application?.[0];
    if (!app) return cfg;

    app.receiver = app.receiver || [];
    const widgetReceivers = [
      {
        name: "com.smartchildmonitor.parent.widget.ChildHealthGlanceReceiver",
        resource: "@xml/child_health_widget_info",
      },
      {
        name: "com.smartchildmonitor.parent.widget.MainMonitorGlanceReceiver",
        resource: "@xml/main_monitor_widget_info",
      },
      {
        name: "com.smartchildmonitor.parent.widget.PredictionGlanceReceiver",
        resource: "@xml/prediction_widget_info",
      },
      {
        name: "com.smartchildmonitor.parent.widget.AssistantShortcutGlanceReceiver",
        resource: "@xml/assistant_widget_info",
      },
    ];
    for (const entry of widgetReceivers) {
      if (!app.receiver.some((r) => r.$["android:name"] === entry.name)) {
        app.receiver.push({
          $: {
            "android:name": entry.name,
            "android:exported": "true",
          },
          "intent-filter": [
            {
              action: [{ $: { "android:name": "android.appwidget.action.APPWIDGET_UPDATE" } }],
            },
          ],
          "meta-data": [
            {
              $: {
                "android:name": "android.appwidget.provider",
                "android:resource": entry.resource,
              },
            },
          ],
        });
      }
    }

    app.activity = app.activity || [];
    const mainAct = app.activity.find((a) => a.$["android:name"] === ".MainActivity");
    if (mainAct) {
      mainAct["intent-filter"] = mainAct["intent-filter"] || [];
      const hasOpenAlerts = mainAct["intent-filter"].some((f) =>
        (f.action || []).some((act) => act.$?.["android:name"] === "OPEN_ALERTS")
      );
      if (!hasOpenAlerts) {
        mainAct["intent-filter"].push({
          action: [{ $: { "android:name": "OPEN_ALERTS" } }],
          category: [{ $: { "android:name": "android.intent.category.DEFAULT" } }],
        });
      }
    }
    const configAct = "com.smartchildmonitor.parent.widget.ChildWidgetConfigureActivity";
    if (!app.activity.some((a) => a.$["android:name"] === configAct)) {
      app.activity.push({
        $: {
          "android:name": configAct,
          "android:exported": "true",
        },
        "intent-filter": [
          {
            action: [{ $: { "android:name": "android.appwidget.action.APPWIDGET_CONFIGURE" } }],
          },
        ],
      });
    }
    return cfg;
  });

  // 2. Android Gradle: add Jetpack Glance & WorkManager dependencies
  config = withAppBuildGradle(config, (cfg) => {
    let contents = cfg.modResults.contents;
    if (!contents.includes("androidx.glance:glance-appwidget")) {
      contents = contents.replace(
        /dependencies\s*\{/,
        `dependencies {\n    implementation("androidx.glance:glance-appwidget:1.1.0")\n    implementation("androidx.work:work-runtime-ktx:2.9.1")`
      );
    }
    cfg.modResults.contents = contents;
    return cfg;
  });

  // 2b. Register ChildWidgetBridgePackage in MainApplication
  config = withMainApplication(config, (cfg) => {
    let src = cfg.modResults.contents;
    const importStmt = "import com.smartchildmonitor.parent.widget.ChildWidgetBridgePackage";
    if (!src.includes(importStmt)) {
      src = src.replace(/package\s+[^\n]+\n/, (m) => `${m}${importStmt}\n`);
    }
    if (!src.includes("ChildWidgetBridgePackage()")) {
      if (src.includes("PackageList(this).packages.apply {")) {
        src = src.replace(
          "PackageList(this).packages.apply {",
          "PackageList(this).packages.apply {\n              add(ChildWidgetBridgePackage())"
        );
      } else if (src.includes("val packages = PackageList(this).packages")) {
        src = src.replace(
          "return packages",
          "packages.add(ChildWidgetBridgePackage())\n            return packages"
        );
      }
    }
    cfg.modResults.contents = src;
    return cfg;
  });

  // 3. Copy Android Kotlin & XML resources during prebuild
  config = withDangerousMod(config, [
    "android",
    async (cfg) => {
      const projectRoot = cfg.modRequest.projectRoot;
      const androidRoot = cfg.modRequest.platformProjectRoot;
      const srcBase = path.join(projectRoot, "widgets", "android");
      const ktDest = path.join(androidRoot, "app", "src", "main", "java", WIDGET_PKG_PATH);
      fs.mkdirSync(ktDest, { recursive: true });
      for (const file of fs.readdirSync(srcBase)) {
        if (file.endsWith(".kt")) {
          fs.copyFileSync(path.join(srcBase, file), path.join(ktDest, file));
        }
      }
      copyRecursive(
        path.join(srcBase, "res"),
        path.join(androidRoot, "app", "src", "main", "res")
      );
      return cfg;
    },
  ]);

  // 4. iOS Entitlements & WidgetKit files staging
  config = withEntitlementsPlist(config, (cfg) => {
    cfg.modResults["com.apple.security.application-groups"] = [
      "group.com.smartchildmonitor.shared",
    ];
    return cfg;
  });

  config = withDangerousMod(config, [
    "ios",
    async (cfg) => {
      const projectRoot = cfg.modRequest.projectRoot;
      const iosRoot = cfg.modRequest.platformProjectRoot;
      const widgetDest = path.join(iosRoot, "ChildHealthWidgetExtension");
      copyRecursive(path.join(projectRoot, "widgets", "ios"), widgetDest);
      return cfg;
    },
  ]);

  return config;
};

module.exports = withChildHealthWidgets;
