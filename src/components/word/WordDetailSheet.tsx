import { useCallback, useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertCircle,
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  BookOpen,
  Calendar,
  CheckCircle2,
  ChevronRight,
  FolderPlus,
  Loader2,
  Pencil,
  Settings,
  Sparkles,
  X,
} from 'lucide-react';
import { db, getSettings, normalizeWordId } from '../../db';
import { AiClientError } from '../../core/aiClient';
import { enrichWordAttributesWithAi } from '../../core/aiCacheService';
import { stopWordAudio } from '../../core/audio';
import { normalizePosToken } from '../../core/posParser';
import { recordWordbookReview, toggleWordbookMembership } from '../../core/srs';
import {
  collectDerivativeToCustomPack,
  findWordByDerivativeTerm,
} from '../../core/wordActions';
import {
  TOPIC_LABELS,
  type AccentType,
  type AdminDraftWordAttributes,
  type ReviewRating,
  type StoryMode,
  type WordDerivative,
  type WordEntry,
} from '../../types';
import { DualAudioButtons } from './AudioButton';
import { BookStatusBadge, FrequencyBadge, PosBadge } from './PosBadge';
import { WordAttributesCard } from './WordAttributesCard';

export interface WordDetailSheetProps {
  word: WordEntry | null;
  preferredAccent: AccentType;
  showPhonetics?: boolean;
  initialDerivative?: WordDerivative | null;
  allWordIds?: ReadonlySet<string>;
  onClose: () => void;
  onEdit?: (word: WordEntry) => void;
  onOpenChapterStory?: (chapter: number, mode?: StoryMode) => void;
  onNavigateSettings?: () => void;
  onWordEnriched?: (word: WordEntry) => void;
}

type DetailFrame =
  | { kind: 'word'; wordId: string }
  | { kind: 'derivative'; derivative: WordDerivative };

function computeRootKey(
  word: WordEntry | null,
  initialDerivative?: WordDerivative | null,
): string {
  const wKey = word ? `w:${word.id}` : '';
  const dKey =
    initialDerivative && initialDerivative.word.trim()
      ? `d:${normalizeWordId(initialDerivative.word)}`
      : '';
  if (wKey && dKey) return `${wKey}->${dKey}`;
  return dKey || wKey;
}

function buildInitialStack(
  word: WordEntry | null,
  initialDerivative?: WordDerivative | null,
): DetailFrame[] {
  const frames: DetailFrame[] = [];
  if (word) {
    frames.push({ kind: 'word', wordId: word.id });
  }
  if (initialDerivative && initialDerivative.word.trim()) {
    const termId = normalizeWordId(initialDerivative.word);
    if (!word || normalizeWordId(word.word) !== termId) {
      frames.push({ kind: 'derivative', derivative: initialDerivative });
    }
  }
  return frames;
}

function renderDerivativePosChip(rawPos: string) {
  const normalized = normalizePosToken(rawPos);
  if (normalized) {
    return <PosBadge pos={normalized} size="xs" />;
  }
  return (
    <span className="inline-flex shrink-0 items-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--ink-secondary)]">
      {rawPos}
    </span>
  );
}

export function WordDetailSheet({
  word,
  preferredAccent,
  showPhonetics = true,
  initialDerivative = null,
  allWordIds,
  onClose,
  onEdit,
  onOpenChapterStory,
  onNavigateSettings,
  onWordEnriched,
}: WordDetailSheetProps) {
  const rootKey = computeRootKey(word, initialDerivative);
  const isOpen = rootKey.length > 0;

  const [stackState, setStackState] = useState<{ rootKey: string; frames: DetailFrame[] }>(() => ({
    rootKey,
    frames: buildInitialStack(word, initialDerivative),
  }));

  const [updatingRating, setUpdatingRating] = useState<ReviewRating | null>(null);
  const [togglingWordbook, setTogglingWordbook] = useState(false);

  // Uncollected derivative preview state
  const [derivativeEnriched, setDerivativeEnriched] =
    useState<Partial<AdminDraftWordAttributes> | null>(null);
  const [derivativeEnriching, setDerivativeEnriching] = useState(false);
  const [derivativeCollecting, setDerivativeCollecting] = useState(false);
  const [derivativeError, setDerivativeError] = useState<{
    message: string;
    hint?: string;
  } | null>(null);

  const cachedWordsRef = useRef<Map<string, WordEntry>>(new Map());
  const bodyScrollRef = useRef<HTMLDivElement | null>(null);
  const navSeqRef = useRef(0);
  const enrichAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  if (word) {
    cachedWordsRef.current.set(word.id, word);
  }

  const frames =
    stackState.rootKey === rootKey
      ? stackState.frames
      : buildInitialStack(word, initialDerivative);

  const activeFrame = frames.length > 0 ? frames[frames.length - 1] : null;
  const activeWordId = activeFrame?.kind === 'word' ? activeFrame.wordId : null;
  const activeDerivativeTerm =
    activeFrame?.kind === 'derivative' ? normalizeWordId(activeFrame.derivative.word) : '';

  const liveWord = useLiveQuery(
    () => (activeWordId ? db.words.get(activeWordId) : undefined),
    [activeWordId],
  );

  const activeWord: WordEntry | null = activeWordId
    ? (liveWord ??
        (word && word.id === activeWordId ? word : undefined) ??
        cachedWordsRef.current.get(activeWordId) ??
        null)
    : null;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      navSeqRef.current += 1;
      enrichAbortRef.current?.abort();
      enrichAbortRef.current = null;
      stopWordAudio();
    };
  }, []);

  // Reset stack and stop audio whenever root word / initialDerivative changes or sheet closes
  useEffect(() => {
    const reqSeq = ++navSeqRef.current;
    let cancelled = false;
    enrichAbortRef.current?.abort();
    enrichAbortRef.current = null;
    stopWordAudio();

    setStackState({
      rootKey,
      frames: buildInitialStack(word, initialDerivative),
    });
    setDerivativeEnriched(null);
    setDerivativeEnriching(false);
    setDerivativeCollecting(false);
    setDerivativeError(null);
    setUpdatingRating(null);
    setTogglingWordbook(false);

    if (bodyScrollRef.current) {
      bodyScrollRef.current.scrollTop = 0;
    }

    // Resolve initialDerivative against local IndexedDB so already-collected
    // derivatives open as full word frames instead of uncollected previews.
    if (initialDerivative && initialDerivative.word.trim()) {
      const targetId = normalizeWordId(initialDerivative.word);
      void findWordByDerivativeTerm(initialDerivative.word).then((found) => {
        if (cancelled || !mountedRef.current || navSeqRef.current !== reqSeq || !found) {
          return;
        }
        cachedWordsRef.current.set(found.id, found);
        setStackState((prev) => {
          if (prev.rootKey !== rootKey) return prev;
          const idx = prev.frames.findIndex(
            (frame) =>
              frame.kind === 'derivative' &&
              normalizeWordId(frame.derivative.word) === targetId,
          );
          if (idx < 0) return prev;
          const nextFrames = prev.frames.slice();
          nextFrames[idx] = { kind: 'word', wordId: found.id };
          return {
            rootKey,
            frames: nextFrames,
          };
        });
      });
    }

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rootKey]);

  // Reset derivative preview state when switching between derivative frames
  useEffect(() => {
    enrichAbortRef.current?.abort();
    enrichAbortRef.current = null;
    setDerivativeEnriched(null);
    setDerivativeEnriching(false);
    setDerivativeCollecting(false);
    setDerivativeError(null);
  }, [activeDerivativeTerm]);

  const handleClose = useCallback(() => {
    navSeqRef.current += 1;
    enrichAbortRef.current?.abort();
    enrichAbortRef.current = null;
    stopWordAudio();
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, handleClose]);

  const getFrameLabel = (frame: DetailFrame): string => {
    if (frame.kind === 'derivative') return frame.derivative.word;
    if (word && word.id === frame.wordId) return word.word;
    return cachedWordsRef.current.get(frame.wordId)?.word ?? frame.wordId;
  };

  const scrollBodyToTop = () => {
    if (bodyScrollRef.current) {
      bodyScrollRef.current.scrollTop = 0;
    }
  };

  const handlePopToIndex = (targetIdx: number) => {
    if (targetIdx < 0 || targetIdx >= frames.length - 1) return;
    navSeqRef.current += 1;
    stopWordAudio();
    setStackState((prev) => {
      const current =
        prev.rootKey === rootKey ? prev.frames : buildInitialStack(word, initialDerivative);
      return {
        rootKey,
        frames: current.slice(0, targetIdx + 1),
      };
    });
    scrollBodyToTop();
  };

  const handleBack = () => {
    if (frames.length <= 1) return;
    handlePopToIndex(frames.length - 2);
  };

  const handleSelectDerivative = async (derivative: WordDerivative) => {
    const cleanTerm = derivative.word.trim();
    const targetId = normalizeWordId(cleanTerm);
    if (!targetId) return;

    const reqSeq = ++navSeqRef.current;
    stopWordAudio();

    const found = await findWordByDerivativeTerm(cleanTerm);
    if (!mountedRef.current || navSeqRef.current !== reqSeq) {
      return;
    }

    if (found) {
      cachedWordsRef.current.set(found.id, found);
    }

    setStackState((prev) => {
      const current =
        prev.rootKey === rootKey ? prev.frames : buildInitialStack(word, initialDerivative);
      const top = current[current.length - 1];

      if (found) {
        if (top && top.kind === 'word' && top.wordId === found.id) {
          return prev;
        }
        return {
          rootKey,
          frames: [...current, { kind: 'word', wordId: found.id }],
        };
      }

      if (
        top &&
        top.kind === 'derivative' &&
        normalizeWordId(top.derivative.word) === targetId
      ) {
        return prev;
      }
      return {
        rootKey,
        frames: [...current, { kind: 'derivative', derivative }],
      };
    });

    scrollBodyToTop();
  };

  const handleToggleWordbook = async () => {
    if (!activeWord || togglingWordbook) return;
    setTogglingWordbook(true);
    try {
      await toggleWordbookMembership(activeWord.id);
    } finally {
      if (mountedRef.current) {
        setTogglingWordbook(false);
      }
    }
  };

  const handleRate = async (rating: ReviewRating) => {
    if (
      !activeWord ||
      !activeWord.inWordbook ||
      activeWord.bookStatus === rating ||
      updatingRating !== null
    ) {
      return;
    }
    setUpdatingRating(rating);
    try {
      await recordWordbookReview(activeWord.id, rating);
    } finally {
      if (mountedRef.current) {
        setUpdatingRating(null);
      }
    }
  };

  const handleEnrichDerivative = async (derivative: WordDerivative) => {
    if (derivativeEnriching || derivativeCollecting) return;
    enrichAbortRef.current?.abort();
    const controller = new AbortController();
    enrichAbortRef.current = controller;

    setDerivativeEnriching(true);
    setDerivativeError(null);
    try {
      const settings = await getSettings();
      const normalizedPos = normalizePosToken(String(derivative.pos ?? ''));
      const partial: Partial<AdminDraftWordAttributes> = {
        word: derivative.word.trim(),
        ...(normalizedPos
          ? {
              pos: [normalizedPos],
              posMeanings: [
                {
                  pos: normalizedPos,
                  meaning: derivative.meaning?.trim() || '待补全释义',
                },
              ],
            }
          : {}),
      };

      const enriched = await enrichWordAttributesWithAi(
        derivative.word.trim(),
        partial,
        settings.ai,
        controller.signal,
      );
      if (controller.signal.aborted || !mountedRef.current) return;
      setDerivativeEnriched(enriched);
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
        setDerivativeError({ message: err.message, hint: err.hint });
      } else if (err instanceof Error) {
        setDerivativeError({
          message: err.message || 'AI 补全失败，请检查模型配置或网络状态。',
          hint: '请前往「设置」检查 API Endpoint、模型名称与密钥配置。',
        });
      } else {
        setDerivativeError({
          message: 'AI 补全出现未知错误。',
          hint: '请稍后重试或前往「设置」检查 AI 配置。',
        });
      }
    } finally {
      if (enrichAbortRef.current === controller) {
        enrichAbortRef.current = null;
        if (mountedRef.current) {
          setDerivativeEnriching(false);
        }
      }
    }
  };

  const handleCollectDerivative = async (derivative: WordDerivative) => {
    if (derivativeCollecting || derivativeEnriching) return;
    setDerivativeCollecting(true);
    setDerivativeError(null);
    try {
      const result = await collectDerivativeToCustomPack(derivative, {
        enriched: derivativeEnriched ?? undefined,
        addToWordbook: true,
      });
      if (!mountedRef.current) return;
      cachedWordsRef.current.set(result.word.id, result.word);
      stopWordAudio();
      // Replace the current top derivative frame in place with the newly collected word frame
      setStackState((prev) => {
        const current =
          prev.rootKey === rootKey ? prev.frames : buildInitialStack(word, initialDerivative);
        if (current.length === 0) {
          return { rootKey, frames: [{ kind: 'word', wordId: result.word.id }] };
        }
        const nextFrames = current.slice();
        nextFrames[nextFrames.length - 1] = { kind: 'word', wordId: result.word.id };
        return { rootKey, frames: nextFrames };
      });
      onWordEnriched?.(result.word);
      scrollBodyToTop();
    } catch (err) {
      if (!mountedRef.current) return;
      setDerivativeError({
        message:
          err instanceof Error && err.message
            ? `收录失败：${err.message}`
            : '收录派生词失败，请稍后重试。',
      });
    } finally {
      if (mountedRef.current) {
        setDerivativeCollecting(false);
      }
    }
  };

  if (!isOpen || !activeFrame) {
    return null;
  }

  const dialogLabel =
    activeFrame.kind === 'word'
      ? `${activeWord?.word ?? activeFrame.wordId} 词条详情`
      : `${activeFrame.derivative.word} 派生词预览`;

  const isLearned = activeWord
    ? Boolean(activeWord.learnedInChapter) ||
      Boolean(activeWord.chopped) ||
      (activeWord.inWordbook && activeWord.bookStatus !== 'new')
    : false;

  const prevFrame = frames.length > 1 ? frames[frames.length - 2] : null;

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/45 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={dialogLabel}
      data-testid="word-detail-sheet"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div className="flex max-h-[90dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-2xl sm:rounded-2xl">
        {/* Top drag handle on mobile */}
        <div className="flex justify-center pt-2 sm:hidden">
          <div className="h-1 w-10 rounded-full bg-[var(--border-strong)]" />
        </div>

        {/* Sticky Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-3">
          {activeFrame.kind === 'word' && activeWord ? (
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-oxford break-words text-2xl font-bold tracking-tight text-[var(--ink-primary)]">
                  {activeWord.word}
                </h2>
                <FrequencyBadge frequency={activeWord.frequency} />
                {activeWord.inWordbook ? (
                  <BookStatusBadge status={activeWord.bookStatus} inWordbook />
                ) : isLearned ? (
                  <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" />
                    已学
                  </span>
                ) : (
                  <span className="inline-flex items-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-muted)]">
                    未学
                  </span>
                )}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--ink-muted)]">
                <span>第 {activeWord.chapter} 章</span>
                {activeWord.topics.slice(0, 3).map((topic) => (
                  <span
                    key={topic}
                    className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--ink-secondary)]"
                  >
                    {TOPIC_LABELS[topic]}
                  </span>
                ))}
              </div>
            </div>
          ) : (
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-oxford break-words text-2xl font-bold tracking-tight text-[var(--ink-primary)]">
                  {activeFrame.kind === 'derivative'
                    ? activeFrame.derivative.word
                    : activeFrame.wordId}
                </h2>
                {activeFrame.kind === 'derivative' && (
                  <span className="inline-flex items-center rounded-md border border-dashed border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-secondary)]">
                    暂未收录
                  </span>
                )}
              </div>
              {activeFrame.kind === 'derivative' && (
                <p className="mt-1 text-xs text-[var(--ink-muted)]">派生词轻量预览</p>
              )}
            </div>
          )}

          <div className="flex shrink-0 items-center gap-1">
            {activeFrame.kind === 'word' && activeWord?.inWordbook && (
              <button
                type="button"
                disabled={togglingWordbook}
                onClick={() => void handleToggleWordbook()}
                aria-label="移出生词本"
                title="移出生词本"
                data-testid="detail-bookmark-btn"
                className="flex h-11 w-11 items-center justify-center rounded-xl border border-amber-300 bg-amber-50 text-amber-700 transition-colors dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-300"
              >
                <BookmarkCheck className="h-5 w-5" />
              </button>
            )}
            {activeFrame.kind === 'word' && activeWord && onEdit && (
              <button
                type="button"
                onClick={() => onEdit(activeWord)}
                aria-label="编辑词条与 9 项属性"
                data-testid="detail-edit-btn"
                className="flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--border-hairline)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
              >
                <Pencil className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={handleClose}
              aria-label="关闭详情"
              data-testid="detail-close-btn"
              className="flex h-11 w-11 items-center justify-center rounded-xl text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Sticky Breadcrumb Bar when stack depth > 1 */}
        {frames.length > 1 && prevFrame && (
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-1.5">
            <button
              type="button"
              onClick={handleBack}
              data-testid="detail-breadcrumb-back"
              className="inline-flex min-h-[40px] shrink-0 touch-manipulation items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-xs font-semibold text-[var(--brand-ink)] transition-colors hover:border-[var(--brand-primary)]"
            >
              <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
              <span className="max-w-[160px] truncate">返回 {getFrameLabel(prevFrame)}</span>
            </button>

            <nav
              aria-label="词条浏览路径"
              className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-0.5 text-[11px] text-[var(--ink-muted)]"
            >
              {frames.map((frame, idx) => {
                const label = getFrameLabel(frame);
                const isLast = idx === frames.length - 1;
                return (
                  <div key={`${frame.kind}-${idx}-${label}`} className="flex shrink-0 items-center gap-1">
                    {idx > 0 && <ChevronRight className="h-3 w-3 shrink-0 opacity-60" />}
                    {isLast ? (
                      <span className="max-w-[120px] truncate font-semibold text-[var(--ink-primary)]">
                        {label}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handlePopToIndex(idx)}
                        className="min-h-[32px] max-w-[110px] truncate rounded px-1.5 text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--brand-ink)]"
                      >
                        {label}
                      </button>
                    )}
                  </div>
                );
              })}
            </nav>
          </div>
        )}

        {/* Scrollable Body */}
        <div
          ref={bodyScrollRef}
          className="flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 safe-bottom"
        >
          {activeFrame.kind === 'word' ? (
            activeWord ? (
              <>
                {/* Stage B Gate: Secondary Rating ONLY when in Wordbook */}
                {activeWord.inWordbook ? (
                  <div
                    className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3"
                    data-testid="detail-wordbook-rating-section"
                  >
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
                      <span className="inline-flex items-center gap-1 font-medium text-[var(--ink-secondary)]">
                        <Calendar className="h-3.5 w-3.5" />
                        生词本二次打标
                        {activeWord.bookStatus !== 'new' && ` · 下次复习 ${activeWord.srs.dueDate}`}
                      </span>
                      <span>
                        {activeWord.bookStatus === 'new'
                          ? '尚未打标'
                          : `间隔 ${activeWord.srs.intervalDays} 天 · 遗忘 ${activeWord.srs.lapses} 次`}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          {
                            rating: 'forgot',
                            label: '忘记',
                            activeClass:
                              'border-rose-400 bg-rose-50 text-rose-800 dark:border-rose-600 dark:bg-rose-950/60 dark:text-rose-200',
                          },
                          {
                            rating: 'fuzzy',
                            label: '模糊',
                            activeClass:
                              'border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-600 dark:bg-amber-950/60 dark:text-amber-200',
                          },
                          {
                            rating: 'known',
                            label: '认识',
                            activeClass:
                              'border-emerald-400 bg-emerald-50 text-emerald-800 dark:border-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-200',
                          },
                        ] as const
                      ).map((item) => {
                        const isActive = activeWord.bookStatus === item.rating;
                        return (
                          <button
                            key={item.rating}
                            type="button"
                            disabled={updatingRating !== null}
                            aria-pressed={isActive}
                            onClick={() => void handleRate(item.rating)}
                            data-testid={`detail-rate-${item.rating}`}
                            className={`min-h-[44px] rounded-xl border text-xs font-semibold transition-colors ${
                              isActive
                                ? item.activeClass
                                : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)]'
                            }`}
                          >
                            {item.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={togglingWordbook}
                    onClick={() => void handleToggleWordbook()}
                    data-testid="detail-add-wordbook-cta"
                    className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-amber-300/90 bg-amber-50/70 px-3.5 py-2.5 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-50 dark:border-amber-700/80 dark:bg-amber-950/40 dark:text-amber-200"
                  >
                    <Bookmark className="h-4 w-4 shrink-0" />
                    <span>加入生词本（加入后可在生词本复习二次打标）</span>
                  </button>
                )}

                {/* Complete 9 Standard Attributes */}
                <WordAttributesCard
                  word={activeWord}
                  preferredAccent={preferredAccent}
                  showPhonetics={showPhonetics}
                  showPronunciation
                  showPosOverview={false}
                  showFrequencyBadge={false}
                  onNavigateSettings={onNavigateSettings}
                  onSelectDerivative={(d) => void handleSelectDerivative(d)}
                  allWordIds={allWordIds}
                  highlightStubbornMnemonic={(activeWord.srs?.lapses ?? 0) >= 2}
                  onWordEnriched={onWordEnriched}
                />

                {/* Quick Jump to Chapter Story */}
                {onOpenChapterStory && (
                  <div className="flex justify-end pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        handleClose();
                        onOpenChapterStory(activeWord.chapter, 'chapter_story');
                      }}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3.5 text-xs font-semibold text-[var(--brand-ink)] hover:border-[var(--brand-primary)]"
                    >
                      <BookOpen className="h-3.5 w-3.5" />
                      去第 {activeWord.chapter} 章用法故事
                    </button>
                  </div>
                )}
              </>
            ) : (
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-6 text-center text-xs text-[var(--ink-muted)]">
                正在读取词条详情…
              </div>
            )
          ) : (
            <div className="space-y-4" data-testid="derivative-preview-card">
              <div className="space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-oxford break-words text-xl font-bold text-[var(--ink-primary)]">
                    {activeFrame.derivative.word}
                  </span>
                  {renderDerivativePosChip(String(activeFrame.derivative.pos ?? ''))}
                </div>

                {activeFrame.derivative.meaning && (
                  <p className="break-words text-sm font-semibold leading-relaxed text-[var(--ink-primary)]">
                    {activeFrame.derivative.meaning}
                  </p>
                )}

                <div className="border-t border-[var(--border-hairline)] pt-3">
                  <span className="mb-1.5 block text-[11px] font-semibold tracking-wide text-[var(--ink-muted)]">
                    美英发音
                  </span>
                  <DualAudioButtons
                    word={activeFrame.derivative.word}
                    phonetics={derivativeEnriched?.phonetics ?? {}}
                    preferredAccent={preferredAccent}
                    showPhonetics={showPhonetics}
                  />
                </div>

                <p className="rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-card)] px-3 py-2 text-xs leading-relaxed text-[var(--ink-muted)]">
                  本地词库暂未收录该派生词。可先通过 AI 补全 9 项标准属性，再一键收录到自定义词库并加入生词本。
                </p>
              </div>

              {/* Preview of AI enriched attributes before collecting */}
              {derivativeEnriched && (
                <div
                  className="space-y-2 rounded-xl border border-[var(--brand-primary)]/30 bg-[var(--brand-soft)]/50 p-3.5 text-xs"
                  data-testid="derivative-enriched-preview"
                >
                  <div className="flex items-center gap-1.5 font-semibold text-[var(--brand-ink)]">
                    <Sparkles className="h-3.5 w-3.5 shrink-0" />
                    <span>已完成 AI 预补全（点击下方收录即可保存完整 9 属性）</span>
                  </div>
                  {derivativeEnriched.letterStructure && (
                    <p className="break-words font-mono text-[11px] text-[var(--ink-secondary)]">
                      构词：{derivativeEnriched.letterStructure}
                    </p>
                  )}
                  {derivativeEnriched.posMeanings && derivativeEnriched.posMeanings.length > 0 && (
                    <div className="space-y-1">
                      {derivativeEnriched.posMeanings.slice(0, 3).map((pm, idx) => (
                        <div key={`${pm.pos}-${idx}`} className="flex flex-wrap items-baseline gap-1.5">
                          <PosBadge pos={pm.pos} size="xs" />
                          <span className="break-words text-[var(--ink-primary)]">{pm.meaning}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2 text-[11px] text-[var(--ink-muted)]">
                    <span>高频词组 {derivativeEnriched.collocations?.length ?? 0} 条</span>
                    <span>例句 {derivativeEnriched.examples?.length ?? 0} 条</span>
                    <span>派生 {derivativeEnriched.derivatives?.length ?? 0} 个</span>
                  </div>
                  {derivativeEnriched.aiExplanation && (
                    <p className="break-words leading-relaxed text-[var(--ink-secondary)]">
                      {derivativeEnriched.aiExplanation}
                    </p>
                  )}
                </div>
              )}

              {/* Honest inline error banner */}
              {derivativeError && (
                <div
                  role="alert"
                  data-testid="derivative-error-banner"
                  className="rounded-xl border border-rose-200 bg-rose-50/90 p-3 text-xs text-rose-900 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-200"
                >
                  <div className="flex items-start gap-2">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="font-semibold break-words">{derivativeError.message}</p>
                      {derivativeError.hint && (
                        <p className="break-words text-rose-800/90 dark:text-rose-300/90">
                          {derivativeError.hint}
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

              {/* Action buttons */}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={derivativeEnriching || derivativeCollecting}
                  onClick={() => void handleEnrichDerivative(activeFrame.derivative)}
                  data-testid="derivative-enrich-btn"
                  className="inline-flex min-h-[44px] w-full touch-manipulation items-center justify-center gap-2 rounded-xl border border-[var(--brand-primary)]/40 bg-[var(--brand-soft)] px-3.5 py-2.5 text-xs font-semibold text-[var(--brand-ink)] transition-colors hover:border-[var(--brand-primary)] disabled:opacity-60"
                >
                  {derivativeEnriching ? (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                  ) : (
                    <Sparkles className="h-4 w-4 shrink-0" />
                  )}
                  <span>{derivativeEnriching ? 'AI 补全中…' : 'AI 补全 9 属性'}</span>
                </button>

                <button
                  type="button"
                  disabled={derivativeCollecting || derivativeEnriching}
                  onClick={() => void handleCollectDerivative(activeFrame.derivative)}
                  data-testid="derivative-collect-btn"
                  className="inline-flex min-h-[44px] w-full touch-manipulation items-center justify-center gap-2 rounded-xl border border-[var(--brand-primary)] bg-[var(--brand-primary)] px-3.5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[var(--brand-hover)] disabled:opacity-60"
                >
                  {derivativeCollecting ? (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                  ) : (
                    <FolderPlus className="h-4 w-4 shrink-0" />
                  )}
                  <span>
                    {derivativeCollecting ? '正在收录…' : '收录到自定义词库 + 加入生词本'}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
