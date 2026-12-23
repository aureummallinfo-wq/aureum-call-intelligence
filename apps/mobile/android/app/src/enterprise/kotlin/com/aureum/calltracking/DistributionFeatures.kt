package com.aureum.calltracking

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings

/** Enterprise-only bridge to the separately installed recorder companion. */
class DistributionFeatures(private val context: Context) {
    fun isRecorderAvailable(): Boolean = isPackageEnabled(RECORDER_PACKAGE)

    fun openRecorderCompanion(): Boolean {
        val intent = context.packageManager.getLaunchIntentForPackage(RECORDER_PACKAGE) ?: return false
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        return runCatching {
            context.startActivity(intent)
            true
        }.getOrDefault(false)
    }

    fun openWirelessDebugging(): Boolean {
        val action = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            // This Settings action is implemented by AOSP/OEM settings but is not
            // exposed as a public SDK constant, so always retain the safe fallback.
            ACTION_WIRELESS_DEBUGGING_SETTINGS
        } else {
            Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS
        }
        return runCatching {
            context.startActivity(Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            true
        }.recoverCatching {
            context.startActivity(
                Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            )
            true
        }.getOrDefault(false)
    }

    @Suppress("DEPRECATION")
    private fun isPackageEnabled(packageName: String): Boolean = runCatching {
        val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            context.packageManager.getPackageInfo(
                packageName,
                PackageManager.PackageInfoFlags.of(0),
            )
        } else {
            context.packageManager.getPackageInfo(packageName, 0)
        }
        info.applicationInfo?.enabled != false
    }.getOrDefault(false)

    companion object {
        private const val RECORDER_PACKAGE = "com.aureum.calltracking.recorder"
        private const val ACTION_WIRELESS_DEBUGGING_SETTINGS =
            "android.settings.WIRELESS_DEBUGGING_SETTINGS"
    }
}
