package com.haelan.android.app

import androidx.compose.material3.Text
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.haelan.android.InstanceClient
import com.haelan.android.KeystoreWrap
import com.haelan.android.glance.GlanceClient
import com.haelan.android.glance.ui.DrawnScreen
import com.haelan.android.pages.Owner
import com.haelan.android.pages.PageClient
import com.haelan.android.pages.PageKey
import com.haelan.android.pages.PageLoader
import com.haelan.android.pages.PageStore
import org.junit.After
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.time.ZoneId
import java.util.Locale

/** What a native page shows with a server that has it, one from before it, and one that let the session go. */
@RunWith(AndroidJUnit4::class)
class OldServerTest : DrawnScreen() {

    private val folder = File(instrumentation.targetContext.cacheDir, "old-server-pages")
    private var loader: PageLoader? = null

    @Volatile
    private var signedOut = false

    @After
    fun clean() {
        loader?.close()
        folder.deleteRecursively()
    }

    private fun page(answer: InstanceClient.Outcome<InstanceClient.Reply>) {
        val owner = Owner("http://127.0.0.1:9", "p1")
        val client = PageClient(owner, "cookie-1", GlanceClient.Transport { _, _, _, _ -> answer })
        val reads = PageLoader(client, PageStore(folder, KeystoreWrap, System::currentTimeMillis), owner, System::currentTimeMillis)
        loader = reads
        val context = PageContext(
            loader = reads, nav = {}, back = {}, today = "2026-09-06", zone = ZoneId.of("Europe/Amsterdam"), locale = Locale.ENGLISH,
            logAllowed = false, log = {}, website = { Text("The website's page") }, signedOut = { signedOut = true },
        )
        show("en") {
            context.Figures(PageKey("weight?range=30days"), { it }) { state -> Text("The app's page ${state.value}") }
        }
    }

    private fun refused(status: Int) =
        InstanceClient.Outcome.Failed(InstanceClient.InstanceHttpException(status, """{"error":{"code":"not_found"}}"""))

    @Test
    fun anOldServerOpensTheWebsitePage() {
        page(refused(404))
        await("the website's page") { find("The website's page") }
        assertNull(nodes().firstOrNull { it.text?.startsWith("The app's page") == true })
    }

    @Test
    fun aServerThatHasThePageShowsTheAppsOwn() {
        page(InstanceClient.Outcome.Ok(InstanceClient.Reply(200, """{"kg":84}""", emptyMap())))
        await("the app's page") { find("""The app's page {"kg":84}""") }
        assertNull(find("The website's page"))
    }

    @Test
    fun aSessionTheServerLetGoIsPassedOn() {
        page(refused(401))
        await("the way to sign-in") { signedOut.takeIf { it } }
    }
}
