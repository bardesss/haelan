package com.haelan.android.sync

import android.content.Context
import android.content.Intent
import android.os.PowerManager
import android.provider.Settings

/** Whether the phone may pause this app, which is what stops a sync in the background. */
class BatteryState(private val context: Context) {

    /** Read, never remembered: the exemption can be granted or revoked between two looks. */
    fun isExempt(): Boolean {
        val power = context.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return false
        return power.isIgnoringBatteryOptimizations(context.packageName)
    }

    /**
     * The system list where Hælan can be set to unrestricted. No permission needed to open it: the
     * choice stays with the person, and the screen only names it.
     */
    fun settings(): Intent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
}
