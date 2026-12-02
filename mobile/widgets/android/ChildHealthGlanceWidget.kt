package com.smartchildmonitor.parent.widget

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.Button
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.GlanceTheme
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.provideContent
import androidx.glance.background
import androidx.glance.color.ColorProvider
import androidx.glance.layout.Alignment
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle

private object WidgetColors {
    val bg = ColorProvider(day = Color(0xFFF6FBFC), night = Color(0xFF0B151D))
    val cardText = ColorProvider(day = Color(0xFF12394A), night = Color(0xFFE8F4F8))
    val muted = ColorProvider(day = Color(0xFF5B7482), night = Color(0xFF93AEBF))
    val primary = ColorProvider(day = Color(0xFF0E6B7A), night = Color(0xFF39B4C6))
    val normal = ColorProvider(day = Color(0xFF23794A), night = Color(0xFF6CE09C))
    val watch = ColorProvider(day = Color(0xFF8A4E00), night = Color(0xFFFFD166))
    val fever = ColorProvider(day = Color(0xFFC0392B), night = Color(0xFFFF8A80))
}

private fun deepLinkIntent(context: Context, uriString: String): Intent =
    Intent(Intent.ACTION_VIEW, Uri.parse(uriString)).apply {
        setPackage(context.packageName)
        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }

private fun statusColorFor(status: String) = when (status) {
    "Fever", "High", "Elevated" -> WidgetColors.fever
    "Watch", "Learning", "Moderate" -> WidgetColors.watch
    else -> WidgetColors.normal
}

// 1. Child-Specific Monitoring Widget
class ChildHealthGlanceWidget : GlanceAppWidget() {
    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val appWidgetId = GlanceAppWidgetManager(context).getAppWidgetId(id)
        val configuredChildId = WidgetStorage.getWidgetChildId(context, appWidgetId)
        val children = WidgetStorage.loadChildren(context)
        val selected = children.firstOrNull { it.childId == configuredChildId } ?: children.firstOrNull()

        provideContent {
            GlanceTheme {
                ChildWidgetContent(context = context, item = selected)
            }
        }
    }
}

@Composable
private fun ChildWidgetContent(context: Context, item: WidgetChildItem?) {
    val targetUri = if (item != null) "childmonitor://child/${item.childId}" else "childmonitor://"
    Column(
        modifier = GlanceModifier
            .fillMaxSize()
            .background(WidgetColors.bg)
            .padding(14.dp)
            .clickable(actionStartActivity(deepLinkIntent(context, targetUri))),
        verticalAlignment = Alignment.Vertical.Top
    ) {
        if (item == null) {
            Text("Smart Child Monitor", style = TextStyle(color = WidgetColors.primary, fontSize = 14.sp, fontWeight = FontWeight.Bold))
            Spacer(modifier = GlanceModifier.height(6.dp))
            Text("Open the parent app to sync child readings.", style = TextStyle(color = WidgetColors.muted, fontSize = 12.sp))
            return@Column
        }

        Row(modifier = GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.Vertical.CenterVertically) {
            Text(item.displayName, style = TextStyle(color = WidgetColors.cardText, fontSize = 15.sp, fontWeight = FontWeight.Bold), modifier = GlanceModifier.defaultWeight())
            Text(item.healthStatus, style = TextStyle(color = statusColorFor(item.healthStatus), fontSize = 13.sp, fontWeight = FontWeight.Bold))
        }

        Spacer(modifier = GlanceModifier.height(4.dp))
        val tempDisplay = item.temperatureC?.let { String.format("%.1f °C", it) } ?: "—"
        val trendSymbol = when (item.trend) {
            "rising" -> "↑ Rising"
            "falling" -> "↓ Falling"
            else -> "→ Steady"
        }
        Row(modifier = GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.Vertical.Bottom) {
            Text(tempDisplay, style = TextStyle(color = WidgetColors.cardText, fontSize = 24.sp, fontWeight = FontWeight.Bold), modifier = GlanceModifier.defaultWeight())
            Text(trendSymbol, style = TextStyle(color = WidgetColors.primary, fontSize = 12.sp, fontWeight = FontWeight.Medium))
        }

        Text("Fever risk (${item.forecastHorizonHours}h): ${item.predictionSummary}", style = TextStyle(color = statusColorFor(item.riskCategory), fontSize = 11.sp, fontWeight = FontWeight.Medium))

        if (item.isOffline || item.isStale) {
            Text(
                if (item.isOffline) "⚠ Offline — last synced reading" else "⚠ Stale data — not current",
                style = TextStyle(color = WidgetColors.watch, fontSize = 11.sp, fontWeight = FontWeight.Bold)
            )
        }
        Text("Device: ${item.deviceStatus}", style = TextStyle(color = WidgetColors.muted, fontSize = 10.sp))
        Text("Updated: ${item.lastUpdated ?: "No data"}", style = TextStyle(color = WidgetColors.muted, fontSize = 10.sp))
    }
}

// 2. Main Cohort Monitoring Widget
class MainMonitorGlanceWidget : GlanceAppWidget() {
    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val snapshot = WidgetStorage.loadSnapshot(context)
        provideContent {
            GlanceTheme {
                Column(
                    modifier = GlanceModifier
                        .fillMaxSize()
                        .background(WidgetColors.bg)
                        .padding(14.dp)
                        .clickable(actionStartActivity(deepLinkIntent(context, "childmonitor://alerts"))),
                    verticalAlignment = Alignment.Vertical.Top
                ) {
                    Row(modifier = GlanceModifier.fillMaxWidth()) {
                        Text("Cohort Monitor (${snapshot.totalChildren})", style = TextStyle(color = WidgetColors.cardText, fontSize = 14.sp, fontWeight = FontWeight.Bold), modifier = GlanceModifier.defaultWeight())
                        Text(snapshot.overallStatus, style = TextStyle(color = statusColorFor(snapshot.overallStatus), fontSize = 13.sp, fontWeight = FontWeight.Bold))
                    }
                    Spacer(modifier = GlanceModifier.height(6.dp))
                    val ht = snapshot.highestTempChild
                    val htText = ht?.temperatureC?.let { "${ht.displayName}: ${String.format("%.1f °C", it)}" } ?: "No readings"
                    Text("Highest temp: $htText", style = TextStyle(color = WidgetColors.cardText, fontSize = 13.sp, fontWeight = FontWeight.Medium))
                    Text("Active alerts: ${snapshot.totalActiveAlerts}", style = TextStyle(color = if (snapshot.totalActiveAlerts > 0) WidgetColors.fever else WidgetColors.normal, fontSize = 12.sp, fontWeight = FontWeight.Bold))
                    val hr = snapshot.highestRiskChild
                    val hrText = hr?.let { "${it.displayName} (${it.predictionSummary})" } ?: "Insufficient data"
                    Text("Highest risk: $hrText", style = TextStyle(color = WidgetColors.primary, fontSize = 11.sp))
                    Text("Updated: ${snapshot.generatedAt ?: "Not synced"}", style = TextStyle(color = WidgetColors.muted, fontSize = 10.sp))
                }
            }
        }
    }
}

// 3. Fever Prediction Widget
class PredictionGlanceWidget : GlanceAppWidget() {
    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val snapshot = WidgetStorage.loadSnapshot(context)
        provideContent {
            GlanceTheme {
                Column(
                    modifier = GlanceModifier
                        .fillMaxSize()
                        .background(WidgetColors.bg)
                        .padding(14.dp)
                        .clickable(actionStartActivity(deepLinkIntent(context, "childmonitor://predictions"))),
                    verticalAlignment = Alignment.Vertical.Top
                ) {
                    Text("Fever Forecast (Experimental)", style = TextStyle(color = WidgetColors.primary, fontSize = 13.sp, fontWeight = FontWeight.Bold))
                    Spacer(modifier = GlanceModifier.height(6.dp))
                    val hr = snapshot.highestRiskChild
                    if (hr == null || hr.riskPercent == null) {
                        Text("Insufficient synchronized data for forecast.", style = TextStyle(color = WidgetColors.muted, fontSize = 12.sp))
                    } else {
                        Text("${hr.displayName}: ${String.format("%.0f%%", hr.riskPercent)} (${hr.riskCategory})", style = TextStyle(color = statusColorFor(hr.riskCategory), fontSize = 18.sp, fontWeight = FontWeight.Bold))
                        Text("Horizon: ${hr.forecastHorizonHours}h forecast", style = TextStyle(color = WidgetColors.cardText, fontSize = 12.sp))
                        Text("Status: ${hr.healthStatus} • ${hr.predictionSummary}", style = TextStyle(color = WidgetColors.muted, fontSize = 11.sp))
                    }
                    Spacer(modifier = GlanceModifier.height(4.dp))
                    Text("Updated: ${snapshot.generatedAt ?: "Not synced"}", style = TextStyle(color = WidgetColors.muted, fontSize = 10.sp))
                }
            }
        }
    }
}

// 4. AI Voice Assistant Shortcut Widget
class AssistantShortcutGlanceWidget : GlanceAppWidget() {
    override suspend fun provideGlance(context: Context, id: GlanceId) {
        provideContent {
            GlanceTheme {
                Column(
                    modifier = GlanceModifier
                        .fillMaxSize()
                        .background(WidgetColors.bg)
                        .padding(12.dp),
                    verticalAlignment = Alignment.Vertical.CenterVertically
                ) {
                    Text("AI Health Assistant", style = TextStyle(color = WidgetColors.cardText, fontSize = 14.sp, fontWeight = FontWeight.Bold))
                    Spacer(modifier = GlanceModifier.height(6.dp))
                    Button(
                        text = "Open Assistant",
                        onClick = actionStartActivity(deepLinkIntent(context, "childmonitor://assistant"))
                    )
                    Spacer(modifier = GlanceModifier.height(4.dp))
                    Button(
                        text = "Quick Voice Summary",
                        onClick = actionStartActivity(deepLinkIntent(context, "childmonitor://assistant?autospeak=1"))
                    )
                }
            }
        }
    }
}

class ChildHealthGlanceReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = ChildHealthGlanceWidget()
    override fun onEnabled(context: Context) {
        super.onEnabled(context)
        WidgetSyncWorker.schedulePeriodic(context)
    }
}

class MainMonitorGlanceReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = MainMonitorGlanceWidget()
}

class PredictionGlanceReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = PredictionGlanceWidget()
}

class AssistantShortcutGlanceReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = AssistantShortcutGlanceWidget()
}
