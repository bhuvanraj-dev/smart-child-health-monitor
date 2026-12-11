package com.smartchildmonitor.parent.widget

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.os.Bundle
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.TextView
import androidx.glance.appwidget.updateAll
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

class ChildWidgetConfigureActivity : Activity() {
    private var appWidgetId = AppWidgetManager.INVALID_APPWIDGET_ID

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setResult(RESULT_CANCELED)

        appWidgetId = intent?.extras?.getInt(
            AppWidgetManager.EXTRA_APPWIDGET_ID,
            AppWidgetManager.INVALID_APPWIDGET_ID
        ) ?: AppWidgetManager.INVALID_APPWIDGET_ID

        if (appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
            finish()
            return
        }

        val children = WidgetStorage.loadChildren(this)
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(40, 48, 40, 40)
        }
        val title = TextView(this).apply {
            text = "Choose child for home-screen widget"
            textSize = 18f
        }
        layout.addView(title)

        if (children.isEmpty()) {
            val emptyMsg = TextView(this).apply {
                text = "No synced children found yet. Sign in inside the parent app first, or add a default widget."
                setPadding(0, 24, 0, 24)
            }
            val defaultBtn = Button(this).apply {
                text = "Continue with default"
                setOnClickListener { confirmSelection("") }
            }
            layout.addView(emptyMsg)
            layout.addView(defaultBtn)
        } else {
            val labels = children.map { "${it.displayName} (${it.childId})" }
            val listView = ListView(this).apply {
                adapter = ArrayAdapter(this@ChildWidgetConfigureActivity, android.R.layout.simple_list_item_1, labels)
                setOnItemClickListener { _, _, position, _ ->
                    confirmSelection(children[position].childId)
                }
            }
            layout.addView(listView)
        }
        setContentView(layout)
    }

    private fun confirmSelection(childId: String) {
        if (childId.isNotEmpty()) {
            WidgetStorage.setWidgetChildId(this, appWidgetId, childId)
        }
        CoroutineScope(Dispatchers.IO).launch {
            ChildHealthGlanceWidget().updateAll(applicationContext)
        }
        val resultValue = Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId)
        setResult(RESULT_OK, resultValue)
        finish()
    }
}
