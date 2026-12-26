package com.haelan.android.pages

import android.content.Context
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.haelan.android.SignOut
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/** The app's own store and loader, on a real Keystore: what a sign-out leaves of them. */
@RunWith(AndroidJUnit4::class)
class ForgetPagesTest {

    private val context: Context = InstrumentationRegistry.getInstrumentation().targetContext
    private val folder = File(context.noBackupFilesDir, "pages")
    private val owner = Owner("http://127.0.0.1:9", "p1")
    private val key = PageKey("night/2026-09-06")
    private val page = PageStore.Kept("""{"asleep":42137}""", "\"v1\"", 100L)

    @Before
    @After
    fun clean() = PageStore.of(context).clear()

    @Test
    fun aSignOutDeletesEveryStoredPageAndClosesEveryLoader() {
        val store = PageStore.of(context)
        assertTrue(store.save(owner, key, page))
        assertEquals(page, store.load(owner, key))
        assertFalse(folder.listFiles()!!.single().readText(Charsets.ISO_8859_1).contains("42137"))
        val loader = PageLoader.of(context, owner, "session")

        SignOut.forgetPages(context)

        assertEquals(0, folder.listFiles()!!.size)
        assertNull(store.load(owner, key))
        assertFalse("the loader still reads", loader.open(key) { it }.value.loading)
    }
}
