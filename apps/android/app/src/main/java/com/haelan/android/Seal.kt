package com.haelan.android

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import java.nio.ByteBuffer
import java.security.GeneralSecurityException
import java.security.KeyStore
import java.security.SecureRandom
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

private const val AES_GCM = "AES/GCM/NoPadding"
private const val IV_BYTES = 12
private const val TAG_BITS = 128
private const val KEY_BYTES = 32

/** The least an AES-GCM output takes: its IV and its tag, around nothing. */
private const val LEAST_BYTES = IV_BYTES + TAG_BITS / 8

/** Protects a data key with a key that stays put: the Keystore's on a phone, a software one in a test. */
interface KeyWrap {
    fun wrap(key: ByteArray): ByteArray

    /** The key back. [KeyLost] when it can never be had again; anything else thrown may pass. */
    fun unwrap(wrapped: ByteArray): ByteArray
}

/**
 * What was sealed is gone for good: its key does not exist any more, or the bytes are not what was
 * written. Kept apart from every other failure, because this is the only one that may delete anything:
 * a Keystore that is busy for a moment answers again at the next start.
 */
class KeyLost(message: String, cause: Throwable? = null) : Exception(message, cause)

/**
 * Encrypts records with AES-256-GCM under a random data key, which travels in front of each record,
 * wrapped by [KeyWrap]. The wrapping key is asked once per seal, so writes after that cost no trip
 * to the Keystore.
 *
 * A record is one version byte, the length of the wrapped key in two, the wrapped key, the IV and
 * the ciphertext with its tag. The purpose is authenticated with it, so a record of one store cannot
 * be put in the place of another's.
 */
class Seal private constructor(
    private val purpose: String,
    private val key: SecretKey,
    private val wrapped: ByteArray,
) {
    class Opened(val seal: Seal, val plain: ByteArray)

    fun seal(plain: ByteArray): ByteArray {
        val iv = ByteArray(IV_BYTES).also(random::nextBytes)
        val cipher = Cipher.getInstance(AES_GCM)
        cipher.init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(TAG_BITS, iv))
        cipher.updateAAD(purpose.toByteArray())
        val content = cipher.doFinal(plain)
        return ByteBuffer.allocate(HEADER_BYTES + wrapped.size + iv.size + content.size)
            .put(VERSION).putShort(wrapped.size.toShort()).put(wrapped).put(iv).put(content).array()
    }

    companion object {
        private const val VERSION: Byte = 1
        private const val HEADER_BYTES = 3
        private val random = SecureRandom()

        /** A seal under a data key of its own. Throws what the [wrap] throws. */
        fun create(purpose: String, wrap: KeyWrap): Seal {
            val key = ByteArray(KEY_BYTES).also(random::nextBytes)
            return Seal(purpose, SecretKeySpec(key, "AES"), wrap.wrap(key))
        }

        /** What [sealed] holds, and the seal to write the next record with. */
        fun open(purpose: String, wrap: KeyWrap, sealed: ByteArray): Opened {
            val record = ByteBuffer.wrap(sealed)
            if (record.remaining() < HEADER_BYTES || record.get() != VERSION) throw KeyLost("not a sealed record")
            val wrapped = ByteArray(record.getShort().toInt() and 0xffff)
            if (record.remaining() < wrapped.size + LEAST_BYTES) throw KeyLost("a sealed record cut short")
            record.get(wrapped)
            val iv = ByteArray(IV_BYTES).also { record.get(it) }
            val content = ByteArray(record.remaining()).also { record.get(it) }

            val key = SecretKeySpec(wrap.unwrap(wrapped), "AES")
            val cipher = Cipher.getInstance(AES_GCM)
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, iv))
            cipher.updateAAD(purpose.toByteArray())
            val plain = try {
                cipher.doFinal(content)
            } catch (e: GeneralSecurityException) {
                // In software, with the right key in hand: nothing here gets better by waiting.
                throw KeyLost("the record is damaged", e)
            }
            return Opened(Seal(purpose, key, wrapped), plain)
        }
    }
}

/**
 * The app's own key in Android Keystore. It never leaves the device, a backup included, and asks for
 * no unlock: the background sync has to read the session while the phone is in a pocket.
 *
 * Synchronized because the session and the glance can both ask first: two keys generated under one
 * name leave whatever the first one wrapped unreadable.
 */
object KeystoreWrap : KeyWrap {
    internal const val ALIAS = "haelan_storage"
    private const val PROVIDER = "AndroidKeyStore"

    private fun keyStore() = KeyStore.getInstance(PROVIDER).apply { load(null) }

    private fun generate(): SecretKey {
        val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(KEY_BYTES * 8)
            .build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER).apply { init(spec) }.generateKey()
    }

    private fun encrypting(key: SecretKey) = Cipher.getInstance(AES_GCM).apply { init(Cipher.ENCRYPT_MODE, key) }

    @Synchronized
    override fun wrap(key: ByteArray): ByteArray {
        val cipher = try {
            encrypting(keyStore().getKey(ALIAS, null) as SecretKey? ?: generate())
        } catch (e: KeyPermanentlyInvalidatedException) {
            // Whatever it wrapped is lost already; a new key under the same name replaces it.
            encrypting(generate())
        }
        return cipher.iv + cipher.doFinal(key)
    }

    @Synchronized
    override fun unwrap(wrapped: ByteArray): ByteArray {
        if (wrapped.size < LEAST_BYTES) throw KeyLost("a wrapped key cut short")
        try {
            // getKey answers null only when there is no such key; a Keystore in trouble throws.
            val key = keyStore().getKey(ALIAS, null) as SecretKey? ?: throw KeyLost("the Keystore key is gone")
            val cipher = Cipher.getInstance(AES_GCM)
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, wrapped, 0, IV_BYTES))
            return cipher.doFinal(wrapped, IV_BYTES, wrapped.size - IV_BYTES)
        } catch (e: KeyPermanentlyInvalidatedException) {
            throw KeyLost("the Keystore key is no longer valid", e)
        } catch (e: AEADBadTagException) {
            throw KeyLost("another Keystore key wrapped this", e)
        }
    }
}
