import { useRef, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Trash2,
  Upload,
} from 'lucide-react';
import { db } from '../../db';
import {
  commitImport,
  previewImport,
  type CommitImportResult,
} from '../../core/importer';
import type { ImportPreviewResult } from '../../types';
import { PosBadge } from '../word/PosBadge';

export interface ImportWizardProps {
  onImportComplete?: (result: CommitImportResult) => void;
}

const SAMPLE_SNIPPET = `word,pos,meaning,pattern,isHighFreq,topics
mitigate,vt.,缓和；减轻,vt. + sth.,true,environment
comply,vi.,遵守；服从,vi. + with sth.,true,government`;

export function ImportWizard({ onImportComplete }: ImportWizardProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [rawText, setRawText] = useState('');
  const [filename, setFilename] = useState<string | undefined>(undefined);
  const [preview, setPreview] = useState<ImportPreviewResult | null>(null);
  const [overwriteProgress, setOverwriteProgress] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [isCommitting, setIsCommitting] = useState(false);
  const [commitResult, setCommitResult] = useState<CommitImportResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const runDryPreview = async (
    content: string,
    sourceName?: string,
    explicitOverwrite?: boolean,
  ) => {
    setErrorMsg(null);
    setCommitResult(null);
    if (!content.trim()) {
      setPreview(null);
      setErrorMsg('请先选择 CSV / TXT / JSON 文件，或在下方粘贴词表文本。');
      return;
    }

    setIsParsing(true);
    try {
      const existingWords = await db.words.toArray();
      const result = previewImport(content, {
        filename: sourceName,
        existingWords,
        overwriteProgress: explicitOverwrite,
      });
      setPreview(result);
      const effectiveOverwrite =
        explicitOverwrite !== undefined ? explicitOverwrite : Boolean(result.isOpenDictBackup);
      setOverwriteProgress(effectiveOverwrite);
    } catch (err) {
      setPreview(null);
      setErrorMsg(err instanceof Error ? err.message : '解析导入内容失败，请检查文件格式。');
    } finally {
      setIsParsing(false);
    }
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setCommitResult(null);
    try {
      const text = await file.text();
      setFilename(file.name);
      setRawText(text);
      await runDryPreview(text, file.name);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '读取文件失败，请重试。');
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleToggleOverwrite = async (nextChecked: boolean) => {
    setOverwriteProgress(nextChecked);
    if (rawText.trim()) {
      await runDryPreview(rawText, filename, nextChecked);
    }
  };

  const handleConfirmImport = async () => {
    if (!preview || preview.validWords.length === 0) return;
    setIsCommitting(true);
    setErrorMsg(null);
    try {
      const result = await commitImport(preview, { overwriteProgress });
      setCommitResult(result);
      onImportComplete?.(result);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '写入本地词库失败，请检查存储空间。');
    } finally {
      setIsCommitting(false);
    }
  };

  const handleReset = () => {
    setRawText('');
    setFilename(undefined);
    setPreview(null);
    setOverwriteProgress(false);
    setCommitResult(null);
    setErrorMsg(null);
  };

  const errorIssues = preview?.issues.filter((i) => i.severity === 'error') ?? [];
  const warningIssues = preview?.issues.filter((i) => i.severity === 'warning') ?? [];
  const chapterCount =
    preview?.chapterRange ? preview.chapterRange[1] - preview.chapterRange[0] + 1 : 0;

  return (
    <div className="min-w-0 space-y-3">
      {/* File Upload Drop Area */}
      <div className="rounded-xl border border-dashed border-stone-300 bg-[#F7F5F0]/70 p-3.5 dark:border-slate-600 dark:bg-slate-800/40">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-stone-900 dark:text-slate-100">
              选择词表或备份文件（支持 3,400+ 词）
            </p>
            <p className="mt-0.5 text-xs text-stone-500 dark:text-slate-400">
              支持 <code className="font-mono">.csv</code> / <code className="font-mono">.txt</code> /{' '}
              <code className="font-mono">.json</code>，自动识别 <code className="font-mono">vt.</code>/
              <code className="font-mono">vi.</code> 并按每 20 词自动分章。
            </p>
          </div>
          <label className="inline-flex min-h-[44px] shrink-0 cursor-pointer touch-manipulation items-center justify-center gap-2 rounded-xl bg-[#1E3A5F] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#162d4a] dark:bg-blue-700 dark:hover:bg-blue-600">
            <Upload className="h-4 w-4 shrink-0" />
            <span>选择文件</span>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.txt,.tsv,.json,text/csv,text/plain,application/json"
              data-testid="import-file-input"
              onChange={handleFileChange}
              className="sr-only"
            />
          </label>
        </div>

        {filename && (
          <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg bg-white px-2.5 py-1.5 text-xs text-stone-700 ring-1 ring-stone-200 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700">
            <span className="flex min-w-0 items-center gap-1.5 truncate">
              <FileSpreadsheet className="h-4 w-4 shrink-0 text-[#1E3A5F] dark:text-blue-400" />
              <span className="truncate font-medium">{filename}</span>
            </span>
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-stone-400 hover:bg-stone-100 hover:text-rose-600 dark:hover:bg-slate-800"
              aria-label="清除当前导入内容"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Paste Raw Text Area */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor="import-paste-input"
            className="text-xs font-semibold text-stone-700 dark:text-slate-300"
          >
            或直接粘贴文本（CSV / Tab / 竖线 / JSON）
          </label>
          <button
            type="button"
            onClick={() => {
              setFilename('sample.csv');
              setRawText(SAMPLE_SNIPPET);
              void runDryPreview(SAMPLE_SNIPPET, 'sample.csv');
            }}
            className="text-xs font-medium text-[#1E3A5F] underline-offset-2 hover:underline dark:text-blue-400"
          >
            填入示例测试
          </button>
        </div>
        <textarea
          id="import-paste-input"
          data-testid="import-paste-textarea"
          value={rawText}
          onChange={(e) => {
            setRawText(e.target.value);
            // Clear stale uploaded filename on manual edit/paste so format detection follows pasted content
            if (filename !== undefined) {
              setFilename(undefined);
            }
          }}
          rows={4}
          placeholder="例如：alleviate,vt.,缓解；减轻,vt. + sth.,true,environment"
          className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2.5 font-mono text-base text-stone-800 placeholder:text-stone-400 focus:border-[#1E3A5F] focus:outline-none sm:text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:placeholder:text-slate-500"
        />
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="btn-preview-import"
            onClick={() => void runDryPreview(rawText, filename)}
            disabled={isParsing || !rawText.trim()}
            className="inline-flex min-h-[44px] touch-manipulation items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-4 text-xs font-semibold text-stone-800 transition-colors hover:bg-stone-50 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
          >
            <FileText className="h-4 w-4 shrink-0" />
            <span>{isParsing ? '正在预检...' : '预检解析（Dry-Run）'}</span>
          </button>
          {(rawText || preview) && (
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex min-h-[44px] touch-manipulation items-center gap-1 rounded-xl px-3 text-xs font-medium text-stone-500 hover:bg-stone-100 hover:text-stone-800 dark:text-slate-400 dark:hover:bg-slate-800"
            >
              清空
            </button>
          )}
        </div>
      </div>

      {/* Parse / Commit Error */}
      {errorMsg && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
          <span className="break-words">{errorMsg}</span>
        </div>
      )}

      {/* Dry-Run Preview Result */}
      {preview && (
        <div
          data-testid="import-preview-panel"
          className="space-y-3 rounded-xl border border-stone-200 bg-stone-50/80 p-3.5 dark:border-slate-700 dark:bg-slate-800/50"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-bold tracking-wide text-stone-800 uppercase dark:text-slate-100">
              导入预检结果（{preview.format.toUpperCase()}
              {preview.isOpenDictBackup ? ' · OpenDict 完整备份' : ''}）
            </h4>
            <span className="text-[11px] text-stone-500 dark:text-slate-400">
              {overwriteProgress
                ? '将恢复备份中的 SRS 进度与单词本状态'
                : '重复词默认合并且保留原有 SRS 记忆进度'}
            </span>
          </div>

          {/* OpenDict Backup SRS Restore Checkbox */}
          {preview.isOpenDictBackup && (
            <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs text-[#1E3A5F] dark:border-blue-800/70 dark:bg-blue-950/40 dark:text-blue-200">
              <input
                type="checkbox"
                data-testid="checkbox-restore-progress"
                checked={overwriteProgress}
                onChange={(e) => void handleToggleOverwrite(e.target.checked)}
                className="h-4 w-4 shrink-0 rounded border-blue-300 text-[#1E3A5F] focus:ring-[#1E3A5F]"
              />
              <span className="font-medium leading-snug">
                恢复备份中的学习进度与单词本（SRS 状态、遗忘次数、到期日；绝不覆盖本地 API Key）
              </span>
            </label>
          )}

          {/* 4-stat grid */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-lg bg-white p-2.5 ring-1 ring-stone-200/80 dark:bg-slate-900 dark:ring-slate-700">
              <div className="text-[11px] text-stone-500 dark:text-slate-400">有效词条</div>
              <div className="mt-0.5 text-lg font-bold text-stone-900 dark:text-slate-100">
                {preview.validWords.length}
              </div>
            </div>
            <div className="rounded-lg bg-white p-2.5 ring-1 ring-stone-200/80 dark:bg-slate-900 dark:ring-slate-700">
              <div className="text-[11px] text-stone-500 dark:text-slate-400">新增 / 合并去重</div>
              <div className="mt-0.5 text-sm font-bold text-emerald-700 dark:text-emerald-400">
                +{preview.newCount}{' '}
                <span className="font-normal text-stone-500 dark:text-slate-400">
                  / {preview.duplicateCount} 合并
                </span>
              </div>
            </div>
            <div className="rounded-lg bg-white p-2.5 ring-1 ring-stone-200/80 dark:bg-slate-900 dark:ring-slate-700">
              <div className="text-[11px] text-stone-500 dark:text-slate-400">自动切分章节</div>
              <div className="mt-0.5 text-sm font-bold text-[#1E3A5F] dark:text-blue-300">
                {preview.chapterRange
                  ? `Ch.${preview.chapterRange[0]}–${preview.chapterRange[1]} (${chapterCount}章)`
                  : '—'}
              </div>
            </div>
            <div className="rounded-lg bg-white p-2.5 ring-1 ring-stone-200/80 dark:bg-slate-900 dark:ring-slate-700">
              <div className="text-[11px] text-stone-500 dark:text-slate-400">词性待补全</div>
              <div
                className={`mt-0.5 text-lg font-bold ${
                  preview.missingPosCount > 0
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-stone-700 dark:text-slate-300'
                }`}
              >
                {preview.missingPosCount}
              </div>
            </div>
          </div>

          {/* Backup extras notice */}
          {((preview.aiCacheEntries?.length ?? 0) > 0 ||
            (preview.quizSessions?.length ?? 0) > 0 ||
            (preview.draftWords?.length ?? 0) > 0 ||
            (preview.checkPlans?.length ?? 0) > 0) && (
            <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs text-[#1E3A5F] dark:border-blue-800/70 dark:bg-blue-950/40 dark:text-blue-300">
              检测到完整备份附带数据：AI 缓存 {preview.aiCacheEntries?.length ?? 0} 条，测验记录{' '}
              {preview.quizSessions?.length ?? 0} 条
              {(preview.draftWords?.length ?? 0) > 0 && `，后台草稿 ${preview.draftWords?.length} 条`}
              {(preview.checkPlans?.length ?? 0) > 0 && `，抽查计划 ${preview.checkPlans?.length} 份`}
              ，确认导入时将一并恢复。
            </div>
          )}

          {/* Sample normalized POS preview */}
          {preview.validWords.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-stone-600 dark:text-slate-300">
                词性归一化抽样预览（前 {Math.min(6, preview.validWords.length)} 条）：
              </p>
              <div className="space-y-1">
                {preview.validWords.slice(0, 6).map((w) => (
                  <div
                    key={w.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white px-2.5 py-1.5 text-xs ring-1 ring-stone-200/70 dark:bg-slate-900 dark:ring-slate-700/80"
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-stone-900 dark:text-slate-100">
                        {w.word}
                      </span>
                      {w.pos.length > 0 ? (
                        w.pos.map((tag) => <PosBadge key={tag} pos={tag} size="xs" />)
                      ) : (
                        <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-800 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                          待补全词性
                        </span>
                      )}
                      <span className="truncate text-stone-600 dark:text-slate-400">
                        {w.posMeanings[0]?.meaning || '—'}
                      </span>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] text-stone-400 dark:text-slate-500">
                      Ch.{w.chapter}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Row issues (errors & warnings with exact line numbers) */}
          {(errorIssues.length > 0 || warningIssues.length > 0) && (
            <div className="space-y-1.5 rounded-lg border border-amber-200/90 bg-amber-50/70 p-2.5 text-xs dark:border-amber-800/60 dark:bg-amber-950/30">
              <div className="flex items-center gap-1.5 font-semibold text-amber-900 dark:text-amber-200">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>
                  行级校验提示（{errorIssues.length} 条错误，{warningIssues.length} 条警告）
                </span>
              </div>
              <ul className="max-h-36 space-y-1 overflow-y-auto pr-1 text-[11px]">
                {preview.issues.slice(0, 15).map((issue, idx) => (
                  <li
                    key={`${issue.line}-${idx}`}
                    className={`break-words ${
                      issue.severity === 'error'
                        ? 'text-rose-700 dark:text-rose-300'
                        : 'text-amber-800 dark:text-amber-300'
                    }`}
                  >
                    <span className="font-mono font-semibold">L{issue.line}:</span> {issue.message}
                  </li>
                ))}
                {preview.issues.length > 15 && (
                  <li className="text-stone-500 dark:text-slate-400">
                    ... 另有 {preview.issues.length - 15} 条提示未展开
                  </li>
                )}
              </ul>
            </div>
          )}

          {/* Commit Button */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              data-testid="btn-confirm-import"
              onClick={handleConfirmImport}
              disabled={isCommitting || preview.validWords.length === 0}
              className="inline-flex min-h-[44px] flex-1 touch-manipulation items-center justify-center gap-2 rounded-xl bg-[#1E3A5F] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#162d4a] disabled:cursor-not-allowed disabled:opacity-50 dark:bg-blue-700 dark:hover:bg-blue-600"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>
                {isCommitting
                  ? '正在分批写入 IndexedDB...'
                  : `确认导入词库（${preview.validWords.length} 词）`}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Commit Success Feedback */}
      {commitResult && (
        <div
          role="status"
          data-testid="import-success-banner"
          className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-200"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <div className="min-w-0 space-y-0.5">
            <p className="font-semibold">
              导入完成：共写入 {commitResult.totalWritten} 词（新增 {commitResult.inserted} 词，合并更新{' '}
              {commitResult.updated} 词）
            </p>
            {(commitResult.aiCacheImported > 0 || commitResult.quizSessionsImported > 0) && (
              <p className="text-emerald-800/90 dark:text-emerald-300/90">
                同步恢复 AI 缓存 {commitResult.aiCacheImported} 条、自测记录{' '}
                {commitResult.quizSessionsImported} 条。
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
