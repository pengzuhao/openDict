import { useEffect, useState } from 'react';
import { Plus, Sparkles, Trash2, X } from 'lucide-react';
import { parsePosAndMeanings } from '../../core/posParser';
import { createInitialSrs } from '../../core/srs';
import { db, normalizeWordId } from '../../db';
import {
  ALL_IELTS_TOPICS,
  ALL_POS_TAGS,
  TOPIC_LABELS,
  type IeltsTopic,
  type PosMeaning,
  type PosTag,
  type WordEntry,
} from '../../types';

export interface WordEditorModalProps {
  isOpen: boolean;
  initialWord?: WordEntry | null;
  defaultChapter?: number;
  onClose: () => void;
  onSaved?: (word: WordEntry) => void;
}

interface EditablePosRow {
  pos: PosTag;
  meaning: string;
  pattern: string;
  englishDef: string;
  collocationsText: string;
  example: string;
}

function toEditableRows(meanings: PosMeaning[]): EditablePosRow[] {
  if (meanings.length === 0) {
    return [
      {
        pos: 'vt.',
        meaning: '',
        pattern: '',
        englishDef: '',
        collocationsText: '',
        example: '',
      },
    ];
  }
  return meanings.map((item) => ({
    pos: item.pos,
    meaning: item.meaning,
    pattern: item.pattern ?? '',
    englishDef: item.englishDef ?? '',
    collocationsText: (item.collocations ?? []).join(', '),
    example: item.example ?? '',
  }));
}

export function WordEditorModal({
  isOpen,
  initialWord,
  defaultChapter = 1,
  onClose,
  onSaved,
}: WordEditorModalProps) {
  const isEditing = Boolean(initialWord);

  const [wordText, setWordText] = useState('');
  const [chapter, setChapter] = useState(defaultChapter);
  const [isHighFreq, setIsHighFreq] = useState(false);
  const [ukPhonetic, setUkPhonetic] = useState('');
  const [usPhonetic, setUsPhonetic] = useState('');
  const [topics, setTopics] = useState<IeltsTopic[]>(['general']);
  const [rows, setRows] = useState<EditablePosRow[]>(toEditableRows([]));
  const [quickParseInput, setQuickParseInput] = useState('');
  const [notes, setNotes] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setQuickParseInput('');
    if (initialWord) {
      setWordText(initialWord.word);
      setChapter(initialWord.chapter);
      setIsHighFreq(initialWord.isHighFreq);
      setUkPhonetic(initialWord.phonetics.uk ?? '');
      setUsPhonetic(initialWord.phonetics.us ?? '');
      setTopics(initialWord.topics.length > 0 ? [...initialWord.topics] : ['general']);
      setRows(toEditableRows(initialWord.posMeanings));
      setNotes(initialWord.notes ?? '');
    } else {
      setWordText('');
      setChapter(Math.max(1, defaultChapter));
      setIsHighFreq(false);
      setUkPhonetic('');
      setUsPhonetic('');
      setTopics(['general']);
      setRows(toEditableRows([]));
      setNotes('');
    }
  }, [isOpen, initialWord, defaultChapter]);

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
        collocationsText: '',
        example: '',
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

    const validMeanings: PosMeaning[] = rows
      .filter((row) => row.meaning.trim().length > 0)
      .map((row) => {
        const collocations = row.collocationsText
          .split(/[,，;；]/)
          .map((s) => s.trim())
          .filter(Boolean);
        return {
          pos: row.pos,
          meaning: row.meaning.trim(),
          ...(row.pattern.trim() ? { pattern: row.pattern.trim() } : {}),
          ...(row.englishDef.trim() ? { englishDef: row.englishDef.trim() } : {}),
          ...(collocations.length > 0 ? { collocations } : {}),
          ...(row.example.trim() ? { example: row.example.trim() } : {}),
        };
      });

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

      const uniquePos = Array.from(new Set(validMeanings.map((m) => m.pos)));
      let orderInChapter = initialWord?.orderInChapter ?? 1;
      if (!initialWord || initialWord.chapter !== safeChapter) {
        const chapterCount = await db.words.where('chapter').equals(safeChapter).count();
        orderInChapter = chapterCount + 1;
      }

      const entry: WordEntry = {
        id,
        word: cleanWord,
        chapter: safeChapter,
        orderInChapter,
        isHighFreq,
        topics: topics.length > 0 ? topics : ['general'],
        pos: uniquePos,
        posMeanings: validMeanings,
        phonetics: {
          ...(ukPhonetic.trim() ? { uk: ukPhonetic.trim() } : {}),
          ...(usPhonetic.trim() ? { us: usPhonetic.trim() } : {}),
        },
        bookStatus: initialWord?.bookStatus ?? 'new',
        inWordbook: initialWord?.inWordbook ?? false,
        srs: initialWord?.srs ?? createInitialSrs(),
        source: initialWord?.source ?? 'manual',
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
      <div className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-2xl sm:rounded-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-3">
          <h2 className="text-base font-semibold text-[var(--ink-primary)]">
            {isEditing ? `编辑词条 · ${initialWord?.word}` : '手动新增词条'}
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

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
          {errorMsg && (
            <div
              className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-800/80 dark:bg-rose-950/50 dark:text-rose-300"
              role="alert"
            >
              {errorMsg}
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
              <label className="mb-1 block text-xs font-medium text-[var(--ink-secondary)]">
                章节编号
              </label>
              <input
                type="number"
                min={1}
                max={999}
                value={chapter}
                onChange={(e) => setChapter(Math.max(1, Number(e.target.value) || 1))}
                className="min-h-[44px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 text-base sm:text-sm text-[var(--ink-primary)] focus:border-[var(--brand-primary)] focus:outline-none"
              />
            </div>
          </div>

          {/* Phonetics & High Freq */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--ink-secondary)]">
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
              <label className="mb-1 block text-xs font-medium text-[var(--ink-secondary)]">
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

          <label className="flex min-h-[44px] cursor-pointer items-center justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2">
            <div>
              <span className="text-sm font-medium text-[var(--ink-primary)]">标记为雅思高频核心词</span>
              <p className="text-xs text-[var(--ink-muted)]">高频词在到期复习队列中享有更高优先级</p>
            </div>
            <input
              type="checkbox"
              checked={isHighFreq}
              onChange={(e) => setIsHighFreq(e.target.checked)}
              className="h-5 w-5 rounded accent-[var(--brand-primary)]"
            />
          </label>

          {/* Quick POS Parser */}
          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3">
            <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-[var(--ink-primary)]">
              <Sparkles className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              词性释义智能速填（自动拆分 vt./vi. 与括号搭配）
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

          {/* Structured POS Meanings */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--ink-secondary)]">
                精细词性与释义结构 *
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
                className="space-y-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3"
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
                    value={row.collocationsText}
                    onChange={(e) => updateRow(idx, { collocationsText: e.target.value })}
                    placeholder="高频搭配（逗号分隔）"
                    className="min-h-[40px] w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-base sm:text-sm text-[var(--ink-primary)] focus:border-[var(--brand-primary)] focus:outline-none"
                  />
                </div>

                <input
                  type="text"
                  value={row.englishDef}
                  onChange={(e) => updateRow(idx, { englishDef: e.target.value })}
                  placeholder="简明英文释义（用于释义反推自测）"
                  className="min-h-[40px] w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-base sm:text-sm text-[var(--ink-primary)] focus:border-[var(--brand-primary)] focus:outline-none"
                />

                <input
                  type="text"
                  value={row.example}
                  onChange={(e) => updateRow(idx, { example: e.target.value })}
                  placeholder="B2-C1 雅思语境例句"
                  className="min-h-[40px] w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-base sm:text-sm text-[var(--ink-primary)] focus:border-[var(--brand-primary)] focus:outline-none"
                />
              </div>
            ))}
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

          {/* Footer actions */}
          <div className="flex items-center justify-end gap-2.5 border-t border-[var(--border-hairline)] pt-3 safe-bottom">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-xl border border-[var(--border-hairline)] px-4 text-sm font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={saving}
              data-testid="btn-save-word"
              className="min-h-[44px] rounded-xl bg-[var(--brand-primary)] px-5 text-sm font-semibold text-white hover:bg-[var(--brand-hover)] disabled:opacity-50"
            >
              {saving ? '保存中...' : isEditing ? '保存修改' : '确认添加'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
