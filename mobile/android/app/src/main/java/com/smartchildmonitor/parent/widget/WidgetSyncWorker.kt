package com.smartchildmonitor.parent.widget

import android.content.Context
import androidx.glance.appwidget.updateAll
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.TimeUnit

class WidgetSyncWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val baseUrl = WidgetStorage.getApiUrl(applicationContext) ?: return Result.success()
        val token = WidgetStorage.getAccessToken(applicationContext) ?: return Result.success()

        return try {
            val url = URL("${baseUrl.trimEnd('/')}/api/widget/summary")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 8000
                readTimeout = 8000
                setRequestProperty("Authorization", "Bearer $token")
            }
            if (conn.responseCode in 200..299) {
                val body = conn.inputStream.bufferedReader().use { it.readText() }
                WidgetStorage.savePayload(applicationContext, body, baseUrl, token)
            }
            updateAllWidgets(applicationContext)
            Result.success()
        } catch (_: Exception) {
            updateAllWidgets(applicationContext)
            Result.retry()
        }
    }

    companion object {
        private const val PERIODIC_WORK_NAME = "schm_widget_periodic_sync"

        suspend fun updateAllWidgets(context: Context) {
            ChildHealthGlanceWidget().updateAll(context)
            MainMonitorGlanceWidget().updateAll(context)
            PredictionGlanceWidget().updateAll(context)
            AssistantShortcutGlanceWidget().updateAll(context)
        }

        fun schedulePeriodic(context: Context) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()
            val request = PeriodicWorkRequestBuilder<WidgetSyncWorker>(15, TimeUnit.MINUTES)
                .setConstraints(constraints)
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                PERIODIC_WORK_NAME,
                ExistingPeriodicWorkPolicy.KEEP,
                request
            )
        }

        fun enqueueImmediate(context: Context) {
            val request = OneTimeWorkRequestBuilder<WidgetSyncWorker>().build()
            WorkManager.getInstance(context).enqueue(request)
        }
    }
}
