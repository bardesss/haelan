# Only for the build the emulator tests run on, never for a release. TraceTestReferences in
# build.gradle.kts finds what the tests use by itself; this is what they look up by its name.
-keepclassmembers,allowobfuscation,allowoptimization class com.haelan.android.SessionStore {
    *** cached;
}
-keepclassmembernames class com.haelan.android.SessionStore {
    *** cached;
}
