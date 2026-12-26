#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
RUN_DIR="${REPO_ROOT}/.run"
PID_FILE="${RUN_DIR}/vite.pid"
LOG_FILE="${RUN_DIR}/vite.log"

PORT="${PORT:-5173}"
HOST="${HOST:-0.0.0.0}"

mkdir -p "${RUN_DIR}"

is_running() {
  local pid="$1"
  [[ -n "${pid}" ]] && kill -0 "${pid}" 2>/dev/null
}

if [[ -f "${PID_FILE}" ]]; then
  EXISTING_PID="$(cat "${PID_FILE}" 2>/dev/null || true)"
  if is_running "${EXISTING_PID}"; then
    echo "openDict dev server is already running (PID: ${EXISTING_PID}, port: ${PORT})."
    echo "  Local:  http://localhost:${PORT}/"
    echo "  Logs:   ${LOG_FILE}"
    echo "  Stop:   ./scripts/stop.sh"
    exit 0
  else
    rm -f "${PID_FILE}"
  fi
fi

if ! command -v pnpm >/dev/null 2>&1; then
  echo "Error: pnpm not found in PATH." >&2
  exit 1
fi

if [[ ! -d "${REPO_ROOT}/node_modules" ]]; then
  echo "Installing dependencies via pnpm..."
  (cd "${REPO_ROOT}" && pnpm install --frozen-lockfile)
fi

: > "${LOG_FILE}"
(
  cd "${REPO_ROOT}"
  nohup pnpm exec vite --host "${HOST}" --port "${PORT}" --strictPort >>"${LOG_FILE}" 2>&1 &
  echo $! > "${PID_FILE}"
)

SERVER_PID="$(cat "${PID_FILE}")"

# Wait up to 10s for Vite to report ready
for _ in $(seq 1 40); do
  if ! is_running "${SERVER_PID}"; then
    echo "Error: openDict dev server exited unexpectedly. Recent logs:" >&2
    tail -n 30 "${LOG_FILE}" >&2 || true
    rm -f "${PID_FILE}"
    exit 1
  fi
  if grep -q "ready in" "${LOG_FILE}" 2>/dev/null; then
    break
  fi
  sleep 0.25
done

echo "openDict dev server started (PID: ${SERVER_PID})"
grep -E "Local:|Network:" "${LOG_FILE}" || echo "  Local:  http://localhost:${PORT}/"
echo "  Logs:   ${LOG_FILE}"
echo "  Stop:   ./scripts/stop.sh"
