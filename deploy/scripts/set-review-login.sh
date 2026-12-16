#!/bin/sh
# Run by the owner ON THE SERVER: gives one address a fixed sign-in code, for an app store reviewer who cannot
# receive mail. Makes a random 6-digit code, writes REVIEW_SIGNIN_EMAIL and REVIEW_SIGNIN_CODE into deploy/.env,
# recreates the app container with the running build (a plain restart would not read the new values) and prints the
# address and the code once. Running it again replaces both.
# Usage: deploy/scripts/set-review-login.sh <email> [<tier>]
#   <tier>   2gb | 4gb | 8gb; unset: the tier of the last deploy in <checkout>/logs
# Run it as the deploy user (deploy/.env is readable by that user only). The app is down for a minute or two.
# Off again: delete the two lines from deploy/.env and run the docker compose command of deploy/DEPLOY_GUIDE.md.
# Environment: DEPLOY_READY_SECONDS (default 180) how long to wait for the app to answer.
set -eu

DEPLOY_DIR=$(cd "$(dirname "$0")/.." && pwd)
READY_SECONDS="${DEPLOY_READY_SECONDS:-180}"
ENV_FILE="$DEPLOY_DIR/.env"
STATE_FILE="$DEPLOY_DIR/.deployed"

# Prints a message to stderr and stops with a failure.
fail() {
  echo "set-review-login: $*" >&2
  exit 1
}

EMAIL=$(printf '%s' "${1:-}" | tr '[:upper:]' '[:lower:]')
# Only characters that compose reads from an env file as they are
case "$EMAIL" in
  *[!a-z0-9._%+@-]* | *@*@*) fail "not an email address: $EMAIL" ;;
  ?*@?*.?*) ;;
  *) fail "usage: set-review-login.sh <email> [<tier>]" ;;
esac
[ -f "$ENV_FILE" ] || fail "no $ENV_FILE"
[ -r "$ENV_FILE" ] && [ -w "$ENV_FILE" ] || fail "cannot read and write $ENV_FILE; run as the deploy user"

TIER="${2:-}"
if [ -z "$TIER" ]; then
  # Log names hold the UTC time, so name order is age order.
  # shellcheck disable=SC2012
  for LOG in $(ls -1r "$(dirname "$DEPLOY_DIR")"/logs/deploy-*.log 2>/dev/null); do
    TIER=$(sed -n 's/^deploy: ok (\([a-z0-9]*\))$/\1/p' "$LOG" | tail -n 1)
    [ -z "$TIER" ] || break
  done
fi
case "$TIER" in
  '' | *[!a-z0-9]*) fail "give the tier: set-review-login.sh <email> <2gb|4gb|8gb>" ;;
esac
TIER_FILE="$DEPLOY_DIR/tiers/$TIER.env"
[ -f "$TIER_FILE" ] || fail "no tier file $TIER_FILE"

CODE=$(od -An -N4 -tu4 /dev/urandom | awk '{ printf "%06d", $1 % 1000000 }')

# Written through cat, so deploy/.env keeps its owner and mode.
umask 077
TMP=$(mktemp)
trap 'rm -f "$TMP"' EXIT
awk '!/^REVIEW_SIGNIN_(EMAIL|CODE)=/' "$ENV_FILE" >"$TMP"
printf 'REVIEW_SIGNIN_EMAIL=%s\nREVIEW_SIGNIN_CODE=%s\n' "$EMAIL" "$CODE" >>"$TMP"
cat "$TMP" >"$ENV_FILE"

# The build that runs now (deploy.sh records it), not whatever APP_IMAGE in deploy/.env names.
CURRENT=$(sed -n 1p "$STATE_FILE" 2>/dev/null || true)
if [ -n "$CURRENT" ]; then
  APP_IMAGE="$CURRENT"
  export APP_IMAGE
fi
set -- --env-file "$TIER_FILE" --env-file "$ENV_FILE"
if grep -q "^HOST_NGINX=['\"]\{0,1\}1" "$ENV_FILE"; then
  set -- -f "$DEPLOY_DIR/host-nginx.yaml" "$@"
fi
COMPOSE="docker compose -f $DEPLOY_DIR/docker-compose.yaml"

echo "set-review-login: recreating the app ($TIER)"
$COMPOSE "$@" up -d --no-deps --force-recreate app ||
  fail "the app was not recreated; deploy/.env holds the new values, run this script again"

echo "set-review-login: waiting for the app (up to ${READY_SECONDS}s)"
WAITED=0
until $COMPOSE "$@" exec -T app node -e \
  "fetch('http://localhost:5000/api/').then((r)=>process.exit(r.ok?0:1),()=>process.exit(1))" \
  >/dev/null 2>&1; do
  WAITED=$((WAITED + 5))
  [ "$WAITED" -lt "$READY_SECONDS" ] || fail "the app did not answer within ${READY_SECONDS}s; see: docker logs app"
  sleep 5
done

echo "set-review-login: done. Keep these two lines, the code is not printed again:"
echo "  email: $EMAIL"
echo "  code:  $CODE"
