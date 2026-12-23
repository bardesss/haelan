package com.haelan.android

import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.Base64
import java.util.concurrent.CopyOnWriteArrayList

/** A store that failed its check is still on the disk, and the next start may open it. */
internal class RecordLeftBehind(cause: Throwable) : IOException("a store that failed its check could not be removed", cause)

/**
 * Encrypted preferences. To a caller they are the platform's: values are read from memory, and a
 * write goes to the disk through [file]'s own `apply` or `commit`, with the promises those make.
 * In [file] there is a single value, one sealed record of everything, so a write lands whole or not
 * at all and not even the names can be read there.
 *
 * Two things differ from the platform on purpose, both as EncryptedSharedPreferences had them before
 * this. Listeners are held strongly and called on the writer's thread, once per written key even
 * when the value did not change; glance/SyncSignal.kt hears a finished sync through that. And a key
 * that holds another type answers the default instead of throwing.
 */
class SealedPreferences private constructor(
    private val file: SharedPreferences,
    private val seal: Seal,
    start: Map<String, Any>,
) : SharedPreferences {

    /** Replaced whole by every write and never changed in place, so a read needs no lock. */
    @Volatile
    private var values: Map<String, Any> = start

    private val writing = Any()
    private val listeners = CopyOnWriteArrayList<SharedPreferences.OnSharedPreferenceChangeListener>()

    override fun getAll(): MutableMap<String, *> =
        values.mapValuesTo(mutableMapOf()) { (_, value) -> if (value is Set<*>) value.toMutableSet() else value }

    override fun getString(key: String?, defValue: String?): String? = values[key] as? String ?: defValue

    override fun getStringSet(key: String?, defValues: MutableSet<String>?): MutableSet<String>? =
        (values[key] as? Set<*>)?.mapTo(mutableSetOf()) { it as String } ?: defValues

    override fun getInt(key: String?, defValue: Int): Int = values[key] as? Int ?: defValue
    override fun getLong(key: String?, defValue: Long): Long = values[key] as? Long ?: defValue
    override fun getFloat(key: String?, defValue: Float): Float = values[key] as? Float ?: defValue
    override fun getBoolean(key: String?, defValue: Boolean): Boolean = values[key] as? Boolean ?: defValue
    override fun contains(key: String?): Boolean = values.containsKey(key)
    override fun edit(): SharedPreferences.Editor = Editor()

    override fun registerOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener) {
        listeners.addIfAbsent(listener)
    }

    override fun unregisterOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener) {
        listeners.remove(listener)
    }

    private inner class Editor : SharedPreferences.Editor {
        /** What was asked for, in order; null takes the key away. */
        private val asked = linkedMapOf<String, Any?>()
        private var clear = false

        private fun ask(key: String, value: Any?): SharedPreferences.Editor {
            asked.remove(key)
            asked[key] = value
            return this
        }

        override fun putString(key: String, value: String?) = ask(key, value)
        override fun putStringSet(key: String, values: MutableSet<String>?) = ask(key, values?.toSet())
        override fun putInt(key: String, value: Int) = ask(key, value)
        override fun putLong(key: String, value: Long) = ask(key, value)
        override fun putFloat(key: String, value: Float) = ask(key, value)
        override fun putBoolean(key: String, value: Boolean) = ask(key, value)
        override fun remove(key: String) = ask(key, null)
        override fun clear(): SharedPreferences.Editor {
            clear = true
            return this
        }

        override fun commit(): Boolean = write { it.commit() }

        override fun apply() {
            write {
                it.apply()
                true
            }
        }

        private fun write(land: (SharedPreferences.Editor) -> Boolean): Boolean {
            val landed = synchronized(writing) {
                val next = if (clear) mutableMapOf() else values.toMutableMap()
                for ((key, value) in asked) if (value == null) next.remove(key) else next[key] = value
                values = next
                land(file.edit().putString(RECORD, record(seal, next)))
            }
            val changed = asked.keys.toList()
            asked.clear()
            clear = false
            // Outside the lock: a listener may write in turn, or wait for a thread that does.
            for (key in changed) for (listener in listeners) listener.onSharedPreferenceChanged(this@SealedPreferences, key)
            return landed
        }
    }

    companion object {
        private const val RECORD = "record"
        private const val PURPOSE = "prefs"

        fun exists(file: SharedPreferences): Boolean = file.contains(RECORD)

        /** The store in [file]. [KeyLost] when it can never be read again. */
        fun open(file: SharedPreferences, wrap: KeyWrap): SealedPreferences {
            val opened = unseal(file, wrap)
            return SealedPreferences(file, opened.seal, decode(opened.plain))
        }

        /**
         * A new store holding [values], in place of whatever was in [file]. Returns only once it is
         * on the disk and has been read back the way the next start will. Otherwise it throws and
         * takes the record away again: left there, the next start would believe it over whatever
         * was used in the meantime. [RecordLeftBehind] when even that failed.
         */
        fun create(file: SharedPreferences, wrap: KeyWrap, values: Map<String, Any>): SealedPreferences {
            val seal = Seal.create(PURPOSE, wrap)
            var landed = false
            try {
                landed = file.edit().putString(RECORD, record(seal, values)).commit()
                if (!landed) throw IOException("the store did not reach the disk")
                if (decode(unseal(file, wrap).plain) != values) throw IOException("the store does not read back as written")
            } catch (e: Exception) {
                val gone = file.edit().remove(RECORD).commit()
                throw if (landed && !gone) RecordLeftBehind(e) else e
            }
            return SealedPreferences(file, seal, values)
        }

        private fun record(seal: Seal, values: Map<String, Any>): String =
            Base64.getEncoder().encodeToString(seal.seal(encode(values)))

        private fun unseal(file: SharedPreferences, wrap: KeyWrap): Seal.Opened {
            val bytes = try {
                Base64.getDecoder().decode(file.getString(RECORD, null) ?: throw KeyLost("no record"))
            } catch (e: IllegalArgumentException) {
                throw KeyLost("not a sealed record", e)
            }
            return Seal.open(PURPOSE, wrap, bytes)
        }

        /** Name to `[type, value]`, so a number comes back as the type it went in as. */
        private fun encode(values: Map<String, Any>): ByteArray {
            val json = JSONObject()
            for ((key, value) in values) {
                val typed = when (value) {
                    is String -> JSONArray().put("s").put(value)
                    is Set<*> -> JSONArray().put("set").put(JSONArray(value.toList()))
                    is Int -> JSONArray().put("i").put(value)
                    is Long -> JSONArray().put("l").put(value)
                    is Float -> JSONArray().put("f").put(value.toString())
                    is Boolean -> JSONArray().put("b").put(value)
                    else -> error("preferences do not hold a ${value.javaClass.name}")
                }
                json.put(key, typed)
            }
            return json.toString().toByteArray()
        }

        private fun decode(bytes: ByteArray): Map<String, Any> {
            val json = JSONObject(String(bytes))
            return json.keys().asSequence().associateWith { key ->
                val typed = json.getJSONArray(key)
                when (val type = typed.getString(0)) {
                    "s" -> typed.getString(1)
                    "set" -> typed.getJSONArray(1).let { set -> (0 until set.length()).map(set::getString).toSet() }
                    "i" -> typed.getInt(1)
                    "l" -> typed.getLong(1)
                    "f" -> typed.getString(1).toFloat()
                    "b" -> typed.getBoolean(1)
                    else -> error("unknown type $type")
                }
            }
        }
    }
}
