import { useEffect, useState } from 'react';
import { AlertCircle, Flame, Pencil, StickyNote, Trash2 } from 'lucide-react';
import { saveWordMnemonic } from '../../core/wordActions';
import {
  MNEMONIC_TYPE_LABELS,
  type MnemonicType,
  type WordEntry,
} from '../../types';

export interface MnemonicCardProps {
  word: WordEntry;
  highlightStubborn?: boolean;
  onSaved?: (updated: WordEntry) => void;
}

const MNEMONIC_TYPES: readonly MnemonicType[] = [
  'root',
  'assoc',
  'confusable',
  'custom',
] as const;

const MNEMONIC_PLACEHOLDERS: Record<MnemonicType, string> = {
  root: '例如：sub-（下）+ stain（持）→ 持续支撑',
  assoc: '例如：用熟悉的发音或画面联想词义',
  confusable: '例如：注意与形近词拼写及词性区别',
  custom: '写一句只有自己秒懂的记忆线索…',
};

export function MnemonicCard({
  word,
  highlightStubborn = false,
  onSaved,
}: MnemonicCardProps) {
  const savedMnemonic = word.mnemonic?.text?.trim() ? word.mnemonic : null;

  const [isEditing, setIsEditing] = useState(false);
  const [selectedType, setSelectedType] = useState<MnemonicType>(
    savedMnemonic?.type ?? 'custom',
  );
  const [draftText, setDraftText] = useState(savedMnemonic?.text ?? '');
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Reset editor state cleanly when switching to a different word
  useEffect(() => {
    setIsEditing(false);
    setSelectedType(word.mnemonic?.text?.trim() ? word.mnemonic.type : 'custom');
    setDraftText(word.mnemonic?.text ?? '');
    setSaving(false);
    setErrorMessage(null);
  }, [word.id]);

  const handleOpenEditor = () => {
    setSelectedType(savedMnemonic?.type ?? 'custom');
    setDraftText(savedMnemonic?.text ?? '');
    setErrorMessage(null);
    setIsEditing(true);
  };

  const handleCancel = () => {
    setIsEditing(false);
    setErrorMessage(null);
    setSelectedType(savedMnemonic?.type ?? 'custom');
    setDraftText(savedMnemonic?.text ?? '');
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    setErrorMessage(null);
    try {
      const trimmed = draftText.trim();
      const updated = await saveWordMnemonic(
        word.id,
        trimmed ? { type: selectedType, text: trimmed } : null,
      );
      if (!updated) {
        setErrorMessage('未能保存助记：当前词条不存在或已被移除。');
        return;
      }
      setIsEditing(false);
      onSaved?.(updated);
    } catch (err) {
      setErrorMessage(
        err instanceof Error && err.message
          ? `保存助记失败：${err.message}`
          : '保存助记失败，请稍后重试。',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async () => {
    if (saving) return;
    setSaving(true);
    setErrorMessage(null);
    try {
      const updated = await saveWordMnemonic(word.id, null);
      if (!updated) {
        setErrorMessage('未能清除助记：当前词条不存在或已被移除。');
        return;
      }
      setDraftText('');
      setSelectedType('custom');
      setIsEditing(false);
      onSaved?.(updated);
    } catch (err) {
      setErrorMessage(
        err instanceof Error && err.message
          ? `清除助记失败：${err.message}`
          : '清除助记失败，请稍后重试。',
      );
    } finally {
      setSaving(false);
    }
  };

  const lapsesCount = word.srs?.lapses ?? 0;

  const cardSurfaceClass = highlightStubborn
    ? savedMnemonic || isEditing
      ? 'border border-amber-300/90 border-l-[3px] border-l-amber-500 bg-amber-50/75 dark:border-amber-700/70 dark:border-l-amber-400 dark:bg-amber-950/35'
      : 'border border-dashed border-amber-400/90 border-l-[3px] border-l-amber-500 bg-amber-50/70 dark:border-amber-600/70 dark:border-l-amber-400 dark:bg-amber-950/30'
    : savedMnemonic || isEditing
      ? 'border border-[var(--border-hairline)] border-l-[3px] border-l-[var(--brand-primary)] bg-[var(--bg-elevated)]'
      : 'border border-dashed border-[var(--border-strong)] bg-[var(--bg-elevated)]/70';

  const typeLabel = savedMnemonic
    ? MNEMONIC_TYPE_LABELS[savedMnemonic.type] ?? MNEMONIC_TYPE_LABELS.custom
    : null;

  return (
    <section
      aria-label="助记便签"
      data-testid="mnemonic-card"
      className={`min-w-0 rounded-xl p-3 transition-colors ${cardSurfaceClass}`}
    >
      {/* Top header strip */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold tracking-wide text-[var(--ink-muted)]">
            <StickyNote className="h-3.5 w-3.5 shrink-0 text-[var(--brand-ink)]" />
            助记
          </span>
          {typeLabel && !isEditing && (
            <span className="inline-flex items-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--brand-ink)]">
              {typeLabel}
            </span>
          )}
          {highlightStubborn && (
            <span className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-100/90 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 dark:border-amber-700/80 dark:bg-amber-900/60 dark:text-amber-200">
              <Flame className="h-3 w-3 shrink-0" />
              已遗忘 {lapsesCount} 次 · 急救置顶
            </span>
          )}
        </div>

        {!isEditing && (
          <button
            type="button"
            onClick={handleOpenEditor}
            data-testid="mnemonic-edit-btn"
            className="inline-flex min-h-[40px] shrink-0 touch-manipulation items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-xs font-semibold text-[var(--brand-ink)] transition-colors hover:border-[var(--brand-primary)] hover:bg-[var(--bg-subtle)]"
          >
            <Pencil className="h-3.5 w-3.5 shrink-0" />
            <span>{savedMnemonic ? '编辑' : '写我的助记'}</span>
          </button>
        )}
      </div>

      {/* Content or inline editor */}
      {isEditing ? (
        <div className="mt-2.5 space-y-2.5">
          {/* 4 category toggle pills */}
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="助记分类">
            {MNEMONIC_TYPES.map((type) => {
              const active = selectedType === type;
              return (
                <button
                  key={type}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSelectedType(type)}
                  className={`inline-flex min-h-[40px] shrink-0 touch-manipulation items-center justify-center rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
                    active
                      ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-ink)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {MNEMONIC_TYPE_LABELS[type]}
                </button>
              );
            })}
          </div>

          <textarea
            value={draftText}
            onChange={(e) => setDraftText(e.target.value)}
            placeholder={MNEMONIC_PLACEHOLDERS[selectedType]}
            rows={3}
            disabled={saving}
            data-testid="mnemonic-input"
            aria-label="助记内容"
            className="w-full min-h-[88px] resize-y rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-3 py-2 text-xs leading-relaxed text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--brand-primary)] focus:outline-none"
          />

          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-1.5 rounded-lg border border-rose-200 bg-rose-50/90 px-2.5 py-2 text-xs text-rose-800 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-200"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600 dark:text-rose-400" />
              <span className="min-w-0 break-words">{errorMessage}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              {savedMnemonic && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleClear()}
                  data-testid="mnemonic-clear-btn"
                  className="inline-flex min-h-[40px] shrink-0 touch-manipulation items-center gap-1 rounded-lg border border-rose-200 bg-[var(--bg-card)] px-2.5 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-50 disabled:opacity-50 dark:border-rose-800/70 dark:text-rose-300 dark:hover:bg-rose-950/50"
                >
                  <Trash2 className="h-3.5 w-3.5 shrink-0" />
                  <span>清除</span>
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={handleCancel}
                className="inline-flex min-h-[40px] shrink-0 touch-manipulation items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-xs font-semibold text-[var(--ink-secondary)] transition-colors hover:bg-[var(--bg-subtle)] disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave()}
                data-testid="mnemonic-save-btn"
                className="inline-flex min-h-[40px] shrink-0 touch-manipulation items-center justify-center rounded-lg border border-[var(--brand-primary)] bg-[var(--brand-primary)] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[var(--brand-hover)] disabled:opacity-50"
              >
                {saving ? '保存中…' : '保存'}
              </button>
            </div>
          </div>
        </div>
      ) : savedMnemonic ? (
        <p className="mt-2 whitespace-pre-wrap break-words text-xs leading-relaxed text-[var(--ink-primary)]">
          {savedMnemonic.text}
        </p>
      ) : (
        <p className="mt-1.5 text-xs leading-relaxed text-[var(--ink-muted)]">
          暂无助记 · 写一句帮自己记牢
        </p>
      )}
    </section>
  );
}
