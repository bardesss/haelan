// The one place that still uses androidx.security:security-crypto, which is deprecated as a whole and
// gets no further releases. It reads what app versions up to 0.12 wrote. The library, this file and
// the suppression go together, once phones have had time to update (issue 555).
@file:Suppress("DEPRECATION")

package com.haelan.android

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyPermanentlyInvalidatedException
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import java.io.CharConversionException
import java.io.File
import java.security.KeyStore
import javax.crypto.AEADBadTagException

internal class LegacyStore(private val context: Context) : OldStore {

    /** Asked of the raw file, so a phone that never had one does not get the old key made for it. */
    override fun exists(): Boolean = context.getSharedPreferences(FILE, Context.MODE_PRIVATE).all.isNotEmpty()

    override fun open(): SharedPreferences = EncryptedSharedPreferences.create(
        context,
        FILE,
        MasterKey.Builder(context).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build(),
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
    )

    override fun readAll(): Map<String, Any> {
        val prefs = try {
            open()
        } catch (e: Exception) {
            // The library makes a new key when the old one is gone, which then fails to open the file
            // (a bad tag). An unreadable character is the wrapped key itself, damaged in the file.
            val final = generateSequence<Throwable>(e) { it.cause }.any {
                it is AEADBadTagException || it is KeyPermanentlyInvalidatedException || it is CharConversionException
            }
            throw if (final) KeyLost("the old store cannot be opened", e) else e
        }
        val types = SyncTypes.ALL.map { it.key }
        return readable(
            prefs,
            strings = SessionStore.STRING_KEYS,
            booleans = types.map { "sync_$it" } + types.map(SyncStatus::emptyKey),
            longs = types.map(SyncStatus::lastKey),
        )
    }

    /** The file goes last: while it is there, a delete that was cut short is done again. */
    override fun delete() {
        File(context.noBackupFilesDir, GLANCE_FILE).delete()
        context.deleteSharedPreferences(GLANCE_KEYS)
        try {
            KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.deleteEntry(MasterKey.DEFAULT_MASTER_KEY_ALIAS)
        } catch (e: Exception) {
            // A key with nothing left to open.
        }
        context.deleteSharedPreferences(FILE)
    }

    companion object {
        const val FILE = "haelan_secure"

        /** The glance as the old library kept it, and that file's key. Fetched again, not moved. */
        const val GLANCE_FILE = "glance.bin"
        const val GLANCE_KEYS = "__androidx_security_crypto_encrypted_file_pref__"
    }
}
