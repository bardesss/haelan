# What R8 may not rename or remove. The libraries bring rules of their own. A release has only these,
# so a rule the tests alone need goes in proguard-rules-tests.pro.

# WorkManager stores the name of this class on the phone with the sync it has planned. Under another
# name, or without this constructor, an update would leave that sync dead. WorkManager's own rules say
# the same today; this one does not depend on them.
-keep class com.haelan.android.SyncWorker {
    <init>(android.content.Context, androidx.work.WorkerParameters);
}

# The line numbers in a crash report, which the release's mapping.txt turns back into ours.
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# Notes in the code of Tink (through security-crypto) for its own checks, which do nothing in an app.
-dontwarn javax.annotation.Nullable
-dontwarn javax.annotation.concurrent.GuardedBy
