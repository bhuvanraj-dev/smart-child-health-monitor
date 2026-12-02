package com.smartchildmonitor.parent.widget

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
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
    val targetUri = if (item != null) {
        Uri.parse("childmonitor://child/${item.childId}")
    } else {
        Uri.parse("childmonitor://")
    }
    val launchIntent = Intent(Intent.ACTION_VIEW, targetUri).apply {
        setPackage(context.packageName)
        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }

    Column(
        modifier = GlanceModifier
            .fillMaxSize()
            .background(WidgetColors.bg)
            .padding(14.dp)
            .clickable(actionStartActivity(launchIntent)),
        verticalAlignment = Alignment.Vertical.Top
    ) {
        if (item == null) {
            Text(
                text = "Smart Child Monitor",
                style = TextStyle(color = WidgetColors.primary, fontSize = 14.sp, fontWeight = FontWeight.Bold)
            )
            Spacer(modifier = GlanceModifier.height(6.dp))
            Text(
                text = "Open the parent app to sign in and sync child readings.",
                style = TextStyle(color = WidgetColors.muted, fontSize = 12.sp)
            )
            return@Column
        }

        Row(
            modifier = GlanceModifier.fillMaxWidth(),
            verticalAlignment = Alignment.Vertical.CenterVertically
        ) {
            Text(
                text = item.displayName,
                style = TextStyle(color = WidgetColors.cardText, fontSize = 15.sp, fontWeight = FontWeight.Bold),
                modifier = GlanceModifier.defaultWeight()
            )
            val statusColor = when (item.healthStatus) {
                "Fever" -> WidgetColors.fever
                "Watch", "Learning" -> WidgetColors.watch
                else -> WidgetColors.normal
            }
            Text(
                text = item.healthStatus,
                style = TextStyle(color = statusColor, fontSize = 13.sp, fontWeight = FontWeight.Bold)
            )
        }

        Spacer(modifier = GlanceModifier.height(6.dp))

        val tempDisplay = item.temperatureC?.let { String.format("%.1f °C", it) } ?: "—"
        val trendSymbol = when (item.trend) {
            "rising" -> "↑ Rising"
            "falling" -> "↓ Falling"
            else -> "→ Steady"
        }
        Row(
            modifier = GlanceModifier.fillMaxWidth(),
            verticalAlignment = Alignment.Vertical.Bottom
        ) {
            Text(
                text = tempDisplay,
                style = TextStyle(color = WidgetColors.cardText, fontSize = 26.sp, fontWeight = FontWeight.Bold),
                modifier = GlanceModifier.defaultWeight()
            )
            Text(
                text = trendSymbol,
                style = TextStyle(color = WidgetColors.primary, fontSize = 12.sp, fontWeight = FontWeight.Medium)
            )
        }

        Spacer(modifier = GlanceModifier.height(6.dp))

        if (item.isOffline || item.isStale) {
            val warnText = if (item.isOffline) {
                "⚠ Offline — last synced reading"
            } else {
                "⚠ Stale data — not current"
            }
            Text(
                text = warnText,
                style = TextStyle(color = WidgetColors.watch, fontSize = 11.sp, fontWeight = FontWeight.Bold)
            )
            Spacer(modifier = GlanceModifier.height(3.dp))
        }

        Text(
            text = "Device: ${item.deviceStatus}",
            style = TextStyle(color = WidgetColors.muted, fontSize = 11.sp)
        )
        Text(
            text = "Updated: ${item.lastUpdated ?: "No data"}",
            style = TextStyle(color = WidgetColors.muted, fontSize = 10.sp)
        )
    }
}

class ChildHealthGlanceReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = ChildHealthGlanceWidget()

    override fun onEnabled(context: Context) {
        super.onEnabled(context)
        WidgetSyncWorker.schedulePeriodic(context)
    }
}
