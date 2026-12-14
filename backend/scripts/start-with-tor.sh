#!/bin/sh
set -eu

mkdir -p /tmp/tor
: > /tmp/torrc

tor -f /tmp/torrc \
  --SocksPort 127.0.0.1:9050 \
  --DataDirectory /tmp/tor \
  --Log "notice stdout" \
  --RunAsDaemon 0 &
TOR_PID=$!

node server.js &
APP_PID=$!

shutdown() {
  trap - INT TERM EXIT
  kill -TERM "$APP_PID" "$TOR_PID" 2>/dev/null || true
  wait "$APP_PID" 2>/dev/null || true
  wait "$TOR_PID" 2>/dev/null || true
}
trap 'shutdown; exit 0' INT TERM
trap shutdown EXIT

while :; do
  if ! kill -0 "$TOR_PID" 2>/dev/null; then
    echo "[startup] Tor process exited unexpectedly." >&2
    wait "$TOR_PID" || true
    exit 1
  fi
  if ! kill -0 "$APP_PID" 2>/dev/null; then
    wait "$APP_PID"
    exit $?
  fi
  sleep 2
done
