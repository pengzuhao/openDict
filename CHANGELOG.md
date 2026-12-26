# Changelog

All notable changes to OpenDict will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
