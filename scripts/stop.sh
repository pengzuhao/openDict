#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
PID_FILE="${REPO_ROOT}/.run/vite.pid"

if [[ ! -f "${PID_FILE}" ]]; then
  echo "openDict dev server is not running (no PID file)."
  exit 0
fi

PID="$(cat "${PID_FILE}" 2>/dev/null || true)"
if [[ -z "${PID}" ]] || ! kill -0 "${PID}" 2>/dev/null; then
  rm -f "${PID_FILE}"
  echo "openDict dev server is not running (cleaned up stale PID file)."
  exit 0
fi

# Verify the PID still belongs to a node/vite/pnpm process before signaling
CMD_INFO="$(ps -p "${PID}" -o command= 2>/dev/null || true)"
if [[ -n "${CMD_INFO}" ]] && [[ "${CMD_INFO}" != *vite* && "${CMD_INFO}" != *pnpm* && "${CMD_INFO}" != *node* ]]; then
  echo "Refusing to stop PID ${PID} because it does not look like openDict's Vite server: ${CMD_INFO}" >&2
  rm -f "${PID_FILE}"
  exit 1
fi

# Collect direct child processes (e.g. vite spawned under pnpm) for clean shutdown
CHILD_PIDS="$(pgrep -P "${PID}" 2>/dev/null || true)"

kill -TERM "${PID}" 2>/dev/null || true
if [[ -n "${CHILD_PIDS}" ]]; then
  for child in ${CHILD_PIDS}; do
    kill -TERM "${child}" 2>/dev/null || true
  done
fi

for _ in $(seq 1 20); do
  if ! kill -0 "${PID}" 2>/dev/null; then
    break
  fi
  sleep 0.2
done

if kill -0 "${PID}" 2>/dev/null; then
  kill -KILL "${PID}" 2>/dev/null || true
fi
if [[ -n "${CHILD_PIDS}" ]]; then
  for child in ${CHILD_PIDS}; do
    if kill -0 "${child}" 2>/dev/null; then
      kill -KILL "${child}" 2>/dev/null || true
    fi
  done
fi

rm -f "${PID_FILE}"
echo "openDict dev server stopped (PID: ${PID})."
