#!/usr/bin/env bash
# Reproducible Primary+Reviewer run on TWO DIFFERENT REAL models. Reads keys from the environment; never prints them.
#   FEMIDA_PRIMARY=anthropic:<model> FEMIDA_REVIEWER=openai:<model> scripts/real-two-model.sh
#   (google:<model> uses GEMINI_API_KEY/GOOGLE_API_KEY; free tier has hard rate limits, there is no billing path here.)
#   (ollama:<model> works too; it must be already pulled — this script downloads nothing and spends nothing by itself,
#    but anthropic/openai calls are billed by those providers.)
# Exit: 0 all three scenarios gave the expected verdict; 1 a verdict differed; 2 preconditions not met (nothing was run).
set -u
cd "$(dirname "$0")/.."
P="${FEMIDA_PRIMARY:-}"; R="${FEMIDA_REVIEWER:-}"
die() { echo "PRECONDITION: $*" >&2; exit 2; }
[ -n "$P" ] && [ -n "$R" ] || die "set FEMIDA_PRIMARY and FEMIDA_REVIEWER (provider:model)"
[ "$P" != "$R" ] || die "Primary and Reviewer must be different models"
check() { # provider:model
  local prov="${1%%:*}" model="${1#*:}"
  case "$prov" in
    anthropic) [ -n "${ANTHROPIC_API_KEY:-}" ] || die "ANTHROPIC_API_KEY is not set (needed for $1)";;
    openai)    [ -n "${OPENAI_API_KEY:-}" ] || die "OPENAI_API_KEY is not set (needed for $1)";;
    google)    local gk="${GEMINI_API_KEY:-${GOOGLE_API_KEY:-}}"
               [ -n "$gk" ] || die "GEMINI_API_KEY or GOOGLE_API_KEY is not set (needed for $1)"
               # availability check only (GET model metadata; no generation, no cost); key goes in a header, never printed
               curl -fsS -H "x-goog-api-key: $gk" "https://generativelanguage.googleapis.com/v1beta/models/$model" >/dev/null 2>&1 || die "google model '$model' is not available to this key (use the exact API id from GET /v1beta/models)";;
    ollama)    curl -fsS "${OLLAMA_HOST:-http://localhost:11434}/api/tags" 2>/dev/null | grep -q "\"name\":\"$model\"" || die "ollama model $model is not pulled / ollama not reachable (this script will not download it)";;
    *) die "unknown provider in $1";;
  esac
}
check "$P"; check "$R"
PORT="${FEMIDA_PORT:-$(node -e "require(\"net\").createServer().listen(0,\"127.0.0.1\",function(){console.log(this.address().port);this.close()})")}"; DIR="$(mktemp -d)"
export FEMIDA_MODE=real FEMIDA_PORT="$PORT" FEMIDA_DB="$DIR/real.db" FEMIDA_PRIMARY="$P" FEMIDA_REVIEWER="$R"
pnpm -s start >"$DIR/server.log" 2>&1 & SPID=$!
trap 'kill "$SPID" 2>/dev/null; wait "$SPID" 2>/dev/null' EXIT
export FEMIDA_URL="http://127.0.0.1:$PORT"
for _ in $(seq 60); do curl -fsS "$FEMIDA_URL/api/meta" >/dev/null 2>&1 && break; sleep 0.5; done
curl -fsS "$FEMIDA_URL/api/meta" >/dev/null 2>&1 || { echo "server did not start; log: $DIR/server.log" >&2; exit 2; }
echo "MODE=real primary=$P reviewer=$R"
rc=0
for v in correct:0 lossy:1 insufficient:3; do
  name="${v%%:*}"; want="${v##*:}"
  curl -fsS "$FEMIDA_URL/api/samples/$name" >"$DIR/$name.json"
  pid="$(pnpm -s cli submit "$DIR/$name.json")"
  pnpm -s cli run "$pid" --wait >"$DIR/$name.out" 2>&1; got=$?
  echo "scenario=$name expected_exit=$want got_exit=$got"
  [ "$got" = "$want" ] || rc=1
done
echo "outputs in $DIR (report/log; keys are not written there)"
exit $rc
