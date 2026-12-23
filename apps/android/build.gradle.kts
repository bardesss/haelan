// Top-level build file. Versions live here so the app module has none to drift.
plugins {
    id("com.android.application") version "9.5.3" apply false
    // From AGP 9 Kotlin is built into the Android plugin, at 2.2.10 unless something here asks for
    // more. The Compose compiler ships with Kotlin and Gradle aligns Kotlin to it, so this one line
    // is the Kotlin version the app module compiles with.
    id("org.jetbrains.kotlin.plugin.compose") version "2.5.0" apply false
}
