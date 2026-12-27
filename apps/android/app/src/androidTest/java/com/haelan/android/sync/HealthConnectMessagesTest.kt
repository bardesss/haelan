package com.haelan.android.sync

import android.os.Parcel
import android.os.Parcelable
import androidx.health.connect.client.PermissionController
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Up to Android 13 the app talks to Health Connect in protobuf messages, whose fields the library
 * looks up by name. Only a shrunk build can lose them. The emulator has no Health Connect, so nothing
 * is read from it here, but the question of what the app may read is such a message for each permission.
 */
@RunWith(AndroidJUnit4::class)
class HealthConnectMessagesTest {

    private fun <T> parcel(use: (Parcel) -> T): T {
        val parcel = Parcel.obtain()
        return try {
            use(parcel)
        } finally {
            parcel.recycle()
        }
    }

    @Test
    fun theQuestionForPermissionKeepsItsNamesThroughItsBytes() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val asked = PermissionController.createRequestPermissionResultContract().createIntent(context, PermissionState.ASKED)
        val messages: List<Parcelable> = parcel { sent ->
            sent.writeBundle(checkNotNull(asked.extras) { "nothing was asked" })
            sent.setDataPosition(0)
            val arrived = checkNotNull(sent.readBundle(context.classLoader))
            @Suppress("DEPRECATION")
            arrived.keySet().firstNotNullOf { arrived.getParcelableArrayList<Parcelable>(it) }
        }
        // Health Connect finds the class by the name in the parcel.
        assertEquals(setOf("androidx.health.platform.client.permission.Permission"), messages.map { it.javaClass.name }.toSet())
        // Written once more, from what was read back.
        val held = messages.map { message ->
            val bytes = parcel { again ->
                message.writeToParcel(again, 0)
                again.marshall()
            }
            PermissionState.ASKED.filter { it in String(bytes, Charsets.ISO_8859_1) }.maxByOrNull { it.length }
        }
        assertEquals(PermissionState.ASKED.sorted(), held.map { it.orEmpty() }.sorted())
    }
}
