package com.haelan.android

import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.edit

/**
 * Everything the app remembers - server address, username, session and toggles - lives
 * here, encrypted under a Keystore key ([SealedPreferences]). The password is
 * never persisted: it stays only in the text field and in the login POST.
 *
 * The first launch after an upgrade moves the values over once from the file
 * the earlier version kept ([openStore]). If the Keystore is unavailable, it
 * falls back to a plaintext file and reports it (insecureFallback): a warning
 * is better than an app that does not start.
 */
object SessionStore {

    internal const val FILE_PLAIN = "haelan"
    internal const val FILE_SEALED = "haelan_sealed"
    private const val KEY_SERVER = "server_url"
    private const val KEY_USERNAME = "username"
    private const val KEY_PERSON_ID = "person_id"
    private const val KEY_COOKIE = "cookie"

    /** What [saveSession] writes. */
    internal val SESSION_KEYS = listOf(KEY_SERVER, KEY_USERNAME, KEY_PERSON_ID, KEY_COOKIE)

    /** A pause between tries of a Keystore that fails: short, because a screen may be waiting. */
    private const val RETRY_PAUSE_MS = 100L

    data class Session(val server: String, val personId: String, val cookie: String, val username: String)

    @Volatile
    private var cached: SharedPreferences? = null

    var insecureFallback = false
        private set

    /**
     * The one preferences instance for the process. Built once under a lock: two threads asking
     * first at the same moment (the glance screen opening while the background worker starts) must
     * not get two instances, because [SealedPreferences] tells only the listeners registered
     * on the instance that wrote, and the glance hears a finished sync through exactly that
     * (glance/SyncSignal.kt).
     */
    fun prefs(context: Context): SharedPreferences {
        cached?.let { return it }
        return synchronized(this) { cached ?: build(context).also { cached = it } }
    }

    /** Opens the store without the shared instance. [openStore] decides which file that is. */
    internal fun open(context: Context): OpenedStore {
        val app = context.applicationContext
        return openStore(
            file = app.getSharedPreferences(FILE_SEALED, Context.MODE_PRIVATE),
            wrap = KeystoreWrap,
            old = LegacyStore(app),
            plain = app.getSharedPreferences(FILE_PLAIN, Context.MODE_PRIVATE),
            pause = { Thread.sleep(RETRY_PAUSE_MS) },
        )
    }

    private fun build(context: Context): SharedPreferences {
        val opened = open(context)
        insecureFallback = opened.insecure
        return opened.prefs
    }

    fun saveSession(prefs: SharedPreferences, server: String, username: String, personId: String, cookie: String) {
        prefs.edit()
            .putString(KEY_SERVER, server)
            .putString(KEY_USERNAME, username)
            .putString(KEY_PERSON_ID, personId)
            .putString(KEY_COOKIE, cookie)
            .apply()
    }

    fun loadSession(prefs: SharedPreferences): Session? {
        val server = prefs.getString(KEY_SERVER, null)
        val personId = prefs.getString(KEY_PERSON_ID, null)
        val cookie = prefs.getString(KEY_COOKIE, null)
        val username = prefs.getString(KEY_USERNAME, null)
        if (server.isNullOrEmpty() || personId.isNullOrEmpty()
            || cookie.isNullOrEmpty() || username.isNullOrEmpty()
        ) return null
        return Session(server, personId, cookie, username)
    }

    /** Whether [saveSession] ever wrote here: signing out keeps the server address. */
    internal fun hasSignedIn(prefs: SharedPreferences): Boolean = prefs.contains(KEY_SERVER)

    fun serverAndUsername(prefs: SharedPreferences): Pair<String, String> =
        (prefs.getString(KEY_SERVER, "") ?: "") to (prefs.getString(KEY_USERNAME, "") ?: "")

    /**
     * The person's timezone as the instance last named it (`/api/auth/me`), kept so the glance reads
     * its clock times in the person's zone from the first frame of the next open, before the instance
     * has answered again. Kept beside whose it is: a different person signing in on this phone must
     * not have their times read in the previous person's zone.
     */
    fun saveTimezone(prefs: SharedPreferences, server: String, personId: String, zone: String) {
        prefs.edit {
            putString(KEY_TIMEZONE, zone)
            putString(KEY_TIMEZONE_FOR, timezoneOwner(server, personId))
        }
    }

    /** The zone [saveTimezone] kept for this person on this server, or null for anyone else or none. */
    fun loadTimezone(prefs: SharedPreferences, server: String, personId: String): String? =
        prefs.getString(KEY_TIMEZONE, null)?.takeIf { prefs.getString(KEY_TIMEZONE_FOR, null) == timezoneOwner(server, personId) }

    private const val KEY_TIMEZONE = "person_timezone"
    private const val KEY_TIMEZONE_FOR = "person_timezone_for"

    private fun timezoneOwner(server: String, personId: String) = "$personId@$server"

    /**
     * Whose data the in-app web page last held ([WebData.owner]). Kept apart from the session, which
     * an expiry or a sign-out clears: the question it answers is who signed in last, asked at the
     * next sign-in, after both are gone.
     */
    fun saveWebOwner(prefs: SharedPreferences, owner: String) {
        prefs.edit { putString(KEY_WEB_OWNER, owner) }
    }

    fun loadWebOwner(prefs: SharedPreferences): String? = prefs.getString(KEY_WEB_OWNER, null)

    private const val KEY_WEB_OWNER = "web_owner"

    /** Every text this object keeps, by name: what [LegacyStore] saves from a damaged file. */
    internal val STRING_KEYS = SESSION_KEYS + listOf(KEY_TIMEZONE, KEY_TIMEZONE_FOR, KEY_WEB_OWNER)

    /** Forgets the session, keeps server address and username to prefill login. */
    fun clearSession(prefs: SharedPreferences) {
        prefs.edit().remove(KEY_PERSON_ID).remove(KEY_COOKIE).apply()
    }

    /**
     * Forgets the session of [cookie], which the server refused. False when somebody else has signed
     * in since: a sync that was still going for the one before must not sign them out.
     */
    fun endSession(prefs: SharedPreferences, cookie: String): Boolean {
        val now = prefs.getString(KEY_COOKIE, null)
        if (now != null && now != cookie) return false
        clearSession(prefs)
        return true
    }
}
