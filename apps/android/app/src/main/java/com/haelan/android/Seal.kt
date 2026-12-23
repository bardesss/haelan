package com.haelan.android

/** Protects a data key with a key that stays put: the Keystore's on a phone, a software one in a test. */
interface KeyWrap {
    fun wrap(key: ByteArray): ByteArray

    /** The key back. [KeyLost] when it can never be had again; anything else thrown may pass. */
    fun unwrap(wrapped: ByteArray): ByteArray
}

class KeyLost(message: String, cause: Throwable? = null) : Exception(message, cause)

class Seal private constructor() {
    class Opened(val seal: Seal, val plain: ByteArray)

    fun seal(plain: ByteArray): ByteArray = TODO()

    companion object {
        fun create(purpose: String, wrap: KeyWrap): Seal = TODO()
        fun open(purpose: String, wrap: KeyWrap, sealed: ByteArray): Opened = TODO()
    }
}
