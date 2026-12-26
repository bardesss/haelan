package com.haelan.android.glance.ui

import android.app.Instrumentation
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Rect
import android.os.ParcelFileDescriptor
import android.view.accessibility.AccessibilityNodeInfo
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.test.platform.app.InstrumentationRegistry
import com.haelan.android.RationaleActivity
import org.junit.After
import java.io.File
import java.util.Locale

/**
 * A piece of the app on a real Android, read back the way TalkBack reads a screen: through the
 * accessibility tree. What the emulator tests share; each of them draws its own content.
 */
abstract class DrawnScreen {

    protected val instrumentation: Instrumentation = InstrumentationRegistry.getInstrumentation()
    protected var activity: ComponentActivity? = null
        private set

    @After
    fun close() {
        activity?.let { instrumentation.runOnMainSync(it::finish) }
        dark(false)
    }

    /** The phone's own dark theme, on or off. */
    protected fun dark(on: Boolean) {
        val output = instrumentation.uiAutomation.executeShellCommand("cmd uimode night ${if (on) "yes" else "no"}")
        // Read to its end, which is when the command is done.
        ParcelFileDescriptor.AutoCloseInputStream(output).use { it.readBytes() }
    }

    /** [content] on screen in [language], at [fontScale]. The rationale screen is only a window to draw in. */
    protected fun show(language: String, fontScale: Float = 1f, content: @Composable () -> Unit) {
        val intent = Intent(instrumentation.targetContext, RationaleActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val window = instrumentation.startActivitySync(intent) as ComponentActivity
        activity = window
        val configuration = Configuration(window.resources.configuration).apply {
            setLocale(Locale.forLanguageTag(language))
            this.fontScale = fontScale
        }
        val context = window.createConfigurationContext(configuration)
        instrumentation.runOnMainSync {
            window.enableEdgeToEdge()
            window.setContent {
                CompositionLocalProvider(
                    LocalContext provides context,
                    LocalConfiguration provides configuration,
                    LocalDensity provides Density(LocalDensity.current.density, fontScale),
                ) { GlanceTheme(content) }
            }
        }
    }

    protected fun nodes(): List<AccessibilityNodeInfo> {
        fun under(node: AccessibilityNodeInfo): List<AccessibilityNodeInfo> =
            listOf(node) + (0 until node.childCount).mapNotNull(node::getChild).flatMap(::under)
        return instrumentation.uiAutomation.rootInActiveWindow?.let(::under).orEmpty()
    }

    protected fun AccessibilityNodeInfo.within(): List<AccessibilityNodeInfo> =
        listOf(this) + (0 until childCount).mapNotNull(::getChild).flatMap { it.within() }

    protected fun AccessibilityNodeInfo.texts(): List<String> = within().mapNotNull { it.text?.toString() }

    protected fun AccessibilityNodeInfo.bounds() = Rect().also(::getBoundsInScreen)

    protected fun find(text: String) = nodes().firstOrNull { it.text?.toString() == text }

    /** What [read] finds once the screen has caught up, or a failure that prints what it shows instead. */
    protected fun <T : Any> await(what: String, read: () -> T?): T {
        val until = System.currentTimeMillis() + 20_000
        while (System.currentTimeMillis() < until) {
            read()?.let { return it }
            Thread.sleep(200)
        }
        throw AssertionError("$what is not on screen, which shows ${nodes().mapNotNull { it.text ?: it.contentDescription }}")
    }

    protected fun dp(pixels: Int) = pixels / instrumentation.targetContext.resources.displayMetrics.density

    /** The whole screen as it is drawn, in the folder Gradle copies off the emulator; run any other way it saves nothing. */
    protected fun picture(name: String) {
        val folder = InstrumentationRegistry.getArguments().getString("additionalTestOutputDir") ?: return
        instrumentation.uiAutomation.waitForIdle(500, 10_000)
        val screen = checkNotNull(instrumentation.uiAutomation.takeScreenshot()) { "no picture of $name" }
        File(folder).mkdirs()
        File(folder, "$name.png").outputStream().use { screen.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }
}
