# Changelog

All notable changes to OpenDict will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.0] - 2026-12-28

### Added
- **In-App Update Checker & Manual Download (`AppUpdateCard` & `src/core/appUpdate.ts`)**:
  - Displays current app version (`v1.1.0`) and runtime platform (`Android 原生 App` / `iOS 原生 App` / `Web / PWA`) in Settings with one-tap **「检查更新」** against GitHub Releases.
  - Detects newer versions via strict SemVer comparison, validates download URLs against the repository's GitHub Release allowlist, and provides manual one-tap **「手动下载新版 APK / IPA」** + Release notes preview (plus gentle 24h silent check on native mobile app startup).
- **Native Capacitor HTTP Transport for AI Connectivity (`src/core/nativeHttp.ts`)**:
  - Automatically routes AI API requests through Capacitor's native `CapacitorHttp` stack on Android/iOS APK builds, eliminating WebView CORS preflight errors and mixed-content restrictions across ModelScope, Baidu Qianfan, DeepSeek, Gemini, OpenAI, custom relays, and local LAN Ollama.
- **In-App Encrypted Invite Link Paste/Import (`SettingsPage`)**:
  - Added **「粘贴激活链接」** right beside invite generation so Android APK users (without a browser address bar) can paste a `#cfg=...` encrypted invite link and unlock primary/fallback AI + optional Gist Cloud Sync in seconds.
- **BYOK AI Failover, Free China-Direct Presets & Per-Provider Key Vault**:
  - Built-in presets for **ModelScope (`Qwen/Qwen3.8-Flash-Next`)**, **ModelScope Backup (`DeepSeek-V4.1-Flash`)**, **Baidu Qianfan (`ernie-5.5-flash-preview`)**, DeepSeek, Gemini, and Ollama, with automatic failover on `429`/timeout/`5xx` and per-provider isolated API key storage.
- **GitHub Private Secret Gist Cloud Sync & v3 Revocable `#cfg=` Invites**:
  - Zero-server bidirectional sync to a private GitHub Secret Gist (always stripping API keys & tokens), persistent storage request, PBKDF2 600k + AES-256-GCM AAD v3 invite links with remote revocation list, strict production CSP, and gitignored local dev persistence (`opendict.local.json`).
- **Persistent Android Release Signing & Monotonic Version Sync (`scripts/build-mobile.sh`)**:
  - Automatically syncs Android `versionName`/`versionCode` and iOS `MARKETING_VERSION`/`CURRENT_PROJECT_VERSION` from `package.json`, and reuses a persistent local keystore (`~/.config/opendict/android-release.keystore`) so future manual APK downloads upgrade in-place without uninstalling.

## [1.0.0] - 2026-12-26

OpenDict V1 open-source release — a local-first, Mobile-First (Capacitor 7 ready) IELTS core vocabulary trainer aligned with the finalized V1 study, AI practice, and admin publishing architecture.

### Added
- **Two-Stage Learning Flow (Chapter Study → Wordbook Review)**:
  - **Stage 1 (20-Word Chapters)**: Structured 20-word chapter learning with one-tap `加入生词本` (Add to Wordbook) and `已学习` (Mark Learned) progression.
  - **Stage 2 (Wordbook Secondary Tagging & SM-2 Review)**: Dedicated Wordbook review sessions supporting secondary familiarity ratings (`忘记 / 模糊 / 认识`), SM-2 spaced repetition scheduling, and desktop keyboard shortcuts (`Space`, `1`/`2`/`3`, `a`).
- **9 Standard Word Attributes (`WordAttributesCard`)**:
  - Unified editorial word representation covering (1) letter breakdown, (2) UK/US phonetics & dual audio with Web Speech offline fallback, (3) precise POS tags (`vt.` / `vi.` / `n.` / `adj.` / `adv.` / `prep.`) with usage warnings, (4) Low / Medium / High frequency badges, (5) POS-grouped Chinese & English meanings, (6) high-frequency collocations, (7) contextual examples & translations, (8) derivatives with per-term audio, and (9) expandable AI explanation with version-locked cache.
- **AI Spot-Check Plan (`CheckPlanPanel` & `checkPlanEngine`)**:
  - Automated spot-check planner across learned chapters and Wordbook entries supporting 3 active-recall modes: **Audio-to-Spelling**, **English-to-Meaning**, and **Meaning-to-Spelling**, automatically routing missed words back to the Wordbook.
- **Chapter-End Dual AI Stories & Learned-Chapters Global Story (+ Cloze)**:
  - Generates two tailored chapter-end reading modes — **Usage-Linked Story** and **Current-Affairs Story** — plus a **Learned-Chapters Global Story** aggregating vocabulary across completed chapters.
  - Supports one-click **Cloze** tests, curated offline demo entries, and IndexedDB version-locked caching across OpenAI-compatible endpoints, Google Gemini, and keyless local Ollama.
- **Admin Word Publishing Console (`AdminPublishPage` & `server/publishPipelinePlugin.ts`)**:
  - Persistent **default-OFF** switch controlling GitHub repository vocabulary search via local Vite middleware.
  - **3-Source Cross-Verification** aggregating Free Dictionary, Wiktionary, and Datamuse with consensus indicators.
  - Full **9-attribute draft editor** and **20-word chapter publishing** directly into the local IndexedDB library.
- **Built-in Core Vocabulary, Dry-Run Import & Privacy-First Backup**:
  - 100 curated high-frequency IELTS words across 5 thematic chapters (20 words per chapter).
  - RFC 4180 CSV, TXT (Tab / `|` / inline POS), and JSON Dry-Run pre-check importer supporting 3,400+ words, CSV export, and API-key-stripped JSON backups by default.
- **Capacitor 7 Packaging & Automated Verification**:
  - Relative asset bundling (`./assets/`), safe-area mobile layout, and `./scripts/verify.sh` covering strict TypeScript checks, Vitest unit & performance tests, production build checks, and Playwright dual-viewport (`390×844` & `1280×800`) E2E tests.

### Fixed
- **UI, Data Integrity, Security & Capacitor Mobile Readiness Hardening**:
  - Polished mobile (`390×844`), dark-mode, and desktop 480px preview layouts with frame-bounded Story word popovers, an auto-collapsed Check Plan runner bar, collapsible Chapters filter drawer, ordered 1→9 `WordEditorModal` with sticky Save controls, untruncated header navigation, and preserved unsaved Settings drafts across theme changes.
  - Hardened local-first data integrity, audio/Capacitor offline fallbacks, SM-2/cloze/import-export edge cases, and Admin publishing security (explicit `X-OpenDict-Pipeline` middleware guard returning HTTP 403 when disabled, filtered GitHub candidate extraction, existing-word overwrite confirmation, and expanded Vitest + Playwright regression coverage).
