package com.haelan.android

import android.content.SharedPreferences

class SealedPreferences private constructor(file: SharedPreferences) : SharedPreferences by file {
    companion object {
        fun exists(file: SharedPreferences): Boolean = TODO()
        fun open(file: SharedPreferences, wrap: KeyWrap): SealedPreferences = TODO()
        fun create(file: SharedPreferences, wrap: KeyWrap, values: Map<String, Any>): SealedPreferences = TODO()
    }
}
