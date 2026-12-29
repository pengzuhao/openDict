import { useEffect, useMemo, useState } from 'react';
import { Plus, Sparkles, Trash2, X } from 'lucide-react';
import { parsePosAndMeanings } from '../../core/posParser';
import { computeNextChapterSlot } from '../../core/publishPipeline';
import { createInitialSrs } from '../../core/srs';
import { db, normalizeWordId } from '../../db';
import {
  ALL_IELTS_TOPICS,
  ALL_POS_TAGS,
  TOPIC_LABELS,
  WORD_FREQUENCY_LABELS,
  type IeltsTopic,
  type PosMeaning,
  type PosTag,
  type WordCollocationItem,
  type WordDerivative,
  type WordEntry,
  type WordExampleItem,
  type WordFrequency,
} from '../../types';

export interface WordEditorModalProps {
  isOpen: boolean;
  initialWord?: WordEntry | null;
  words?: WordEntry[];
  defaultChapter?: number;
  onClose: () => void;
  onSaved?: (word: WordEntry) => void;
}

const CHAPTER_CAPACITY = 20;

interface EditablePosRow {
  pos: PosTag;
  meaning: string;
  pattern: string;
  englishDef: string;
}

interface EditableCollocationRow {
  phrase: string;
  meaning: string;
  example?: string;
}

interface EditableExampleRow {
  sentence: string;
  translation: string;
  note: string;
}

interface EditableDerivativeRow {
  word: string;
  pos: PosTag | string;
  meaning: string;
}

function toEditableRows(meanings: PosMeaning[]): EditablePosRow[] {
  if (meanings.length === 0) {
    return [
      {
        pos: 'vt.',
        meaning: '',
        pattern: '',
        englishDef: '',
      },
    ];
  }
  return meanings.map((item) => ({
    pos: item.pos,
    meaning: item.meaning,
    pattern: item.pattern ?? '',
    englishDef: item.englishDef ?? '',
  }));
}

function toEditableCollocations(word?: WordEntry | null): EditableCollocationRow[] {
  if (!word) return [{ phrase: '', meaning: '' }];
  if (word.collocations && word.collocations.length > 0) {
    return word.collocations.map((c) => ({
      phrase: c.phrase,
      meaning: c.meaning,
      ...(c.example ? { example: c.example } : {}),
    }));
  }
  const legacy = word.posMeanings.flatMap((m) => m.collocations ?? []);
  if (legacy.length > 0) {
    return legacy.map((phrase) => ({ phrase, meaning: '' }));
  }
  return [{ phrase: '', meaning: '' }];
}

function toEditableExamples(word?: WordEntry | null): EditableExampleRow[] {
  if (!word) return [{ sentence: '', translation: '', note: '' }];
  if (word.examples && word.examples.length > 0) {
    return word.examples.map((e) => ({
      sentence: e.sentence,
      translation: e.translation,
      note: e.note ?? '',
    }));
  }
  const legacy = word.posMeanings.filter((m) => m.example).map((m) => m.example!);
  if (legacy.length > 0) {
    return legacy.map((sentence) => ({ sentence, translation: '', note: '' }));
  }
  return [{ sentence: '', translation: '', note: '' }];
}

function toEditableDerivatives(word?: WordEntry | null): EditableDerivativeRow[] {
  if (!word || !word.derivatives || word.derivatives.length === 0) {
    return [{ word: '', pos: 'n.', meaning: '' }];
  }
  return word.derivatives.map((d) => ({
    word: d.word,
    pos: d.pos,
    meaning: d.meaning,
  }));
}

export function WordEditorModal({
  isOpen,
  initialWord,
  words,
  defaultChapter,
  onClose,
  onSaved,
}: WordEditorModalProps) {
  const isEditing = Boolean(initialWord);

  const [wordText, setWordText] = useState('');
  const [letterStructure, setLetterStructure] = useState('');
  const [chapter, setChapter] = useState(defaultChapter ?? 1);
  const [suggestedChapter, setSuggestedChapter] = useState<number | null>(null);
  const [frequency, setFrequency] = useState<WordFrequency>('medium');
  const [ukPhonetic, setUkPhonetic] = useState('');
  const [usPhonetic, setUsPhonetic] = useState('');
  const [topics, setTopics] = useState<IeltsTopic[]>(['general']);
  const [rows, setRows] = useState<EditablePosRow[]>(toEditableRows([]));
  const [collocationRows, setCollocationRows] = useState<EditableCollocationRow[]>(
    toEditableCollocations(null),
  );
  const [exampleRows, setExampleRows] = useState<EditableExampleRow[]>(
    toEditableExamples(null),
  );
  const [derivativeRows, setDerivativeRows] = useState<EditableDerivativeRow[]>(
    toEditableDerivatives(null),
  );
  const [aiExplanation, setAiExplanation] = useState('');
  const [quickParseInput, setQuickParseInput] = useState('');
  const [notes, setNotes] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const chapterCountMap = useMemo(() => {
    const map = new Map<number, number>();
    if (!words) return map;
    const targetPackId = initialWord ? (initialWord.packId ?? 'ielts-core') : 'custom';
    for (const w of words) {
      if ((w.packId ?? 'ielts-core') !== targetPackId) continue;
      map.set(w.chapter, (map.get(w.chapter) ?? 0) + 1);
    }
    return map;
  }, [words, initialWord]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setErrorMsg(null);
    setQuickParseInput('');
    if (initialWord) {
      setWordText(initialWord.word);
      setLetterStructure(initialWord.letterStructure ?? initialWord.word);
      setChapter(initialWord.chapter);
      setSuggestedChapter(null);
      setFrequency(initialWord.frequency ?? (initialWord.isHighFreq ? 'high' : 'medium'));
      setUkPhonetic(initialWord.phonetics.uk ?? '');
      setUsPhonetic(initialWord.phonetics.us ?? '');
      setTopics(initialWord.topics.length > 0 ? [...initialWord.topics] : ['general']);
      setRows(toEditableRows(initialWord.posMeanings));
      setCollocationRows(toEditableCollocations(initialWord));
      setExampleRows(toEditableExamples(initialWord));
      setDerivativeRows(toEditableDerivatives(initialWord));
      setAiExplanation(initialWord.aiExplanation ?? '');
      setNotes(initialWord.notes ?? '');
    } else {
      setWordText('');
      setLetterStructure('');
      setFrequency('medium');
      setUkPhonetic('');
      setUsPhonetic('');
      setTopics(['general']);
      setRows(toEditableRows([]));
      setCollocationRows(toEditableCollocations(null));
      setExampleRows(toEditableExamples(null));
      setDerivativeRows(toEditableDerivatives(null));
      setAiExplanation('');
      setNotes('');

      const resolveDefaultNewChapter = (allWords: WordEntry[]) => {
        const customWords = allWords.filter((w) => w.packId === 'custom');
        const nextSlot = computeNextChapterSlot(customWords);
        setSuggestedChapter(nextSlot.chapter);
        if (defaultChapter !== undefined && defaultChapter >= 1) {
          const countInPreferred = customWords.filter((w) => w.chapter === defaultChapter).length;
          if (countInPreferred < CHAPTER_CAPACITY) {
            setChapter(defaultChapter);
            return;
          }
        }
        setChapter(nextSlot.chapter);
      };

      if (words) {
        resolveDefaultNewChapter(words);
      } else {
        void db.words.toArray().then((loaded) => {
          if (!cancelled) {
            resolveDefaultNewChapter(loaded);
          }
        });
      }
    }
    return () => {
      cancelled = true;
    };
  }, [isOpen, initialWord, defaultChapter, words]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) {
    return null;
  }

  const toggleTopic = (topic: IeltsTopic) => {
    setTopics((prev) => {
      if (prev.includes(topic)) {
        const next = prev.filter((t) => t !== topic);
        return next.length > 0 ? next : ['general'];
      }
      return [...prev, topic];
    });
  };

  const handleQuickParse = () => {
    if (!quickParseInput.trim()) return;
    const parsed = parsePosAndMeanings(quickParseInput);
    if (parsed.posMeanings.length === 0) {
      setErrorMsg('未能从速填文本中识别出有效释义，请检查格式（例：vt. 缓解；vi. 缓和 (with)）');
      return;
    }
    setErrorMsg(null);
    setRows(toEditableRows(parsed.posMeanings));
    setQuickParseInput('');
  };

  const updateRow = (index: number, patch: Partial<EditablePosRow>) => {
    setRows((prev) => prev.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };

  const addRow = () => {
    setRows((prev) => [
      ...prev,
      {
        pos: 'n.',
        meaning: '',
        pattern: '',
        englishDef: '',
      },
    ]);
  };

  const removeRow = (index: number) => {
    setRows((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== index)));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanWord = wordText.trim();
    if (!cleanWord) {
      setErrorMsg('请输入英文词条');
      return;
    }

    const id = initialWord?.id ?? normalizeWordId(cleanWord);
    if (!id) {
      setErrorMsg('词条须包含英文字母或数字');
      return;
    }

    const validCollocations: WordCollocationItem[] = collocationRows
      .filter((c) => c.phrase.trim().length > 0)
      .map((c) => ({
        phrase: c.phrase.trim(),
        meaning: c.meaning.trim(),
        ...(c.example?.trim() ? { example: c.example.trim() } : {}),
      }));

    const validExamples: WordExampleItem[] = exampleRows
      .filter((ex) => ex.sentence.trim().length > 0)
      .map((ex) => ({
        sentence: ex.sentence.trim(),
        translation: ex.translation.trim(),
        ...(ex.note.trim() ? { note: ex.note.trim() } : {}),
      }));

    const validDerivatives: WordDerivative[] = derivativeRows
      .filter((d) => d.word.trim().length > 0)
      .map((d) => ({
        word: d.word.trim(),
        pos: d.pos || 'n.',
        meaning: d.meaning.trim(),
      }));

    const validMeanings: PosMeaning[] = rows
      .filter((row) => row.meaning.trim().length > 0)
      .map((row, idx) => ({
        pos: row.pos,
        meaning: row.meaning.trim(),
        ...(row.pattern.trim() ? { pattern: row.pattern.trim() } : {}),
        ...(row.englishDef.trim() ? { englishDef: row.englishDef.trim() } : {}),
        ...(idx === 0 && validCollocations.length > 0
          ? { collocations: validCollocations.map((c) => c.phrase) }
          : {}),
        ...(idx === 0 && validExamples.length > 0
          ? { example: validExamples[0].sentence }
          : {}),
      }));

    if (validMeanings.length === 0) {
      setErrorMsg('请至少填写一条中文释义');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const nowIso = new Date().toISOString();
      const safeChapter = Math.max(1, Math.trunc(Number(chapter) || 1));
      const existing = await db.words.get(id);

      if (!isEditing && existing) {
        setErrorMsg(`词库中已存在「${existing.word}」，请在词库列表中打开该词条进行编辑。`);
        setSaving(false);
        return;
      }

      const targetPackId = initialWord ? (initialWord.packId ?? 'ielts-core') : 'custom';
      const uniquePos = Array.from(new Set(validMeanings.map((m) => m.pos)));
      let orderInChapter = initialWord?.orderInChapter ?? 1;
      if (!initialWord || initialWord.chapter !== safeChapter) {
        const allStored = await db.words.toArray();
        const samePackWords = allStored.filter(
          (w) => (w.packId ?? 'ielts-core') === targetPackId && w.id !== id,
        );
        const chapterWords = samePackWords.filter((w) => w.chapter === safeChapter);
        if (chapterWords.length >= CHAPTER_CAPACITY) {
          const nextSlot = computeNextChapterSlot(samePackWords);
          setSuggestedChapter(nextSlot.chapter);
          setErrorMsg(
            `当前词库第 ${safeChapter} 章已满 ${CHAPTER_CAPACITY} 词（每章上限 ${CHAPTER_CAPACITY} 词），请改选未满章节（推荐第 ${nextSlot.chapter} 章）。`,
          );
          setSaving(false);
          return;
        }
        const maxOrder = chapterWords.reduce((max, w) => Math.max(max, w.orderInChapter), 0);
        orderInChapter = Math.max(chapterWords.length + 1, maxOrder + 1);
      }

      const entry: WordEntry = {
        id,
        word: cleanWord,
        chapter: safeChapter,
        orderInChapter,
        packId: targetPackId,
        sourcePackIds:
          initialWord?.sourcePackIds && initialWord.sourcePackIds.length > 0
            ? [...initialWord.sourcePackIds]
            : [targetPackId],
        ...(initialWord?.examSkills && initialWord.examSkills.length > 0
          ? { examSkills: [...initialWord.examSkills] }
          : {}),
        ...(initialWord?.examSceneTag ? { examSceneTag: initialWord.examSceneTag } : {}),
        ...(initialWord?.examBoard ? { examBoard: initialWord.examBoard } : {}),
        letterStructure: letterStructure.trim() || cleanWord,
        phonetics: {
          ...(ukPhonetic.trim() ? { uk: ukPhonetic.trim() } : {}),
          ...(usPhonetic.trim() ? { us: usPhonetic.trim() } : {}),
        },
        pos: uniquePos,
        posMeanings: validMeanings,
        frequency,
        isHighFreq: frequency === 'high',
        topics: topics.length > 0 ? topics : ['general'],
        collocations: validCollocations,
        examples: validExamples,
        derivatives: validDerivatives,
        ...(aiExplanation.trim() ? { aiExplanation: aiExplanation.trim() } : {}),
        learnedInChapter: initialWord?.learnedInChapter ?? false,
        bookStatus: initialWord?.bookStatus ?? 'new',
        inWordbook: initialWord?.inWordbook ?? false,
        srs: initialWord?.srs ?? createInitialSrs(),
        source: initialWord?.source ?? 'manual',
        isUserEdited: true,
        publishedBy: initialWord?.publishedBy ?? 'admin_manual',
        ...(initialWord?.verificationSummary
          ? { verificationSummary: initialWord.verificationSummary }
          : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
        createdAt: initialWord?.createdAt ?? nowIso,
        updatedAt: nowIso,
      };

      await db.words.put(entry);
      onSaved?.(entry);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存词条失败，请重试');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={isEditing ? '编辑词条' : '新增词条'}
      data-testid="word-editor-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-2xl sm:rounded-2xl">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-hairline)] px-4 py-3">
          <h2 className="text-base font-semibold text-[var(--ink-primary)]">
            {isEditing ? `编辑词条 · ${initialWord?.word}` : '手动新增词条（9 项标准属性）'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭编辑弹窗"
            className="flex h-11 w-11 items-center justify-center rounded-xl text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Form Body */}
        <form
          id="word-editor-form"
          onSubmit={handleSubmit}
          className="flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4"
        >
          {errorMsg && (
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-800/80 dark:bg-rose-950/50 dark:text-rose-300"
              role="alert"
            >
              <span className="min-w-0 flex-1">{errorMsg}</span>
              {suggestedChapter !== null && suggestedChapter !== chapter && (
                <button
                  type="button"
                  onClick={() => {
                    setChapter(suggestedChapter);
                    setErrorMsg(null);
                  }}
                  className="min-h-[36px] shrink-0 rounded-lg bg-rose-600 px-2.5 text-xs font-semibold text-white hover:bg-rose-700"
                >
                  改为第 {suggestedChapter} 章
                </button>
              )}
            </div>
          )}

          {/* Word & Chapter */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-[var(--ink-secondary)]">
                英文单词 / 短语 *
              </label>
              <input
                type="text"
                value={wordText}
                onChange={(e) => setWordText(e.target.value)}
                disabled={isEditing}
                placeholder="例如：alleviate"
                data-testid="editor-word-input"
                className="min-h-[44px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 text-base sm:text-sm text-[var(--ink-primary)] focus:border-[var(--brand-primary)] focus:outline-none disabled:opacity-60"
              />
            </div>
            <div>
              <label className="mb-1 flex items-center justify-between text-xs font-medium text-[var(--ink-secondary)]">
                <span>章节编号（20词/章）</span>
                {words && (
                  <span className="font-mono text-[11px] text-[var(--ink-muted)]">
                    {chapterCountMap.get(chapter) ?? 0}/{CHAPTER_CAPACITY}
                  </span>
                )}
              </label>
              <input
                type="number"
                min={1}
                max={999}
                value={chapter}
                onChange={(e) => setChapter(Math.max(1, Number(e.target.value) || 1))}
                data-testid="editor-chapter-input"
                className="min-h-[44px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 text-base sm:text-sm text-[var(--ink-primary)] focus:border-[var(--brand-primary)] focus:outline-none"
              />
            </div>
          </div>

          {/* 1. Letter Structure */}
          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">
              1. 单词字母组成（音节 / 构词拆解）
            </label>
            <input
              type="text"
              value={letterStructure}
              onChange={(e) => setLetterStructure(e.target.value)}
              placeholder="例如：al · lev · i · ate"
              data-testid="editor-letter-structure-input"
              className="min-h-[44px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 font-mono text-base sm:text-sm text-[var(--ink-primary)] focus:border-[var(--brand-primary)] focus:outline-none"
            />
          </div>

          {/* 2. UK / US Phonetics */}
          <div className="space-y-1.5">
            <span className="block text-xs font-semibold text-[var(--ink-secondary)]">
              2. 美英发音音标
            </span>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--ink-muted)]">
                  英式音标 (UK)
                </label>
                <input
                  type="text"
                  value={ukPhonetic}
                  onChange={(e) => setUkPhonetic(e.target.value)}
                  placeholder="/əˈliːvieɪt/"
                  className="min-h-[44px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 font-mono text-base sm:text-sm text-[var(--ink-primary)] focus:border-[var(--brand-primary)] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--ink-muted)]">
                  美式音标 (US)
                </label>
                <input
                  type="text"
                  value={usPhonetic}
                  onChange={(e) => setUsPhonetic(e.target.value)}
                  placeholder="/əˈliːvieɪt/"
                  className="min-h-[44px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 font-mono text-base sm:text-sm text-[var(--ink-primary)] focus:border-[var(--brand-primary)] focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* 3. Quick POS Parser */}
          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3">
            <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-[var(--ink-primary)]">
              <Sparkles className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              3. 词性释义智能速填（自动拆分 vt./vi. 与括号搭配）
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={quickParseInput}
                onChange={(e) => setQuickParseInput(e.target.value)}
                placeholder="例：vt. 缓解 (+ sth.); vi. 遵守 (with sth.)"
                className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-base sm:text-sm text-[var(--ink-primary)] focus:border-[var(--brand-primary)] focus:outline-none"
              />
              <button
                type="button"
                onClick={handleQuickParse}
                className="min-h-[44px] shrink-0 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] px-3 text-xs font-semibold text-[var(--ink-primary)] hover:border-[var(--brand-primary)]"
              >
                解析填入
              </button>
            </div>
          </div>

          {/* 4. Frequency */}
          <div>
            <span className="mb-1.5 block text-xs font-semibold text-[var(--ink-secondary)]">
              4. 词频等级（高 / 中 / 低）
            </span>
            <div className="grid grid-cols-3 gap-1.5">
              {(['high', 'medium', 'low'] as const).map((freq) => {
                const active = frequency === freq;
                return (
                  <button
                    key={freq}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setFrequency(freq)}
                    data-testid={`editor-freq-${freq}`}
                    className={`min-h-[44px] rounded-xl border text-xs font-semibold transition-colors ${
                      active
                        ? 'border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)]'
                    }`}
                  >
                    {WORD_FREQUENCY_LABELS[freq]}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 5. Structured POS Meanings */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--ink-secondary)]">
                5. 精细词性与释义结构 *
              </span>
              <button
                type="button"
                onClick={addRow}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-[var(--brand-ink)] hover:bg-[var(--brand-soft)]"
              >
                <Plus className="h-3.5 w-3.5" />
                新增词性项
              </button>
            </div>

            {rows.map((row, idx) => (
              <div
                key={idx}
                className="space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3"
              >
                <div className="flex items-center gap-2">
                  <select
                    value={row.pos}
                    onChange={(e) => updateRow(idx, { pos: e.target.value as PosTag })}
                    aria-label={`第 ${idx + 1} 条词性`}
                    className="min-h-[44px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 font-mono text-base sm:text-sm font-semibold text-[var(--ink-primary)]"
                  >
                    {ALL_POS_TAGS.map((tag) => (
                      <option key={tag} value={tag}>
                        {tag}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={row.meaning}
                    onChange={(e) => updateRow(idx, { meaning: e.target.value })}
                    placeholder="中文核心释义 *"
                    data-testid={idx === 0 ? 'editor-meaning-input' : undefined}
                    className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-base sm:text-sm text-[var(--ink-primary)] focus:border-[var(--brand-primary)] focus:outline-none"
                  />
                  {rows.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeRow(idx)}
                      aria-label="删除此词性"
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[var(--ink-muted)] hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    value={row.pattern}
                    onChange={(e) => updateRow(idx, { pattern: e.target.value })}
                    placeholder="用法结构（如 vt. + sth. / vi. + with）"
                    className="min-h-[40px] w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 font-mono text-base sm:text-sm text-[var(--ink-primary)] focus:border-[var(--brand-primary)] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={row.englishDef}
                    onChange={(e) => updateRow(idx, { englishDef: e.target.value })}
                    placeholder="简明英文释义"
                    className="min-h-[40px] w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-base sm:text-sm text-[var(--ink-primary)] focus:border-[var(--brand-primary)] focus:outline-none"
                  />
                </div>
              </div>
            ))}
          </div>

          {/* 6. High-Frequency Collocations */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--ink-secondary)]">
                6. 高频词组搭配
              </span>
              <button
                type="button"
                onClick={() =>
                  setCollocationRows((prev) => [...prev, { phrase: '', meaning: '' }])
                }
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-[var(--brand-ink)] hover:bg-[var(--brand-soft)]"
              >
                <Plus className="h-3.5 w-3.5" />
                新增词组
              </button>
            </div>
            {collocationRows.map((col, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  type="text"
                  value={col.phrase}
                  onChange={(e) =>
                    setCollocationRows((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, phrase: e.target.value } : item,
                      ),
                    )
                  }
                  placeholder="英文词组（如 alleviate poverty）"
                  className="min-h-[40px] min-w-0 flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 text-base sm:text-sm text-[var(--ink-primary)] focus:border-[var(--brand-primary)] focus:outline-none"
                />
                <input
                  type="text"
                  value={col.meaning}
                  onChange={(e) =>
                    setCollocationRows((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, meaning: e.target.value } : item,
                      ),
                    )
                  }
                  placeholder="中文含义"
                  className="min-h-[40px] min-w-0 flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 text-base sm:text-sm text-[var(--ink-primary)] focus:border-[var(--brand-primary)] focus:outline-none"
                />
                {collocationRows.length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      setCollocationRows((prev) => prev.filter((_, i) => i !== idx))
                    }
                    aria-label="删除词组"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--ink-muted)] hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            ))}
          </div>

          {/* 7. Examples */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--ink-secondary)]">
                7. 例句用法与翻译
              </span>
              <button
                type="button"
                onClick={() =>
                  setExampleRows((prev) => [
                    ...prev,
                    { sentence: '', translation: '', note: '' },
                  ])
                }
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-[var(--brand-ink)] hover:bg-[var(--brand-soft)]"
              >
                <Plus className="h-3.5 w-3.5" />
                新增例句
              </button>
            </div>
            {exampleRows.map((ex, idx) => (
              <div
                key={idx}
                className="space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-2.5"
              >
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={ex.sentence}
                    onChange={(e) =>
                      setExampleRows((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, sentence: e.target.value } : item,
                        ),
                      )
                    }
                    placeholder="B2-C1 英文例句"
                    className="min-h-[40px] min-w-0 flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-base sm:text-sm text-[var(--ink-primary)] focus:border-[var(--brand-primary)] focus:outline-none"
                  />
                  {exampleRows.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setExampleRows((prev) => prev.filter((_, i) => i !== idx))
                      }
                      aria-label="删除例句"
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--ink-muted)] hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    value={ex.translation}
                    onChange={(e) =>
                      setExampleRows((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, translation: e.target.value } : item,
                        ),
                      )
                    }
                    placeholder="中文翻译"
                    className="min-h-[40px] w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-base sm:text-sm text-[var(--ink-primary)] focus:border-[var(--brand-primary)] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={ex.note}
                    onChange={(e) =>
                      setExampleRows((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, note: e.target.value } : item,
                        ),
                      )
                    }
                    placeholder="用法提示（可选）"
                    className="min-h-[40px] w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-base sm:text-sm text-[var(--ink-primary)] focus:border-[var(--brand-primary)] focus:outline-none"
                  />
                </div>
              </div>
            ))}
          </div>

          {/* 8. Derivatives */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--ink-secondary)]">
                8. 词性派生词族
              </span>
              <button
                type="button"
                onClick={() =>
                  setDerivativeRows((prev) => [...prev, { word: '', pos: 'n.', meaning: '' }])
                }
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-[var(--brand-ink)] hover:bg-[var(--brand-soft)]"
              >
                <Plus className="h-3.5 w-3.5" />
                新增派生词
              </button>
            </div>
            {derivativeRows.map((der, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  type="text"
                  value={der.word}
                  onChange={(e) =>
                    setDerivativeRows((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, word: e.target.value } : item,
                      ),
                    )
                  }
                  placeholder="派生词（如 alleviation）"
                  className="min-h-[40px] min-w-0 flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 text-base sm:text-sm text-[var(--ink-primary)] focus:border-[var(--brand-primary)] focus:outline-none"
                />
                <select
                  value={der.pos}
                  onChange={(e) =>
                    setDerivativeRows((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, pos: e.target.value } : item,
                      ),
                    )
                  }
                  aria-label={`派生词 ${idx + 1} 词性`}
                  className="min-h-[40px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 font-mono text-base sm:text-xs font-semibold text-[var(--ink-primary)]"
                >
                  {ALL_POS_TAGS.map((tag) => (
                    <option key={tag} value={tag}>
                      {tag}
                    </option>
                  ))}
                  {der.pos && !ALL_POS_TAGS.includes(der.pos as PosTag) && (
                    <option value={der.pos}>{der.pos}</option>
                  )}
                </select>
                <input
                  type="text"
                  value={der.meaning}
                  onChange={(e) =>
                    setDerivativeRows((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, meaning: e.target.value } : item,
                      ),
                    )
                  }
                  placeholder="中文含义"
                  className="min-h-[40px] min-w-0 flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 text-base sm:text-sm text-[var(--ink-primary)] focus:border-[var(--brand-primary)] focus:outline-none"
                />
                {derivativeRows.length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      setDerivativeRows((prev) => prev.filter((_, i) => i !== idx))
                    }
                    aria-label="删除派生词"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--ink-muted)] hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            ))}
          </div>

          {/* 9. AI Explanation */}
          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">
              9. AI 释义 / 核心记忆要点
            </label>
            <textarea
              rows={2}
              value={aiExplanation}
              onChange={(e) => setAiExplanation(e.target.value)}
              placeholder="构词逻辑、写作高分场景或易错搭配总结..."
              className="w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3 text-base sm:text-sm text-[var(--ink-primary)] focus:border-[var(--brand-primary)] focus:outline-none"
            />
          </div>

          {/* Topics */}
          <div>
            <span className="mb-1.5 block text-xs font-semibold text-[var(--ink-secondary)]">
              雅思场景标签
            </span>
            <div className="flex flex-wrap gap-1.5">
              {ALL_IELTS_TOPICS.map((topic) => {
                const selected = topics.includes(topic);
                return (
                  <button
                    key={topic}
                    type="button"
                    onClick={() => toggleTopic(topic)}
                    className={`min-h-[36px] rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                      selected
                        ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-ink)]'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--ink-secondary)]'
                    }`}
                  >
                    {TOPIC_LABELS[topic]}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Personal Notes */}
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--ink-secondary)]">
              个人助记笔记（可选）
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="易混词区分、写作造句心得..."
              className="w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3 text-base sm:text-sm text-[var(--ink-primary)] focus:border-[var(--brand-primary)] focus:outline-none"
            />
          </div>
        </form>

        {/* Sticky Bottom Footer Actions */}
        <div
          className="sticky bottom-0 flex shrink-0 items-center justify-end gap-2.5 border-t border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 py-3 safe-bottom"
          data-testid="word-editor-footer"
        >
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-xl border border-[var(--border-hairline)] px-4 text-sm font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
          >
            取消
          </button>
          <button
            type="submit"
            form="word-editor-form"
            disabled={saving}
            data-testid="btn-save-word"
            className="min-h-[44px] rounded-xl bg-[var(--brand-primary)] px-5 text-sm font-semibold text-white hover:bg-[var(--brand-hover)] disabled:opacity-50"
          >
            {saving ? '保存中...' : isEditing ? '保存修改' : '确认添加'}
          </button>
        </div>
      </div>
    </div>
  );
}
