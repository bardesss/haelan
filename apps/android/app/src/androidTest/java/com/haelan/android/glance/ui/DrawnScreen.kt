package com.haelan.android.glance.ui

import android.app.Instrumentation
import android.app.LocaleManager
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Rect
import android.os.LocaleList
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
import com.haelan.android.FailurePicture
import com.haelan.android.RationaleActivity
import com.haelan.android.savePicture
import org.junit.After
import org.junit.Rule
import java.util.Locale

/**
 * A piece of the app on a real Android, read back the way TalkBack reads a screen: through the
 * accessibility tree. What the emulator tests share; each of them draws its own content.
 */
abstract class DrawnScreen {

    protected val instrumentation: Instrumentation = InstrumentationRegistry.getInstrumentation()
    protected var activity: ComponentActivity? = null
        private set

    @get:Rule
    val failures = FailurePicture()

    @After
    fun close() {
        activity?.let { instrumentation.runOnMainSync(it::finish) }
        dark(false)
        if (changed) phoneSettings(null, 1f)
    }

    /** The phone's own dark theme, on or off. */
    protected fun dark(on: Boolean) {
        shell("cmd uimode night ${if (on) "yes" else "no"}")
    }

    /** What [command] prints, once it is done. */
    protected fun shell(command: String): String {
        val output = instrumentation.uiAutomation.executeShellCommand(command)
        return ParcelFileDescriptor.AutoCloseInputStream(output).use { it.readBytes() }.decodeToString().trim()
    }

    private var changed = false

    /**
     * The phone's own letter size and the app's own language, as its settings change them. A sheet
     * is a window of its own and reads these, not what [show] hands its content. Set with nothing of
     * the app on screen, and followed by a [show] in the same language and size.
     */
    protected fun phoneSettings(language: String?, fontScale: Float) {
        changed = true
        val app = instrumentation.targetContext.applicationContext
        app.getSystemService(LocaleManager::class.java).applicationLocales = LocaleList.forLanguageTags(language.orEmpty())
        shell("settings put system font_scale $fontScale")
        val until = System.currentTimeMillis() + 10_000
        fun settled() = app.resources.configuration.let {
            it.fontScale == fontScale && (language == null || it.locales[0].language == language)
        }
        while (!settled()) {
            check(System.currentTimeMillis() < until) { "the phone stays at ${app.resources.configuration}" }
            Thread.sleep(50)
        }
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

    protected fun nodes(): List<AccessibilityNodeInfo> =
        instrumentation.uiAutomation.rootInActiveWindow?.within().orEmpty()

    /**
     * This node and all under it. Android hands out nodes it remembers, at times from before the
     * last change to the screen, so each is asked of the app anew; one that is gone is left out.
     */
    protected fun AccessibilityNodeInfo.within(): List<AccessibilityNodeInfo> =
        if (!refresh()) emptyList() else listOf(this) + (0 until childCount).mapNotNull(::getChild).flatMap { it.within() }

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

    /** The whole screen as it is drawn, saved as [savePicture] does. */
    protected fun picture(name: String) {
        instrumentation.uiAutomation.waitForIdle(500, 10_000)
        fun shot() = checkNotNull(instrumentation.uiAutomation.takeScreenshot()) { "no picture of $name" }
        // A sheet can still be sliding into place: wait for two pictures that are the same.
        var last = shot()
        repeat(10) {
            Thread.sleep(150)
            val next = shot()
            if (next.sameAs(last)) return savePicture(next, name)
            last = next
        }
        savePicture(last, name)
    }
}
