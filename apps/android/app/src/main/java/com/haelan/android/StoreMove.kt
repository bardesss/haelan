package com.haelan.android

import android.content.SharedPreferences
import androidx.core.content.edit

/** The encrypted file of the versions before [SealedPreferences]. [LegacyStore] on a phone. */
internal interface OldStore {
    fun exists(): Boolean

    /** Everything in it. [KeyLost] when it can never be read again; anything else thrown may pass. */
    fun readAll(): Map<String, Any>

    /** The store itself, for a start that cannot make the new one. */
    fun open(): SharedPreferences
    fun delete()
}

/** [insecure] is true for the plaintext file, which sign-in warns about. */
internal class OpenedStore(val prefs: SharedPreferences, val insecure: Boolean)

private const val TRIES = 3

/** [block]'s answer, tried [TRIES] times with a [pause] between; [KeyLost] is final at once. */
private fun <T> patiently(pause: () -> Unit, block: () -> T): T {
    repeat(TRIES - 1) {
        try {
            return block()
        } catch (e: KeyLost) {
            throw e
        } catch (e: Exception) {
            pause()
        }
    }
    return block()
}

/**
 * The app's store at the start of a process: the sealed one in [file], made from the [old] one the
 * first time.
 *
 * The sign-in cannot be fetched again, so the old file goes only after the new one is on the disk
 * and read back, and from then on the new one wins: a start that ends anywhere in between is simply
 * done over by the next. A store that will not open is given up only when it never can again
 * ([KeyLost]). Any other failure leaves it where it is and this process uses the [plain] file, with
 * the warning that goes with it, until a later start can read it. The one exception is a sign-in
 * made on the plaintext file since: that is newer than what cannot be read, and waiting any longer
 * would only keep it unencrypted.
 */
internal fun openStore(
    file: SharedPreferences,
    wrap: KeyWrap,
    old: OldStore,
    plain: SharedPreferences,
    pause: () -> Unit = {},
): OpenedStore {
    val signedInSince = SessionStore.loadSession(plain) != null

    var sealed: SealedPreferences? = null
    var leftBehind = false
    if (SealedPreferences.exists(file)) {
        try {
            sealed = patiently(pause) { SealedPreferences.open(file, wrap) }
        } catch (e: KeyLost) {
            // Made again below, from the old file if a start ended before deleting it.
        } catch (e: Exception) {
            if (!signedInSince) return OpenedStore(plain, insecure = true)
        }
    }

    if (sealed == null) {
        val values = try {
            if (old.exists()) patiently(pause, old::readAll) else emptyMap()
        } catch (e: KeyLost) {
            emptyMap()
        } catch (e: Exception) {
            if (!signedInSince) return OpenedStore(plain, insecure = true)
            emptyMap()
        }
        sealed = try {
            patiently(pause) {
                try {
                    SealedPreferences.create(file, wrap, values)
                } catch (e: RecordLeftBehind) {
                    leftBehind = true
                    throw e
                }
            }
        } catch (e: Exception) {
            null
        }
    }

    if (sealed == null) {
        // No new store this time. An old one that still opens keeps everybody signed in, encrypted.
        // Not while a record is in the new file: the next start may open that one, and would undo
        // whatever was done in the old one since, a sign-out included. The plaintext file is
        // merged over either, so what is done there holds.
        val mayUseOld = old.exists() && !leftBehind && !SealedPreferences.exists(file)
        val prefs = try {
            if (mayUseOld) old.open() else null
        } catch (e: Exception) {
            null
        }
        if (prefs == null) return OpenedStore(plain, insecure = true)
        takeIn(plain, prefs)
        return OpenedStore(prefs, insecure = false)
    }

    takeIn(plain, sealed)
    if (old.exists()) old.delete()
    return OpenedStore(sealed, insecure = false)
}

/**
 * Moves what the plaintext file holds into [store]: the first versions kept everything there, and so
 * does a process that could not open the encrypted one. A sign-in made there replaces the stored one
 * whole, so signing out again there does not leave an earlier session to come back.
 */
private fun takeIn(plain: SharedPreferences, store: SharedPreferences) {
    val values = plain.all
    if (values.isEmpty()) return
    val edit = store.edit()
    if (SessionStore.hasSignedIn(plain)) SessionStore.SESSION_KEYS.filterNot(values::containsKey).forEach(edit::remove)
    for ((key, value) in values) {
        when (value) {
            is String -> edit.putString(key, value)
            is Boolean -> edit.putBoolean(key, value)
            is Int -> edit.putInt(key, value)
            is Long -> edit.putLong(key, value)
            is Float -> edit.putFloat(key, value)
            is Set<*> -> edit.putStringSet(key, value.mapTo(mutableSetOf()) { it as String })
        }
    }
    if (edit.commit()) plain.edit(commit = true) { clear() }
}

/**
 * Everything in [prefs], or when one damaged value makes that throw, whatever can be read of
 * [strings], [booleans] and [longs] by name: the sign-in must not go with somebody else's damage.
 */
internal fun readable(
    prefs: SharedPreferences,
    strings: Collection<String>,
    booleans: Collection<String>,
    longs: Collection<String>,
): Map<String, Any> {
    try {
        return prefs.all.entries.mapNotNull { (key, value) -> value?.let { key to it } }.toMap()
    } catch (e: RuntimeException) {
        // Read one by one below.
    }
    val found = mutableMapOf<String, Any>()
    fun look(key: String, read: () -> Any?) {
        try {
            if (prefs.contains(key)) read()?.let { found[key] = it }
        } catch (e: RuntimeException) {
            // This is the damaged one.
        }
    }
    strings.forEach { look(it) { prefs.getString(it, null) } }
    booleans.forEach { look(it) { prefs.getBoolean(it, false) } }
    longs.forEach { look(it) { prefs.getLong(it, 0L) } }
    return found
}
