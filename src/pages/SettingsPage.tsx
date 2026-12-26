import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  Cpu,
  Database,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Laptop,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Smartphone,
  Sliders,
  Wifi,
  Wrench,
} from 'lucide-react';
import { db, ensureSeedData, saveSettings } from '../db';
import {
  exportBackupJson,
  exportFile,
  exportWordsToCsv,
  markBackupCompleted,
} from '../core/exporter';
import { AiClientError, testAiConnection } from '../core/aiClient';
import { ImportWizard } from '../components/import/ImportWizard';
import type {
  AccentType,
  AiProviderConfig,
  AiProviderType,
  AppSettings,
  LayoutMode,
  ThemeMode,
} from '../types';

const PROVIDER_PRESETS: Record<
  AiProviderType,
  {
    name: string;
    shortDesc: string;
    baseUrl: string;
    model: string;
    label: string;
    requiresKey: boolean;
  }
> = {
  openai_compatible: {
    name: 'OpenAI / DeepSeek 兼容',
    shortDesc: '支持 OpenAI、DeepSeek、OpenRouter、硅基流动',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    label: 'OpenAI 兼容接口',
    requiresKey: true,
  },
  gemini: {
    name: 'Google Gemini',
    shortDesc: 'Gemini REST 直连（支持 JSON 输出）',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.0-flash',
    label: 'Google Gemini',
    requiresKey: true,
  },
  ollama: {
    name: 'Ollama 本地离线',
    shortDesc: '零 API Key，本机隐私推理',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5:7b',
    label: 'Ollama 本地模型',
    requiresKey: false,
  },
};

function formatBackupTime(iso?: string): string {
  if (!iso) return '尚未备份';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '尚未备份';
    return d.toLocaleString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function SettingsPage({
  settings,
  onUpdateSettings,
  onOpenAdmin,
}: {
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onOpenAdmin?: () => void;
}) {
  const stats = useLiveQuery(async () => {
    const [words, aiCacheCount, quizCount] = await Promise.all([
      db.words.toArray(),
      db.aiCache.count(),
      db.quizSessions.count(),
    ]);
    const chapterSet = new Set(words.map((w) => w.chapter));
    return {
      wordCount: words.length,
      chapterCount: chapterSet.size,
      aiCacheCount,
      quizCount,
    };
  }, []) ?? { wordCount: 0, chapterCount: 0, aiCacheCount: 0, quizCount: 0 };

  // Backup export states
  const [includeApiKey, setIncludeApiKey] = useState(false);
  const [exportStatus, setExportStatus] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  // BYOK AI draft form state
  const [draftAi, setDraftAi] = useState<AiProviderConfig>({ ...settings.ai });
  const [showApiKey, setShowApiKey] = useState(false);
  const [aiSavedMsg, setAiSavedMsg] = useState<string | null>(null);
  const [isTestingAi, setIsTestingAi] = useState(false);
  const [aiTestResult, setAiTestResult] = useState<{
    ok: boolean;
    message: string;
    hint?: string;
  } | null>(null);

  // Restore builtin lexicon state
  const [restoreMsg, setRestoreMsg] = useState<string | null>(null);
  const [isRestoring, setIsRestoring] = useState(false);

  useEffect(() => {
    setDraftAi({ ...settings.ai });
  }, [settings.ai]);

  const handleExportJson = async () => {
    setIsExporting(true);
    setExportStatus(null);
    try {
      const content = await exportBackupJson({ includeApiKey });
      const stamp = new Date().toISOString().slice(0, 10);
      const res = await exportFile({
        filename: `opendict-backup-${stamp}.json`,
        content,
        mimeType: 'application/json;charset=utf-8',
        title: 'OpenDict 本地备份',
      });
      if (res.ok) {
        const updated = await markBackupCompleted();
        await onUpdateSettings({ lastBackupAt: updated.lastBackupAt });
        const methodText =
          res.method === 'share'
            ? '已唤起系统分享面板'
            : res.method === 'clipboard'
              ? '已将备份 JSON 复制到剪贴板'
              : '已开始下载 JSON 备份文件';
        setExportStatus({
          ok: true,
          text: `${methodText}（${includeApiKey ? '包含 API Key，请妥善保管' : '已自动剔除 API Key'}）。`,
        });
      } else {
        setExportStatus({ ok: false, text: res.error || '导出失败，请重试。' });
      }
    } catch (err) {
      setExportStatus({
        ok: false,
        text: err instanceof Error ? err.message : '生成 JSON 备份失败。',
      });
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportCsv = async () => {
    setIsExporting(true);
    setExportStatus(null);
    try {
      const words = await db.words.toArray();
      const csv = exportWordsToCsv(words);
      const stamp = new Date().toISOString().slice(0, 10);
      const res = await exportFile({
        filename: `opendict-words-${stamp}.csv`,
        content: csv,
        mimeType: 'text/csv;charset=utf-8',
        title: 'OpenDict 词表导出',
      });
      if (res.ok) {
        setExportStatus({
          ok: true,
          text: `已导出 ${words.length} 个词条为 CSV 文件。`,
        });
      } else {
        setExportStatus({ ok: false, text: res.error || 'CSV 导出失败。' });
      }
    } catch (err) {
      setExportStatus({
        ok: false,
        text: err instanceof Error ? err.message : '导出 CSV 失败。',
      });
    } finally {
      setIsExporting(false);
    }
  };

  const handleSelectProvider = (provider: AiProviderType) => {
    const preset = PROVIDER_PRESETS[provider];
    setDraftAi((prev) => ({
      ...prev,
      provider,
      baseUrl: preset.baseUrl,
      model: preset.model,
      label: preset.label,
    }));
    setAiTestResult(null);
    setAiSavedMsg(null);
  };

  const handleSaveAiConfig = async () => {
    setAiSavedMsg(null);
    const cleaned: AiProviderConfig = {
      ...draftAi,
      baseUrl: draftAi.baseUrl.trim(),
      model: draftAi.model.trim(),
      apiKey: draftAi.apiKey.trim(),
      label: draftAi.label?.trim() || PROVIDER_PRESETS[draftAi.provider].label,
    };
    await onUpdateSettings({ ai: cleaned });
    setAiSavedMsg('AI 配置已保存至本地 IndexedDB');
  };

  const handleTestAi = async () => {
    setIsTestingAi(true);
    setAiTestResult(null);
    const cleaned: AiProviderConfig = {
      ...draftAi,
      baseUrl: draftAi.baseUrl.trim(),
      model: draftAi.model.trim(),
      apiKey: draftAi.apiKey.trim(),
      label: draftAi.label?.trim() || PROVIDER_PRESETS[draftAi.provider].label,
    };
    try {
      const res = await testAiConnection(cleaned);
      setAiTestResult({
        ok: res.ok,
        message: res.message || `连通正常（${res.latencyMs}ms · ${res.model}）`,
      });
    } catch (err) {
      if (err instanceof AiClientError) {
        setAiTestResult({
          ok: false,
          message: err.message,
          hint: err.hint,
        });
      } else {
        setAiTestResult({
          ok: false,
          message: err instanceof Error ? err.message : '连通性测试失败',
          hint: '请检查 Base URL、模型名称、API Key 及跨域（CORS）设置。',
        });
      }
    } finally {
      setIsTestingAi(false);
    }
  };

  const handleRestoreBuiltin = async () => {
    setIsRestoring(true);
    setRestoreMsg(null);
    try {
      await saveSettings({ seedVersion: 0 });
      const { seededWords, seededAiCache } = await ensureSeedData();
      if (seededWords === 0 && seededAiCache === 0) {
        setRestoreMsg('内置 100 核心词与离线示范缓存均完整存在，无需重复补齐。');
      } else {
        setRestoreMsg(
          `已安全补齐内置词条 ${seededWords} 个、离线示范 AI 缓存 ${seededAiCache} 条（原有词库与 SRS 进度完好保留）。`,
        );
      }
    } catch (err) {
      setRestoreMsg(err instanceof Error ? err.message : '恢复内置示范词库失败。');
    } finally {
      setIsRestoring(false);
    }
  };

  const requiresKey = PROVIDER_PRESETS[draftAi.provider].requiresKey;
  const isPipelineEnabled = Boolean(settings.adminPipeline?.enabled);

  return (
    <div className="min-w-0 space-y-4 pb-6">
      {/* 0. Admin Word Publishing Console Entry Card */}
      <section className="rounded-2xl border border-[#1E3A5F]/20 bg-white p-4 shadow-xs dark:border-blue-800/60 dark:bg-[#1B1F23]">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Wrench className="h-4.5 w-4.5 shrink-0 text-[#1E3A5F] dark:text-blue-400" />
              <h2 className="text-base font-bold text-stone-900 dark:text-slate-100">
                后台管理 · 单词发布工作台
              </h2>
              <span
                data-testid="settings-admin-switch-badge"
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                  isPipelineEnabled
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-200'
                    : 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700/70 dark:bg-amber-950/40 dark:text-amber-200'
                }`}
              >
                {isPipelineEnabled ? (
                  <>
                    <ShieldCheck className="h-3 w-3 shrink-0" />
                    <span>自动检索已开启</span>
                  </>
                ) : (
                  <>
                    <ShieldOff className="h-3 w-3 shrink-0" />
                    <span>自动检索已关闭</span>
                  </>
                )}
              </span>
            </div>
            <p className="text-xs leading-relaxed text-stone-600 dark:text-slate-400">
              管理 9 项标准单词属性，支持 GitHub 开源词库检索、三事实源交叉验证与 20 词章节入库发布（默认关闭外部自动检索）。
            </p>
          </div>

          <button
            type="button"
            data-testid="btn-open-admin"
            onClick={() => onOpenAdmin?.()}
            className="inline-flex min-h-[44px] shrink-0 touch-manipulation items-center justify-center gap-1.5 rounded-xl bg-[#1E3A5F] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#162d4a] dark:bg-blue-700 dark:hover:bg-blue-600"
          >
            <span>进入发布工作台</span>
            <ChevronRight className="h-4 w-4 shrink-0" />
          </button>
        </div>
      </section>

      {/* 1. Local Data Safety & Backup Card */}
      <section className="rounded-2xl border border-stone-200/90 bg-white p-4 shadow-xs dark:border-slate-700/80 dark:bg-[#1B1F23]">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Database className="h-4.5 w-4.5 shrink-0 text-[#1E3A5F] dark:text-blue-400" />
            <h2 className="text-base font-bold text-stone-900 dark:text-slate-100">
              本地数据安全与备份
            </h2>
          </div>
          <span className="rounded-md bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-stone-600 dark:bg-slate-800 dark:text-slate-300">
            IndexedDB 纯本地
          </span>
        </div>

        {/* Stats strip */}
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-xl bg-[#F7F5F0] p-2.5 text-center dark:bg-slate-800/60">
            <div className="text-[11px] text-stone-500 dark:text-slate-400">词库总数</div>
            <div className="mt-0.5 text-lg font-bold text-stone-900 dark:text-slate-100">
              {stats.wordCount}
            </div>
          </div>
          <div className="rounded-xl bg-[#F7F5F0] p-2.5 text-center dark:bg-slate-800/60">
            <div className="text-[11px] text-stone-500 dark:text-slate-400">章节数</div>
            <div className="mt-0.5 text-lg font-bold text-stone-900 dark:text-slate-100">
              {stats.chapterCount}
            </div>
          </div>
          <div className="rounded-xl bg-[#F7F5F0] p-2.5 text-center dark:bg-slate-800/60">
            <div className="text-[11px] text-stone-500 dark:text-slate-400">AI 缓存</div>
            <div className="mt-0.5 text-lg font-bold text-stone-900 dark:text-slate-100">
              {stats.aiCacheCount}
            </div>
          </div>
        </div>

        {/* Last backup status & iOS Safari/WKWebView reminder */}
        <div
          className={`mt-3 flex items-start gap-2 rounded-xl border p-3 text-xs ${
            settings.lastBackupAt
              ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-800/60 dark:bg-emerald-950/30 dark:text-emerald-200'
              : 'border-amber-200 bg-amber-50/80 text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-200'
          }`}
        >
          {settings.lastBackupAt ? (
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          ) : (
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
          )}
          <div className="min-w-0 space-y-0.5">
            <p className="font-semibold">上次备份：{formatBackupTime(settings.lastBackupAt)}</p>
            {!settings.lastBackupAt && (
              <p className="leading-relaxed opacity-90">
                所有词库与记忆进度仅保存在本机。iOS Safari / 移动端 WebView 在存储空间紧张时可能清理缓存，建议定期导出 JSON 备份。
              </p>
            )}
          </div>
        </div>

        {/* Include API Key opt-in toggle */}
        <label className="mt-3 flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl border border-stone-200/80 bg-stone-50/70 px-3 py-2 text-xs text-stone-700 dark:border-slate-700/70 dark:bg-slate-800/40 dark:text-slate-300">
          <input
            type="checkbox"
            data-testid="checkbox-include-apikey"
            checked={includeApiKey}
            onChange={(e) => setIncludeApiKey(e.target.checked)}
            className="h-4 w-4 shrink-0 rounded border-stone-300 text-[#1E3A5F] focus:ring-[#1E3A5F]"
          />
          <span className="leading-snug">
            导出 JSON 时包含 API Key（默认关闭，自动剔除密钥防泄露）
          </span>
        </label>

        {/* Export Buttons */}
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button
            type="button"
            data-testid="btn-export-json"
            onClick={handleExportJson}
            disabled={isExporting}
            className="inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-2 rounded-xl bg-[#1E3A5F] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#162d4a] disabled:opacity-50 dark:bg-blue-700 dark:hover:bg-blue-600"
          >
            <Download className="h-4 w-4 shrink-0" />
            <span>导出 JSON 完整备份</span>
          </button>

          <button
            type="button"
            data-testid="btn-export-csv"
            onClick={handleExportCsv}
            disabled={isExporting}
            className="inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-2 rounded-xl border border-stone-300 bg-white px-4 text-xs font-semibold text-stone-800 transition-colors hover:bg-stone-50 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
          >
            <FileSpreadsheet className="h-4 w-4 shrink-0" />
            <span>导出 CSV 词表</span>
          </button>
        </div>

        {exportStatus && (
          <div
            role="status"
            className={`mt-2.5 flex items-start gap-2 rounded-xl border p-2.5 text-xs ${
              exportStatus.ok
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-200'
                : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-200'
            }`}
          >
            {exportStatus.ok ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            <span className="break-words">{exportStatus.text}</span>
          </div>
        )}
      </section>

      {/* 2. Batch Import Wizard Card */}
      <section className="rounded-2xl border border-stone-200/90 bg-white p-4 shadow-xs dark:border-slate-700/80 dark:bg-[#1B1F23]">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-stone-900 dark:text-slate-100">
            批量导入词库与备份恢复
          </h2>
          <span className="text-[11px] text-stone-500 dark:text-slate-400">支持 Dry-Run 预检</span>
        </div>
        <ImportWizard />
      </section>

      {/* 3. BYOK AI Provider Configuration Card */}
      <section className="rounded-2xl border border-stone-200/90 bg-white p-4 shadow-xs dark:border-slate-700/80 dark:bg-[#1B1F23]">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Cpu className="h-4.5 w-4.5 shrink-0 text-[#1E3A5F] dark:text-blue-400" />
            <h2 className="text-base font-bold text-stone-900 dark:text-slate-100">
              BYOK AI 模型配置
            </h2>
          </div>
          <span className="text-[11px] text-stone-500 dark:text-slate-400">密钥仅存本机</span>
        </div>

        {/* Provider preset selector */}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {(Object.keys(PROVIDER_PRESETS) as AiProviderType[]).map((key) => {
            const preset = PROVIDER_PRESETS[key];
            const active = draftAi.provider === key;
            return (
              <button
                key={key}
                type="button"
                data-testid={`provider-preset-${key}`}
                onClick={() => handleSelectProvider(key)}
                className={`flex min-h-[52px] touch-manipulation flex-col items-start justify-center rounded-xl border px-3 py-2 text-left transition-all ${
                  active
                    ? 'border-[#1E3A5F] bg-blue-50/70 text-[#1E3A5F] dark:border-blue-500 dark:bg-blue-950/40 dark:text-blue-200'
                    : 'border-stone-200 bg-stone-50/60 text-stone-700 hover:bg-stone-100 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-300'
                }`}
              >
                <span className="text-xs font-bold">{preset.name}</span>
                <span className="mt-0.5 text-[11px] leading-tight opacity-80">
                  {preset.shortDesc}
                </span>
              </button>
            );
          })}
        </div>

        {/* Quick DeepSeek shortcut when openai_compatible */}
        {draftAi.provider === 'openai_compatible' && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px] text-stone-500 dark:text-slate-400">
            <span>常用端点快填：</span>
            <button
              type="button"
              onClick={() =>
                setDraftAi((prev) => ({
                  ...prev,
                  baseUrl: 'https://api.deepseek.com/v1',
                  model: 'deepseek-chat',
                  label: 'DeepSeek',
                }))
              }
              className="rounded-md border border-stone-200 bg-stone-50 px-2 py-0.5 font-medium text-stone-700 hover:bg-stone-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
            >
              DeepSeek
            </button>
            <button
              type="button"
              onClick={() =>
                setDraftAi((prev) => ({
                  ...prev,
                  baseUrl: 'https://api.openai.com/v1',
                  model: 'gpt-4o-mini',
                  label: 'OpenAI',
                }))
              }
              className="rounded-md border border-stone-200 bg-stone-50 px-2 py-0.5 font-medium text-stone-700 hover:bg-stone-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
            >
              OpenAI
            </button>
            <button
              type="button"
              onClick={() =>
                setDraftAi((prev) => ({
                  ...prev,
                  baseUrl: 'https://openrouter.ai/api/v1',
                  model: 'openai/gpt-4o-mini',
                  label: 'OpenRouter',
                }))
              }
              className="rounded-md border border-stone-200 bg-stone-50 px-2 py-0.5 font-medium text-stone-700 hover:bg-stone-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
            >
              OpenRouter
            </button>
          </div>
        )}

        {/* Fields */}
        <div className="mt-3 space-y-3">
          <div>
            <label
              htmlFor="ai-base-url"
              className="mb-1 block text-xs font-semibold text-stone-700 dark:text-slate-300"
            >
              Base URL（接口地址）
            </label>
            <input
              id="ai-base-url"
              data-testid="input-ai-baseurl"
              type="url"
              value={draftAi.baseUrl}
              onChange={(e) => {
                setDraftAi((prev) => ({ ...prev, baseUrl: e.target.value }));
                setAiSavedMsg(null);
              }}
              placeholder={PROVIDER_PRESETS[draftAi.provider].baseUrl}
              className="min-h-[44px] w-full rounded-xl border border-stone-200 bg-white px-3 text-base text-stone-900 focus:border-[#1E3A5F] focus:outline-none sm:text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="ai-model-name"
              className="mb-1 block text-xs font-semibold text-stone-700 dark:text-slate-300"
            >
              Model 名称
            </label>
            <input
              id="ai-model-name"
              data-testid="input-ai-model"
              type="text"
              value={draftAi.model}
              onChange={(e) => {
                setDraftAi((prev) => ({ ...prev, model: e.target.value }));
                setAiSavedMsg(null);
              }}
              placeholder={PROVIDER_PRESETS[draftAi.provider].model}
              className="min-h-[44px] w-full rounded-xl border border-stone-200 bg-white px-3 font-mono text-base text-stone-900 focus:border-[#1E3A5F] focus:outline-none sm:text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between gap-2">
              <label
                htmlFor="ai-api-key"
                className="text-xs font-semibold text-stone-700 dark:text-slate-300"
              >
                API Key {!requiresKey && <span className="font-normal text-stone-400">（Ollama 可留空）</span>}
              </label>
              <span className="text-[11px] text-stone-400 dark:text-slate-500">仅保存在本机</span>
            </div>
            <div className="relative flex items-center">
              <input
                id="ai-api-key"
                data-testid="input-ai-apikey"
                type={showApiKey ? 'text' : 'password'}
                value={draftAi.apiKey}
                onChange={(e) => {
                  setDraftAi((prev) => ({ ...prev, apiKey: e.target.value }));
                  setAiSavedMsg(null);
                }}
                autoComplete="off"
                placeholder={requiresKey ? 'sk-...' : '本地 Ollama 无需填写'}
                className="min-h-[44px] w-full rounded-xl border border-stone-200 bg-white py-2 pr-11 pl-3 font-mono text-base text-stone-900 focus:border-[#1E3A5F] focus:outline-none sm:text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={() => setShowApiKey((v) => !v)}
                aria-label={showApiKey ? '隐藏 API Key' : '显示 API Key'}
                className="absolute right-1 inline-flex h-10 w-10 touch-manipulation items-center justify-center rounded-lg text-stone-500 hover:bg-stone-100 dark:text-slate-400 dark:hover:bg-slate-800"
              >
                {showApiKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </div>

        {/* Test + Save actions */}
        <div className="mt-3.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button
            type="button"
            data-testid="btn-test-ai"
            onClick={handleTestAi}
            disabled={isTestingAi}
            className="inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-2 rounded-xl border border-stone-300 bg-white px-4 text-xs font-semibold text-stone-800 transition-colors hover:bg-stone-50 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
          >
            <Wifi className={`h-4 w-4 shrink-0 ${isTestingAi ? 'animate-pulse' : ''}`} />
            <span>{isTestingAi ? '正在测试连通性...' : '测试连通性'}</span>
          </button>

          <button
            type="button"
            data-testid="btn-save-ai"
            onClick={handleSaveAiConfig}
            className="inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-2 rounded-xl bg-[#1E3A5F] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#162d4a] dark:bg-blue-700 dark:hover:bg-blue-600"
          >
            <Save className="h-4 w-4 shrink-0" />
            <span>保存 AI 配置</span>
          </button>
        </div>

        {aiSavedMsg && (
          <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            <span>{aiSavedMsg}</span>
          </p>
        )}

        {aiTestResult && (
          <div
            role={aiTestResult.ok ? 'status' : 'alert'}
            data-testid={aiTestResult.ok ? 'ai-test-success' : 'ai-error-banner'}
            className={`mt-2.5 flex items-start gap-2 rounded-xl border p-3 text-xs ${
              aiTestResult.ok
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-200'
                : 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-200'
            }`}
          >
            {aiTestResult.ok ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            )}
            <div className="min-w-0 space-y-0.5">
              <p className="font-semibold break-words">{aiTestResult.message}</p>
              {aiTestResult.hint && (
                <p className="opacity-90 break-words">{aiTestResult.hint}</p>
              )}
            </div>
          </div>
        )}
      </section>

      {/* 4. Learning Preferences & Builtin Lexicon Restore */}
      <section className="rounded-2xl border border-stone-200/90 bg-white p-4 shadow-xs dark:border-slate-700/80 dark:bg-[#1B1F23]">
        <div className="mb-3 flex items-center gap-2">
          <Sliders className="h-4.5 w-4.5 shrink-0 text-[#1E3A5F] dark:text-blue-400" />
          <h2 className="text-base font-bold text-stone-900 dark:text-slate-100">学习偏好</h2>
        </div>

        <div className="space-y-4">
          {/* Default Accent */}
          <div>
            <p className="mb-1.5 text-xs font-semibold text-stone-700 dark:text-slate-300">
              默认发音口音
            </p>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { value: 'uk', label: '英音 UK（雅思首选）' },
                  { value: 'us', label: '美音 US' },
                ] as { value: AccentType; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => void onUpdateSettings({ accent: opt.value })}
                  className={`min-h-[44px] touch-manipulation rounded-xl border px-3 text-xs font-semibold transition-colors ${
                    settings.accent === opt.value
                      ? 'border-[#1E3A5F] bg-blue-50/80 text-[#1E3A5F] dark:border-blue-500 dark:bg-blue-950/40 dark:text-blue-200'
                      : 'border-stone-200 bg-stone-50/70 text-stone-700 hover:bg-stone-100 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-300'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Theme */}
          <div>
            <p className="mb-1.5 text-xs font-semibold text-stone-700 dark:text-slate-300">
              外观主题
            </p>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { value: 'system', label: '跟随系统' },
                  { value: 'light', label: '浅色纸感' },
                  { value: 'dark', label: '深色护眼' },
                ] as { value: ThemeMode; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => void onUpdateSettings({ theme: opt.value })}
                  className={`min-h-[44px] touch-manipulation rounded-xl border px-2 text-xs font-semibold transition-colors ${
                    settings.theme === opt.value
                      ? 'border-[#1E3A5F] bg-blue-50/80 text-[#1E3A5F] dark:border-blue-500 dark:bg-blue-950/40 dark:text-blue-200'
                      : 'border-stone-200 bg-stone-50/70 text-stone-700 hover:bg-stone-100 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-300'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Desktop Layout Mode */}
          <div>
            <p className="mb-1.5 text-xs font-semibold text-stone-700 dark:text-slate-300">
              桌面端布局视图
            </p>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { value: 'mobile', label: '手机舒适视图', icon: Smartphone },
                  { value: 'wide', label: '宽屏工作台', icon: Laptop },
                ] as { value: LayoutMode; label: string; icon: typeof Smartphone }[]
              ).map((opt) => {
                const Icon = opt.icon;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => void onUpdateSettings({ layoutMode: opt.value })}
                    className={`inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors ${
                      settings.layoutMode === opt.value
                        ? 'border-[#1E3A5F] bg-blue-50/80 text-[#1E3A5F] dark:border-blue-500 dark:bg-blue-950/40 dark:text-blue-200'
                        : 'border-stone-200 bg-stone-50/70 text-stone-700 hover:bg-stone-100 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-300'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Daily New Words Limit */}
          <div>
            <p className="mb-1.5 text-xs font-semibold text-stone-700 dark:text-slate-300">
              每日新词上限
            </p>
            <div className="grid grid-cols-4 gap-2">
              {[10, 20, 30, 50].map((limit) => (
                <button
                  key={limit}
                  type="button"
                  data-testid={`daily-limit-${limit}`}
                  onClick={() => void onUpdateSettings({ dailyNewLimit: limit })}
                  className={`min-h-[44px] touch-manipulation rounded-xl border px-2 text-xs font-semibold transition-colors ${
                    settings.dailyNewLimit === limit
                      ? 'border-[#1E3A5F] bg-blue-50/80 text-[#1E3A5F] dark:border-blue-500 dark:bg-blue-950/40 dark:text-blue-200'
                      : 'border-stone-200 bg-stone-50/70 text-stone-700 hover:bg-stone-100 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-300'
                  }`}
                >
                  {limit} 词
                </button>
              ))}
            </div>
          </div>

          {/* Daily new words + toggles */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-2 rounded-xl border border-stone-200/80 bg-stone-50/70 px-3 py-2 text-xs text-stone-700 dark:border-slate-700/70 dark:bg-slate-800/40 dark:text-slate-300">
              <span>切词自动播音</span>
              <input
                type="checkbox"
                checked={settings.autoPlayAudio}
                onChange={(e) => void onUpdateSettings({ autoPlayAudio: e.target.checked })}
                className="h-4 w-4 rounded border-stone-300 text-[#1E3A5F]"
              />
            </label>
            <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-2 rounded-xl border border-stone-200/80 bg-stone-50/70 px-3 py-2 text-xs text-stone-700 dark:border-slate-700/70 dark:bg-slate-800/40 dark:text-slate-300">
              <span>卡片显示音标</span>
              <input
                type="checkbox"
                checked={settings.showPhonetics}
                onChange={(e) => void onUpdateSettings({ showPhonetics: e.target.checked })}
                className="h-4 w-4 rounded border-stone-300 text-[#1E3A5F]"
              />
            </label>
          </div>

          {/* Safe restore builtin starter lexicon */}
          <div className="border-t border-stone-200/80 pt-3.5 dark:border-slate-700/80">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-stone-800 dark:text-slate-200">
                  恢复内置示范词库与离线 AI 缓存
                </p>
                <p className="mt-0.5 text-[11px] text-stone-500 dark:text-slate-400">
                  仅补齐缺失的内置核心词与示范缓存，绝不覆盖你已有的背词记录或导入词条。
                </p>
              </div>
              <button
                type="button"
                data-testid="btn-restore-builtin"
                onClick={handleRestoreBuiltin}
                disabled={isRestoring}
                className="inline-flex min-h-[44px] shrink-0 touch-manipulation items-center justify-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3.5 text-xs font-semibold text-stone-800 transition-colors hover:bg-stone-50 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
              >
                <RotateCcw className={`h-3.5 w-3.5 shrink-0 ${isRestoring ? 'animate-spin' : ''}`} />
                <span>{isRestoring ? '正在检查...' : '恢复内置示范词库'}</span>
              </button>
            </div>
            {restoreMsg && (
              <p className="mt-2 rounded-lg bg-stone-50 px-3 py-2 text-xs text-stone-700 ring-1 ring-stone-200/80 dark:bg-slate-800/60 dark:text-slate-300 dark:ring-slate-700">
                {restoreMsg}
              </p>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
