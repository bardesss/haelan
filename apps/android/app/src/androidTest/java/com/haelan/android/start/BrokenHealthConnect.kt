package com.haelan.android.start

import android.annotation.SuppressLint
import android.app.Activity
import android.app.Application
import android.content.Context
import android.content.ContextWrapper
import android.content.pm.PackageManager

/**
 * A phone whose Health Connect throws. The emulator has none, and the library first looks for it
 * among the installed apps, so that is where this throws. [asked] counts how often it did.
 */
class BrokenHealthConnect(base: Context) : ContextWrapper(base) {

    @Volatile
    var asked = 0
        private set

    override fun getPackageManager(): PackageManager {
        asked++
        throw SecurityException("the provider is updating")
    }

    /** An app on this phone, for a model that is made without a screen. */
    fun app(): Application = object : Application() {
        init {
            attachBaseContext(this@BrokenHealthConnect)
        }
    }

    /** Puts a [screen] that is already open on this phone. */
    @SuppressLint("DiscouragedPrivateApi")
    fun standBehind(screen: Activity) {
        ContextWrapper::class.java.getDeclaredField("mBase").apply { isAccessible = true }.set(screen, this)
    }
}
