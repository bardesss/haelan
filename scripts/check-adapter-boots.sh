#!/usr/bin/env bash
# Starts the image of the openGym adapter and checks what can go wrong in an image and not in a test:
# files that were not copied, a runtime that does not run them, and a /data that cannot be written.
set -euo pipefail

# See check-image-boots.sh: Git Bash would turn /data into a Windows path.
export MSYS_NO_PATHCONV=1

IMAGE="${1:?usage: check-adapter-boots.sh <image-tag>}"
CONTAINER="haelan-adapter-check-$$"
trap 'docker rm -fv "$CONTAINER" >/dev/null 2>&1 || true' EXIT

# Without settings it stops and names all of them.
if out=$(docker run --rm "$IMAGE" 2>&1); then
  echo "started without any settings: $out" >&2
  exit 1
fi
for name in OPENGYM_URL OPENGYM_TOKEN HAELAN_URL HAELAN_TOKEN; do
  case "$out" in *"$name is not set"*) ;; *) echo "did not ask for $name: $out" >&2; exit 1 ;; esac
done

# With addresses where nothing listens it says so, and stays up to try again.
docker run -d --name "$CONTAINER" -e OPENGYM_URL=http://127.0.0.1:9 -e OPENGYM_TOKEN=x \
  -e HAELAN_URL=http://127.0.0.1:9 -e HAELAN_TOKEN=x -e TZ=Europe/Amsterdam "$IMAGE" >/dev/null
for _ in $(seq 1 30); do
  if docker logs "$CONTAINER" 2>&1 | grep -q 'openGym does not answer'; then
    docker exec "$CONTAINER" sh -c 'touch /data/check && test "$(id -u)" != 0'
    if docker exec "$CONTAINER" node src/healthcheck.ts; then
      echo "healthy without one good round" >&2
      exit 1
    fi
    # Docker waits ten seconds before it kills, so a stop that takes that long was not heard.
    before=$SECONDS
    docker stop "$CONTAINER" >/dev/null
    if [ $((SECONDS - before)) -ge 9 ]; then echo "does not stop when asked" >&2; exit 1; fi
    echo "the adapter starts, reports and stops"
    exit 0
  fi
  sleep 1
done
echo "no message about openGym:" >&2
docker logs "$CONTAINER" >&2
exit 1
