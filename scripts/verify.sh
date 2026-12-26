#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

FAST_MODE=false

for arg in "$@"; do
  case "$arg" in
    --fast)
      FAST_MODE=true
      ;;
    -h|--help)
      cat <<'EOF'
Usage: ./scripts/verify.sh [--fast]

Modes:
  (default)  Full verification: typecheck + unit tests + build + Playwright dual-viewport E2E
  --fast     Fast verification: typecheck + unit tests + build (skips Playwright E2E)
EOF
      exit 0
      ;;
    *)
      echo "Unknown option: $arg (use --fast or --help)" >&2
      exit 2
      ;;
  esac
done

# Color helpers (disabled automatically when not a TTY or NO_COLOR is set)
if [[ -t 1 && -z "${NO_COLOR:-}" ]]; then
  C_BOLD=$'\033[1m'
  C_BLUE=$'\033[34m'
  C_GREEN=$'\033[32m'
  C_YELLOW=$'\033[33m'
  C_RED=$'\033[31m'
  C_RESET=$'\033[0m'
else
  C_BOLD=""
  C_BLUE=""
  C_GREEN=""
  C_YELLOW=""
  C_RED=""
  C_RESET=""
fi

TOTAL_STEPS=4
if [[ "$FAST_MODE" == "true" ]]; then
  TOTAL_STEPS=3
fi

STEP_NUM=0
START_TS="$(date +%s)"

step_header() {
  STEP_NUM=$((STEP_NUM + 1))
  echo ""
  echo "${C_BLUE}${C_BOLD}==[${STEP_NUM}/${TOTAL_STEPS}] $1 ==${C_RESET}"
}

pass_note() {
  echo "${C_GREEN}✔ $1${C_RESET}"
}

fail_trap() {
  local exit_code=$?
  echo "" >&2
  echo "${C_RED}${C_BOLD}✖ Verification failed at step ${STEP_NUM}/${TOTAL_STEPS} (exit code ${exit_code}).${C_RESET}" >&2
  exit "$exit_code"
}
trap fail_trap ERR

cd "$REPO_ROOT"

echo "${C_BOLD}OpenDict Verification Suite${C_RESET} (mode: $([[ "$FAST_MODE" == "true" ]] && echo "fast" || echo "full"))"

# 1. Strict TypeScript check
step_header "TypeScript Strict Typecheck (tsc --noEmit)"
pnpm exec tsc --noEmit
pass_note "TypeScript check passed with 0 errors"

# 2. Unit & performance tests
step_header "Vitest Unit & Performance Tests"
pnpm test:unit
pass_note "Vitest unit tests passed"

# 3. Production build + Capacitor relative-path asset check
step_header "Production Build & Relative Asset Check"
pnpm build
if [[ ! -f "${REPO_ROOT}/dist/index.html" ]]; then
  echo "${C_RED}Missing dist/index.html after build${C_RESET}" >&2
  exit 1
fi
if ! grep -Eq '(src|href)="\./assets/' "${REPO_ROOT}/dist/index.html"; then
  echo "${C_RED}dist/index.html does not reference ./assets/ (required for Capacitor WebView)${C_RESET}" >&2
  exit 1
fi
for pwa_file in "dist/manifest.webmanifest" "dist/sw.js" "dist/icons/apple-touch-icon.png"; do
  if [[ ! -f "${REPO_ROOT}/${pwa_file}" ]]; then
    echo "${C_RED}Missing required PWA artifact: ${pwa_file}${C_RESET}" >&2
    exit 1
  fi
done
pass_note "Production build succeeded and verified ./assets/ relative paths + PWA artifacts"

# 4. Playwright dual-viewport E2E tests (default full mode)
if [[ "$FAST_MODE" == "false" ]]; then
  step_header "Playwright Dual-Viewport E2E Tests (Mobile 390x844 + Desktop 1280x800)"
  pnpm test:e2e
  pass_note "Playwright E2E tests passed across mobile & desktop viewports"
else
  echo ""
  echo "${C_YELLOW}↷ Skipped Playwright E2E (--fast mode)${C_RESET}"
fi

END_TS="$(date +%s)"
ELAPSED=$((END_TS - START_TS))

echo ""
echo "${C_GREEN}${C_BOLD}ALL VERIFICATION GATES PASSED (${ELAPSED}s)${C_RESET}"
