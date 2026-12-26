package com.haelan.android

import android.content.Context
import android.content.pm.PackageManager

/** This app's version, or "0" if the package manager cannot say. */
internal fun appVersion(context: Context): String = try {
    context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: "0"
} catch (e: PackageManager.NameNotFoundException) {
    "0"
}
