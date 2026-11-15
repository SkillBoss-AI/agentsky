#!/usr/bin/env bash
# Acceptance for the worker-pool execution lease wiring (execution → compute manager →
# WorkerPoolPodProvider → relay), dispatched by .github/workflows/worker-docker-acceptance.yml
# for an exact commit. It first runs the lease wiring on a disposable PostgreSQL 16 from the
# normal execution path, then the existing real-Docker worker acceptance unchanged. Every
# vitest suite must report zero skipped tests.
#
#   start under the accepted lease, heartbeat renewal, stop one of two, revoked credential,
#   unconfirmed cleanup, stale lease vs replacement, host restart + offline reconcile,
#   lost start acknowledgement, legacy unchanged   execution-worker-pool.integration.test.ts
#   provider lease contract                         pods worker-pool-provider.test.ts
#   relay HTTP keeps the caller's deadline/abort    chat-proxy pod-transport.test.ts
#   Docker errors keep stderr; rm idempotent only   cli worker-docker-command.test.ts
#     for a proven-gone "No such container"
#   runtimeLease authority on PostgreSQL            execution runtime-authority.integration.ts
#   real Docker deadline, watchdog, relay resume    worker-docker-acceptance.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
TS="$ROOT/ts"
RUN_ID="worker-provider-$$-$RANDOM"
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

cd "$TS"
[ -d node_modules ] || npm ci --no-audit --no-fund
[ -d packages/ast-db/src/generated ] || npm run db:generate -w asteroids

docker run --detach --name "$PG_CONTAINER" --publish 127.0.0.1::5432 \
  --env POSTGRES_USER=lease --env POSTGRES_PASSWORD=lease --env POSTGRES_DB=worker_lease_test_ci \
  postgres:16-alpine >/dev/null
for _ in $(seq 1 60); do
  docker exec "$PG_CONTAINER" pg_isready -U lease -d worker_lease_test_ci >/dev/null 2>&1 && break
  sleep 1
done
docker exec "$PG_CONTAINER" pg_isready -U lease -d worker_lease_test_ci >/dev/null || fail "PostgreSQL did not become ready"
PG_PORT="$(docker port "$PG_CONTAINER" 5432/tcp | head -n1 | sed 's/.*://')"
LEASE_URL="postgresql://lease:lease@127.0.0.1:$PG_PORT/worker_lease_test_ci"
(cd packages/ast-db && DATABASE_URL="$LEASE_URL" npx prisma migrate deploy)

suite() {
  local name="$1" directory="$2"; shift 2
  local report="$REPORTS/$name.json"
  echo "::group::$name"
  (cd "$TS/$directory" && DATABASE_URL="$LEASE_URL" EXECUTION_TEST_DATABASE_URL="$LEASE_URL" \
    npx vitest run --maxWorkers=1 --reporter=default --reporter=json --outputFile="$report" "$@") || { echo "::endgroup::"; fail "$name failed"; }
  echo "::endgroup::"
  node -e '
    const r = require(process.argv[1]);
    const line = `${process.argv[2]}: ${r.numPassedTests} passed, ${r.numFailedTests} failed, ${r.numPendingTests} skipped, ${r.numTodoTests} todo`;
    console.log(line);
    if (!r.success || r.numFailedTests || r.numPendingTests || r.numTodoTests || !r.numPassedTests) { console.error(`::error::${line}`); process.exit(1); }
  ' "$report" "$name"
}

suite provider-lease packages/pods src/worker-pool-provider.test.ts
suite pod-transport apps/chat-proxy src/pod-transport.test.ts
suite docker-command apps/cli src/worker-docker-command.test.ts
suite execution-worker-pool-pg apps/chat-proxy src/execution-worker-pool.integration.test.ts
echo "::group::runtime-authority-pg"
(cd packages/execution && DATABASE_URL="$LEASE_URL" EXECUTION_TEST_DATABASE_URL="$LEASE_URL" node --import tsx --test test/runtime-authority.integration.ts) || fail "runtime-authority-pg failed"
echo "::endgroup::"

# The real-Docker rows, unchanged; it brings its own PostgreSQL.
bash "$TS/apps/cli/scripts/worker-docker-acceptance.sh"
echo "worker provider acceptance passed"
