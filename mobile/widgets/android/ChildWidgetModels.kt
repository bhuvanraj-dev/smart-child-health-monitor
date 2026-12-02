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
    val lastUpdated: String?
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

    fun loadChildren(context: Context): List<WidgetChildItem> {
        val raw = prefs(context).getString(KEY_PAYLOAD, null) ?: return emptyList()
        return try {
            val root = JSONObject(raw)
            val arr = root.optJSONArray("children") ?: JSONArray()
            buildList {
                for (i in 0 until arr.length()) {
                    val obj = arr.getJSONObject(i)
                    val temp = if (obj.isNull("temperature_c")) null else obj.optDouble("temperature_c")
                    add(
                        WidgetChildItem(
                            childId = obj.optString("child_id"),
                            displayName = obj.optString("display_name", obj.optString("child_id")),
                            temperatureC = temp,
                            isCurrent = obj.optBoolean("is_current", false),
                            isStale = obj.optBoolean("is_stale", true),
                            isOffline = obj.optBoolean("is_offline", false),
                            healthStatus = obj.optString("health_status", "No data"),
                            trend = obj.optString("trend", "steady"),
                            deviceStatus = obj.optString("device_status", "No data received"),
                            lastUpdated = if (obj.isNull("last_updated")) null else obj.optString("last_updated")
                        )
                    )
                }
            }
        } catch (_: Exception) {
            emptyList()
        }
    }
}
