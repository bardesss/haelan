package com.haelan.android

import android.content.SharedPreferences
import java.util.concurrent.CopyOnWriteArrayList
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlin.random.Random

/** The process ending at this point: an Error, so no recovery in the code under test catches it. */
internal class ProcessEnded : Error("the process ended here")

/** A software key in the Keystore's place, that can be lost, replaced, or fail for a while. */
internal class SoftwareWrap : KeyWrap {
    private var key = SecretKeySpec(Random.nextBytes(32), "AES")
    var failures = 0

    /** Failures of [unwrap] alone: a store that is written but cannot be read back. */
    var unwrapFailures = 0
    var unwraps = 0

    /** What a phone without its old key looks like: another key under the same name. */
    fun replaceKey() {
        key = SecretKeySpec(Random.nextBytes(32), "AES")
    }

    private fun failFor() {
        if (failures > 0) {
            failures--
            throw IllegalStateException("Keystore is busy")
        }
    }

    override fun wrap(key: ByteArray): ByteArray {
        failFor()
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, this.key)
        return cipher.iv + cipher.doFinal(key)
    }

    override fun unwrap(wrapped: ByteArray): ByteArray {
        unwraps++
        failFor()
        if (unwrapFailures > 0) {
            unwrapFailures--
            throw IllegalStateException("Keystore is busy")
        }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, wrapped, 0, 12))
        return try {
            cipher.doFinal(wrapped, 12, wrapped.size - 12)
        } catch (e: AEADBadTagException) {
            throw KeyLost("another key", e)
        }
    }
}

/** Preferences in a map. A second instance over the same [values] is the next start of the app. */
internal class MemoryPreferences(val values: MutableMap<String, Any> = mutableMapOf()) : SharedPreferences {
    var commitsLand = true
    var commits = 0
    var applies = 0
    var beforeCommit: () -> Unit = {}
    private val listeners = CopyOnWriteArrayList<SharedPreferences.OnSharedPreferenceChangeListener>()

    override fun getAll(): MutableMap<String, *> = values.toMutableMap()
    override fun getString(key: String?, defValue: String?): String? = values[key] as String? ?: defValue
    @Suppress("UNCHECKED_CAST")
    override fun getStringSet(key: String?, defValues: MutableSet<String>?): MutableSet<String>? =
        (values[key] as Set<String>?)?.toMutableSet() ?: defValues
    override fun getInt(key: String?, defValue: Int): Int = values[key] as Int? ?: defValue
    override fun getLong(key: String?, defValue: Long): Long = values[key] as Long? ?: defValue
    override fun getFloat(key: String?, defValue: Float): Float = values[key] as Float? ?: defValue
    override fun getBoolean(key: String?, defValue: Boolean): Boolean = values[key] as Boolean? ?: defValue
    override fun contains(key: String?): Boolean = key in values
    override fun registerOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener) {
        listeners += listener
    }
    override fun unregisterOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener) {
        listeners -= listener
    }

    override fun edit(): SharedPreferences.Editor = object : SharedPreferences.Editor {
        val pending = linkedMapOf<String, Any?>()
        var clear = false
        override fun putString(key: String, value: String?) = apply { pending[key] = value }
        override fun putStringSet(key: String, values: MutableSet<String>?) = apply { pending[key] = values?.toSet() }
        override fun putInt(key: String, value: Int) = apply { pending[key] = value }
        override fun putLong(key: String, value: Long) = apply { pending[key] = value }
        override fun putFloat(key: String, value: Float) = apply { pending[key] = value }
        override fun putBoolean(key: String, value: Boolean) = apply { pending[key] = value }
        override fun remove(key: String) = apply { pending[key] = null }
        override fun clear() = apply { clear = true }

        private fun land() {
            if (clear) values.clear()
            for ((key, value) in pending) if (value == null) values.remove(key) else values[key] = value
        }

        override fun commit(): Boolean {
            beforeCommit()
            commits++
            if (commitsLand) land()
            return commitsLand
        }

        override fun apply() {
            applies++
            land()
        }
    }
}
