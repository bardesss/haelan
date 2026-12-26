package com.haelan.android

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.text.StaticLayout
import android.text.TextPaint
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.rules.TestWatcher
import org.junit.runner.Description
import java.io.File

/** CI's log keeps a failed test's name and message to itself and uploads only pictures, so they are one. */
class FailurePicture : TestWatcher() {
    override fun failed(e: Throwable, description: Description) {
        val trace = e.stackTraceToString().lines().take(80).joinToString("\n") { it.take(400) }
        savePicture(written("${description.methodName}\n$trace"), "failed-${description.testClass.simpleName}-${description.methodName}")
    }

    /** [text] in black on white. */
    private fun written(text: String): Bitmap {
        val paint = TextPaint().apply { textSize = 22f }
        val layout = StaticLayout.Builder.obtain(text, 0, text.length, paint, 1500).build()
        return Bitmap.createBitmap(1500, layout.height, Bitmap.Config.ARGB_8888).also {
            it.eraseColor(Color.WHITE)
            layout.draw(Canvas(it))
        }
    }
}

/** [image] in the folder Gradle copies off the emulator; run any other way it saves nothing. */
internal fun savePicture(image: Bitmap, name: String) {
    val folder = InstrumentationRegistry.getArguments().getString("additionalTestOutputDir") ?: return
    File(folder).mkdirs()
    File(folder, "$name.png").outputStream().use { image.compress(Bitmap.CompressFormat.PNG, 100, it) }
}
