import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  GitBranch,
  Layers,
  Loader2,
  Quote,
  Settings,
  Sparkles,
  Tag,
  Volume2,
} from 'lucide-react';
import { getSettings, normalizeWordId } from '../../db';
import { AiClientError } from '../../core/aiClient';
import {
  playSentenceAudio,
  playWordAudio,
  stopWordAudio,
  type AudioPlaybackRate,
} from '../../core/audio';
import { enrichWordInlineAndPersist } from '../../core/wordActions';
import type {
  AccentType,
  WordCollocationItem,
  WordDerivative,
  WordEntry,
  WordExampleItem,
} from '../../types';
import { WordAiPanel } from '../ai/WordAiPanel';
import { DualAudioButtons } from './AudioButton';
import { ExampleAudioRow } from './ExampleAudioRow';
import { MnemonicCard } from './MnemonicCard';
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
  /** Optional handler making derivative cards clickable for stacked navigation. */
  onSelectDerivative?: (derivative: WordDerivative) => void;
  /** Normalized IDs of words already present in local library (drives collected indicator dot). */
  allWordIds?: ReadonlySet<string>;
  /** Highlight the mnemonic card with a soft amber stubborn-word treatment (`lapses >= 2`). */
  highlightStubbornMnemonic?: boolean;
  /** Called after inline AI enrichment persists missing fields to IndexedDB. */
  onWordEnriched?: (word: WordEntry) => void;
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
  onSelectDerivative,
  allWordIds,
  highlightStubbornMnemonic = false,
  onWordEnriched,
}: WordAttributesCardProps) {
  const [internalAiOpen, setInternalAiOpen] = useState(false);
  const [playingTerm, setPlayingTerm] = useState<string | null>(null);
  const [sentenceRate, setSentenceRate] = useState<AudioPlaybackRate>(1);
  const [playingExampleIdx, setPlayingExampleIdx] = useState<number | null>(null);
  const [exampleErrorIdx, setExampleErrorIdx] = useState<number | null>(null);
  const [examplePlayError, setExamplePlayError] = useState<string | null>(null);
  const [enriching, setEnriching] = useState(false);
  const [enrichError, setEnrichError] = useState<{ message: string; hint?: string } | null>(null);

  const playReqSeqRef = useRef(0);
  const enrichAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      playReqSeqRef.current += 1;
      stopWordAudio();
      enrichAbortRef.current?.abort();
      enrichAbortRef.current = null;
    };
  }, []);

  // Stop sentence playback and abort stale enrichment when switching words
  useEffect(() => {
    playReqSeqRef.current += 1;
    stopWordAudio();
    setPlayingExampleIdx(null);
    setExampleErrorIdx(null);
    setExamplePlayError(null);
    setPlayingTerm(null);
    enrichAbortRef.current?.abort();
    enrichAbortRef.current = null;
    setEnriching(false);
    setEnrichError(null);
  }, [word.id]);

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
    playReqSeqRef.current += 1;
    setPlayingExampleIdx(null);
    setExampleErrorIdx(null);
    setExamplePlayError(null);
    setPlayingTerm(term);
    try {
      await playWordAudio(term, preferredAccent);
    } finally {
      if (mountedRef.current) {
        setPlayingTerm((prev) => (prev === term ? null : prev));
      }
    }
  };

  const handleToggleSentenceRate = () => {
    setSentenceRate((prev) => (prev === 1 ? 0.75 : 1));
  };

  const handleToggleExamplePlay = async (idx: number, sentence: string) => {
    if (playingExampleIdx === idx) {
      playReqSeqRef.current += 1;
      stopWordAudio();
      setPlayingExampleIdx(null);
      setExampleErrorIdx(null);
      setExamplePlayError(null);
      return;
    }

    const reqId = ++playReqSeqRef.current;
    setPlayingTerm(null);
    setExampleErrorIdx(null);
    setExamplePlayError(null);
    setPlayingExampleIdx(idx);

    const result = await playSentenceAudio(sentence, {
      accent: preferredAccent,
      rate: sentenceRate,
      onEnd: () => {
        if (mountedRef.current && playReqSeqRef.current === reqId) {
          setPlayingExampleIdx((prev) => (prev === idx ? null : prev));
        }
      },
    });

    if (!mountedRef.current || playReqSeqRef.current !== reqId) {
      return;
    }

    if (!result.ok) {
      setPlayingExampleIdx(null);
      if (result.error !== '播放已被新请求取代') {
        setExampleErrorIdx(idx);
        setExamplePlayError(result.error || '当前设备暂不支持在线或本地语音朗读');
      }
    }
  };

  const handleInlineEnrich = async () => {
    if (enriching) return;
    enrichAbortRef.current?.abort();
    const controller = new AbortController();
    enrichAbortRef.current = controller;

    setEnriching(true);
    setEnrichError(null);
    try {
      const settings = await getSettings();
      const updated = await enrichWordInlineAndPersist(word, settings.ai, {
        signal: controller.signal,
      });
      if (controller.signal.aborted || !mountedRef.current) return;
      onWordEnriched?.(updated);
    } catch (err) {
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        (err instanceof DOMException && err.name === 'AbortError') ||
        (err instanceof Error && err.name === 'AbortError')
      ) {
        return;
      }
      if (err instanceof AiClientError) {
        setEnrichError({ message: err.message, hint: err.hint });
      } else if (err instanceof Error) {
        setEnrichError({
          message: err.message || 'AI 补全失败，请检查模型配置或网络状态。',
          hint: '请前往「设置」检查 API Endpoint、模型名称与密钥配置。',
        });
      } else {
        setEnrichError({
          message: 'AI 补全出现未知错误。',
          hint: '请稍后重试或前往「设置」检查 AI 配置。',
        });
      }
    } finally {
      if (enrichAbortRef.current === controller) {
        enrichAbortRef.current = null;
        if (mountedRef.current) {
          setEnriching(false);
        }
      }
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

      {/* Mnemonic Note Card (right after meanings, before examples) */}
      <MnemonicCard word={word} highlightStubborn={highlightStubbornMnemonic} />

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
      {examples.length > 0 ? (
        <section className="space-y-2" data-testid="attr-examples">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-[var(--ink-muted)]">
            <Quote className="h-3.5 w-3.5" />
            例句用法
          </h3>
          <div className="space-y-2">
            {examples.map((ex, idx) => (
              <ExampleAudioRow
                key={idx}
                sentence={ex.sentence}
                translation={ex.translation}
                note={ex.note}
                targetWord={word.word}
                preferredAccent={preferredAccent}
                rate={sentenceRate}
                onToggleRate={handleToggleSentenceRate}
                isPlaying={playingExampleIdx === idx}
                onPlayToggle={() => void handleToggleExamplePlay(idx, ex.sentence)}
                playError={exampleErrorIdx === idx ? examplePlayError : null}
              />
            ))}
          </div>
        </section>
      ) : (
        <section className="space-y-2" data-testid="attr-examples">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-[var(--ink-muted)]">
            <Quote className="h-3.5 w-3.5" />
            例句用法
          </h3>
          <div className="space-y-3 rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-elevated)]/70 p-3.5 text-center">
            <p className="text-xs text-[var(--ink-muted)]">当前词条暂缺静态例句与助记</p>
            <button
              type="button"
              disabled={enriching}
              onClick={() => void handleInlineEnrich()}
              data-testid="btn-inline-enrich-word"
              className="inline-flex min-h-[44px] w-full touch-manipulation items-center justify-center gap-2 rounded-xl border border-[var(--brand-primary)]/40 bg-[var(--brand-soft)] px-3.5 py-2 text-xs font-semibold text-[var(--brand-ink)] transition-colors hover:border-[var(--brand-primary)] disabled:opacity-60 sm:w-auto"
            >
              {enriching ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4 shrink-0" />
              )}
              <span>{enriching ? 'AI 正在补全…' : 'AI 一键补全例句、派生与助记'}</span>
            </button>

            {enrichError && (
              <div
                role="alert"
                data-testid="inline-enrich-error"
                className="rounded-xl border border-rose-200 bg-rose-50/90 p-3 text-left text-xs text-rose-900 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-200"
              >
                <div className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="font-semibold break-words">{enrichError.message}</p>
                    {enrichError.hint && (
                      <p className="break-words text-rose-800/90 dark:text-rose-300/90">
                        {enrichError.hint}
                      </p>
                    )}
                    {onNavigateSettings && (
                      <button
                        type="button"
                        onClick={onNavigateSettings}
                        className="mt-1.5 inline-flex min-h-[40px] touch-manipulation items-center gap-1.5 rounded-lg border border-rose-300 bg-[var(--bg-card)] px-3 text-xs font-semibold text-rose-800 hover:bg-rose-50 dark:border-rose-700 dark:text-rose-200 dark:hover:bg-rose-950/60"
                      >
                        <Settings className="h-3.5 w-3.5 shrink-0" />
                        <span>前往设置</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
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
            {derivatives.map((item, idx) => {
              const normalizedId = normalizeWordId(item.word);
              const isCollected = Boolean(normalizedId && allWordIds?.has(normalizedId));
              const clickable = Boolean(onSelectDerivative);

              return (
                <div
                  key={`${item.word}-${idx}`}
                  data-testid={`derivative-item-${normalizedId}`}
                  {...(clickable
                    ? {
                        role: 'button' as const,
                        tabIndex: 0,
                        onClick: () => onSelectDerivative?.(item),
                        onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => {
                          if (e.target !== e.currentTarget) return;
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onSelectDerivative?.(item);
                          }
                        },
                      }
                    : {})}
                  className={`flex min-h-[44px] min-w-0 items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 transition-colors ${
                    clickable
                      ? 'cursor-pointer touch-manipulation hover:border-[var(--brand-primary)]/60 hover:bg-[var(--bg-card)] focus:border-[var(--brand-primary)] focus:outline-none'
                      : ''
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {clickable && (
                        <span
                          aria-label={isCollected ? '已收录' : '未收录'}
                          title={isCollected ? '本地词库已收录' : '本地词库暂未收录'}
                          className={`inline-block h-2 w-2 shrink-0 rounded-full ${
                            isCollected
                              ? 'bg-[var(--brand-primary)]'
                              : 'border border-[var(--border-strong)] bg-transparent'
                          }`}
                        />
                      )}
                      <span className="break-words text-xs font-bold text-[var(--ink-primary)]">
                        {item.word}
                      </span>
                      <PosBadge pos={item.pos} size="xs" />
                    </div>
                    <p className="mt-0.5 break-words text-xs text-[var(--ink-secondary)]">
                      {item.meaning}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    {clickable && (
                      <ChevronRight
                        className="h-4 w-4 shrink-0 text-[var(--ink-muted)]"
                        aria-hidden="true"
                      />
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handlePlayDerivative(item.word);
                      }}
                      aria-label={`播放派生词 ${item.word} 发音`}
                      className="flex h-10 w-10 shrink-0 touch-manipulation items-center justify-center rounded-xl text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--brand-ink)]"
                    >
                      <Volume2
                        className={`h-4 w-4 ${
                          playingTerm === item.word ? 'text-[var(--brand-primary-text)]' : ''
                        }`}
                      />
                    </button>
                  </div>
                </div>
              );
            })}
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
            <WordAiPanel
              word={word}
              onNavigateSettings={onNavigateSettings}
              onSelectDerivative={onSelectDerivative}
            />
          </div>
        )}
      </section>
    </div>
  );
}
