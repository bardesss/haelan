import org.gradle.api.artifacts.component.ModuleComponentIdentifier

// Adds a task that downloads the libraries and tools the build names, and compiles and tests nothing,
// so that CI can try the downloads again without trying a test again. See fetch-dependencies.sh.
// Not in it is what the Android plugin fetches by itself: aapt2 and the emulator's Android.
allprojects {
    tasks.register("fetchDependencies") {
        doLast {
            val failures = sortedSetOf<String>()
            var files = 0
            // Kotlin's check of a library's public interface has a second compiler, which nothing here uses.
            val used = configurations.toList().filter { it.isCanBeResolved && !it.name.startsWith("kotlinAbiValidation") }
            for (configuration in used) {
                // Lenient, so that one failure does not hide the others.
                val artifacts = configuration.incoming.artifactView {
                    lenient(true)
                    componentFilter { it is ModuleComponentIdentifier }
                }.artifacts
                files += artifacts.artifactFiles.files.size
                // The first line says what is missing, and the deepest cause why, such as a 429.
                artifacts.failures.forEach { failure ->
                    val cause = generateSequence<Throwable>(failure) { it.cause }.last()
                    failures += "${configuration.name}: ${failure.message?.lineSequence()?.first()} ${cause.message}"
                }
            }
            logger.lifecycle("$path: $files files")
            if (failures.isNotEmpty()) throw GradleException(failures.joinToString("\n"))
        }
    }
}
