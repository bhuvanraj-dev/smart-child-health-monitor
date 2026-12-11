package com.smartchildmonitor.parent.widget

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

class ChildWidgetBridgeModule(
    private val reactContext: ReactApplicationContext
) : ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = "ChildWidgetBridge"

    @ReactMethod
    fun saveWidgetPayload(
        jsonPayload: String,
        apiBaseUrl: String,
        accessToken: String?,
        promise: Promise
    ) {
        try {
            WidgetStorage.savePayload(reactContext, jsonPayload, apiBaseUrl, accessToken)
            WidgetSyncWorker.schedulePeriodic(reactContext)
            promise.resolve(null)
        } catch (e: Exception) {
            promise.reject("WIDGET_SAVE_ERROR", e)
        }
    }

    @ReactMethod
    fun reloadWidgets(promise: Promise) {
        CoroutineScope(Dispatchers.IO).launch {
            try {
                WidgetSyncWorker.updateAllWidgets(reactContext)
                promise.resolve(null)
            } catch (e: Exception) {
                promise.reject("WIDGET_RELOAD_ERROR", e)
            }
        }
    }

    @ReactMethod
    fun clearWidgetPayload(promise: Promise) {
        try {
            WidgetStorage.clear(reactContext)
            CoroutineScope(Dispatchers.IO).launch {
                try {
                    WidgetSyncWorker.updateAllWidgets(reactContext)
                    promise.resolve(null)
                } catch (e: Exception) {
                    promise.reject("WIDGET_CLEAR_ERROR", e)
                }
            }
        } catch (e: Exception) {
            promise.reject("WIDGET_CLEAR_ERROR", e)
        }
    }
}

class ChildWidgetBridgePackage : ReactPackage {
    override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
        listOf(ChildWidgetBridgeModule(reactContext))

    override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
        emptyList()
}
