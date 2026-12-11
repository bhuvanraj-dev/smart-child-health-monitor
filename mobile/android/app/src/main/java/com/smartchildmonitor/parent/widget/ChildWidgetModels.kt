package com.smartchildmonitor.parent.widget

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

data class WidgetChildItem(
    val childId: String,
    val displayName: String,
    val temperatureC: Double?,
    val isCurrent: Boolean,
    val isStale: Boolean,
    val isOffline: Boolean,
    val healthStatus: String,
    val trend: String,
    val deviceStatus: String,
    val lastUpdated: String?,
    val riskPercent: Double?,
    val riskCategory: String,
    val forecastHorizonHours: Int,
    val predictionSummary: String
)

data class WidgetCohortSnapshot(
    val generatedAt: String?,
    val overallStatus: String,
    val totalChildren: Int,
    val totalActiveAlerts: Int,
    val highestTempChild: WidgetChildItem?,
    val highestRiskChild: WidgetChildItem?,
    val children: List<WidgetChildItem>
)

object WidgetStorage {
    private const val PREFS_NAME = "schm_widget_prefs"
    private const val KEY_PAYLOAD = "widget_payload_json"
    private const val KEY_API_URL = "widget_api_url"
    private const val KEY_ACCESS_TOKEN = "widget_access_token"
    private const val KEY_WIDGET_CHILD_PREFIX = "widget_child_id_"

    private fun prefs(context: Context) =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun savePayload(context: Context, payloadJson: String, apiUrl: String, token: String?) {
        prefs(context).edit()
            .putString(KEY_PAYLOAD, payloadJson)
            .putString(KEY_API_URL, apiUrl)
            .putString(KEY_ACCESS_TOKEN, token)
            .apply()
    }

    fun clear(context: Context) {
        prefs(context).edit()
            .remove(KEY_PAYLOAD)
            .remove(KEY_API_URL)
            .remove(KEY_ACCESS_TOKEN)
            .apply()
    }

    fun getApiUrl(context: Context): String? =
        prefs(context).getString(KEY_API_URL, null)

    fun getAccessToken(context: Context): String? =
        prefs(context).getString(KEY_ACCESS_TOKEN, null)

    fun setWidgetChildId(context: Context, appWidgetId: Int, childId: String) {
        prefs(context).edit()
            .putString("$KEY_WIDGET_CHILD_PREFIX$appWidgetId", childId)
            .apply()
    }

    fun getWidgetChildId(context: Context, appWidgetId: Int): String? =
        prefs(context).getString("$KEY_WIDGET_CHILD_PREFIX$appWidgetId", null)

    private fun parseChild(obj: JSONObject): WidgetChildItem {
        val temp = if (obj.isNull("temperature_c")) null else obj.optDouble("temperature_c")
        val riskPct = if (obj.isNull("risk_percent")) null else obj.optDouble("risk_percent")
        return WidgetChildItem(
            childId = obj.optString("child_id"),
            displayName = obj.optString("display_name", obj.optString("child_id")),
            temperatureC = temp,
            isCurrent = obj.optBoolean("is_current", false),
            isStale = obj.optBoolean("is_stale", true),
            isOffline = obj.optBoolean("is_offline", false),
            healthStatus = obj.optString("health_status", "No data"),
            trend = obj.optString("trend", "steady"),
            deviceStatus = obj.optString("device_status", "No data received"),
            lastUpdated = if (obj.isNull("last_updated")) null else obj.optString("last_updated"),
            riskPercent = riskPct,
            riskCategory = obj.optString("risk_category", "Insufficient data"),
            forecastHorizonHours = obj.optInt("forecast_horizon_hours", 12),
            predictionSummary = obj.optString("prediction_summary", "Insufficient data")
        )
    }

    fun loadChildren(context: Context): List<WidgetChildItem> = loadSnapshot(context).children

    fun loadSnapshot(context: Context): WidgetCohortSnapshot {
        val raw = prefs(context).getString(KEY_PAYLOAD, null)
            ?: return WidgetCohortSnapshot(null, "No data", 0, 0, null, null, emptyList())
        return try {
            val root = JSONObject(raw)
            val arr = root.optJSONArray("children") ?: JSONArray()
            val items = buildList {
                for (i in 0 until arr.length()) {
                    add(parseChild(arr.getJSONObject(i)))
                }
            }
            val highTempObj = root.optJSONObject("highest_temp_child")
            val highRiskObj = root.optJSONObject("highest_risk_child")
            WidgetCohortSnapshot(
                generatedAt = if (root.isNull("generated_at")) null else root.optString("generated_at"),
                overallStatus = root.optString("overall_status", "No data"),
                totalChildren = root.optInt("total_children", items.size),
                totalActiveAlerts = root.optInt("total_active_alerts", 0),
                highestTempChild = highTempObj?.let { parseChild(it) } ?: items.maxByOrNull { it.temperatureC ?: -1.0 },
                highestRiskChild = highRiskObj?.let { parseChild(it) } ?: items.maxByOrNull { it.riskPercent ?: -1.0 },
                children = items
            )
        } catch (_: Exception) {
            WidgetCohortSnapshot(null, "No data", 0, 0, null, null, emptyList())
        }
    }
}
