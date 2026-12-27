import org.gradle.api.artifacts.component.ModuleComponentIdentifier

// Adds a task that downloads every library and tool the build names, and compiles and tests nothing,
// so that CI can try the downloads again without trying a test again. See fetch-dependencies.sh.
allprojects {
    tasks.register("fetchDependencies") {
        doLast {
            val failures = sortedSetOf<String>()
            var files = 0
            for (configuration in configurations.toList().filter { it.isCanBeResolved }) {
                // Lenient, so that one failure does not hide the others.
                val artifacts = configuration.incoming.artifactView {
                    lenient(true)
                    componentFilter { it is ModuleComponentIdentifier }
                }.artifacts
                files += artifacts.artifactFiles.files.size
                artifacts.failures.forEach { failures += "${configuration.name}: ${it.message} ${it.cause?.message.orEmpty()}" }
            }
            logger.lifecycle("$path: $files files")
            if (failures.isNotEmpty()) throw GradleException(failures.joinToString("\n"))
        }
    }
}
