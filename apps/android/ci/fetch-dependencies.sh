#!/usr/bin/env bash
# Downloads what the Android build needs, and tries again when Google or Maven does not answer.
# Gradle itself tries again after a 429 or a 5xx, for half a minute (gradle.properties), but not after
# a wrong "not found" for a plugin or a library. Only downloads run here: the tests come after this
# and run once.
#
# Usage, from apps/android: ci/fetch-dependencies.sh [Gradle options]
set -u

for wait in 30 60 120 ''; do
  ./gradlew --init-script ci/fetch-dependencies.init.gradle.kts fetchDependencies --console=plain "$@" && exit 0
  if [ -n "$wait" ]; then
    echo "::warning::the Android dependencies could not all be fetched (the reason is above), trying again in $wait seconds"
    sleep "$wait"
  fi
done
echo '::error::the Android dependencies could not be fetched in four attempts, the reason is above'
exit 1
