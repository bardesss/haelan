package com.haelan.android

import android.content.SharedPreferences

internal interface OldStore {
    fun exists(): Boolean
    fun readAll(): Map<String, Any>
    fun open(): SharedPreferences
    fun delete()
}

internal class OpenedStore(val prefs: SharedPreferences, val insecure: Boolean)

internal fun openStore(
    file: SharedPreferences,
    wrap: KeyWrap,
    old: OldStore,
    plain: SharedPreferences,
    pause: () -> Unit = {},
): OpenedStore = TODO()
