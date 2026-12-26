# Changelog

All notable changes to OpenDict will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-26

Initial open-source release of OpenDict — a local-first, Mobile-First (Capacitor 7 ready) IELTS core vocabulary trainer.

### Added
- **Built-in IELTS Core Vocabulary**: 100 curated high-frequency IELTS words organized across 5 thematic chapters (Environment, Technology, Education, Government, Health) with phonetics, collocations, examples, and `vt.`/`vi.` POS metadata.
- **Precise `vt.`/`vi.` POS Parser & Usage Warnings**: Parses compound POS tags (e.g., `vt.&vi.`), highlights transitive/intransitive usage patterns, and flags common direct-object mistakes.
- **SM-2 Spaced Repetition & Today Queue**: Daily review and new-word scheduling with `forgot` / `fuzzy` / `known` ratings, chapter progress tracking, dedicated Wordbook focus sessions, and desktop keyboard shortcuts (`Space`, `1`/`2`/`3`, `a`).
- **Dual UK/US Audio with Offline Fallback**: Online dictionary audio playback with seamless fallback to the browser Web Speech API when offline.
- **BYOK AI Studio & Version-Locked Cache**:
  - Supports OpenAI-compatible endpoints (OpenAI, DeepSeek, OpenRouter, etc.), Google Gemini, and keyless local Ollama.
  - Generates word etymology/collocation analysis, Band 7/8 paraphrases, chapter stories, IELTS-style news, and cross-chapter serial stories.
  - Persists versioned AI outputs locally in IndexedDB with version locking and curated offline demo entries out of the box.
- **Active Recall Quizzes**: Story/News/Serial Cloze tests, Audio Dictation, and Reverse Recall (definition & paraphrase prompts) with automatic wrong-word collection to Wordbook.
- **3,400+ Word Dry-Run Import & Privacy-First Backup**: RFC 4180 CSV, TXT (Tab / `|` / inline POS), and OpenDict JSON backup importer with pre-import validation preview, duplicate handling, CSV export, and API-key-stripped JSON backups by default.
- **Capacitor 7 Mobile Packaging & Quality Gates**: Relative asset bundling (`./assets/`), safe-area mobile layout, Vite + TypeScript + Vitest + Playwright dual-viewport (`390×844` & `1280×800`) verification via `./scripts/verify.sh`.
