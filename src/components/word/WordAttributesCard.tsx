import { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  GitBranch,
  Layers,
  Quote,
  Sparkles,
  Tag,
  Volume2,
} from 'lucide-react';
import { playWordAudio } from '../../core/audio';
import type { AccentType, WordCollocationItem, WordEntry, WordExampleItem } from '../../types';
import { WordAiPanel } from '../ai/WordAiPanel';
import { DualAudioButtons } from './AudioButton';
import { FrequencyBadge, PosBadge, UsagePatternPill } from './PosBadge';

export interface WordAttributesCardProps {
  word: WordEntry;
  preferredAccent: AccentType;
  showPhonetics?: boolean;
  /** Render the UK/US pronunciation section inside the card (set false when already rendered in parent header). */
  showPronunciation?: boolean;
  /** Render POS tags next to letterStructure (set false to reduce badge repetition when meanings below already display POS badges). */
  showPosOverview?: boolean;
  /** Render the frequency badge next to letterStructure (set false when parent header already displays it). */
  showFrequencyBadge?: boolean;
  /** Show desktop keyboard shortcut badges (only in wide desktop layout). */
  showShortcutHints?: boolean;
  /** Controlled AI deep panel state (optional; falls back to internal state). */
  aiOpen?: boolean;
  onToggleAi?: () => void;
  onNavigateSettings?: () => void;
}

/**
 * Reusable, calm editorial renderer for OpenDict's 9 standard word attributes:
 * 1. 单词字母组成 (letterStructure)
 * 2. 美英发音 (phonetics + UK/US audio)
 * 3. 词性 (pos + vt./vi. usage patterns)
 * 4. 词频 (frequency: high / medium / low)
 * 5. 释义 (POS-grouped Chinese + English meanings)
 * 6. 高频词组 (collocations)
 * 7. 例句用法 (examples with Chinese translations)
 * 8. 词性派生 (derivatives)
 * 9. AI 释义 (published summary + expandable WordAiPanel)
 */
export function WordAttributesCard({
  word,
  preferredAccent,
  showPhonetics = true,
  showPronunciation = true,
  showPosOverview = true,
  showFrequencyBadge = true,
  showShortcutHints = false,
  aiOpen,
  onToggleAi,
  onNavigateSettings,
}: WordAttributesCardProps) {
  const [internalAiOpen, setInternalAiOpen] = useState(false);
  const [playingTerm, setPlayingTerm] = useState<string | null>(null);

  const isAiOpen = aiOpen !== undefined ? aiOpen : internalAiOpen;
  const handleToggleAi = () => {
    if (onToggleAi) {
      onToggleAi();
    } else {
      setInternalAiOpen((prev) => !prev);
    }
  };

  const letterStructure = word.letterStructure?.trim() || word.word;

  // Consolidate collocations: prefer dedicated word.collocations, fallback to posMeanings[].collocations
  const collocations: WordCollocationItem[] =
    word.collocations && word.collocations.length > 0
      ? word.collocations
      : word.posMeanings
          .flatMap((m) => m.collocations ?? [])
          .filter(Boolean)
          .map((phrase) => ({ phrase, meaning: '' }));

  // Consolidate examples: prefer dedicated word.examples, fallback to posMeanings[].example
  const examples: WordExampleItem[] =
    word.examples && word.examples.length > 0
      ? word.examples
      : word.posMeanings
          .filter((m) => typeof m.example === 'string' && m.example.trim().length > 0)
          .map((m) => ({
            sentence: m.example!.trim(),
            translation: '',
          }));

  const derivatives = word.derivatives ?? [];

  const handlePlayDerivative = async (term: string) => {
    setPlayingTerm(term);
    try {
      await playWordAudio(term, preferredAccent);
    } finally {
      setPlayingTerm((prev) => (prev === term ? null : prev));
    }
  };

  return (
    <div className="space-y-3" data-testid="word-attributes-card">
      {/* 1 & 3 & 4: Letter Structure + POS Overview + Frequency Strip */}
      <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <span className="text-[11px] font-semibold tracking-wide text-[var(--ink-muted)]">
              单词字母组成
            </span>
            <p
              className="mt-0.5 break-words font-mono text-sm font-semibold tracking-wide text-[var(--brand-ink)]"
              data-testid="attr-letter-structure"
            >
              {letterStructure}
            </p>
          </div>
          {(showFrequencyBadge || (showPosOverview && word.pos.length > 0)) && (
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              {showFrequencyBadge && <FrequencyBadge frequency={word.frequency} />}
              {showPosOverview &&
                word.pos.map((tag) => <PosBadge key={tag} pos={tag} size="xs" />)}
            </div>
          )}
        </div>

        {/* 2: UK / US Pronunciation (optional inline when not in parent header) */}
        {showPronunciation && (
          <div
            className="mt-3 border-t border-[var(--border-hairline)] pt-2.5"
            data-testid="attr-pronunciation"
          >
            <span className="mb-1.5 block text-[11px] font-semibold tracking-wide text-[var(--ink-muted)]">
              美英发音
            </span>
            <DualAudioButtons
              word={word.word}
              phonetics={word.phonetics}
              preferredAccent={preferredAccent}
              showPhonetics={showPhonetics}
            />
          </div>
        )}
      </div>

      {/* 3 & 5: POS + Usage Patterns + Meanings */}
      <section className="space-y-2" data-testid="attr-meanings">
        <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-[var(--ink-muted)]">
          <Tag className="h-3.5 w-3.5" />
          词性与释义
        </h3>
        <div className="space-y-2">
          {word.posMeanings.map((item, idx) => (
            <div
              key={`${item.pos}-${idx}`}
              className="space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3.5"
            >
              <div className="flex flex-wrap items-center gap-2">
                <PosBadge pos={item.pos} showHint />
                {item.pattern && (
                  <UsagePatternPill pos={item.pos} pattern={item.pattern} />
                )}
              </div>

              <p className="text-[15px] font-semibold leading-relaxed text-[var(--ink-primary)]">
                {item.meaning}
              </p>

              {item.englishDef && (
                <p className="text-xs leading-relaxed text-[var(--ink-secondary)]">
                  {item.englishDef}
                </p>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* 6: High-Frequency Collocations */}
      {collocations.length > 0 && (
        <section className="space-y-2" data-testid="attr-collocations">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-[var(--ink-muted)]">
            <Layers className="h-3.5 w-3.5" />
            高频词组
          </h3>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {collocations.map((col, idx) => (
              <div
                key={`${col.phrase}-${idx}`}
                className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2"
              >
                <p className="break-words text-xs font-semibold text-[var(--brand-ink)]">
                  {col.phrase}
                </p>
                {col.meaning && (
                  <p className="mt-0.5 text-xs leading-relaxed text-[var(--ink-secondary)]">
                    {col.meaning}
                  </p>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 7: Examples & Usage */}
      {examples.length > 0 && (
        <section className="space-y-2" data-testid="attr-examples">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-[var(--ink-muted)]">
            <Quote className="h-3.5 w-3.5" />
            例句用法
          </h3>
          <div className="space-y-2">
            {examples.map((ex, idx) => (
              <div
                key={idx}
                className="space-y-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3"
              >
                <p className="border-l-2 border-[var(--brand-primary)]/50 pl-2.5 text-xs font-medium leading-relaxed text-[var(--ink-primary)]">
                  {ex.sentence}
                </p>
                {ex.translation && (
                  <p className="pl-3 text-xs leading-relaxed text-[var(--ink-secondary)]">
                    {ex.translation}
                  </p>
                )}
                {ex.note && (
                  <p className="pl-3 text-[11px] leading-relaxed text-[var(--ink-muted)]">
                    用法提示：{ex.note}
                  </p>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 8: Derivatives */}
      {derivatives.length > 0 && (
        <section className="space-y-2" data-testid="attr-derivatives">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-[var(--ink-muted)]">
            <GitBranch className="h-3.5 w-3.5" />
            词性派生
          </h3>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {derivatives.map((item, idx) => (
              <div
                key={`${item.word}-${idx}`}
                className="flex min-w-0 items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="break-words text-xs font-bold text-[var(--ink-primary)]">
                      {item.word}
                    </span>
                    <PosBadge pos={item.pos} size="xs" />
                  </div>
                  <p className="mt-0.5 text-xs text-[var(--ink-secondary)]">
                    {item.meaning}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handlePlayDerivative(item.word)}
                  aria-label={`播放派生词 ${item.word} 发音`}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--brand-ink)]"
                >
                  <Volume2
                    className={`h-4 w-4 ${
                      playingTerm === item.word ? 'text-[var(--brand-primary-text)]' : ''
                    }`}
                  />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Personal Notes (if any) */}
      {word.notes && (
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/60 p-3 text-xs leading-relaxed text-[var(--ink-secondary)]">
          <span className="font-semibold text-[var(--ink-primary)]">个人笔记：</span>
          {word.notes}
        </div>
      )}

      {/* 9: AI Explanation Summary + Expandable Deep WordAiPanel */}
      <section
        className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)]"
        data-testid="attr-ai-explanation"
      >
        <div className="p-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ink-primary)]">
            <Sparkles className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
            AI 释义与记忆要点
          </div>
          {word.aiExplanation ? (
            <p className="mt-1.5 break-words text-xs leading-relaxed text-[var(--ink-secondary)]">
              {word.aiExplanation}
            </p>
          ) : (
            <p className="mt-1 text-xs text-[var(--ink-muted)]">
              展开下方 AI 深度解析，查看词根词缀、同词性 Band 7–8+ 高分平替与版本锁定。
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={handleToggleAi}
          aria-expanded={isAiOpen}
          data-testid="btn-toggle-ai-panel"
          className="flex min-h-[44px] w-full items-center justify-between gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-card)]/70 px-3 py-2 text-left text-xs font-semibold text-[var(--brand-ink)] hover:bg-[var(--bg-subtle)]/70"
        >
          <span className="inline-flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
            {isAiOpen ? '收起 AI 深度解析与高分平替' : '展开 AI 深度解析与高分平替'}
            {showShortcutHints && (
              <kbd className="ml-1 hidden rounded border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 py-0.5 font-mono text-[10px] font-normal text-[var(--ink-muted)] md:inline">
                D
              </kbd>
            )}
          </span>
          {isAiOpen ? (
            <ChevronUp className="h-4 w-4 text-[var(--ink-muted)]" />
          ) : (
            <ChevronDown className="h-4 w-4 text-[var(--ink-muted)]" />
          )}
        </button>

        {isAiOpen && (
          <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-card)] p-3">
            <WordAiPanel word={word} onNavigateSettings={onNavigateSettings} />
          </div>
        )}
      </section>
    </div>
  );
}
