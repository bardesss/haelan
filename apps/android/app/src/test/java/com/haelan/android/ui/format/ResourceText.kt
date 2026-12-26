package com.haelan.android.ui.format

import com.haelan.android.glance.format.Strings
import org.w3c.dom.Element
import java.io.File
import java.util.Locale
import javax.xml.parsers.DocumentBuilderFactory

/** The words as the app ships them, read from the resource files of one language. */
internal class ResourceText(folder: String) : Strings {
    private val texts: Map<String, String> = File(res, folder).listFiles { file -> file.name.startsWith("strings") }.orEmpty().toList().flatMap { file ->
        val nodes = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(file).getElementsByTagName("string")
        (0 until nodes.length).map { nodes.item(it) as Element }.map { it.getAttribute("name") to it.textContent.replace("\\'", "'") }
    }.toMap()

    override fun has(key: String) = key in texts
    override fun get(key: String, args: Map<String, String>) = Strings.fill(texts.getValue(key), args)

    private companion object {
        /** Found as NoRawColorTest finds it; not finding it is a failure. */
        val res: File = generateSequence(File("").absoluteFile) { it.parentFile }
            .map { File(it, "src/main/res") }
            .firstOrNull { it.isDirectory }
            ?: error("src/main/res was not found above ${File("").absolutePath}")
    }
}

internal val ENGLISH = ResourceText("values")
internal val DUTCH = ResourceText("values-nl")
internal val DUTCH_LOCALE: Locale = Locale.forLanguageTag("nl-NL")
