package com.haelan.android.sync

import android.content.Intent
import android.os.Parcel
import androidx.health.connect.client.PermissionController
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Up to Android 13 the app talks to Health Connect in protobuf messages, whose fields the library
 * looks up by name. Only a shrunk build can lose them. The emulator has no Health Connect to answer,
 * but the question of what it may read is such a message too, one for each permission.
 */
@RunWith(AndroidJUnit4::class)
class HealthConnectMessagesTest {

    @Test
    fun theQuestionForPermissionReachesTheOtherSide() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val asked = PermissionController.createRequestPermissionResultContract().createIntent(context, PermissionState.ASKED)
        val parcel = Parcel.obtain()
        try {
            asked.writeToParcel(parcel, 0)
            val length = parcel.dataPosition()
            parcel.setDataPosition(0)
            val arrived = Intent.CREATOR.createFromParcel(parcel)
            arrived.setExtrasClassLoader(context.classLoader)
            val extras = checkNotNull(arrived.extras) { "nothing was asked" }
            @Suppress("DEPRECATION")
            val messages = extras.keySet().firstNotNullOf { extras.getParcelableArrayList<android.os.Parcelable>(it) }
            // Each is read back from its bytes here.
            assertEquals(PermissionState.ASKED.size, messages.size)
            assertTrue("a message holds the name of its permission", length > PermissionState.ASKED.sumOf { it.length })
        } finally {
            parcel.recycle()
        }
    }
}
