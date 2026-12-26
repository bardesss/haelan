import java.util.Base64

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

// The palette is a target of @haelan/tokens and reaches this module as generated resources: no
// colour in res/ is written by hand, and the two files are an output like any other, which is why
// they belong under build/ rather than in the source tree.
val tokensRes = layout.buildDirectory.dir("haelan-tokens/res")
val tokensColorFiles = listOf("values/colors.xml", "values-night/colors.xml")

// An Android build does not run a Node toolchain, so this fails instead of generating, and it fails
// with the command that fixes it rather than with aapt's opinion about a missing resource.
val checkTokensGenerated = tasks.register("checkTokensGenerated") {
    val res = tokensRes
    val required = tokensColorFiles
    doLast {
        val missing = required.filterNot { res.get().file(it).asFile.isFile }
        if (missing.isNotEmpty()) {
            throw GradleException(
                "the token palette has not been generated (${missing.joinToString(", ")} missing). " +
                    "From the repository root, run: pnpm --filter @haelan/tokens build:android",
            )
        }
    }
}

// The file name carries the same base as the applicationId: haelan-android-debug.apk
// instead of the module default app-debug.apk.
base {
    archivesName.set("haelan-android")
}

// Release signing: the key never enters the repository. The owner mints it once and
// hands it to CI through four variables; a release build
// without them fails below with the fix, instead of shipping an unsigned APK that looks fine.
// A local .env file fills the same four values on the owner's machine; real environment
// variables always win, so CI needs no file. The file is git-ignored and must stay that way:
// it holds the key in plain text by design, for one machine only. No dotenv dependency for
// four lines: KEY=VALUE, blanks and # comments skipped, single or double quotes stripped.
val localEnv: Map<String, String> = rootDir.resolve(".env")
    .takeIf { it.isFile }
    ?.readLines()
    .orEmpty()
    .map { it.trim() }
    .filter { it.isNotEmpty() && !it.startsWith("#") && it.contains("=") }
    .associate { line ->
        line.substringBefore("=").trim() to
            line.substringAfter("=").trim().removeSurrounding("\"").removeSurrounding("'")
    }

fun signingVar(name: String): String? =
    System.getenv(name)?.takeIf { it.isNotEmpty() } ?: localEnv[name]?.takeIf { it.isNotEmpty() }

val releaseSigningVars = listOf(
    "HAELAN_KEYSTORE_BASE64" to signingVar("HAELAN_KEYSTORE_BASE64"),
    "HAELAN_KEYSTORE_PASSWORD" to signingVar("HAELAN_KEYSTORE_PASSWORD"),
    "HAELAN_KEY_ALIAS" to signingVar("HAELAN_KEY_ALIAS"),
    "HAELAN_KEY_PASSWORD" to signingVar("HAELAN_KEY_PASSWORD"),
)
val releaseKeystoreBase64 = releaseSigningVars[0].second

fun releaseSigningError(): Nothing = throw GradleException(
    "release signing is not configured: set HAELAN_KEYSTORE_BASE64, HAELAN_KEYSTORE_PASSWORD, " +
        "HAELAN_KEY_ALIAS and HAELAN_KEY_PASSWORD as environment variables, or list them in " +
        "apps/android/.env (see .env.example). The owner mints them once and hands them to CI through four variables. " +
        "Debug builds need none of this.",
)

// A value that is set but will not parse is never the same situation as no value at all, so this
// throws instead of joining releaseSigningError() as a silent fallback would. versionCode is the
// only thing Android consults when deciding whether an APK is an update: a release built with a
// swallowed parse failure would be a correctly signed APK that every phone already past that
// number refuses to install, and CI would report the build green.
fun invalidVersionCodeError(raw: String): Nothing = throw GradleException(
    "HAELAN_APP_VERSION_CODE is set to \"$raw\", which is not a whole number. Expected something " +
        "like 2000, the versionCode scripts/android-release-version.ts derives from the release " +
        "tag (major * 1000000 + minor * 1000 + patch). Unset the variable to build with the " +
        "placeholder versionCode 1, or fix the value.",
)

android {
    namespace = "com.haelan.android"
    // The Compose release in the BOM below asks for 37.1 or later. Only what the app is compiled
    // against: targetSdk and minSdk decide how and where it runs.
    compileSdk {
        version = release(37) { minorApiLevel = 2 }
    }

    defaultConfig {
        applicationId = "com.haelan.android"
        minSdk = 26
        targetSdk = 35
        // Set by the release workflow from the tag, through the same helper the keystore values
        // use: environment first, then apps/android/.env. A local or debug build sets neither and
        // keeps the placeholders below, so nothing about building this module by hand changes.
        //
        // scripts/android-release-version.ts derives both values from the tag and is tested,
        // which a Gradle build script cannot be: it is not on the src/test classpath. versionName
        // is read with no further opinion, because any non-empty string is a legitimate one.
        //
        // versionCode gets the opinion versionName does not, because absence and malformation are
        // different failures and must not collapse to the same value. Absence is every debug and
        // local build and is normal, so it falls back to 1. Malformation, a value that is set but
        // will not parse, is always a bug: a typo in a secret, a broken workflow expression, or a
        // bad hand-run override. versionCode is the only thing Android consults when deciding
        // whether an APK is an update, so a silent fallback to 1 here would ship a correctly
        // signed APK that every phone already past that number refuses to install, with CI
        // reporting the build green. invalidVersionCodeError() throws with the fix instead, the
        // same shape releaseSigningError() uses a few lines above for the same reason.
        val versionCodeRaw = signingVar("HAELAN_APP_VERSION_CODE")
        versionCode = versionCodeRaw?.let { it.toIntOrNull() ?: invalidVersionCodeError(it) } ?: 1
        versionName = signingVar("HAELAN_APP_VERSION") ?: "0.1.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    signingConfigs {
        create("release") {
            if (releaseSigningVars.all { !it.second.isNullOrEmpty() }) {
                val keystoreFile = layout.buildDirectory.file("keystore/release.jks").get().asFile
                keystoreFile.parentFile.mkdirs()
                keystoreFile.writeBytes(Base64.getDecoder().decode(releaseKeystoreBase64))
                storeFile = keystoreFile
                storePassword = releaseSigningVars[1].second
                keyAlias = releaseSigningVars[2].second
                keyPassword = releaseSigningVars[3].second
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("release")
        }
        debug {
            // A review build lives beside the real app instead of on top of it: its own Health
            // Connect permission set, and since the upload names the running package, a
            // reviewer's push cannot land in the source a paired installation writes to.
            applicationIdSuffix = ".debug"
        }
    }

    // A resource directory, so the build compiles the generated palette exactly as it compiles
    // res/, without the palette being source. A plain path, because AGP 9 refuses a provider
    // here; checkTokensGenerated is what guards that it has been filled.
    sourceSets.getByName("main").res.directories.add(tokensRes.get().asFile.path)

    // Kotlin's jvmTarget follows targetCompatibility, so 17 is said once.
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    // The glance is Compose; the sign-in and sync screens stay the views they are.
    buildFeatures {
        compose = true
    }

    // The emulator CI runs src/androidTest on: ./gradlew emulatorDebugAndroidTest. Gradle fetches
    // and starts it itself, so there is no emulator to set up by hand. "aosp" and not "aosp-atd",
    // Google's lighter image for tests: that one draws nothing to the screen, so it has no pictures.
    testOptions {
        managedDevices {
            localDevices {
                create("emulator") {
                    device = "Pixel 2"
                    apiLevel = 33
                    systemImageSource = "aosp"
                }
                (2..12).forEach { n ->
                    create("emulator$n") {
                        device = "Pixel 2"
                        apiLevel = 33
                        systemImageSource = "aosp"
                    }
                }
            }
        }
    }
}

dependencies {
    implementation("androidx.activity:activity:1.9.3")
    implementation("androidx.health.connect:connect-client:1.1.0")
    // Deprecated, and only LegacyStore uses it, to read what app versions up to 0.12 stored.
    implementation("androidx.security:security-crypto:1.1.0")
    implementation("com.google.android.material:material:1.14.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")
    // Not used here by name: other libraries bring it in, at a version GitHub has a security alert
    // for (GHSA-xxph-c9ww-hj94). A constraint only raises that version, and it can go once they ask
    // for this one or later themselves.
    constraints {
        implementation("com.google.guava:guava:33.7.2-android")
    }
    // Periodic background sync: the only scheduler in this app. Version lives here,
    // next to the other five, so there is no catalog to drift (root build file, line 1).
    implementation("androidx.work:work-runtime-ktx:2.12.0")

    // Compose, for the glance. The BOM pins every Compose artifact to one release, which is why
    // the lines under it carry no version. activity-compose matches activity above, and the
    // lifecycle artifact is not in the BOM, so it names the lifecycle release Compose resolves to.
    // A BOM can ask for a newer Kotlin standard library than the compiler reads, so it moves
    // together with the Kotlin version in the root build file (Dependabot's kotlin group).
    implementation(platform("androidx.compose:compose-bom:2026.12.00"))
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.9.4")
    // The glance's ViewModel (viewModelScope, viewModelFactory), so a rotation keeps the day on
    // screen; the same lifecycle release as the line above.
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.9.4")
    // The previews live in src/debug alone (GlancePreviews), so their annotation stays out of release.
    debugImplementation("androidx.compose.ui:ui-tooling-preview")
    debugImplementation("androidx.compose.ui:ui-tooling")

    testImplementation("junit:junit:4.13.2")
    // The platform's org.json is a stub under a JVM unit test (TypeChunkLimitTest's own comment:
    // "Method put in org.json.JSONObject not mocked"), which is why no test before this one could
    // call a mapper and read its JSONObject back. This is the real implementation, on the test
    // classpath only, so a test can call toExercisePoints itself and assert the shape it returns
    // instead of a literal string standing in for it - which is the whole point of Step 4.
    testImplementation("org.json:json:20261213")

    // For src/androidTest alone, the tests that need a real Keystore: how to run them, and JUnit.
    androidTestImplementation("androidx.test:runner:1.7.0")
    androidTestImplementation("androidx.test.ext:junit:1.3.0")
}

// Lint runs on a classpath of its own, which the constraints in the root build script do not reach,
// with the same old libraries on it. Keep the versions equal to the ones there; these can all go
// with AGP 9.6, except commons-lang3. By name and lazily, because the Android plugin creates it.
configurations.matching { it.name == "androidLintTool" }.configureEach {
    listOf(
        "org.bouncycastle:bcprov-jdk18on:1.86",
        "org.bouncycastle:bcpkix-jdk18on:1.86",
        "com.google.guava:guava:33.7.2-jre",
        "org.apache.commons:commons-lang3:3.18.0",
    ).forEach { dependencyConstraints.add(project.dependencies.constraints.create(it)) }
}

// afterEvaluate because preBuild is AGP's own task and may be registered after this script runs:
// the hook has to land whether it exists yet or not.
afterEvaluate {
    tasks.named("preBuild") { dependsOn(checkTokensGenerated) }
    // Fail release packaging early when the four variables are absent, whatever entry task was
    // used: without this the build either signs nothing or dies inside AGP with its own
    // vocabulary, and neither tells the owner what to set.
    tasks.configureEach {
        if (name == "validateSigningRelease" || name == "packageRelease") {
            doFirst {
                if (releaseSigningVars.any { it.second.isNullOrEmpty() }) releaseSigningError()
            }
        }
    }
}

// Temporary: the same tests on seven fresh emulators, one after another.
afterEvaluate {
    val runs = listOf("emulator") + (2..12).map { "emulator$it" }
    val results = layout.buildDirectory.dir("outputs/androidTest-results").get().asFile
    val say = tasks.register("sayWhatEachRunSaw") {
        doLast {
            val all = results.walk().filter { it.isFile }.sortedBy { it.path }.toList()
            all.groupBy { it.parentFile.path }.forEach { (d, f) -> println("SAW ${d.removePrefix(results.path)} ${f.size} files") }
            all.filter { it.name.startsWith("TEST-") }.forEach { f ->
                val text = f.readText()
                println("SAW ${f.parentFile.name} ${Regex("<testcase ").findAll(text).count()} tests")
                Regex("<testcase name=\"([^\"]+)\"[^>]*>\\s*<failure[^>]*>([^<]{0,1500})").findAll(text).forEach { m ->
                    println("SAW ${f.parentFile.name} FAILURE ${m.groupValues[1]}: ${m.groupValues[2].replace("\n", " | ")}")
                }
            }
            all.filter { it.name.startsWith("logcat") }.forEach { f ->
                f.readLines().filter { "HaelanGap" in it }.forEach { println("SAW ${f.parentFile.name} $it") }
            }
        }
    }
    runs.forEach { run ->
        tasks.named("${run}DebugAndroidTest") { finalizedBy(say) }
        say.configure { mustRunAfter("${run}DebugAndroidTest") }
    }
    runs.zipWithNext { a, b ->
        tasks.named("${a}DebugAndroidTest") { finalizedBy("${b}DebugAndroidTest") }
        tasks.named("${b}DebugAndroidTest") { mustRunAfter("${a}DebugAndroidTest") }
        tasks.named("${b}Setup") { mustRunAfter("${a}DebugAndroidTest") }
    }
}
