import com.android.build.api.artifact.ScopedArtifact
import com.android.build.api.variant.ScopedArtifacts
import com.android.tools.r8.tracereferences.TraceReferences
import java.util.Base64
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

// The palette and the sizes are a target of @haelan/tokens and reach this module as generated
// resources: no colour in res/ is written by hand, and the three files are an output
// like any other, which is why they belong under build/ rather than in the source tree.
val tokensRes = layout.buildDirectory.dir("haelan-tokens/res")
val tokensFiles = listOf("values/colors.xml", "values-night/colors.xml", "values/dimens.xml")

// An Android build does not run a Node toolchain, so this fails instead of generating, and it fails
// with the command that fixes it rather than with aapt's opinion about a missing resource.
val checkTokensGenerated = tasks.register("checkTokensGenerated") {
    val res = tokensRes
    val required = tokensFiles
    doLast {
        val missing = required.filterNot { res.get().file(it).asFile.isFile }
        if (missing.isNotEmpty()) {
            throw GradleException(
                "the token resources have not been generated (${missing.joinToString(", ")} missing). " +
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

// The processors a phone has. MapLibre brings native code for each one, about 9 MB unpacked, so a
// release has no more than these two; the release workflow refuses an APK with another. The emulators
// are x86_64, so the builds that only run there or beside the real app get that one as well.
val phoneAbis = listOf("arm64-v8a", "armeabi-v7a")
val emulatorAbi = "x86_64"

// The build the emulator tests run on. CI asks for "shrunk", which is the release with the debug key.
val testedBuild = providers.gradleProperty("haelan.testBuildType").getOrElse("debug")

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
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.getByName("release")
            ndk { abiFilters += phoneAbis }
        }
        // The release for a machine without the release key: the same in everything but its signature
        // and the native code for an emulator.
        create("shrunk") {
            initWith(getByName("release"))
            signingConfig = signingConfigs.getByName("debug")
            matchingFallbacks += "release"
            ndk { abiFilters += phoneAbis + emulatorAbi }
        }
        debug {
            // A review build lives beside the real app instead of on top of it: its own Health
            // Connect permission set, and since the upload names the running package, a
            // reviewer's push cannot land in the source a paired installation writes to.
            applicationIdSuffix = ".debug"
            ndk { abiFilters += phoneAbis + emulatorAbi }
        }
    }

    testBuildType = testedBuild

    // Native code goes into the APK compressed, which is what a download from GitHub costs. Android
    // then unpacks it when it installs the app.
    packaging { jniLibs { useLegacyPackaging = true } }

    // A resource directory, so the build compiles the generated palette exactly as it compiles
    // res/, without the palette being source. A plain path, because AGP 9 refuses a provider
    // here; checkTokensGenerated is what guards that it has been filled.
    sourceSets.getByName("main").res.directories.add(tokensRes.get().asFile.path)
    // The emulator tests read the same made-up answers of a server as the JVM tests.
    sourceSets.getByName("androidTest").assets.directories.add("src/test/resources")

    // Kotlin's jvmTarget follows targetCompatibility, so 17 is said once.
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
    }

    // The emulator CI runs src/androidTest on: ./gradlew emulatorDebugAndroidTest, or on the
    // shrunk build with emulatorShrunkAndroidTest and the property above. Gradle fetches
    // and starts it itself, so there is no emulator to set up by hand. "aosp" and not "aosp-atd",
    // Google's lighter image for tests: that one draws nothing to the screen, so it has no pictures.
    testOptions {
        managedDevices {
            localDevices {
                create("emulator") {
                    device = "Pixel 2"
                    apiLevel = 33
                    systemImageSource = "aosp"
                    testedAbi = "x86_64"
                }
            }
        }
    }
}

/**
 * Keep rules for exactly what the emulator tests call, in the app and in the libraries it carries.
 *
 * The tests' own APK leaves out every library the app has and calls the app's copy, from which R8
 * has removed what the app itself does not use. Written by hand these rules would keep whole
 * packages, and then the tests would run on an app that is hardly shrunk. A name may still change,
 * as it does in a release.
 */
abstract class TraceTestReferences : DefaultTask() {
    @get:Classpath abstract val testJars: ListProperty<RegularFile>
    @get:Classpath abstract val testDirs: ListProperty<Directory>
    @get:Classpath abstract val testLibraries: ConfigurableFileCollection
    @get:Classpath abstract val appJars: ListProperty<RegularFile>
    @get:Classpath abstract val appDirs: ListProperty<Directory>
    @get:Classpath abstract val platform: ListProperty<RegularFile>
    @get:OutputFile abstract val rules: RegularFileProperty

    /** R8 reads jars and no directories. */
    private fun jars(files: List<RegularFile>, dirs: List<Directory>, name: String): List<String> {
        val jar = temporaryDir.resolve("$name.jar")
        val seen = mutableSetOf<String>()
        ZipOutputStream(jar.outputStream()).use { zip ->
            for (dir in dirs.map { it.asFile }) for (file in dir.walkTopDown().filter { it.extension == "class" }) {
                val entry = file.relativeTo(dir).invariantSeparatorsPath
                if (!seen.add(entry)) continue
                zip.putNextEntry(ZipEntry(entry))
                file.inputStream().use { it.copyTo(zip) }
                zip.closeEntry()
            }
        }
        return files.map { it.asFile.path } + listOfNotNull(jar.path.takeIf { seen.isNotEmpty() })
    }

    @TaskAction
    fun trace() {
        val tests = jars(testJars.get(), testDirs.get(), "tests") + testLibraries.files.filter { it.exists() }.map { it.path }
        val app = jars(appJars.get(), appDirs.get(), "app")
        TraceReferences.run(
            "--keep-rules", "--allowobfuscation",
            // A library may name a class nobody has, and only fails if it gets there.
            "--map-diagnostics:MissingDefinitionsDiagnostic", "error", "info",
            *platform.get().flatMap { listOf("--lib", it.asFile.path) }.toTypedArray(),
            *app.flatMap { listOf("--target", it) }.toTypedArray(),
            *tests.flatMap { listOf("--source", it) }.toTypedArray(),
            "--output", rules.get().asFile.path,
        )
    }
}

androidComponents {
    // Without tests on it the shrunk build gets no rule the release does not have.
    onVariants(selector().withBuildType("shrunk")) { variant ->
        val tests = variant.androidTest ?: return@onVariants
        fun classesOf(configuration: Configuration) = configuration.incoming.artifactView {
            attributes { attribute(Attribute.of("artifactType", String::class.java), "android-classes-jar") }
        }.files
        val trace = tasks.register<TraceTestReferences>("traceTestReferences") {
            testLibraries.from(classesOf(tests.runtimeConfiguration) - classesOf(variant.runtimeConfiguration))
            platform.set(sdkComponents.bootClasspath)
            rules.set(layout.buildDirectory.file("intermediates/test-references/rules.pro"))
        }
        tests.artifacts.forScope(ScopedArtifacts.Scope.PROJECT).use(trace)
            .toGet(ScopedArtifact.CLASSES, TraceTestReferences::testJars, TraceTestReferences::testDirs)
        variant.artifacts.forScope(ScopedArtifacts.Scope.ALL).use(trace)
            .toGet(ScopedArtifact.CLASSES, TraceTestReferences::appJars, TraceTestReferences::appDirs)
        variant.proguardFiles.add(trace.flatMap { it.rules })
        variant.proguardFiles.add(layout.projectDirectory.file("proguard-rules-tests.pro"))
    }
}

dependencies {
    implementation("androidx.activity:activity:1.9.3")
    implementation("androidx.health.connect:connect-client:1.1.0")
    // Deprecated, and only LegacyStore uses it, to read what app versions up to 0.12 stored.
    implementation("androidx.security:security-crypto:1.1.0")
    // For the theme the windows open with (res/values/themes.xml) and nothing else.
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

    // Compose, which every screen is drawn with. The BOM pins every Compose artifact to one release,
    // which is why the lines under it carry no version. activity-compose matches activity above, and
    // the lifecycle artifact is not in the BOM, so it names the lifecycle release Compose resolves to.
    // A BOM can ask for a newer Kotlin standard library than the compiler reads, so it moves
    // together with the Kotlin version in the root build file (Dependabot's kotlin group).
    implementation(platform("androidx.compose:compose-bom:2026.12.00"))
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.9.4")
    // The ViewModels (viewModelScope, viewModelFactory), so a rotation keeps what is on
    // screen; the same lifecycle release as the line above.
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.9.4")

    // The streets under a route, drawn with OpenGL. OkHttp is what MapLibre fetches with: named here
    // because workout/StreetMap.kt hands it a client that reaches one host and no other. Keep it at
    // the version MapLibre asks for.
    implementation("org.maplibre.gl:android-sdk-opengl:${providers.gradleProperty("maplibre").getOrElse("13.8.1")}")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")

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
