package com.haelan.android

import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory

/** A backup carries no key, so no file sealed by one, nor the plaintext beside them, may travel. */
class BackupRulesTest {

    private val files = setOf(SessionStore.FILE_SEALED, SessionStore.FILE_PLAIN, LegacyStore.FILE).map { "$it.xml" }.toSet()

    private fun excluded(rules: String, block: String): Set<String> {
        val xml = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(File("src/main/res/xml/$rules.xml"))
        val excludes = (xml.getElementsByTagName(block).item(0) as org.w3c.dom.Element).getElementsByTagName("exclude")
        return (0 until excludes.length).map { excludes.item(it) as org.w3c.dom.Element }
            .filter { it.getAttribute("domain") == "sharedpref" }.map { it.getAttribute("path") }.toSet()
    }

    @Test
    fun `every preferences file stays out of every kind of backup`() {
        assertEquals(files, excluded("backup_rules", "full-backup-content"))
        assertEquals(files, excluded("data_extraction_rules", "cloud-backup"))
        assertEquals(files, excluded("data_extraction_rules", "device-transfer"))
    }
}
