#!/bin/sh
# Usage: scripts/benchmark.sh <local Cellar image>
set -eu
[ "$#" -eq 1 ] && [ -n "$1" ] && [ "${1#-}" = "$1" ] || {
    echo "Usage: $0 <local Cellar image>" >&2
    exit 2
}

# No volumes, published ports, external network or host dependencies beyond Docker.
image=$(docker image inspect --format '{{.Id}}' "$1")
exec docker run --rm --init --interactive --pull=never --network none --no-healthcheck \
    --env "CELLAR_BENCHMARK_IMAGE=$image" --entrypoint sh "$image" -ec 'cat > /tmp/benchmark.mjs && exec node /tmp/benchmark.mjs' \
    < "$(dirname "$0")/benchmark.mjs"
