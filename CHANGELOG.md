# Changelog

All notable changes to OpenDict will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.3.3] - 2026-12-30

### Fixed
- **Today Study Top Progress Strip Layout (`TodayStudyPage`)**: Keeps the chapter progress strip in a clean 2-row layout across mobile viewports, desktop mobile-frame (`480px`), and wide mode, and adds `shrink-0 whitespace-nowrap` to all chapter/progress/wordbook badges so CJK pills never wrap vertically character-by-character or get overlapped by the chapter dropdown.
- **Deterministic Pack Uninstall Unit Test (`packManager.test.ts`)**: Computes `updatedAt` relative to `createdAt` instead of hardcoding `2026-12-30T00:00:00.000Z` so CI stays green across system dates.

## [1.3.2] - 2026-12-30

### Changed
- **Quality-First TTS Routing with 60s Circuit Breaker (`src/core/audio.ts`)**: Prioritizes **Google TTS (`64kbps/24kHz`)** ahead of **Baidu TTS (`24kbps/16kHz`, bumped default speed to `spd=4` and `0.75x` to `spd=3`)** for sentence/story narration and as the first fallback after Youdao for words, with a 60s cooldown on Google failures so non-VPN devices switch instantly without stalling. Also prefers high-quality system voices (`Natural/Neural/Enhanced/Premium/Siri/Google/Daniel/Samantha/Serena`) in Web Speech fallback.

### Fixed
- **Commuter Radio Full Example Display & Card Sync (`CommuterRadioBar`, `TodayStudyPage`)**: Removes single-line `truncate` clipping so the full English example sentence (with target-word highlighting), full Chinese translation, and current-accent phonetic display cleanly; syncs the main study card to the active radio word (pausing auto-play during radio to avoid interrupting playback and leaving edit/detail modals undisturbed).

## [1.3.1] - 2026-12-30

### Added
- **4-Tier Sentence/Story TTS Failover & Chunked Narration (`src/core/audio.ts`, `src/core/nativeTts.ts`)**: Splits long sentences/paragraphs into `≤140`-character chunks with seamless progression and routes playback through **Baidu TTS → Google TTS → Capacitor Native TTS (`@capacitor-community/text-to-speech@6.1.0`) → Web Speech API**. Native Android/iOS fetches online MP3 bytes via `CapacitorHttp` (`blob` + `>512B` check) to avoid Referer blocking and supports full offline speech fallback.
- **No-Referrer & CSP Media Allowlist (`index.html`, `vite.config.ts`)**: Adds `<meta name="referrer" content="no-referrer" />` and allows `https://fanyi.baidu.com`, `https://translate.google.com`, and `blob:` in `PRODUCTION_CSP` `media-src`.

### Fixed
- **Commuter Radio Early Cutoff (`src/core/audio.ts`, `CommuterRadioBar`, `TodayStudyPage`, `WordbookPage`)**: Adds `rate` and `onEnd` support to `playWordAudio`, ensures `playbackRate` is re-applied inside `playing`, waits for actual `ended`/`onend` (with a safety timeout and fast skip on `{ ok: false }`) before advancing, and stabilizes `useEffect` dependencies to prevent `useLiveQuery` refreshes from restarting playback mid-word.
- **E2E Update Version Check (`tests/e2e/app.spec.ts`)**: Reads the current app version dynamically from `package.json` instead of hardcoding `v1.2.1`.

## [1.3.0] - 2026-12-30

### Added
- **Example Sentence Audio & Story Narration (`src/core/audio.ts`, `ExampleAudioRow`, `StoryReaderPanel`)**: Adds sentence-level UK/US playback with `0.75x / 1.0x` speed toggle, Youdao short-sentence → Web Speech fallback, target-word highlighting, `YouGlish` external reference links, and full-story / per-paragraph reading with active highlight.
- **Stacked Derivative Navigation & Custom Pack Collection (`WordDetailSheet`, `WordAttributesCard`, `WordAiPanel`, `src/core/wordActions.ts`)**: Makes derivative cards clickable across study, review, and AI panels with a multi-hop history stack and `← 返回` breadcrumb. Uncollected derivatives open a lightweight preview supporting one-tap AI 9-attribute enrichment and globally deduplicated collection into the `custom` pack.
- **Structured Mnemonics & On-Demand Ch.6+ Enrichment (`MnemonicCard`, `src/core/wordActions.ts`)**: Adds inline editable mnemonics (`词根拆解 / 谐音联想 / 形近辨析 / 我的助记`), amber highlight pinning for stubborn Wordbook entries (`lapses >= 2`), and one-tap AI enrichment for sparse Ch.6+ words without overwriting user mnemonics or progress. Propagates `mnemonic` and `chopped` cleanly across Gist v3 sync and pack uninstall/reinstall archives without leaking static dictionary bodies (`NN-13`).
- **Commuter Radio & One-Tap Chop Word (`CommuterRadioBar`, `src/core/srs.ts`, `TodayStudyPage`, `WordbookPage`, `ChaptersPage`)**: Adds a bottom mini player looping `word → meaning → example` with blind listening mode, speed toggle, and `Media Session` lock-screen controls; adds reversible one-tap「斩」word skipping with a 4s undo toast and chapter-list restoration.

### Fixed
- **Derivative Sheet Initial Stack (`WordDetailSheet`)**: Preserves the source root word when opening a sheet with both `word` and `initialDerivative`, resolving existing library entries so the return breadcrumb renders on the first hop.
- **Commuter Radio Positioning (`CommuterRadioBar`)**: Moves the floating radio bar cleanly above `bottom-nav` (`bottom-[calc(60px+env(safe-area-inset-bottom,0px))] z-[35]`) so controls are never intercepted by the navigation bar while staying below modals (`z-40`).

## [1.2.1] - 2026-12-29

### Fixed
- **Android / iOS Native Local Vocab Pack Loading (`src/core/nativeHttp.ts`, `src/core/packManager.ts`)**: Keeps relative paths (`./data/packs/...`) and same-origin bundled WebView assets on WebView `fetch()` instead of routing them into Java/Swift `CapacitorHttp`, eliminating `no protocol: ./data/packs/ielts-core/shard-01.json` on native mobile devices.
- **Byte-Exact Remote Pack Downloads on Native (`rawBytes: true`)**: Tries WebView `fetch()` first for SHA-256 verified remote shards and falls back to `CapacitorHttp` with `responseType: 'blob'` base64 decoding instead of `JSON.stringify` re-serialization, preserving exact SHA-256 checksums.
- **Update Check Fallback for Shared Mobile IPs (`src/core/appUpdate.ts`, `public/latest-release.json`)**: Automatically falls back to the GitHub Pages static `latest-release.json` when `api.github.com` returns `403`/`429` rate limits or fails temporarily.

## [1.2.0] - 2026-12-29

### Added
- **Scheme A Vertical Chapter Directory & Exam-Skill Filtering (`ChaptersPage`)**: Replaces horizontal scrolling chapter cards with a dual-segment (`章节目录 | 全部词表`) vertical directory, 5-pill IELTS exam-skill filter (`全部 / 听力 / 阅读 / 写作 / 口语`), status filter, 20-chapter collapsible buckets, inline chapter drill-down, `直达章号` with validation feedback, and custom word switcher entry.
- **4,000-Word IELTS Core + 4 On-Demand Specialty Packs (11,000 Unique Lemmas / 550 Chapters)**: Derived from MIT `skywind3000/ECDICT` with 100% UK IPA phonetics, pure headword lemma filtering (zero inflected plurals/participles), zero fabricated exam citations (`C15T2P3`), honest empty collocations/examples/derivatives, and SHA-256 verified shard downloads (`PackManagerDrawer`).
- **Gist v3 Slim Sync & Lossless `OpenDictDB` v3 Upgrade**: Syncs only user progress, notes, custom/edited words, and minimal wordbook fallbacks (never static dictionary bodies or secrets) while seamlessly preserving v2 backup imports and `archivedProgress` across uninstall/reinstall.

### Fixed
- **First-Visit Offline Zero-White-Screen PWA (`public/sw.js` + `vite.config.ts`)**: Pre-caches hashed Vite `./assets/*` shell bundles at build time (strictly excluding `/data/packs/*`) and silently degrades offline manifest fetches when `ielts-core` is already hydrated locally (no raw `Failed to fetch` banner).
- **Strict `packId` Isolation Across Edit, Uninstall, Import, Publish & Studio**: Adds independent `isUserEdited` flag decoupled from learning progress so edited words survive uninstall and Gist v3 sync; scopes `WordEditorModal` capacity checks, `StudioPage` / `StoryReaderPanel` / `CheckPlanPanel` / `DictationPanel` chapters, story cache keys, and Settings/Admin chapter counters by `(packId, chapter)`; routes new imported/published words into `packId: 'custom'`.
- **UI & Honesty Polish**: Shows truthful collapsed-card copy for sharded words without curated collocations/examples, labels phonetic-less audio buttons clearly (`美音` / `英音`), fixes truncated dropdown chapter titles, eliminates duplicate `<input type="search">` clear buttons, scrolls to top on tab switch, fixes mobile touch target sizes, and hides desktop layout toggle on phones.

## [1.1.1] - 2026-12-29

### Fixed
- **Spot-Check Wrong Answers Auto-Route to Wordbook**: Wrong answers across all 3 check-plan modes (`听音拼写` / `看英释义` / `看义拼写`) now immediately persist to the Wordbook (preserving existing SRS scheduling) with real-time badge updates and safe undo (`已自动加入生词本 · 撤销`).
- **Strict Batch Import Validation**: Rejects unseparated garbage strings and malformed hyphenated slugs during Dry-Run pre-check, shows scrollable line-numbered Chinese error details, and disables import when valid word count is 0.
- **Empty API Key Invite Guard**: Blocks minting `#cfg=` encrypted invite links when neither primary nor fallback API keys (nor cloud sync) are configured for non-Ollama providers, in both UI and crypto layer.
- **Admin Pipeline 404 Handling & Denoising**: Surfaces explicit Chinese middleware-unavailable notice on static-hosting `404` / non-JSON responses instead of silently swallowing errors or leaving stale candidate lists; filters noisy non-vocab tokens, separates English definitions from Chinese meaning fields, avoids misclassifying academic words as low-frequency, and prevents compact button text wrapping.
- **Global Story & Quiz Polish**: Resets story view cleanly to reading mode when switching types/demos (removing dead disabled `切回阅读`), clarifies partial progress wording (`含已学词：Ch.1 (x/20)`), removes extra spaces before punctuation after word chips, masks dictation preview targets, and unifies mode labels.
- **SM-2 First-Review Interval Separation**: Differentiates initial `模糊` (`1 天后`) and `认识` (`3 天后`) scheduling.

### Changed
- **Settings Page Reorganization & Desktop Default Wide View**: Places `学习偏好` and a single merged backup status bar at the top, collapses technical sections (`BYOK`, `GitHub Gist`, `批量导入与备份恢复`, `开发者与词库发布工具`) by default, links cloud auto-sync toggle state to its parent switch, softens crypto jargon, aligns default preset copy to ModelScope, and defaults `>= 1024px` desktop viewports to wide mode.
- **Mobile `390×844` Layout, Header & Modal Cleanup**: Always displays `OpenDict · 雅思` branding, moves the unlabeled database icon out of the learning header, hides desktop `Space` shortcut hints on touch/narrow viewports, widens chapter cards with 2-row `whitespace-nowrap` action buttons, wraps Wordbook filter pills with zero clipping, deduplicates detail-sheet CTA/badge, and fixes `WordEditorModal` sequential numbering (`1.`–`9.`).
- **PWA Cache Refresh**: Bumps Service Worker cache key to `opendict-pwa-v4` so iPhone/Web PWA users receive updates cleanly on next online relaunch.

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
