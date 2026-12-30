// Top-level build file. Versions live here so the app module has none to drift.
// Libraries the Android Gradle plugin brings in at versions GitHub has security alerts for. This is
// the classpath the build runs on, not what the app ships: the app's own Guava is raised in
// app/build.gradle.kts. A constraint only raises a version, and each can go once the plugin asks
// for that version or later itself.
buildscript {
    dependencies {
        constraints {
            // Can go with AGP 9.6, which asks for these same versions. The two Bouncy Castle modules
            // move together, and bring bcutil along at their own version.
            classpath("org.bouncycastle:bcprov-jdk18on:1.87")
            classpath("org.bouncycastle:bcpkix-jdk18on:1.87")
            classpath("com.google.guava:guava:33.8.0-android")
            // Through bundletool.
            classpath("org.bitbucket.b_c:jose4j:0.9.7")
            // Through jetifier.
            classpath("org.jdom:jdom2:2.0.6.1")
            // Through commons-compress.
            classpath("org.apache.commons:commons-lang3:3.22.0")
        }
    }
}

plugins {
    id("com.android.application") version "9.5.3" apply false
    // From AGP 9 Kotlin is built into the Android plugin, at 2.2.10 unless something here asks for
    // more. The Compose compiler ships with Kotlin and Gradle aligns Kotlin to it, so this one line
    // is the Kotlin version the app module compiles with.
    id("org.jetbrains.kotlin.plugin.compose") version "2.5.0" apply false
}
