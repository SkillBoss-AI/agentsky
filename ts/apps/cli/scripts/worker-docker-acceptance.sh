#!/usr/bin/env bash
# Real-Docker acceptance for the `sky worker` lease writer, its VM watchdog and relay resume.
#
# Dispatched by .github/workflows/worker-docker-acceptance.yml on an isolated runner for an
# exact commit. It needs a working Docker daemon and fails without one: nothing here skips a
# test or substitutes a fake docker. Every vitest suite must report zero skipped tests.
#
# Failure matrix (each row is a real-Docker test named below):
#   CLI killed + watchdog crashed      worker-docker: "host CLI is killed and the watchdog crashes"
#   CLI killed only                    worker-docker: "stops work after every host CLI process is killed"
#   sidecar (watchdog) restart         worker-docker: "supervisor restart preserves lease fencing"
#   watchdog lost for good             worker-docker: "removes the target itself when its watchdog is lost"
#   watchdog removed + no CLI ever     worker-docker: "stops the target at its absolute deadline"
#   expired renew                      worker-docker: "refuses a renewal that arrives after the deadline"
#   wrong container ID                 worker-docker: "rejects a wrong CID"; vm-program: "wrong CID"
#   recovery with unknown containers   worker-docker: "recovery adopts one leased execution"
#   disconnect + epoch recovery        relay docker: "killed CLI is recovered ... newer epoch"
#   stale epoch / replaced identity    relay integration + cli unit (real PostgreSQL, real route)
set -euo pipefail

docker info --format 'docker server={{.ServerVersion}} os={{.OperatingSystem}}'

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
TS="$ROOT/ts"
RUN_ID="worker-acceptance-$$-$RANDOM"
REPORTS="$(mktemp -d)"
PG_CONTAINER="$RUN_ID-pg"

cleanup() {
  status=$?
  docker rm --force "$PG_CONTAINER" >/dev/null 2>&1 || true
  rm -rf "$REPORTS"
  exit "$status"
}
trap cleanup EXIT

fail() { echo "::error::$*" >&2; exit 1; }

node_major="$(node -p 'process.versions.node.split(".")[0]')" || fail "node is not installed"
[ "$node_major" -ge 20 ] || fail "node >= 20 is required, found $(node --version)"
# The watchdog crash row kills the watchdog's host PID so Docker applies its restart policy.
sudo -n true || fail "passwordless sudo is required to crash the watchdog process"
docker run --rm --pull=missing alpine:3.20 true

# Nothing of an earlier run may be mistaken for this one's containers.
leftovers="$(for kind in operation deadline supervisor; do docker ps --all --quiet --filter "label=agentsky.worker.$kind"; done)"
[ -z "$leftovers" ] || fail "worker containers already exist before the run: $leftovers"

cd "$TS"
[ -d node_modules ] || npm ci --no-audit --no-fund

# A disposable PostgreSQL for the relay's durable worker identity and epochs.
docker run --detach --name "$PG_CONTAINER" --publish 127.0.0.1::5432 \
  --env POSTGRES_USER=worker --env POSTGRES_PASSWORD=worker --env POSTGRES_DB=worker_acceptance_test_ci \
  postgres:16-alpine >/dev/null
for _ in $(seq 1 60); do
  docker exec "$PG_CONTAINER" pg_isready -U worker -d worker_acceptance_test_ci >/dev/null 2>&1 && break
  sleep 1
done
docker exec "$PG_CONTAINER" pg_isready -U worker -d worker_acceptance_test_ci >/dev/null || fail "PostgreSQL did not become ready"
PG_PORT="$(docker port "$PG_CONTAINER" 5432/tcp | head -n1 | sed 's/.*://')"
export DATABASE_URL="postgresql://worker:worker@127.0.0.1:$PG_PORT/worker_acceptance_test_ci"
export WORKER_TEST_DATABASE_URL="$DATABASE_URL"
(cd packages/ast-db && npx prisma migrate deploy)

# Runs one vitest selection and requires every collected test to have run and passed.
suite() {
  local name="$1" directory="$2"; shift 2
  local report="$REPORTS/$name.json"
  echo "::group::$name"
  (cd "$TS/$directory" && npx vitest run --reporter=default --reporter=json --outputFile="$report" "$@") || { echo "::endgroup::"; fail "$name failed"; }
  echo "::endgroup::"
  node -e '
    const r = require(process.argv[1]);
    const line = `${process.argv[2]}: ${r.numPassedTests} passed, ${r.numFailedTests} failed, ${r.numPendingTests} skipped, ${r.numTodoTests} todo`;
    console.log(line);
    if (!r.success || r.numFailedTests || r.numPendingTests || r.numTodoTests || !r.numPassedTests) { console.error(`::error::${line}`); process.exit(1); }
  ' "$report" "$name"
}

suite lease-spec packages/spec src/worker-lease.test.ts
suite cli-worker apps/cli src/worker.test.ts
suite vm-program apps/cli src/worker-vm-program.test.ts
suite relay-unit apps/chat-proxy src/worker-relay.test.ts
suite worker-identity-pg packages/ast-db src/worker-pools.integration.test.ts
suite relay-route-pg apps/chat-proxy src/worker-relay.integration.test.ts

export WORKER_DOCKER_TEST=1
suite worker-docker apps/cli src/worker-docker.integration.test.ts
suite relay-docker apps/chat-proxy src/worker-relay.docker.integration.test.ts

# Every execution must have been removed with proof; a surviving container fails the run.
leftovers="$(for kind in operation deadline supervisor; do docker ps --all --quiet --filter "label=agentsky.worker.$kind"; done)"
[ -z "$leftovers" ] || { docker ps --all --filter label=agentsky.worker.root; fail "worker containers survived the run: $leftovers"; }
echo "worker docker acceptance passed"
