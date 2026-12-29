#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
OUT_DIR="${REPO_ROOT}/release-artifacts"

BUILD_ANDROID=true
BUILD_IOS=true
EMBED_LOCAL_AI=false
APP_VERSION="${APP_VERSION:-$(node -p "require('${REPO_ROOT}/package.json').version")}"
ANDROID_COMPILE_SDK="${ANDROID_COMPILE_SDK:-36}"
IOS_DEPLOYMENT_TARGET="${IOS_DEPLOYMENT_TARGET:-15.0}"

for arg in "$@"; do
  case "$arg" in
    --android)
      BUILD_ANDROID=true
      BUILD_IOS=false
      ;;
    --ios)
      BUILD_ANDROID=false
      BUILD_IOS=true
      ;;
    --all)
      BUILD_ANDROID=true
      BUILD_IOS=true
      ;;
    --local-ai)
      EMBED_LOCAL_AI=true
      ;;
    -h|--help)
      cat <<'EOF'
Usage: ./scripts/build-mobile.sh [--all | --android | --ios] [--local-ai]

Builds installable native mobile packages for openDict using Capacitor:
  - Public Release Android APK (no secrets, BYOK/invite auth required):
      release-artifacts/openDict-v<version>-android.apk
  - Public Release iOS arm64 unsigned IPA:
      release-artifacts/openDict-v<version>-ios-unsigned.ipa
  - SHA-256 checksums: release-artifacts/SHA256SUMS.txt
  - Personal local-only APK (`--local-ai`, embeds gitignored opendict.local.json, NEVER upload to GitHub Release):
      release-artifacts/openDict-v<version>-android-local-ai.apk

Environment overrides:
  ANDROID_HOME             Path to Android SDK (default: $HOME/Library/Android/sdk or $HOME/Android/Sdk)
  JAVA_HOME                JDK 21+ home required by Capacitor 7 Android builds
  DEVELOPER_DIR            Xcode developer directory (default: /Applications/Xcode.app/Contents/Developer)
  ANDROID_KEYSTORE_PATH    Optional existing PKCS12/JKS keystore (default: persistent ~/.config/opendict/android-release.keystore for seamless in-place APK upgrades)
  ANDROID_KEYSTORE_PASS    Keystore password when ANDROID_KEYSTORE_PATH is set
  ANDROID_EPHEMERAL_KEYSTORE  Set to 1 to force an ephemeral temp keystore in /tmp (breaks in-place upgrade)
  ANDROID_KEY_ALIAS        Key alias (default: opendict-release)
  ANDROID_KEY_PASS         Key password (defaults to ANDROID_KEYSTORE_PASS)
  ANDROID_COMPILE_SDK      Android compileSdk/targetSdk version (default: 36)
  IOS_DEPLOYMENT_TARGET    Minimum iOS deployment target passed to xcodebuild (default: 15.0)
  OPENDICT_LOCAL_CONFIG_PATH  Optional override path to local config JSON when using --local-ai
EOF
      exit 0
      ;;
    *)
      echo "Unknown option: $arg (use --all, --android, --ios, --local-ai, or --help)" >&2
      exit 2
      ;;
  esac
done

log() {
  printf "\n==> %s\n" "$1"
}

trim_optional_vocab_packs() {
  local assets_public_dir="$1"
  local packs_dir="${assets_public_dir}/data/packs"
  if [[ ! -d "${packs_dir}" ]]; then
    log "No data/packs directory found at ${packs_dir} (skipping pack trim)"
    return 0
  fi

  local optional_packs=(
    "ielts-listening-scenarios"
    "ielts-writing-speaking"
    "ielts-foundation-cet"
    "ielts-academic-75"
  )

  log "Trimming optional expansion vocab packs from ${packs_dir}"
  local removed_count=0
  for pack in "${optional_packs[@]}"; do
    local target="${packs_dir}/${pack}"
    if [[ -d "${target}" ]]; then
      local pack_size
      pack_size="$(du -sh "${target}" | awk '{print $1}')"
      rm -rf "${target}"
      printf "  - removed optional pack: %s (%s)\n" "${pack}" "${pack_size}"
      removed_count=$((removed_count + 1))
    fi
  done

  if [[ "${removed_count}" -eq 0 ]]; then
    printf "  - no optional packs present to remove\n"
  fi

  if [[ ! -f "${packs_dir}/manifest.json" || ! -d "${packs_dir}/ielts-core" ]]; then
    echo "Error: expected manifest.json and ielts-core/ to remain in ${packs_dir}" >&2
    exit 1
  fi

  printf "  - kept entries in %s:\n" "${packs_dir}"
  local entry
  for entry in "${packs_dir}"/*; do
    [[ -e "${entry}" ]] || continue
    printf "      * %s (%s)\n" "$(basename "${entry}")" "$(du -sh "${entry}" | awk '{print $1}')"
  done
  printf "  - total bundled data/packs size: %s\n" "$(du -sh "${packs_dir}" | awk '{print $1}')"
}

detect_android_home() {
  if [[ -n "${ANDROID_HOME:-}" && -d "${ANDROID_HOME}" ]]; then
    echo "${ANDROID_HOME}"
  elif [[ -n "${ANDROID_SDK_ROOT:-}" && -d "${ANDROID_SDK_ROOT}" ]]; then
    echo "${ANDROID_SDK_ROOT}"
  elif [[ -d "${HOME}/Library/Android/sdk" ]]; then
    echo "${HOME}/Library/Android/sdk"
  elif [[ -d "${HOME}/Android/Sdk" ]]; then
    echo "${HOME}/Android/Sdk"
  else
    echo ""
  fi
}

detect_java21_home() {
  local candidates=()
  if [[ -n "${JAVA_HOME:-}" ]]; then
    candidates+=("${JAVA_HOME}")
  fi
  if [[ -d "/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home" ]]; then
    candidates+=("/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home")
  fi
  if [[ -d "/opt/homebrew/opt/openjdk/libexec/openjdk.jdk/Contents/Home" ]]; then
    candidates+=("/opt/homebrew/opt/openjdk/libexec/openjdk.jdk/Contents/Home")
  fi
  if command -v /usr/libexec/java_home >/dev/null 2>&1; then
    local mac_java
    mac_java="$(/usr/libexec/java_home -v 21+ 2>/dev/null || true)"
    [[ -n "$mac_java" ]] && candidates+=("$mac_java")
  fi

  for home in "${candidates[@]}"; do
    if [[ -x "${home}/bin/java" ]]; then
      local major
      major="$("${home}/bin/java" -version 2>&1 | awk -F'[".]' '/version/{print $2; exit}')"
      if [[ "${major:-0}" -ge 21 ]]; then
        echo "${home}"
        return 0
      fi
    fi
  done
  echo ""
}

ensure_ios_spm_project() {
  if [[ -d "${REPO_ROOT}/ios" ]]; then
    return 0
  fi
  if pnpm exec cap add ios --packagemanager SPM; then
    return 0
  fi
  # Workaround for Capacitor 7.x CLI casing issue when passing --packagemanager SPM without CocoaPods
  node -e '
const path = require("path");
const { loadConfig } = require("./node_modules/@capacitor/cli/dist/config");
const { addCommand } = require("./node_modules/@capacitor/cli/dist/tasks/add");
(async () => {
  const config = await loadConfig();
  config.ios.packageManager = Promise.resolve("SPM");
  config.cli.assets.ios.platformTemplateArchive = "ios-spm-template.tar.gz";
  config.cli.assets.ios.platformTemplateArchiveAbs = path.resolve(
    config.cli.assetsDirAbs,
    "ios-spm-template.tar.gz"
  );
  await addCommand(config, "ios");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
'
}

cd "${REPO_ROOT}"
mkdir -p "${OUT_DIR}"

ARTIFACT_SUFFIX=""
if [[ "${EMBED_LOCAL_AI}" == "true" ]]; then
  LOCAL_CFG_FILE="${OPENDICT_LOCAL_CONFIG_PATH:-${REPO_ROOT}/opendict.local.json}"
  if [[ ! -f "${LOCAL_CFG_FILE}" ]]; then
    echo "Error: --local-ai requires ${LOCAL_CFG_FILE} (gitignored) with your AI config." >&2
    echo "Tip: Run ./scripts/start.sh and open http://localhost:5173 once (if keys are in browser), or save AI config in Settings to auto-generate opendict.local.json." >&2
    exit 1
  fi
  ARTIFACT_SUFFIX="-local-ai"
  export OPENDICT_EMBED_LOCAL_CONFIG=1
  export OPENDICT_LOCAL_CONFIG_PATH="${LOCAL_CFG_FILE}"
  log "Building PERSONAL local-AI web bundle (dist/) from gitignored $(basename "${LOCAL_CFG_FILE}")"
  log "WARNING: Output package (*-local-ai.apk/.ipa) contains personal AI config — keep local only, NEVER upload to GitHub Release!"
else
  # Hard isolation: public release builds NEVER embed local keys even if opendict.local.json exists
  export OPENDICT_EMBED_LOCAL_CONFIG=0
  unset OPENDICT_LOCAL_CONFIG_PATH || true
  log "Building public web bundle (dist/) — zero embedded secrets"
fi

pnpm build

if [[ "${BUILD_ANDROID}" == "true" ]]; then
  log "Preparing Android Capacitor project"
  ANDROID_HOME="$(detect_android_home)"
  if [[ -z "${ANDROID_HOME}" ]]; then
    echo "Android SDK not found. Set ANDROID_HOME and retry." >&2
    exit 1
  fi
  export ANDROID_HOME

  JAVA21_HOME="$(detect_java21_home)"
  if [[ -z "${JAVA21_HOME}" ]]; then
    echo "JDK 21+ not found (required by Capacitor 7 Android). Set JAVA_HOME to JDK 21+ and retry." >&2
    exit 1
  fi
  export JAVA_HOME="${JAVA21_HOME}"

  if [[ ! -d "${REPO_ROOT}/android" ]]; then
    pnpm exec cap add android
  fi
  pnpm exec cap sync android
  trim_optional_vocab_packs "${REPO_ROOT}/android/app/src/main/assets/public"

  if [[ -f "${REPO_ROOT}/android/variables.gradle" ]]; then
    node -e '
const fs = require("fs");
const p = process.argv[1];
const sdk = process.argv[2];
let s = fs.readFileSync(p, "utf8");
s = s.replace(/compileSdkVersion\s*=\s*\d+/, `compileSdkVersion = ${sdk}`);
s = s.replace(/targetSdkVersion\s*=\s*\d+/, `targetSdkVersion = ${sdk}`);
fs.writeFileSync(p, s);
' "${REPO_ROOT}/android/variables.gradle" "${ANDROID_COMPILE_SDK}"
  fi

  # Sync Android versionName & monotonic versionCode from package.json
  ANDROID_VERSION_CODE="$(node -e '
const v = (process.argv[1] || "1.0.0").replace(/^v/i, "").split("-")[0];
const [maj = 1, min = 0, pat = 0] = v.split(".").map((n) => parseInt(n, 10) || 0);
console.log(maj * 10000 + min * 100 + pat);
' "${APP_VERSION}")"
  if [[ -f "${REPO_ROOT}/android/app/build.gradle" ]]; then
    node -e '
const fs = require("fs");
const p = process.argv[1];
const vName = process.argv[2];
const vCode = process.argv[3];
let s = fs.readFileSync(p, "utf8");
s = s.replace(/versionCode\s+\d+/, `versionCode ${vCode}`);
s = s.replace(/versionName\s+"[^"]*"/, `versionName "${vName}"`);
fs.writeFileSync(p, s);
' "${REPO_ROOT}/android/app/build.gradle" "${APP_VERSION}" "${ANDROID_VERSION_CODE}"
  fi

  # Allow local LAN HTTP endpoints (e.g. local Ollama) in Android WebView / native HTTP
  if [[ -f "${REPO_ROOT}/android/app/src/main/AndroidManifest.xml" ]]; then
    node -e '
const fs = require("fs");
const p = process.argv[1];
let s = fs.readFileSync(p, "utf8");
if (!s.includes("android:usesCleartextTraffic")) {
  s = s.replace("<application", "<application\n        android:usesCleartextTraffic=\"true\"");
  fs.writeFileSync(p, s);
}
' "${REPO_ROOT}/android/app/src/main/AndroidManifest.xml"
  fi

  log "Compiling Android Release APK"
  (
    cd "${REPO_ROOT}/android"
    ./gradlew assembleRelease --no-daemon "-Pandroid.suppressUnsupportedCompileSdk=${ANDROID_COMPILE_SDK}"
  )

  BUILD_TOOLS_DIR="$(find "${ANDROID_HOME}/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -n 1)"
  if [[ -z "${BUILD_TOOLS_DIR}" || ! -x "${BUILD_TOOLS_DIR}/apksigner" ]]; then
    echo "Android build-tools with apksigner not found under ${ANDROID_HOME}/build-tools" >&2
    exit 1
  fi

  UNSIGNED_APK="${REPO_ROOT}/android/app/build/outputs/apk/release/app-release-unsigned.apk"
  ALIGNED_APK="$(mktemp -t opendict-aligned).apk"
  FINAL_APK="${OUT_DIR}/openDict-v${APP_VERSION}-android${ARTIFACT_SUFFIX}.apk"
  TEMP_KS=""

  cleanup_android() {
    rm -f "${ALIGNED_APK}" "${FINAL_APK}.idsig"
    if [[ -n "${TEMP_KS}" ]]; then
      rm -f "${TEMP_KS}"
    fi
  }
  trap cleanup_android EXIT

  KEY_ALIAS="${ANDROID_KEY_ALIAS:-opendict-release}"
  if [[ -n "${ANDROID_KEYSTORE_PATH:-}" ]]; then
    KS_PATH="${ANDROID_KEYSTORE_PATH}"
    KS_PASS="${ANDROID_KEYSTORE_PASS:?ANDROID_KEYSTORE_PASS is required when ANDROID_KEYSTORE_PATH is set}"
    KEY_PASS="${ANDROID_KEY_PASS:-${KS_PASS}}"
  elif [[ "${ANDROID_EPHEMERAL_KEYSTORE:-0}" == "1" ]]; then
    TEMP_KS="$(mktemp -t opendict-release).keystore"
    rm -f "${TEMP_KS}"
    KS_PATH="${TEMP_KS}"
    KS_PASS="opendict-ephemeral-$(date +%s)"
    KEY_PASS="${KS_PASS}"
    "${JAVA_HOME}/bin/keytool" -genkeypair -v \
      -keystore "${KS_PATH}" \
      -storetype PKCS12 \
      -alias "${KEY_ALIAS}" \
      -keyalg RSA \
      -keysize 2048 \
      -validity 10000 \
      -storepass "${KS_PASS}" \
      -keypass "${KEY_PASS}" \
      -dname "CN=openDict, OU=Mobile, O=openDict, L=Local, S=Local, C=US" >/dev/null 2>&1
  else
    PERSIST_KS_DIR="${HOME}/.config/opendict"
    KS_PATH="${PERSIST_KS_DIR}/android-release.keystore"
    KS_PASS_FILE="${PERSIST_KS_DIR}/android-release.pass"
    mkdir -p "${PERSIST_KS_DIR}"
    chmod 700 "${PERSIST_KS_DIR}"
    if [[ -f "${KS_PATH}" && -f "${KS_PASS_FILE}" ]]; then
      KS_PASS="$(cat "${KS_PASS_FILE}")"
      KEY_PASS="${KS_PASS}"
      log "Reusing persistent signing keystore: ${KS_PATH}"
    else
      KS_PASS="$(openssl rand -hex 24)"
      KEY_PASS="${KS_PASS}"
      printf "%s" "${KS_PASS}" > "${KS_PASS_FILE}"
      chmod 600 "${KS_PASS_FILE}"
      rm -f "${KS_PATH}"
      "${JAVA_HOME}/bin/keytool" -genkeypair -v \
        -keystore "${KS_PATH}" \
        -storetype PKCS12 \
        -alias "${KEY_ALIAS}" \
        -keyalg RSA \
        -keysize 2048 \
        -validity 10000 \
        -storepass "${KS_PASS}" \
        -keypass "${KEY_PASS}" \
        -dname "CN=openDict, OU=Mobile, O=openDict, L=Local, S=Local, C=US" >/dev/null 2>&1
      chmod 600 "${KS_PATH}"
      log "Created persistent signing keystore for future in-place APK upgrades: ${KS_PATH}"
    fi
  fi

  log "Zipaligning and signing Android APK"
  "${BUILD_TOOLS_DIR}/zipalign" -f -p 4 "${UNSIGNED_APK}" "${ALIGNED_APK}"
  "${BUILD_TOOLS_DIR}/apksigner" sign \
    --ks "${KS_PATH}" \
    --ks-key-alias "${KEY_ALIAS}" \
    --ks-pass "pass:${KS_PASS}" \
    --key-pass "pass:${KEY_PASS}" \
    --out "${FINAL_APK}" \
    "${ALIGNED_APK}"

  "${BUILD_TOOLS_DIR}/apksigner" verify --verbose "${FINAL_APK}"
  cleanup_android
  trap - EXIT
fi

if [[ "${BUILD_IOS}" == "true" ]]; then
  if [[ "$(uname -s)" != "Darwin" ]]; then
    echo "Skipping iOS build (requires macOS with Xcode)." >&2
    exit 1
  fi

  export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"
  if [[ ! -x "${DEVELOPER_DIR}/usr/bin/xcodebuild" ]]; then
    echo "Xcode not found at DEVELOPER_DIR=${DEVELOPER_DIR}" >&2
    exit 1
  fi

  log "Preparing iOS Capacitor SPM project"
  ensure_ios_spm_project
  pnpm exec cap sync ios
  trim_optional_vocab_packs "${REPO_ROOT}/ios/App/App/public"

  IOS_BUILD_NUM="$(node -e '
const v = (process.argv[1] || "1.0.0").replace(/^v/i, "").split("-")[0];
const [maj = 1, min = 0, pat = 0] = v.split(".").map((n) => parseInt(n, 10) || 0);
console.log(maj * 10000 + min * 100 + pat);
' "${APP_VERSION}")"
  if [[ -f "${REPO_ROOT}/ios/App/App.xcodeproj/project.pbxproj" ]]; then
    node -e '
const fs = require("fs");
const p = process.argv[1];
const vName = process.argv[2];
const vCode = process.argv[3];
let s = fs.readFileSync(p, "utf8");
s = s.replace(/MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${vName};`);
s = s.replace(/CURRENT_PROJECT_VERSION = [^;]+;/g, `CURRENT_PROJECT_VERSION = ${vCode};`);
fs.writeFileSync(p, s);
' "${REPO_ROOT}/ios/App/App.xcodeproj/project.pbxproj" "${APP_VERSION}" "${IOS_BUILD_NUM}"
  fi

  IOS_DD="$(mktemp -d -t opendict-ios-dd)"
  IPA_STAGE="$(mktemp -d -t opendict-ipa-stage)"
  cleanup_ios() {
    rm -rf "${IOS_DD}" "${IPA_STAGE}"
  }
  trap cleanup_ios EXIT

  log "Compiling iOS Release arm64 app (unsigned)"
  xcodebuild \
    -project "${REPO_ROOT}/ios/App/App.xcodeproj" \
    -scheme App \
    -configuration Release \
    -sdk iphoneos \
    -destination 'generic/platform=iOS' \
    -derivedDataPath "${IOS_DD}" \
    "IPHONEOS_DEPLOYMENT_TARGET=${IOS_DEPLOYMENT_TARGET}" \
    CODE_SIGNING_ALLOWED=NO \
    CODE_SIGNING_REQUIRED=NO \
    CODE_SIGN_IDENTITY="" \
    DEVELOPMENT_TEAM="" \
    build

  APP_BUNDLE="${IOS_DD}/Build/Products/Release-iphoneos/App.app"
  FINAL_IPA="${OUT_DIR}/openDict-v${APP_VERSION}-ios${ARTIFACT_SUFFIX}-unsigned.ipa"
  mkdir -p "${IPA_STAGE}/Payload"
  cp -R "${APP_BUNDLE}" "${IPA_STAGE}/Payload/App.app"
  rm -f "${FINAL_IPA}"
  (cd "${IPA_STAGE}" && zip -qry "${FINAL_IPA}" Payload)

  file "${IPA_STAGE}/Payload/App.app/App"
  cleanup_ios
  trap - EXIT
fi

if [[ "${EMBED_LOCAL_AI}" == "true" ]]; then
  log "Restoring clean public dist/ and Capacitor assets (scrubbing embedded local config from workspace)"
  OPENDICT_EMBED_LOCAL_CONFIG=0 pnpm build >/dev/null
  [[ -d "${REPO_ROOT}/android" ]] && pnpm exec cap sync android >/dev/null || true
  [[ -d "${REPO_ROOT}/ios" ]] && pnpm exec cap sync ios >/dev/null || true
  log "Personal local-AI package ready (NOT added to public SHA256SUMS.txt):"
  ls -lh "${OUT_DIR}"/*-local-ai* 2>/dev/null || ls -lh "${OUT_DIR}"
else
  log "Generating SHA256SUMS.txt"
  (
    cd "${OUT_DIR}"
    ARTIFACTS=()
    [[ -f "openDict-v${APP_VERSION}-android.apk" ]] && ARTIFACTS+=("openDict-v${APP_VERSION}-android.apk")
    [[ -f "openDict-v${APP_VERSION}-ios-unsigned.ipa" ]] && ARTIFACTS+=("openDict-v${APP_VERSION}-ios-unsigned.ipa")
    if [[ "${#ARTIFACTS[@]}" -gt 0 ]]; then
      shasum -a 256 "${ARTIFACTS[@]}" > SHA256SUMS.txt
      cat SHA256SUMS.txt
    fi
  )

  log "Mobile build artifacts ready in release-artifacts/"
  ls -lh "${OUT_DIR}"
fi
