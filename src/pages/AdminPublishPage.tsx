import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  FilePlus2,
  FolderGit2,
  Layers,
  RefreshCw,
  Search,
  ShieldCheck,
  ShieldQuestion,
  Star,
  Trash2,
  XCircle,
} from 'lucide-react';
import { db } from '../db';
import { AiClientError } from '../core/aiClient';
import { enrichWordAttributesWithAi } from '../core/aiCacheService';
import {
  AdminMiddlewareUnavailableError,
  checkExistingWordConflict,
  createAdminDraftWord,
  deleteAdminDraft,
  isPlaceholderMeaning,
  publishDraftToLexicon,
  saveAdminDraft,
  searchGithubCandidates,
  verifyWordMultiSource,
  type GithubCandidateWord,
  type GithubSearchResponse,
  type VerifyWordResponse,
} from '../core/publishPipeline';
import {
  WORD_FREQUENCY_LABELS,
  type AdminDraftStatus,
  type AdminDraftWord,
  type AdminDraftWordAttributes,
  type AdminPipelineConfig,
  type AppSettings,
  type VerificationConsensus,
  type VerificationSourceName,
  type VerificationSourceResult,
  type WordEntry,
} from '../types';
import { AdminPipelineSwitch } from '../components/admin/AdminPipelineSwitch';
import {
  DraftAttributeForm,
  type OverwriteConfirmState,
} from '../components/admin/DraftAttributeForm';
import { PosBadge } from '../components/word/PosBadge';

const SOURCE_LABELS: Record<VerificationSourceName, string> = {
  free_dictionary: 'Free Dictionary API',
  wiktionary: 'Wiktionary REST',
  datamuse: 'Datamuse 语料库',
};

const CONSENSUS_META: Record<
  VerificationConsensus,
  { label: string; className: string }
> = {
  verified: {
    label: '多源一致',
    className:
      'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-200',
  },
  partial: {
    label: '部分一致',
    className:
      'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200',
  },
  unverified: {
    label: '待复核',
    className:
      'border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--ink-secondary)]',
  },
};

const DRAFT_STATUS_LABELS: Record<AdminDraftStatus, { label: string; className: string }> = {
  candidate: {
    label: '候选词',
    className: 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)]',
  },
  verified: {
    label: '已验证',
    className: 'bg-[var(--brand-soft)] text-[var(--brand-ink)]',
  },
  ready: {
    label: '待发布',
    className: 'bg-amber-50 text-amber-900 dark:bg-amber-950/50 dark:text-amber-200',
  },
  published: {
    label: '已发布',
    className: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200',
  },
};

function isSafeHttpsUrl(url?: string): boolean {
  if (!url) return false;
  return /^https:\/\//i.test(url.trim());
}

function wordEntryToDraftAttributes(word: WordEntry): AdminDraftWordAttributes {
  return {
    word: word.word,
    letterStructure: word.letterStructure,
    phonetics: { ...word.phonetics },
    pos: [...word.pos],
    posMeanings: word.posMeanings.map((m) => ({ ...m })),
    frequency: word.frequency,
    isHighFreq: word.frequency === 'high',
    topics: [...word.topics],
    collocations: word.collocations.map((c) => ({ ...c })),
    examples: word.examples.map((e) => ({ ...e })),
    derivatives: word.derivatives.map((d) => ({ ...d })),
    aiExplanation: word.aiExplanation,
    publishedBy: word.publishedBy,
    verificationSummary: word.verificationSummary,
    notes: word.notes,
  };
}

export function AdminPublishPage({
  settings,
  words,
  onUpdateSettings,
  onBack,
}: {
  settings: AppSettings;
  words: WordEntry[];
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onBack?: () => void;
}) {
  const pipelineConfig = settings.adminPipeline;
  const isPipelineEnabled = Boolean(pipelineConfig?.enabled);

  const drafts =
    useLiveQuery(async () => {
      return db.draftWords.orderBy('updatedAt').reverse().toArray();
    }, []) ?? [];

  // Step 1: GitHub Search & Manual candidate state
  const [githubQuery, setGithubQuery] = useState(
    pipelineConfig.githubQuery || 'ielts vocabulary',
  );
  const githubQueryDirtyRef = useRef(false);
  const [isSearchingGithub, setIsSearchingGithub] = useState(false);
  const [githubError, setGithubError] = useState<string | null>(null);
  const [middlewareUnavailable, setMiddlewareUnavailable] = useState<string | null>(null);
  const [githubResult, setGithubResult] = useState<GithubSearchResponse | null>(null);
  const [manualWord, setManualWord] = useState('');

  // Step 2: Multi-source verification state
  const [isVerifyingWord, setIsVerifyingWord] = useState<string | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [activeVerification, setActiveVerification] = useState<VerifyWordResponse | null>(null);

  // Step 3 & 4: Active draft OR published word quick-edit state
  const [activeDraft, setActiveDraft] = useState<AdminDraftWord | null>(null);
  const [editingPublishedWord, setEditingPublishedWord] = useState<WordEntry | null>(null);
  const [editingAttributes, setEditingAttributes] = useState<AdminDraftWordAttributes | null>(null);
  const [overwriteConfirm, setOverwriteConfirm] = useState<OverwriteConfirmState | null>(null);
  const [isEnrichingAi, setIsEnrichingAi] = useState(false);
  const [aiNotice, setAiNotice] = useState<string | null>(null);
  const [aiError, setAiError] = useState<{ message: string; hint?: string } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [publishToast, setPublishToast] = useState<string | null>(null);

  // Bottom drawer tab: drafts vs published lexicon
  const [bottomTab, setBottomTab] = useState<'drafts' | 'published'>('drafts');
  const [lexiconSearch, setLexiconSearch] = useState('');
  const deferredLexiconSearch = useDeferredValue(lexiconSearch);

  const editorSectionRef = useRef<HTMLElement | null>(null);
  const mountedRef = useRef(true);
  const verifySeqRef = useRef(0);
  const aiAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      aiAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!githubQueryDirtyRef.current && pipelineConfig.githubQuery) {
      setGithubQuery(pipelineConfig.githubQuery);
    }
  }, [pipelineConfig.githubQuery]);

  const existingWordSet = useMemo(
    () => new Set(words.map((w) => w.word.trim().toLowerCase())),
    [words],
  );

  const chapterCount = useMemo(() => {
    const chapters = new Set(words.map((w) => `${w.packId ?? 'ielts-core'}:${w.chapter}`));
    return Math.max(0, chapters.size);
  }, [words]);

  // Filter BEFORE sorting for responsive 3,400+ word search
  const filteredPublishedWords = useMemo(() => {
    const q = deferredLexiconSearch.trim().toLowerCase();
    const matched = q
      ? words.filter(
          (w) =>
            w.word.toLowerCase().includes(q) ||
            w.posMeanings.some((m) => m.meaning.toLowerCase().includes(q)),
        )
      : words;
    return [...matched]
      .sort((a, b) =>
        a.chapter !== b.chapter ? b.chapter - a.chapter : a.orderInChapter - b.orderInChapter,
      )
      .slice(0, 40);
  }, [words, deferredLexiconSearch]);

  const handleAttributesChange = (next: AdminDraftWordAttributes) => {
    setEditingAttributes(next);
    setOverwriteConfirm(null);
    if (validationError) setValidationError(null);
  };

  const handleUpdatePipeline = async (patch: Partial<AdminPipelineConfig>) => {
    setGithubError(null);
    setVerifyError(null);
    setMiddlewareUnavailable(null);
    if (patch.enabled === false) {
      setGithubResult(null);
      setActiveVerification(null);
    }
    await onUpdateSettings({
      adminPipeline: {
        ...pipelineConfig,
        ...patch,
      },
    });
  };

  const handleGithubSearch = async () => {
    setGithubError(null);
    setMiddlewareUnavailable(null);
    setIsSearchingGithub(true);
    try {
      const effectiveQuery = githubQuery.trim() || 'ielts vocabulary';
      githubQueryDirtyRef.current = false;
      if (effectiveQuery !== pipelineConfig.githubQuery) {
        await handleUpdatePipeline({ githubQuery: effectiveQuery });
      }
      const res = await searchGithubCandidates(effectiveQuery, {
        ...pipelineConfig,
        githubQuery: effectiveQuery,
      });
      if (!mountedRef.current) return;
      setGithubResult(res);
    } catch (err) {
      if (!mountedRef.current) return;
      // Clear stale candidate lists so UI never pretends old results came from the failed request
      setGithubResult(null);
      if (err instanceof AdminMiddlewareUnavailableError) {
        setMiddlewareUnavailable(err.message);
        setGithubError(null);
      } else {
        setGithubError(err instanceof Error ? err.message : 'GitHub 词库检索失败，请稍后重试');
      }
    } finally {
      if (mountedRef.current) {
        setIsSearchingGithub(false);
      }
    }
  };

  const scrollToEditor = () => {
    setTimeout(() => {
      editorSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const handleVerifyAndOpenDraft = async (
    rawWord: string,
    meta?: { sourceRepo?: string; sourceUrl?: string },
  ) => {
    const clean = rawWord.trim().toLowerCase();
    if (!clean) {
      setVerifyError('请先输入需要验证的英文单词');
      return;
    }

    const reqSeq = ++verifySeqRef.current;
    setVerifyError(null);
    setMiddlewareUnavailable(null);
    setAiError(null);
    setAiNotice(null);
    setValidationError(null);
    setOverwriteConfirm(null);
    setPublishToast(null);
    setIsVerifyingWord(clean);

    try {
      const verification = await verifyWordMultiSource(clean, pipelineConfig);
      if (!mountedRef.current || verifySeqRef.current !== reqSeq) return;
      setActiveVerification(verification);

      let draft = createAdminDraftWord(
        {
          word: clean,
          sourceRepo: meta?.sourceRepo,
          sourceUrl: meta?.sourceUrl,
        },
        verification,
      );

      // Optional auto-enrich via BYOK AI if switch enabled and key/ollama configured
      if (
        pipelineConfig.autoEnrichWithAi &&
        (settings.ai.provider === 'ollama' || settings.ai.apiKey.trim().length > 0)
      ) {
        try {
          aiAbortRef.current?.abort();
          const controller = new AbortController();
          aiAbortRef.current = controller;
          const enriched = await enrichWordAttributesWithAi(
            draft.word,
            draft.attributes,
            settings.ai,
            controller.signal,
          );
          if (!mountedRef.current || verifySeqRef.current !== reqSeq) return;
          draft = {
            ...draft,
            status: 'ready',
            attributes: {
              ...draft.attributes,
              ...enriched,
              isHighFreq: (enriched.frequency ?? draft.attributes.frequency) === 'high',
            },
          };
          setAiNotice('多源验证完成后已自动通过 AI 补全缺失属性。');
        } catch (aiErr) {
          if (mountedRef.current && aiErr instanceof AiClientError) {
            setAiError({ message: aiErr.message, hint: aiErr.hint });
          }
        }
      }

      const saved = await saveAdminDraft(draft);
      if (!mountedRef.current || verifySeqRef.current !== reqSeq) return;
      setEditingPublishedWord(null);
      setActiveDraft(saved);
      setEditingAttributes(saved.attributes);
      scrollToEditor();
    } catch (err) {
      if (!mountedRef.current || verifySeqRef.current !== reqSeq) return;
      // Clear stale verification state so UI never masks a failed request
      setActiveVerification(null);
      if (err instanceof AdminMiddlewareUnavailableError) {
        setMiddlewareUnavailable(err.message);
        setVerifyError(null);
      } else {
        setVerifyError(err instanceof Error ? err.message : '多事实源交叉验证失败');
      }
    } finally {
      if (mountedRef.current && verifySeqRef.current === reqSeq) {
        setIsVerifyingWord(null);
      }
    }
  };

  const handleCreateManualDraft = async () => {
    const clean = manualWord.trim().toLowerCase();
    setVerifyError(null);
    setAiError(null);
    setAiNotice(null);
    setValidationError(null);
    setOverwriteConfirm(null);
    setPublishToast(null);

    const draft = createAdminDraftWord({ word: clean || 'newword' }, null);
    if (!clean) {
      draft.word = '';
      draft.attributes.word = '';
      draft.attributes.letterStructure = '';
      draft.id = `draft:manual-${Date.now()}`;
    } else {
      await saveAdminDraft(draft);
    }

    setActiveVerification(null);
    setEditingPublishedWord(null);
    setActiveDraft(draft);
    setEditingAttributes(draft.attributes);
    scrollToEditor();
  };

  const handleLoadDraft = (draft: AdminDraftWord) => {
    setVerifyError(null);
    setAiError(null);
    setAiNotice(null);
    setValidationError(null);
    setOverwriteConfirm(null);
    setPublishToast(null);
    setEditingPublishedWord(null);
    setActiveDraft(draft);
    setEditingAttributes(draft.attributes);

    if (draft.verificationSources.length > 0) {
      setActiveVerification({
        word: draft.word,
        verifiedAt: draft.attributes.verificationSummary?.verifiedAt ?? draft.updatedAt,
        consensus: draft.consensus,
        sources: draft.verificationSources,
        merged: {
          ukPhonetic: draft.attributes.phonetics.uk,
          usPhonetic: draft.attributes.phonetics.us,
          pos: draft.attributes.pos,
          definitions: draft.attributes.posMeanings
            .map((m) => m.englishDef || '')
            .filter(Boolean),
          examples: draft.attributes.examples.map((e) => e.sentence).filter(Boolean),
          frequency: draft.attributes.frequency,
        },
      });
    } else {
      setActiveVerification(null);
    }

    scrollToEditor();
  };

  const handleLoadPublishedWord = (word: WordEntry) => {
    setVerifyError(null);
    setAiError(null);
    setAiNotice(null);
    setValidationError(null);
    setOverwriteConfirm(null);
    setPublishToast(null);
    setActiveDraft(null);
    setActiveVerification(null);
    setEditingPublishedWord(word);
    setEditingAttributes(wordEntryToDraftAttributes(word));
    scrollToEditor();
  };

  const handleEnrichWithAi = async () => {
    if (!editingAttributes || !editingAttributes.word.trim()) return;
    aiAbortRef.current?.abort();
    const controller = new AbortController();
    aiAbortRef.current = controller;

    setIsEnrichingAi(true);
    setAiError(null);
    setAiNotice(null);
    try {
      const patch = await enrichWordAttributesWithAi(
        editingAttributes.word.trim(),
        editingAttributes,
        settings.ai,
        controller.signal,
      );
      if (!mountedRef.current || controller.signal.aborted) return;
      const mergedFreq = patch.frequency ?? editingAttributes.frequency;
      const merged: AdminDraftWordAttributes = {
        ...editingAttributes,
        ...patch,
        word: editingAttributes.word.trim(),
        frequency: mergedFreq,
        isHighFreq: mergedFreq === 'high',
        phonetics: {
          uk: patch.phonetics?.uk || editingAttributes.phonetics.uk,
          us: patch.phonetics?.us || editingAttributes.phonetics.us,
        },
      };
      setEditingAttributes(merged);
      setAiNotice('AI 已补全 9 项标准属性，请人工核对后点击「入库发布」。');
    } catch (err) {
      if (!mountedRef.current || controller.signal.aborted) return;
      if (err instanceof AiClientError) {
        setAiError({ message: err.message, hint: err.hint });
      } else {
        setAiError({
          message: err instanceof Error ? err.message : 'AI 补全失败',
          hint: '请检查「设置 → BYOK AI 模型配置」中的 API Key 与 Endpoint。',
        });
      }
    } finally {
      if (mountedRef.current && aiAbortRef.current === controller) {
        aiAbortRef.current = null;
        setIsEnrichingAi(false);
      }
    }
  };

  const handleSaveDraft = async () => {
    if (!activeDraft || !editingAttributes) return;
    const cleanWord = editingAttributes.word.trim();
    if (!cleanWord) {
      setValidationError('请先填写英文单词后再保存草稿。');
      return;
    }
    setIsSaving(true);
    setValidationError(null);
    try {
      const nextDraft: AdminDraftWord = {
        ...activeDraft,
        word: cleanWord.toLowerCase(),
        status: activeDraft.status === 'published' ? 'published' : 'ready',
        attributes: {
          ...editingAttributes,
          word: cleanWord,
          isHighFreq: editingAttributes.frequency === 'high',
        },
      };
      const saved = await saveAdminDraft(nextDraft);
      setActiveDraft(saved);
      setPublishToast(`草稿「${cleanWord}」已保存至本地草稿队列。`);
    } catch (err) {
      setValidationError(err instanceof Error ? err.message : '保存草稿失败');
    } finally {
      setIsSaving(false);
    }
  };

  const handlePublishOrSavePublished = async (confirmOverwrite = false) => {
    if (!editingAttributes) return;
    setValidationError(null);
    setPublishToast(null);

    const cleanWord = editingAttributes.word.trim();
    if (!cleanWord) {
      setValidationError('请先填写英文单词后再发布。');
      return;
    }
    if (editingAttributes.pos.length === 0) {
      setValidationError('请至少选择一个词性标签（pos）。');
      return;
    }

    const nonEmptyMeanings = editingAttributes.posMeanings.filter(
      (m) => m.meaning.trim().length > 0,
    );
    if (nonEmptyMeanings.length === 0) {
      setValidationError('请至少填写一条有效中文释义后再发布。');
      return;
    }
    if (nonEmptyMeanings.some((m) => isPlaceholderMeaning(m.meaning))) {
      setValidationError(
        '请将占位释义（如「待补全中文释义」）替换为准确中文释义后再发布。',
      );
      return;
    }

    const validMeanings = nonEmptyMeanings.map((m) => ({
      ...m,
      meaning: m.meaning.trim(),
    }));

    // In draft mode, check for existing word conflict BEFORE overwriting!
    if (!editingPublishedWord && !confirmOverwrite) {
      const conflict = await checkExistingWordConflict(cleanWord);
      if (conflict.exists) {
        setOverwriteConfirm({
          word: conflict.existingWord?.word ?? cleanWord,
          chapter: conflict.chapter ?? 1,
          orderInChapter: conflict.orderInChapter ?? 1,
        });
        return;
      }
    }

    setIsPublishing(true);
    try {
      // Mode A: Quick-edit an already published word in db.words
      if (editingPublishedWord) {
        const updatedWord: WordEntry = {
          ...editingPublishedWord,
          letterStructure:
            editingAttributes.letterStructure.trim() || editingPublishedWord.letterStructure,
          phonetics: {
            uk: editingAttributes.phonetics.uk?.trim() || undefined,
            us: editingAttributes.phonetics.us?.trim() || undefined,
          },
          pos: Array.from(new Set(editingAttributes.pos)),
          posMeanings: validMeanings,
          frequency: editingAttributes.frequency,
          isHighFreq: editingAttributes.frequency === 'high',
          topics:
            editingAttributes.topics.length > 0 ? editingAttributes.topics : ['general'],
          collocations: editingAttributes.collocations.filter((c) => c.phrase.trim()),
          examples: editingAttributes.examples.filter((e) => e.sentence.trim()),
          derivatives: editingAttributes.derivatives.filter((d) => d.word.trim()),
          aiExplanation: editingAttributes.aiExplanation?.trim() || undefined,
          updatedAt: new Date().toISOString(),
        };
        await db.words.put(updatedWord);
        setEditingPublishedWord(updatedWord);
        setOverwriteConfirm(null);
        setPublishToast(
          `已更新词条「${updatedWord.word}」（第 ${updatedWord.chapter} 章 · 第 ${updatedWord.orderInChapter}/20 词）`,
        );
        return;
      }

      // Mode B: Save & publish AdminDraftWord via publishDraftToLexicon()
      const draftToPersist: AdminDraftWord = {
        ...(activeDraft ?? createAdminDraftWord({ word: cleanWord }, activeVerification)),
        word: cleanWord.toLowerCase(),
        status: 'ready',
        attributes: {
          ...editingAttributes,
          word: cleanWord,
          posMeanings: validMeanings,
          collocations: editingAttributes.collocations.filter((c) => c.phrase.trim()),
          examples: editingAttributes.examples.filter((e) => e.sentence.trim()),
          derivatives: editingAttributes.derivatives.filter((d) => d.word.trim()),
          isHighFreq: editingAttributes.frequency === 'high',
        },
      };

      const savedDraft = await saveAdminDraft(draftToPersist);
      const publishedEntry = await publishDraftToLexicon(savedDraft.id, {
        overwriteExisting: confirmOverwrite,
      });
      const refreshedDraft = await db.draftWords.get(savedDraft.id);
      if (refreshedDraft) {
        setActiveDraft(refreshedDraft);
      }

      setOverwriteConfirm(null);
      setPublishToast(
        `${confirmOverwrite ? '已覆盖更新' : '已发布'}「${publishedEntry.word}」至第 ${publishedEntry.chapter} 章（第 ${publishedEntry.orderInChapter}/20 词）`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '入库发布失败';
      if (msg.startsWith('WORD_EXISTS:')) {
        const conflict = await checkExistingWordConflict(cleanWord);
        if (conflict.exists) {
          setOverwriteConfirm({
            word: conflict.existingWord?.word ?? cleanWord,
            chapter: conflict.chapter ?? 1,
            orderInChapter: conflict.orderInChapter ?? 1,
          });
          return;
        }
      }
      setValidationError(msg.replace(/^WORD_EXISTS:/, ''));
    } finally {
      setIsPublishing(false);
    }
  };

  const handleDeleteDraft = async (id: string) => {
    await deleteAdminDraft(id);
    if (activeDraft?.id === id) {
      setActiveDraft(null);
      setEditingAttributes(null);
      setActiveVerification(null);
      setOverwriteConfirm(null);
    }
  };

  const renderSourceCard = (src: VerificationSourceResult) => {
    const statusBadge = !src.ok ? (
      <span className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
        <XCircle className="h-3 w-3 shrink-0" />
        <span>请求失败</span>
      </span>
    ) : src.wordFound ? (
      <span className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
        <CheckCircle2 className="h-3 w-3 shrink-0" />
        <span>命中</span>
      </span>
    ) : (
      <span className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)]">
        <ShieldQuestion className="h-3 w-3 shrink-0" />
        <span>未收录</span>
      </span>
    );

    return (
      <div
        key={src.source}
        data-testid={`verify-source-${src.source}`}
        className={`space-y-2 rounded-xl border p-3 text-xs ${
          !src.ok
            ? 'border-rose-200 bg-rose-50/40 dark:border-rose-900/60 dark:bg-rose-950/20'
            : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)]'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className="font-bold text-[var(--ink-primary)]">
            {SOURCE_LABELS[src.source]}
          </span>
          {statusBadge}
        </div>

        {!src.ok && (
          <div className="space-y-2 text-[11px] text-rose-800 dark:text-rose-200">
            <p className="leading-relaxed break-words">
              {src.error ? `失败原因：${src.error}` : '源站超时或暂时不可用'}
              {src.error?.includes('403')
                ? '（可能被源站限流或拦截）'
                : ''}
            </p>
            {isPipelineEnabled && activeVerification && (
              <button
                type="button"
                data-testid={`btn-retry-source-${src.source}`}
                disabled={Boolean(isVerifyingWord)}
                onClick={() =>
                  void handleVerifyAndOpenDraft(activeVerification.word, {
                    sourceRepo: activeDraft?.sourceRepo,
                    sourceUrl: activeDraft?.sourceUrl,
                  })
                }
                className="inline-flex min-h-[32px] shrink-0 whitespace-nowrap touch-manipulation items-center gap-1 rounded-lg border border-rose-300 bg-[var(--bg-card)] px-2.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-800 dark:text-rose-300 dark:hover:bg-rose-950/40"
              >
                <RefreshCw
                  className={`h-3 w-3 shrink-0 ${isVerifyingWord ? 'animate-spin' : ''}`}
                />
                <span>重试核验</span>
              </button>
            )}
          </div>
        )}

        {src.ok && src.wordFound && (
          <div className="space-y-1.5 text-[11px] text-[var(--ink-secondary)]">
            {(src.ukPhonetic || src.usPhonetic) && (
              <p className="font-mono text-[var(--ink-primary)]">
                {src.ukPhonetic && `UK ${src.ukPhonetic}`}
                {src.ukPhonetic && src.usPhonetic && ' · '}
                {src.usPhonetic && `US ${src.usPhonetic}`}
              </p>
            )}
            {src.pos && src.pos.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {src.pos.map((tag) => (
                  <PosBadge key={tag} pos={tag} size="xs" />
                ))}
              </div>
            )}
            {typeof src.frequencyScore === 'number' && (
              <p className="font-mono text-[var(--brand-ink)]">
                语料词频分 f: {src.frequencyScore.toFixed(2)}
              </p>
            )}
            {src.definitions && src.definitions.length > 0 && (
              <p className="line-clamp-3 leading-relaxed text-[var(--ink-secondary)]">
                {src.definitions[0]}
              </p>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="min-w-0 space-y-4 pb-8">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 py-3 shadow-xs">
        <div className="flex min-w-0 items-center gap-2.5">
          {onBack && (
            <button
              type="button"
              data-testid="btn-admin-back"
              onClick={onBack}
              className="inline-flex h-11 w-11 shrink-0 touch-manipulation items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)]"
              aria-label="返回设置"
            >
              <ArrowLeft className="h-4.5 w-4.5" />
            </button>
          )}
          <div className="min-w-0">
            <h1 className="truncate text-base font-bold text-[var(--ink-primary)]">
              后台管理 · 单词发布工作台
            </h1>
            <p className="text-[11px] text-[var(--ink-muted)]">
              已发布词库 {words.length} 词（{chapterCount} 章）· 草稿箱 {drafts.length} 条
            </p>
          </div>
        </div>
      </div>

      {/* Confirmation Toast */}
      {publishToast && (
        <div
          role="status"
          data-testid="admin-publish-toast"
          className="flex items-start gap-2 rounded-2xl border border-emerald-300 bg-emerald-50 p-3.5 text-xs font-semibold text-emerald-900 shadow-xs dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-200"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <span>{publishToast}</span>
        </div>
      )}

      {/* Persistent Switch Card */}
      <AdminPipelineSwitch config={pipelineConfig} onChange={handleUpdatePipeline} />

      {/* Explicit Static-Hosting / Middleware-Unavailable Error Banner */}
      {middlewareUnavailable && (
        <div
          role="alert"
          data-testid="admin-middleware-unavailable-banner"
          className="flex flex-col gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 shadow-xs dark:border-amber-700/80 dark:bg-amber-950/40 dark:text-amber-200 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex min-w-0 items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4.5 w-4.5 shrink-0 text-amber-700 dark:text-amber-400" />
            <div className="min-w-0 space-y-1">
              <p className="font-bold">本地词库中间件不可用</p>
              <p className="leading-relaxed">{middlewareUnavailable}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleCreateManualDraft()}
            className="inline-flex min-h-[40px] shrink-0 whitespace-nowrap touch-manipulation items-center justify-center gap-1.5 rounded-xl border border-amber-400 bg-[var(--bg-card)] px-3.5 text-xs font-semibold text-amber-900 hover:bg-amber-100/60 dark:border-amber-700 dark:text-amber-200"
          >
            <FilePlus2 className="h-4 w-4 shrink-0" />
            <span>手动新建词条</span>
          </button>
        </div>
      )}

      {/* Step 1: GitHub Search & Manual Candidate Input */}
      <section className="space-y-3.5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FolderGit2 className="h-4.5 w-4.5 shrink-0 text-[var(--brand-ink)]" />
            <h2 className="text-sm font-bold text-[var(--ink-primary)]">
              第 1 步 · 搜索 GitHub 开源词库 / 指定候选词
            </h2>
          </div>
          {!isPipelineEnabled && (
            <span className="rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              外部检索已锁定（请先开启上方开关）
            </span>
          )}
        </div>

        {/* GitHub search form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (isPipelineEnabled) {
              void handleGithubSearch();
            }
          }}
          className="flex flex-col gap-2 sm:flex-row"
        >
          <input
            type="text"
            data-testid="admin-github-query"
            value={githubQuery}
            onChange={(e) => {
              githubQueryDirtyRef.current = true;
              setGithubQuery(e.target.value);
            }}
            placeholder="例如：ielts vocabulary json OR csv"
            className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-base text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--brand-primary)] focus:outline-none sm:text-sm"
          />
          <button
            type="submit"
            data-testid="btn-admin-github-search"
            disabled={!isPipelineEnabled || isSearchingGithub}
            className="inline-flex min-h-[44px] shrink-0 whitespace-nowrap touch-manipulation items-center justify-center gap-1.5 rounded-xl bg-[var(--brand-primary)] px-4 text-xs font-semibold text-white transition-colors hover:bg-[var(--brand-hover)] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Search className={`h-4 w-4 shrink-0 ${isSearchingGithub ? 'animate-pulse' : ''}`} />
            <span>{isSearchingGithub ? '正在检索 GitHub...' : '搜索 GitHub 词库'}</span>
          </button>
        </form>

        {/* Manual word input for verify OR pure-local create */}
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3">
          <p className="mb-2 text-xs font-semibold text-[var(--ink-secondary)]">
            自定义候选词（支持多源验证，或在关闭开关时直接手动建词）
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              data-testid="admin-manual-word-input"
              value={manualWord}
              onChange={(e) => setManualWord(e.target.value)}
              placeholder="输入英文单词，如 ameliorate / paradigm"
              className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 font-mono text-base text-[var(--ink-primary)] placeholder:font-sans placeholder:text-xs placeholder:text-[var(--ink-muted)] focus:border-[var(--brand-primary)] focus:outline-none sm:text-sm"
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                data-testid="btn-admin-verify-manual"
                disabled={!isPipelineEnabled || Boolean(isVerifyingWord) || !manualWord.trim()}
                onClick={() => void handleVerifyAndOpenDraft(manualWord)}
                className="inline-flex min-h-[44px] flex-1 shrink-0 whitespace-nowrap touch-manipulation items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-45 sm:flex-none"
              >
                <ShieldCheck className="h-4 w-4 shrink-0" />
                <span>
                  {isVerifyingWord === manualWord.trim().toLowerCase()
                    ? '验证中...'
                    : '拉取并多源验证'}
                </span>
              </button>

              <button
                type="button"
                data-testid="btn-admin-create-manual"
                onClick={() => void handleCreateManualDraft()}
                className="inline-flex min-h-[44px] flex-1 shrink-0 whitespace-nowrap touch-manipulation items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] px-3.5 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] sm:flex-none"
              >
                <FilePlus2 className="h-4 w-4 shrink-0" />
                <span>手动新建词条</span>
              </button>
            </div>
          </div>
        </div>

        {githubError && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{githubError}</span>
          </div>
        )}

        {verifyError && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{verifyError}</span>
          </div>
        )}

        {/* Matched GitHub Repos & Extracted Candidate Words */}
        {githubResult && (
          <div data-testid="admin-github-results" className="space-y-3 pt-1">
            {githubResult.warning && (
              <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                {githubResult.warning}
              </p>
            )}

            {/* Clean Candidate Word Chips (concise word + status + icon, no repetitive boilerplate) */}
            {githubResult.candidates.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-[var(--ink-secondary)]">
                  候选词（共 {githubResult.candidates.length} 词，点击进入三源交叉验证）：
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {githubResult.candidates.map((cand: GithubCandidateWord) => {
                    const alreadyInLexicon = existingWordSet.has(cand.word.toLowerCase());
                    const loadingThis = isVerifyingWord === cand.word.toLowerCase();
                    return (
                      <button
                        key={`${cand.sourceRepo}-${cand.word}`}
                        type="button"
                        data-testid={`github-candidate-${cand.word.toLowerCase()}`}
                        disabled={!isPipelineEnabled || Boolean(isVerifyingWord)}
                        title={`拉取并多源验证 ${cand.word}（来源 ${cand.sourceRepo}）`}
                        onClick={() =>
                          void handleVerifyAndOpenDraft(cand.word, {
                            sourceRepo: cand.sourceRepo,
                            sourceUrl: cand.sourceUrl,
                          })
                        }
                        className="inline-flex min-h-[38px] shrink-0 whitespace-nowrap touch-manipulation items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-xs font-semibold text-[var(--ink-primary)] transition-colors hover:border-[var(--brand-primary)] hover:bg-[var(--brand-soft)] hover:text-[var(--brand-ink)] disabled:opacity-50"
                      >
                        <span className="font-mono">{cand.word}</span>
                        {alreadyInLexicon && (
                          <span className="rounded bg-[var(--bg-card)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ink-muted)] ring-1 ring-[var(--border-hairline)]">
                            已有
                          </span>
                        )}
                        {loadingThis ? (
                          <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--brand-ink)]" />
                        ) : (
                          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--brand-ink)] opacity-80" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Repos list */}
            {githubResult.repos.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-[var(--ink-secondary)]">
                  匹配的 GitHub 开源仓库（{githubResult.repos.length} 个）：
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {githubResult.repos.map((repo) => {
                    const safeHref = isSafeHttpsUrl(repo.htmlUrl) ? repo.htmlUrl : undefined;
                    const CardTag = safeHref ? 'a' : 'div';
                    return (
                      <CardTag
                        key={repo.fullName}
                        {...(safeHref
                          ? { href: safeHref, target: '_blank', rel: 'noopener noreferrer' }
                          : {})}
                        className="flex min-w-0 flex-col justify-between gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3 text-xs transition-colors hover:border-[var(--brand-primary)]/40 hover:bg-[var(--brand-soft)]"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="truncate font-mono font-bold text-[var(--brand-ink)]">
                            {repo.fullName}
                          </span>
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[var(--bg-card)] px-1.5 py-0.5 font-mono text-[11px] text-amber-700 ring-1 ring-[var(--border-hairline)] dark:text-amber-300">
                            <Star className="h-3 w-3" />
                            {repo.stars}
                          </span>
                        </div>
                        <p className="line-clamp-2 text-[11px] leading-relaxed text-[var(--ink-secondary)]">
                          {repo.description}
                        </p>
                        {safeHref && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--ink-muted)]">
                            <ExternalLink className="h-3 w-3" />
                            <span>查看仓库源码</span>
                          </span>
                        )}
                      </CardTag>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Step 2: Multi-Source Cross-Verification Results */}
      {activeVerification && (
        <section
          data-testid="admin-verification-panel"
          className="space-y-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 shadow-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck className="h-4.5 w-4.5 shrink-0 text-[var(--brand-ink)]" />
              <h2 className="text-sm font-bold text-[var(--ink-primary)]">
                第 2 步 · 多事实源交叉验证结果（{activeVerification.word}）
              </h2>
              <span
                data-testid="admin-verification-consensus"
                className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                  CONSENSUS_META[activeVerification.consensus].className
                }`}
              >
                {CONSENSUS_META[activeVerification.consensus].label}
              </span>
            </div>

            {isPipelineEnabled && (
              <button
                type="button"
                disabled={Boolean(isVerifyingWord)}
                onClick={() =>
                  void handleVerifyAndOpenDraft(activeVerification.word, {
                    sourceRepo: activeDraft?.sourceRepo,
                    sourceUrl: activeDraft?.sourceUrl,
                  })
                }
                className="inline-flex min-h-[38px] shrink-0 whitespace-nowrap touch-manipulation items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-xs font-medium text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)]"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 shrink-0 ${isVerifyingWord ? 'animate-spin' : ''}`}
                />
                <span>重新核验</span>
              </button>
            )}
          </div>

          {activeVerification.sources.some((s) => !s.ok) && (
            <div
              role="status"
              data-testid="admin-partial-source-error"
              className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
              <span>
                部分事实源请求失败（如 Free Dictionary HTTP 403），已保留其他可用源数据；你可在失败源卡片中点击「重试核验」或人工补全。
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {activeVerification.sources.map((src) => renderSourceCard(src))}
          </div>

          {/* Merged summary strip */}
          <div className="rounded-xl bg-[var(--bg-subtle)] p-3 text-xs text-[var(--ink-secondary)]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-[var(--ink-primary)]">合并建议：</span>
              {activeVerification.merged.ukPhonetic && (
                <span className="font-mono">UK {activeVerification.merged.ukPhonetic}</span>
              )}
              {activeVerification.merged.usPhonetic && (
                <span className="font-mono">US {activeVerification.merged.usPhonetic}</span>
              )}
              <span className="rounded bg-[var(--bg-card)] px-2 py-0.5 font-medium ring-1 ring-[var(--border-hairline)]">
                预估词频：{WORD_FREQUENCY_LABELS[activeVerification.merged.frequency]}
                {typeof activeVerification.merged.frequencyScore === 'number' &&
                activeVerification.merged.frequencyScore > 0
                  ? `（Datamuse f: ${activeVerification.merged.frequencyScore.toFixed(2)}）`
                  : '（暂缺词频数据，默认中频）'}
              </span>
              {activeVerification.merged.pos.map((tag) => (
                <PosBadge key={tag} pos={tag} size="xs" />
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Step 3 & 4: 9-Attribute Standard Word Editor & Publish */}
      {editingAttributes && (
        <section
          ref={editorSectionRef}
          data-testid="admin-attribute-editor"
          className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 shadow-xs"
        >
          <DraftAttributeForm
            attributes={editingAttributes}
            onChange={handleAttributesChange}
            onEnrichWithAi={handleEnrichWithAi}
            isEnrichingAi={isEnrichingAi}
            aiNotice={aiNotice}
            aiError={aiError}
            onSaveDraft={editingPublishedWord ? undefined : handleSaveDraft}
            onPublish={() => void handlePublishOrSavePublished(false)}
            overwriteConfirm={overwriteConfirm}
            onConfirmOverwrite={() => void handlePublishOrSavePublished(true)}
            onCancelOverwrite={() => setOverwriteConfirm(null)}
            isSaving={isSaving}
            isPublishing={isPublishing}
            mode={editingPublishedWord ? 'published_edit' : 'draft'}
            validationError={validationError}
          />
        </section>
      )}

      {/* Bottom Workspace: Draft Queue & Published Lexicon Quick-Edit */}
      <section className="space-y-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 shadow-xs">
        <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[var(--bg-subtle)] p-1">
          <button
            type="button"
            data-testid="admin-tab-drafts"
            onClick={() => setBottomTab('drafts')}
            className={`min-h-[44px] whitespace-nowrap touch-manipulation rounded-lg px-3 text-xs font-semibold transition-all ${
              bottomTab === 'drafts'
                ? 'bg-[var(--bg-card)] text-[var(--brand-ink)] shadow-xs'
                : 'text-[var(--ink-secondary)]'
            }`}
          >
            草稿队列（{drafts.length}）
          </button>
          <button
            type="button"
            data-testid="admin-tab-published"
            onClick={() => setBottomTab('published')}
            className={`min-h-[44px] whitespace-nowrap touch-manipulation rounded-lg px-3 text-xs font-semibold transition-all ${
              bottomTab === 'published'
                ? 'bg-[var(--bg-card)] text-[var(--brand-ink)] shadow-xs'
                : 'text-[var(--ink-secondary)]'
            }`}
          >
            已发布词库快编（{words.length}）
          </button>
        </div>

        {bottomTab === 'drafts' ? (
          drafts.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border-strong)] p-5 text-center text-xs text-[var(--ink-muted)]">
              <Layers className="mx-auto mb-1.5 h-5 w-5 opacity-60" />
              <p>草稿箱暂无待发布词条。可点击上方「手动新建词条」或开启开关后从 GitHub 拉取验证。</p>
            </div>
          ) : (
            <div className="space-y-2">
              {drafts.map((draft) => {
                const statusMeta = DRAFT_STATUS_LABELS[draft.status];
                const consensusMeta = CONSENSUS_META[draft.consensus];
                const isSelected = activeDraft?.id === draft.id;
                return (
                  <div
                    key={draft.id}
                    className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 transition-colors ${
                      isSelected
                        ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)]'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)]'
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-sm font-bold text-[var(--ink-primary)]">
                          {draft.word}
                        </span>
                        <span
                          className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${statusMeta.className}`}
                        >
                          {statusMeta.label}
                        </span>
                        <span
                          className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${consensusMeta.className}`}
                        >
                          {consensusMeta.label}
                        </span>
                        {draft.publishedChapter && (
                          <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                            已入第 {draft.publishedChapter} 章
                          </span>
                        )}
                      </div>
                      <p className="truncate text-xs text-[var(--ink-muted)]">
                        {draft.attributes.posMeanings[0]?.meaning || '待补全中文释义'}
                        {draft.sourceRepo ? ` · 来源 ${draft.sourceRepo}` : ''}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleLoadDraft(draft)}
                        className="min-h-[40px] shrink-0 whitespace-nowrap touch-manipulation rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-3 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                      >
                        编辑 / 发布
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteDraft(draft.id)}
                        aria-label={`删除草稿 ${draft.word}`}
                        className="inline-flex h-10 w-10 touch-manipulation items-center justify-center rounded-lg text-[var(--ink-muted)] hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : (
          <div className="space-y-2.5">
            <input
              type="search"
              value={lexiconSearch}
              onChange={(e) => setLexiconSearch(e.target.value)}
              placeholder="搜索已发布词条（英文或中文释义）..."
              className="min-h-[44px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-base text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--brand-primary)] focus:outline-none sm:text-sm"
            />
            <div className="max-h-80 space-y-1.5 overflow-y-auto pr-1">
              {filteredPublishedWords.map((w) => (
                <div
                  key={w.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-bold text-[var(--ink-primary)]">
                        {w.word}
                      </span>
                      <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ink-secondary)]">
                        Ch.{w.chapter} · #{w.orderInChapter}
                      </span>
                      <span className="rounded bg-[var(--bg-card)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ink-secondary)] ring-1 ring-[var(--border-hairline)]">
                        {WORD_FREQUENCY_LABELS[w.frequency]}
                      </span>
                      {w.pos.slice(0, 2).map((tag) => (
                        <PosBadge key={tag} pos={tag} size="xs" />
                      ))}
                    </div>
                    <p className="mt-0.5 truncate text-[var(--ink-muted)]">
                      {w.posMeanings[0]?.meaning}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleLoadPublishedWord(w)}
                    className="min-h-[38px] shrink-0 whitespace-nowrap touch-manipulation rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-3 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                  >
                    编辑 9 属性
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
