package com.haelan.android.ui

import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.ui.graphics.Color
import com.haelan.android.R
import org.junit.Assert.assertEquals
import org.junit.Test

/** The lookup hands back each resource's id as the colour, so a role reads as the token it came from. */
class HaelanThemeTest {

    private val light = haelanScheme(lightColorScheme()) { Color(it) }

    @Test
    fun `the page, the cards and the accent are the tokens the website uses`() {
        assertEquals(Color(R.color.surface_page), light.background)
        assertEquals(Color(R.color.surface_card), light.surface)
        assertEquals(Color(R.color.accent), light.primary)
        assertEquals(Color(R.color.text_primary), light.onSurface)
        assertEquals(Color(R.color.negative), light.error)
    }

    /**
     * A role left to Material differs between its light and dark palettes, and so differs here too.
     * Not one that is the same in both, such as the shade behind a sheet, which stays Material's.
     */
    @Test
    fun `no role is left to Material's own palette`() {
        val roles = Regex("(\\w+)=(Color\\([^)]*\\))")
        val fromLight = roles.findAll(light.toString()).associate { it.groupValues[1] to it.groupValues[2] }
        val fromDark = roles.findAll(haelanScheme(darkColorScheme()) { Color(it) }.toString()).associate { it.groupValues[1] to it.groupValues[2] }
        assertEquals("the scheme no longer prints its roles", true, fromLight.size > 25)
        assertEquals(emptyList<String>(), fromLight.keys.filter { fromLight[it] != fromDark[it] })
    }
}
