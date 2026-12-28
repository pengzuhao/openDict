import { useEffect, useRef, useState } from 'react';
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
  Link2,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Shuffle,
  Smartphone,
  Sliders,
  Wifi,
  Wrench,
} from 'lucide-react';
import { db, DEFAULT_AI_FALLBACK_CONFIG, restoreMissingBuiltinWords } from '../db';
import {
  exportBackupJson,
  exportFile,
  exportWordsToCsv,
  markBackupCompleted,
  type ExportFileResult,
} from '../core/exporter';
import { AI_PROVIDER_PRESETS, AiClientError, testAiConnection } from '../core/aiClient';
import { pullSyncFromGist, syncWithGist } from '../core/gistSync';
import {
  fetchLocalConfig,
  isLocalConfigDevEnv,
  LOCAL_CONFIG_FILENAME,
  persistSettingsToLocalFile,
  reloadSettingsFromLocalFile,
} from '../core/localConfigSync';
import { ImportWizard } from '../components/import/ImportWizard';
import { AppUpdateCard } from '../components/settings/AppUpdateCard';
import { CloudSyncCard } from '../components/settings/CloudSyncCard';
import { GenerateInviteModal } from '../components/settings/EncryptedInviteModal';
import { InviteManagerCard } from '../components/settings/InviteManagerCard';
import { checkForAppUpdate, type AppUpdateCheckResult } from '../core/appUpdate';
import { extractEncryptedPayloadFromInput } from '../core/shareConfigCrypto';
import type {
  CloudSyncStatus,
  ManualPullResult,
  ManualSyncResult,
} from '../hooks/useCloudAutoSync';
import {
  resolveProviderKeySlot,
  type AccentType,
  type AiFallbackConfig,
  type AiProviderConfig,
  type AiProviderPresetKey,
  type AiProviderType,
  type AppSettings,
  type CloudSyncConfig,
  type InviteRevocationSettings,
  type IssuedInviteRecord,
  type LayoutMode,
  type ThemeMode,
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
    shortDesc: '支持魔搭、百度千帆、OpenAI、DeepSeek、OpenRouter',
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

const QUICK_PRIMARY_PRESETS: Array<{
  key: AiProviderPresetKey;
  label: string;
}> = [
  { key: 'modelscope', label: '魔搭 ModelScope（每日2000次）' },
  { key: 'qianfan', label: '百度千帆（ERNIE-5.5）' },
  { key: 'deepseek', label: 'DeepSeek' },
  { key: 'gemini', label: 'Gemini' },
  { key: 'ollama', label: 'Ollama 本地' },
];

const QUICK_FALLBACK_PRESETS: Array<{
  key: AiProviderPresetKey;
  label: string;
}> = [
  { key: 'modelscope_backup', label: '魔搭备选（DeepSeek）' },
  { key: 'qianfan', label: '百度千帆（ERNIE-5.5）' },
  { key: 'gemini', label: 'Gemini' },
  { key: 'ollama', label: 'Ollama' },
];

function buildProviderKeysVault(ai: AiProviderConfig): Record<string, string> {
  const vault: Record<string, string> = {};
  for (const [k, v] of Object.entries(ai.providerKeys ?? {})) {
    if (typeof v === 'string' && v.trim()) {
      vault[k] = v.trim();
    }
  }
  if (ai.apiKey.trim()) {
    const primarySlot = resolveProviderKeySlot(ai.provider, ai.baseUrl);
    vault[primarySlot] = ai.apiKey.trim();
  }
  if (ai.fallback?.apiKey?.trim()) {
    const fallbackSlot = resolveProviderKeySlot(ai.fallback.provider, ai.fallback.baseUrl);
    vault[fallbackSlot] = ai.fallback.apiKey.trim();
  }
  return vault;
}

function normalizeDraftAi(ai: AiProviderConfig): AiProviderConfig {
  const fallback: AiFallbackConfig = {
    ...DEFAULT_AI_FALLBACK_CONFIG,
    ...(ai.fallback ?? {}),
  };
  return {
    ...ai,
    fallback,
    providerKeys: buildProviderKeysVault({ ...ai, fallback }),
  };
}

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

function formatExportFeedback(
  res: ExportFileResult,
  fileLabel: string,
  extraSuffix?: string,
): string {
  if (!res.ok) {
    return res.error || res.message || `导出${fileLabel}失败，请重试。`;
  }
  if (res.message) {
    return extraSuffix ? `${res.message}（${extraSuffix}）` : res.message;
  }
  const base =
    res.method === 'share'
      ? `已唤起系统分享面板导出${fileLabel}`
      : res.method === 'clipboard'
        ? `已将${fileLabel}内容复制到剪贴板，请手动粘贴保存`
        : `已开始下载${fileLabel}`;
  return extraSuffix ? `${base}（${extraSuffix}）。` : `${base}。`;
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

export function SettingsPage({
  settings,
  onUpdateSettings,
  onOpenAdmin,
  storagePersisted = null,
  cloudSyncStatus = 'idle',
  onTriggerCloudSync,
  onTriggerCloudPull,
  updateInfo,
  checkingUpdate,
  updateCheckError,
  onCheckUpdate,
  onImportInvitePayload,
}: {
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onOpenAdmin?: () => void;
  storagePersisted?: boolean | null;
  cloudSyncStatus?: CloudSyncStatus;
  onTriggerCloudSync?: (overrideConfig?: CloudSyncConfig) => Promise<ManualSyncResult>;
  onTriggerCloudPull?: (overrideConfig?: CloudSyncConfig) => Promise<ManualPullResult>;
  updateInfo?: AppUpdateCheckResult | null;
  checkingUpdate?: boolean;
  updateCheckError?: string | null;
  onCheckUpdate?: () => Promise<void>;
  onImportInvitePayload?: (payload: string) => void;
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

  // BYOK AI draft form state — protected against external non-AI settings updates via isAiDirtyRef
  const [draftAi, setDraftAi] = useState<AiProviderConfig>(() => normalizeDraftAi(settings.ai));
  const [isAiDirty, setIsAiDirty] = useState(false);
  const isAiDirtyRef = useRef(false);
  const lastSyncedAiJsonRef = useRef(JSON.stringify(normalizeDraftAi(settings.ai)));

  const [showApiKey, setShowApiKey] = useState(false);
  const [showFallbackApiKey, setShowFallbackApiKey] = useState(false);
  const [aiSavedMsg, setAiSavedMsg] = useState<string | null>(null);
  const [isTestingAi, setIsTestingAi] = useState(false);
  const [aiTestResult, setAiTestResult] = useState<{
    ok: boolean;
    message: string;
    hint?: string;
  } | null>(null);
  const testAiAbortRef = useRef<AbortController | null>(null);

  const [isTestingFallbackAi, setIsTestingFallbackAi] = useState(false);
  const [fallbackTestResult, setFallbackTestResult] = useState<{
    ok: boolean;
    message: string;
    hint?: string;
  } | null>(null);
  const testFallbackAbortRef = useRef<AbortController | null>(null);

  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [importInviteOpen, setImportInviteOpen] = useState(false);
  const [importInviteText, setImportInviteText] = useState('');
  const [importInviteError, setImportInviteError] = useState<string | null>(null);

  // Local fallback update-check state when SettingsPage is rendered standalone
  const [localUpdateInfo, setLocalUpdateInfo] = useState<AppUpdateCheckResult | null>(null);
  const [localCheckingUpdate, setLocalCheckingUpdate] = useState(false);
  const [localUpdateError, setLocalUpdateError] = useState<string | null>(null);

  const handleCheckUpdateAction = async () => {
    if (onCheckUpdate) {
      await onCheckUpdate();
      return;
    }
    setLocalCheckingUpdate(true);
    setLocalUpdateError(null);
    try {
      const result = await checkForAppUpdate();
      setLocalUpdateInfo(result);
    } catch (err) {
      setLocalUpdateError(err instanceof Error ? err.message : '检查更新失败，请稍后重试。');
    } finally {
      setLocalCheckingUpdate(false);
    }
  };

  const handleImportInviteSubmit = () => {
    setImportInviteError(null);
    const payload = extractEncryptedPayloadFromInput(importInviteText);
    if (!payload) {
      setImportInviteError('未识别到有效的 #cfg= 激活链接或密文，请粘贴完整链接后重试。');
      return;
    }
    setImportInviteText('');
    setImportInviteOpen(false);
    if (onImportInvitePayload) {
      onImportInvitePayload(payload);
    } else if (typeof window !== 'undefined') {
      window.location.hash = `cfg=${payload}`;
    }
  };

  // Restore builtin lexicon state
  const [restoreMsg, setRestoreMsg] = useState<string | null>(null);
  const [isRestoring, setIsRestoring] = useState(false);

  // Dev-server gitignored local config file (`opendict.local.json`) status
  const [localFileState, setLocalFileState] = useState<{
    available: boolean;
    exists: boolean;
    fileName: string;
    updatedAt: string | null;
    busy: boolean;
    feedback: { ok: boolean; text: string } | null;
  }>({
    available: false,
    exists: false,
    fileName: LOCAL_CONFIG_FILENAME,
    updatedAt: null,
    busy: false,
    feedback: null,
  });

  useEffect(() => {
    if (!isLocalConfigDevEnv()) return;
    let cancelled = false;
    const refreshStatus = () => {
      void fetchLocalConfig().then((res) => {
        if (cancelled) return;
        setLocalFileState((prev) => ({
          ...prev,
          available: res.available,
          exists: res.exists,
          fileName: res.fileName,
          updatedAt: res.updatedAt,
          feedback: res.error ? { ok: false, text: res.error } : prev.feedback,
        }));
      });
    };
    refreshStatus();
    const onUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ ok?: boolean; updatedAt?: string; fileName?: string }>)
        .detail;
      if (!cancelled && detail?.ok) {
        setLocalFileState((prev) => ({
          ...prev,
          available: true,
          exists: true,
          fileName: detail.fileName || prev.fileName,
          updatedAt: detail.updatedAt ?? prev.updatedAt,
        }));
      }
    };
    window.addEventListener('opendict-local-config-updated', onUpdated);
    return () => {
      cancelled = true;
      window.removeEventListener('opendict-local-config-updated', onUpdated);
    };
  }, []);

  const handlePersistLocalFileNow = async () => {
    setLocalFileState((prev) => ({ ...prev, busy: true, feedback: null }));
    try {
      const normalizedAi = normalizeDraftAi(draftAi);
      if (isAiDirtyRef.current) {
        await onUpdateSettings({ ai: normalizedAi });
        isAiDirtyRef.current = false;
        setIsAiDirty(false);
      }
      const mergedToSave: AppSettings = {
        ...settings,
        ai: normalizedAi,
      };
      const res = await persistSettingsToLocalFile(mergedToSave);
      setLocalFileState((prev) => ({
        ...prev,
        busy: false,
        exists: res.ok ? true : prev.exists,
        updatedAt: res.updatedAt ?? prev.updatedAt,
        feedback: res.ok
          ? { ok: true, text: `已写入仓库根目录 ${res.fileName}（.gitignore 保护）` }
          : { ok: false, text: res.error || '写入本地配置文件失败' },
      }));
    } catch (err) {
      setLocalFileState((prev) => ({
        ...prev,
        busy: false,
        feedback: {
          ok: false,
          text: err instanceof Error ? err.message : '写入本地配置文件失败',
        },
      }));
    }
  };

  const handleReloadFromLocalFile = async () => {
    setLocalFileState((prev) => ({ ...prev, busy: true, feedback: null }));
    try {
      const res = await reloadSettingsFromLocalFile();
      if (res.ok) {
        isAiDirtyRef.current = false;
        setIsAiDirty(false);
      }
      setLocalFileState((prev) => ({
        ...prev,
        busy: false,
        exists: res.ok ? true : prev.exists,
        updatedAt: res.updatedAt ?? prev.updatedAt,
        feedback: { ok: res.ok, text: res.message },
      }));
    } catch (err) {
      setLocalFileState((prev) => ({
        ...prev,
        busy: false,
        feedback: {
          ok: false,
          text: err instanceof Error ? err.message : '从本地配置文件恢复失败',
        },
      }));
    }
  };

  useEffect(() => {
    const normalizedIncoming = normalizeDraftAi(settings.ai);
    const incomingJson = JSON.stringify(normalizedIncoming);
    if (incomingJson === lastSyncedAiJsonRef.current) {
      return;
    }
    lastSyncedAiJsonRef.current = incomingJson;
    // Never clobber unsaved user edits in draftAi when unrelated settings (Dark Mode / Accent / Layout) change
    if (!isAiDirtyRef.current) {
      setDraftAi(normalizedIncoming);
    }
  }, [settings.ai]);

  useEffect(() => {
    return () => {
      testAiAbortRef.current?.abort();
      testFallbackAbortRef.current?.abort();
    };
  }, []);

  const updateDraftAi = (updater: (prev: AiProviderConfig) => AiProviderConfig) => {
    isAiDirtyRef.current = true;
    setIsAiDirty(true);
    setAiSavedMsg(null);
    setDraftAi((prev) => normalizeDraftAi(updater(normalizeDraftAi(prev))));
  };

  const updateDraftFallback = (updater: (prev: AiFallbackConfig) => AiFallbackConfig) => {
    updateDraftAi((prev) => ({
      ...prev,
      fallback: updater({
        ...DEFAULT_AI_FALLBACK_CONFIG,
        ...(prev.fallback ?? {}),
      }),
    }));
  };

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
        setExportStatus({
          ok: true,
          text: formatExportFeedback(
            res,
            ' JSON 备份文件',
            includeApiKey ? '包含 API Key，请妥善保管' : '已自动剔除 API Key',
          ),
        });
      } else {
        setExportStatus({
          ok: false,
          text: formatExportFeedback(res, ' JSON 备份'),
        });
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
          text: formatExportFeedback(res, ` CSV 词表`, `共 ${words.length} 词`),
        });
      } else {
        setExportStatus({
          ok: false,
          text: formatExportFeedback(res, ' CSV 词表'),
        });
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
    testAiAbortRef.current?.abort();
    testAiAbortRef.current = null;
    setIsTestingAi(false);

    const preset = PROVIDER_PRESETS[provider];
    updateDraftAi((prev) => {
      const vault = buildProviderKeysVault(prev);
      const nextSlot = resolveProviderKeySlot(provider, preset.baseUrl);
      return {
        ...prev,
        provider,
        baseUrl: preset.baseUrl,
        model: preset.model,
        label: preset.label,
        apiKey: vault[nextSlot] ?? '',
        providerKeys: vault,
      };
    });
    setAiTestResult(null);
  };

  const handleSelectPrimaryQuickPreset = (presetKey: AiProviderPresetKey) => {
    testAiAbortRef.current?.abort();
    testAiAbortRef.current = null;
    setIsTestingAi(false);

    const preset = AI_PROVIDER_PRESETS[presetKey];
    updateDraftAi((prev) => {
      const vault = buildProviderKeysVault(prev);
      const nextSlot = resolveProviderKeySlot(preset.provider, preset.baseUrl);
      return {
        ...prev,
        provider: preset.provider,
        baseUrl: preset.baseUrl,
        model: preset.model,
        label: preset.label,
        apiKey: vault[nextSlot] ?? '',
        providerKeys: vault,
      };
    });
    setAiTestResult(null);
  };

  const handleSelectFallbackPreset = (presetKey: AiProviderPresetKey) => {
    testFallbackAbortRef.current?.abort();
    testFallbackAbortRef.current = null;
    setIsTestingFallbackAi(false);

    const preset = AI_PROVIDER_PRESETS[presetKey];
    updateDraftAi((prev) => {
      const prevFallback = prev.fallback ?? DEFAULT_AI_FALLBACK_CONFIG;
      const vault = buildProviderKeysVault(prev);
      const nextSlot = resolveProviderKeySlot(preset.provider, preset.baseUrl);
      return {
        ...prev,
        providerKeys: vault,
        fallback: {
          ...prevFallback,
          provider: preset.provider,
          baseUrl: preset.baseUrl,
          model: preset.model,
          apiKey: vault[nextSlot] ?? '',
        },
      };
    });
    setFallbackTestResult(null);
  };

  const buildCleanedAiConfig = (): AiProviderConfig => {
    const fb: AiFallbackConfig = {
      ...DEFAULT_AI_FALLBACK_CONFIG,
      ...(draftAi.fallback ?? {}),
    };
    const cleanedFallback: AiFallbackConfig = {
      enabled: Boolean(fb.enabled),
      provider: fb.provider,
      baseUrl: fb.baseUrl.trim(),
      model: fb.model.trim(),
      apiKey: fb.apiKey.trim(),
    };
    const cleanedBase: AiProviderConfig = {
      ...draftAi,
      baseUrl: draftAi.baseUrl.trim(),
      model: draftAi.model.trim(),
      apiKey: draftAi.apiKey.trim(),
      label: draftAi.label?.trim() || PROVIDER_PRESETS[draftAi.provider].label,
      fallback: cleanedFallback,
    };
    return {
      ...cleanedBase,
      providerKeys: buildProviderKeysVault(cleanedBase),
    };
  };

  const handleSaveAiConfig = async () => {
    setAiSavedMsg(null);
    const cleaned = buildCleanedAiConfig();
    isAiDirtyRef.current = false;
    setIsAiDirty(false);
    lastSyncedAiJsonRef.current = JSON.stringify(cleaned);
    setDraftAi(cleaned);
    await onUpdateSettings({ ai: cleaned });
    setAiSavedMsg('AI 配置已保存至本地 IndexedDB');
  };

  const handleTestAi = async () => {
    testAiAbortRef.current?.abort();
    const controller = new AbortController();
    testAiAbortRef.current = controller;

    setIsTestingAi(true);
    setAiTestResult(null);
    const cleaned = buildCleanedAiConfig();
    try {
      const res = await testAiConnection(cleaned, controller.signal);
      if (controller.signal.aborted) return;
      setAiTestResult({
        ok: res.ok,
        message: res.message || `连通正常（${res.latencyMs}ms · ${res.model}）`,
      });
    } catch (err) {
      if (controller.signal.aborted || isAbortError(err)) return;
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
      if (testAiAbortRef.current === controller) {
        testAiAbortRef.current = null;
        setIsTestingAi(false);
      }
    }
  };

  const handleTestFallbackAi = async () => {
    testFallbackAbortRef.current?.abort();
    const controller = new AbortController();
    testFallbackAbortRef.current = controller;

    setIsTestingFallbackAi(true);
    setFallbackTestResult(null);
    const fb: AiFallbackConfig = {
      ...DEFAULT_AI_FALLBACK_CONFIG,
      ...(draftAi.fallback ?? {}),
    };
    const fallbackOnlyConfig: AiProviderConfig = {
      provider: fb.provider,
      baseUrl: fb.baseUrl.trim(),
      model: fb.model.trim(),
      apiKey: fb.apiKey.trim(),
      label: '备用容灾通道',
      temperature: draftAi.temperature,
      timeoutMs: draftAi.timeoutMs,
    };
    try {
      const res = await testAiConnection(fallbackOnlyConfig, controller.signal);
      if (controller.signal.aborted) return;
      setFallbackTestResult({
        ok: res.ok,
        message: res.message || `备用通道连通正常（${res.latencyMs}ms · ${res.model}）`,
      });
    } catch (err) {
      if (controller.signal.aborted || isAbortError(err)) return;
      if (err instanceof AiClientError) {
        setFallbackTestResult({
          ok: false,
          message: err.message,
          hint: err.hint,
        });
      } else {
        setFallbackTestResult({
          ok: false,
          message: err instanceof Error ? err.message : '备用通道连通性测试失败',
          hint: '请检查备用通道 Base URL、模型名称、API Key 及跨域设置。',
        });
      }
    } finally {
      if (testFallbackAbortRef.current === controller) {
        testFallbackAbortRef.current = null;
        setIsTestingFallbackAi(false);
      }
    }
  };

  const handleInviteCreated = async (
    record: IssuedInviteRecord,
    updatedRevocation?: InviteRevocationSettings,
  ) => {
    const existing = settings.issuedInvites ?? [];
    const nextInvites = [
      record,
      ...existing.filter((item) => item.inviteId !== record.inviteId),
    ];
    await onUpdateSettings({
      issuedInvites: nextInvites,
      ...(updatedRevocation ? { inviteRevocation: updatedRevocation } : {}),
    });
  };

  const handleRestoreBuiltin = async () => {
    setIsRestoring(true);
    setRestoreMsg(null);
    try {
      const { added, skipped, seededAiCache } = await restoreMissingBuiltinWords();
      setRestoreMsg(
        `已补回 ${added} 个缺失内置词，保留 ${skipped} 个已有词条${
          seededAiCache > 0 ? `，同步补回离线示范 AI 缓存 ${seededAiCache} 条` : ''
        }。`,
      );
    } catch (err) {
      setRestoreMsg(err instanceof Error ? err.message : '恢复内置示范词库失败。');
    } finally {
      setIsRestoring(false);
    }
  };

  const requiresKey = PROVIDER_PRESETS[draftAi.provider].requiresKey;
  const draftFallback: AiFallbackConfig = {
    ...DEFAULT_AI_FALLBACK_CONFIG,
    ...(draftAi.fallback ?? {}),
  };
  const fallbackRequiresKey = draftFallback.provider !== 'ollama';
  const isPipelineEnabled = Boolean(settings.adminPipeline?.enabled);

  const handleCloudSyncFallback = async (
    overrideConfig?: CloudSyncConfig,
  ): Promise<ManualSyncResult> => {
    if (onTriggerCloudSync) {
      return onTriggerCloudSync(overrideConfig);
    }
    try {
      const res = await syncWithGist(overrideConfig ?? settings.cloudSync);
      return {
        ok: true,
        gistId: res.gistId,
        syncedAt: res.syncedAt,
        wordCount: res.wordCount,
        pulledWords: res.pulledWords,
        createdNewGist: res.createdNewGist,
        message: `已双向同步 ${res.wordCount} 词`,
      };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : '云同步失败',
      };
    }
  };

  const handleCloudPullFallback = async (
    overrideConfig?: CloudSyncConfig,
  ): Promise<ManualPullResult> => {
    if (onTriggerCloudPull) {
      return onTriggerCloudPull(overrideConfig);
    }
    try {
      const res = await pullSyncFromGist(overrideConfig ?? settings.cloudSync);
      return {
        ok: true,
        gistId: res.gistId,
        syncedAt: res.syncedAt,
        mergedWords: res.mergedWords,
        mergedAiCache: res.mergedAiCache,
        mergedCheckPlans: res.mergedCheckPlans,
        foundRemote: res.foundRemote,
        message: res.foundRemote
          ? `已从云端恢复（合并 ${res.mergedWords} 条词条）`
          : '云端尚未发现私有 Gist 备份',
      };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : '从云端恢复失败',
      };
    }
  };

  return (
    <div className="min-w-0 space-y-4 pb-6">
      {/* 0. Admin Word Publishing Console Entry Card */}
      <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 shadow-xs">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Wrench className="h-4.5 w-4.5 shrink-0 text-[var(--brand-ink)]" />
              <h2 className="text-base font-bold text-[var(--ink-primary)]">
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
            <p className="text-xs leading-relaxed text-[var(--ink-secondary)]">
              管理 9 项标准单词属性，支持 GitHub 开源词库检索、三事实源交叉验证与 20 词章节入库发布（默认关闭外部自动检索）。
            </p>
          </div>

          <button
            type="button"
            data-testid="btn-open-admin"
            onClick={() => onOpenAdmin?.()}
            className="inline-flex min-h-[44px] shrink-0 touch-manipulation items-center justify-center gap-1.5 rounded-xl bg-[var(--brand-primary)] px-4 text-xs font-semibold text-white transition-colors hover:bg-[var(--brand-hover)]"
          >
            <span>进入发布工作台</span>
            <ChevronRight className="h-4 w-4 shrink-0" />
          </button>
        </div>
      </section>

      {/* 0.25 App Version & Manual Update Check Card */}
      <AppUpdateCard
        updateInfo={updateInfo !== undefined ? updateInfo : localUpdateInfo}
        checking={checkingUpdate !== undefined ? checkingUpdate : localCheckingUpdate}
        error={updateCheckError !== undefined ? updateCheckError : localUpdateError}
        onCheckUpdate={handleCheckUpdateAction}
      />

      {/* 0.5 GitHub Private Secret Gist Cloud Sync Card */}
      <CloudSyncCard
        settings={settings}
        storagePersisted={storagePersisted}
        cloudSyncStatus={cloudSyncStatus}
        onUpdateSettings={onUpdateSettings}
        onTriggerSync={handleCloudSyncFallback}
        onTriggerPull={handleCloudPullFallback}
      />

      {/* 1. Local Data Safety & Backup Card */}
      <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 shadow-xs">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Database className="h-4.5 w-4.5 shrink-0 text-[var(--brand-ink)]" />
            <h2 className="text-base font-bold text-[var(--ink-primary)]">
              本地数据安全与备份
            </h2>
          </div>
          <span className="rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-secondary)]">
            IndexedDB 纯本地
          </span>
        </div>

        {/* Stats strip */}
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-xl bg-[var(--bg-subtle)] p-2.5 text-center">
            <div className="text-[11px] text-[var(--ink-muted)]">词库总数</div>
            <div className="mt-0.5 text-lg font-bold text-[var(--ink-primary)]">
              {stats.wordCount}
            </div>
          </div>
          <div className="rounded-xl bg-[var(--bg-subtle)] p-2.5 text-center">
            <div className="text-[11px] text-[var(--ink-muted)]">章节数</div>
            <div className="mt-0.5 text-lg font-bold text-[var(--ink-primary)]">
              {stats.chapterCount}
            </div>
          </div>
          <div className="rounded-xl bg-[var(--bg-subtle)] p-2.5 text-center">
            <div className="text-[11px] text-[var(--ink-muted)]">AI 缓存</div>
            <div className="mt-0.5 text-lg font-bold text-[var(--ink-primary)]">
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
        <label className="mt-3 flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--ink-secondary)]">
          <input
            type="checkbox"
            data-testid="checkbox-include-apikey"
            checked={includeApiKey}
            onChange={(e) => setIncludeApiKey(e.target.checked)}
            className="h-4 w-4 shrink-0 rounded border-[var(--border-strong)] text-[var(--brand-primary)] focus:ring-[var(--brand-primary)]"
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
            className="inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-2 rounded-xl bg-[var(--brand-primary)] px-4 text-xs font-semibold text-white transition-colors hover:bg-[var(--brand-hover)] disabled:opacity-50"
          >
            <Download className="h-4 w-4 shrink-0" />
            <span>导出 JSON 完整备份</span>
          </button>

          <button
            type="button"
            data-testid="btn-export-csv"
            onClick={handleExportCsv}
            disabled={isExporting}
            className="inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] px-4 text-xs font-semibold text-[var(--ink-primary)] transition-colors hover:bg-[var(--bg-subtle)] disabled:opacity-50"
          >
            <FileSpreadsheet className="h-4 w-4 shrink-0" />
            <span>导出 CSV 词表</span>
          </button>
        </div>

        {exportStatus && (
          <div
            role="status"
            data-testid="export-status-banner"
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
      <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 shadow-xs">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-[var(--ink-primary)]">
            批量导入词库与备份恢复
          </h2>
          <span className="text-[11px] text-[var(--ink-muted)]">支持 Dry-Run 预检</span>
        </div>
        <ImportWizard />
      </section>

      {/* 3. BYOK AI Provider Configuration Card */}
      <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 shadow-xs">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Cpu className="h-4.5 w-4.5 shrink-0 text-[var(--brand-ink)]" />
            <h2 className="text-base font-bold text-[var(--ink-primary)]">
              BYOK AI 模型配置
            </h2>
          </div>
          <span className="text-[11px] text-[var(--ink-muted)]">
            {isAiDirty
              ? '有未保存更改'
              : localFileState.available
                ? '本机 IndexedDB + 本地文件双存'
                : '密钥仅存本机'}
          </span>
        </div>

        {/* Local dev-server gitignored file persistence banner (only on localhost dev) */}
        {localFileState.available && (
          <div
            data-testid="local-config-file-banner"
            className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-xs text-emerald-950 dark:border-emerald-800/60 dark:bg-emerald-950/30 dark:text-emerald-200"
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>
                    本地仓库持久化：<code className="font-mono">{localFileState.fileName}</code>
                  </span>
                </div>
                <p className="text-[11px] leading-relaxed opacity-85">
                  已由 <code className="font-mono">.gitignore</code> 忽略不上传 Git，仅限本机回环访问；清浏览器缓存后刷新自动恢复。
                  {localFileState.exists && localFileState.updatedAt
                    ? ` 最近写入：${formatBackupTime(localFileState.updatedAt)}`
                    : ' 保存 AI 配置后将自动写入文件。'}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  data-testid="btn-write-local-config"
                  disabled={localFileState.busy}
                  onClick={() => void handlePersistLocalFileNow()}
                  className="inline-flex min-h-[36px] touch-manipulation items-center gap-1 rounded-lg border border-emerald-300 bg-[var(--bg-card)] px-2.5 text-[11px] font-semibold text-emerald-900 transition-colors hover:bg-emerald-50 disabled:opacity-50 dark:border-emerald-700 dark:text-emerald-200 dark:hover:bg-emerald-950/60"
                >
                  <Save className="h-3 w-3 shrink-0" />
                  <span>写入本地文件</span>
                </button>
                {localFileState.exists && (
                  <button
                    type="button"
                    data-testid="btn-reload-local-config"
                    disabled={localFileState.busy}
                    onClick={() => void handleReloadFromLocalFile()}
                    className="inline-flex min-h-[36px] touch-manipulation items-center gap-1 rounded-lg border border-emerald-300 bg-[var(--bg-card)] px-2.5 text-[11px] font-semibold text-emerald-900 transition-colors hover:bg-emerald-50 disabled:opacity-50 dark:border-emerald-700 dark:text-emerald-200 dark:hover:bg-emerald-950/60"
                  >
                    <RotateCcw className="h-3 w-3 shrink-0" />
                    <span>从文件恢复</span>
                  </button>
                )}
              </div>
            </div>
            {localFileState.feedback && (
              <p
                data-testid="local-config-file-feedback"
                className={`mt-2 text-[11px] font-medium ${
                  localFileState.feedback.ok
                    ? 'text-emerald-800 dark:text-emerald-300'
                    : 'text-rose-700 dark:text-rose-300'
                }`}
              >
                {localFileState.feedback.text}
              </p>
            )}
          </div>
        )}

        {/* Quick Free Presets for Primary Channel */}
        <div className="mb-3">
          <p className="mb-1.5 text-[11px] font-semibold text-[var(--ink-secondary)]">
            一键免费预设（主通道推荐大陆直连）
          </p>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_PRIMARY_PRESETS.map((item) => {
              const preset = AI_PROVIDER_PRESETS[item.key];
              const isSelected =
                draftAi.provider === preset.provider &&
                draftAi.baseUrl.trim() === preset.baseUrl &&
                draftAi.model.trim() === preset.model;
              const slot = resolveProviderKeySlot(preset.provider, preset.baseUrl);
              const hasSavedKey = Boolean(draftAi.providerKeys?.[slot]?.trim());
              return (
                <button
                  key={item.key}
                  type="button"
                  data-testid={`preset-primary-${item.key}`}
                  onClick={() => handleSelectPrimaryQuickPreset(item.key)}
                  className={`inline-flex min-h-[36px] touch-manipulation items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    isSelected
                      ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-ink)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)]'
                  }`}
                >
                  {hasSavedKey && (
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500"
                      title="已保存该厂商 API Key"
                    />
                  )}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Provider protocol selector */}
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
                    ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-ink)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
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

        {/* Fields */}
        <div className="mt-3 space-y-3">
          <div>
            <label
              htmlFor="ai-base-url"
              className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]"
            >
              Base URL（接口地址）
            </label>
            <input
              id="ai-base-url"
              data-testid="input-ai-baseurl"
              type="url"
              value={draftAi.baseUrl}
              onChange={(e) => {
                const value = e.target.value;
                updateDraftAi((prev) => ({ ...prev, baseUrl: value }));
              }}
              placeholder={PROVIDER_PRESETS[draftAi.provider].baseUrl}
              className="min-h-[44px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-base text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--brand-primary)] focus:outline-none sm:text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="ai-model-name"
              className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]"
            >
              Model 名称
            </label>
            <input
              id="ai-model-name"
              data-testid="input-ai-model"
              type="text"
              value={draftAi.model}
              onChange={(e) => {
                const value = e.target.value;
                updateDraftAi((prev) => ({ ...prev, model: value }));
              }}
              placeholder={PROVIDER_PRESETS[draftAi.provider].model}
              className="min-h-[44px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 font-mono text-base text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--brand-primary)] focus:outline-none sm:text-sm"
            />
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between gap-2">
              <label
                htmlFor="ai-api-key"
                className="text-xs font-semibold text-[var(--ink-secondary)]"
              >
                API Key{' '}
                {!requiresKey && (
                  <span className="font-normal text-[var(--ink-muted)]">（Ollama 可留空）</span>
                )}
              </label>
              <span className="text-[11px] text-[var(--ink-muted)]">
                按厂商独立保存（已存 {Object.keys(draftAi.providerKeys ?? {}).length} 家）
              </span>
            </div>
            <div className="relative flex items-center">
              <input
                id="ai-api-key"
                data-testid="input-ai-apikey"
                type={showApiKey ? 'text' : 'password'}
                value={draftAi.apiKey}
                onChange={(e) => {
                  const value = e.target.value;
                  updateDraftAi((prev) => {
                    const slot = resolveProviderKeySlot(prev.provider, prev.baseUrl);
                    const nextVault = { ...(prev.providerKeys ?? {}) };
                    if (value.trim()) {
                      nextVault[slot] = value.trim();
                    } else {
                      delete nextVault[slot];
                    }
                    return { ...prev, apiKey: value, providerKeys: nextVault };
                  });
                }}
                autoComplete="off"
                placeholder={requiresKey ? 'sk-...' : '本地 Ollama 无需填写'}
                className="min-h-[44px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] py-2 pr-11 pl-3 font-mono text-base text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--brand-primary)] focus:outline-none sm:text-sm"
              />
              <button
                type="button"
                onClick={() => setShowApiKey((v) => !v)}
                aria-label={showApiKey ? '隐藏 API Key' : '显示 API Key'}
                className="absolute right-1 inline-flex h-10 w-10 touch-manipulation items-center justify-center rounded-lg text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)]"
              >
                {showApiKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </div>

        {/* Fallback Auto-Routing Section (限额/故障自动容灾路由) */}
        <div className="mt-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-1.5">
                <Shuffle className="h-3.5 w-3.5 shrink-0 text-[var(--brand-ink)]" />
                <span className="text-xs font-bold text-[var(--ink-primary)]">
                  启用限额/故障自动切换备用通道
                </span>
              </div>
              <p className="text-[11px] leading-relaxed text-[var(--ink-secondary)]">
                主通道遇到 429 限额、5xx 或超时时，浏览器自动无缝切换至备用通道（推荐：主魔搭 Qwen + 备魔搭 DeepSeek 或百度千帆，大陆直连零代理）。
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={draftFallback.enabled}
              aria-label="启用限额/故障自动切换备用通道"
              data-testid="toggle-ai-fallback"
              onClick={() => {
                setFallbackTestResult(null);
                updateDraftFallback((prev) => ({
                  ...prev,
                  enabled: !prev.enabled,
                }));
              }}
              className={`relative mt-0.5 inline-flex h-7 w-12 shrink-0 touch-manipulation items-center rounded-full border transition-colors ${
                draftFallback.enabled
                  ? 'border-[var(--brand-primary)] bg-[var(--brand-primary)]'
                  : 'border-[var(--border-strong)] bg-[var(--bg-subtle)]'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                  draftFallback.enabled ? 'translate-x-5.5' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          {draftFallback.enabled && (
            <div className="mt-3 space-y-3 border-t border-[var(--border-hairline)] pt-3">
              {/* Fallback Quick Presets */}
              <div>
                <p className="mb-1.5 text-[11px] font-semibold text-[var(--ink-secondary)]">
                  备用通道快捷预设
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_FALLBACK_PRESETS.map((item) => {
                    const preset = AI_PROVIDER_PRESETS[item.key];
                    const isSelected =
                      draftFallback.provider === preset.provider &&
                      draftFallback.baseUrl.trim() === preset.baseUrl &&
                      draftFallback.model.trim() === preset.model;
                    const slot = resolveProviderKeySlot(preset.provider, preset.baseUrl);
                    const hasSavedKey = Boolean(draftAi.providerKeys?.[slot]?.trim());
                    return (
                      <button
                        key={item.key}
                        type="button"
                        data-testid={`preset-fallback-${item.key}`}
                        onClick={() => handleSelectFallbackPreset(item.key)}
                        className={`inline-flex min-h-[36px] touch-manipulation items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                          isSelected
                            ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-ink)]'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]'
                        }`}
                      >
                        {hasSavedKey && (
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500"
                            title="已保存该厂商 API Key"
                          />
                        )}
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label
                  htmlFor="ai-fallback-baseurl"
                  className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]"
                >
                  备用 Base URL
                </label>
                <input
                  id="ai-fallback-baseurl"
                  data-testid="input-fallback-baseurl"
                  type="url"
                  value={draftFallback.baseUrl}
                  onChange={(e) => {
                    const value = e.target.value;
                    updateDraftFallback((prev) => ({ ...prev, baseUrl: value }));
                  }}
                  placeholder={AI_PROVIDER_PRESETS.qianfan.baseUrl}
                  className="min-h-[44px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-base text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--brand-primary)] focus:outline-none sm:text-sm"
                />
              </div>

              <div>
                <label
                  htmlFor="ai-fallback-model"
                  className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]"
                >
                  备用 Model 名称
                </label>
                <input
                  id="ai-fallback-model"
                  data-testid="input-fallback-model"
                  type="text"
                  value={draftFallback.model}
                  onChange={(e) => {
                    const value = e.target.value;
                    updateDraftFallback((prev) => ({ ...prev, model: value }));
                  }}
                  placeholder={AI_PROVIDER_PRESETS.qianfan.model}
                  className="min-h-[44px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 font-mono text-base text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--brand-primary)] focus:outline-none sm:text-sm"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label
                    htmlFor="ai-fallback-apikey"
                    className="text-xs font-semibold text-[var(--ink-secondary)]"
                  >
                    备用 API Key{' '}
                    {!fallbackRequiresKey && (
                      <span className="font-normal text-[var(--ink-muted)]">（Ollama 可留空）</span>
                    )}
                  </label>
                  <span className="text-[11px] text-[var(--ink-muted)]">仅保存在本机</span>
                </div>
                <div className="relative flex items-center">
                  <input
                    id="ai-fallback-apikey"
                    data-testid="input-fallback-apikey"
                    type={showFallbackApiKey ? 'text' : 'password'}
                    value={draftFallback.apiKey}
                    onChange={(e) => {
                      const value = e.target.value;
                      updateDraftAi((prev) => {
                        const prevFallback = prev.fallback ?? DEFAULT_AI_FALLBACK_CONFIG;
                        const slot = resolveProviderKeySlot(
                          prevFallback.provider,
                          prevFallback.baseUrl,
                        );
                        const nextVault = { ...(prev.providerKeys ?? {}) };
                        if (value.trim()) {
                          nextVault[slot] = value.trim();
                        } else {
                          delete nextVault[slot];
                        }
                        return {
                          ...prev,
                          providerKeys: nextVault,
                          fallback: { ...prevFallback, apiKey: value },
                        };
                      });
                    }}
                    autoComplete="off"
                    placeholder={fallbackRequiresKey ? 'sk-...' : '本地 Ollama 无需填写'}
                    className="min-h-[44px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] py-2 pr-11 pl-3 font-mono text-base text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--brand-primary)] focus:outline-none sm:text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setShowFallbackApiKey((v) => !v)}
                    aria-label={showFallbackApiKey ? '隐藏备用 API Key' : '显示备用 API Key'}
                    className="absolute right-1 inline-flex h-10 w-10 touch-manipulation items-center justify-center rounded-lg text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)]"
                  >
                    {showFallbackApiKey ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              <button
                type="button"
                data-testid="btn-test-fallback-ai"
                onClick={handleTestFallbackAi}
                disabled={isTestingFallbackAi}
                className="inline-flex min-h-[44px] w-full touch-manipulation items-center justify-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] px-4 text-xs font-semibold text-[var(--ink-primary)] transition-colors hover:bg-[var(--bg-subtle)] disabled:opacity-50"
              >
                <Wifi
                  className={`h-4 w-4 shrink-0 ${isTestingFallbackAi ? 'animate-pulse' : ''}`}
                />
                <span>{isTestingFallbackAi ? '正在测试备用通道...' : '测试备用通道'}</span>
              </button>

              {fallbackTestResult && (
                <div
                  role={fallbackTestResult.ok ? 'status' : 'alert'}
                  data-testid={
                    fallbackTestResult.ok ? 'fallback-test-success' : 'fallback-test-error'
                  }
                  className={`flex items-start gap-2 rounded-xl border p-3 text-xs ${
                    fallbackTestResult.ok
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-200'
                      : 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-200'
                  }`}
                >
                  {fallbackTestResult.ok ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                  )}
                  <div className="min-w-0 space-y-0.5">
                    <p className="font-semibold break-words">{fallbackTestResult.message}</p>
                    {fallbackTestResult.hint && (
                      <p className="opacity-90 break-words">{fallbackTestResult.hint}</p>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Test + Save actions */}
        <div className="mt-3.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button
            type="button"
            data-testid="btn-test-ai"
            onClick={handleTestAi}
            disabled={isTestingAi}
            className="inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] px-4 text-xs font-semibold text-[var(--ink-primary)] transition-colors hover:bg-[var(--bg-subtle)] disabled:opacity-50"
          >
            <Wifi className={`h-4 w-4 shrink-0 ${isTestingAi ? 'animate-pulse' : ''}`} />
            <span>{isTestingAi ? '正在测试连通性...' : '测试连通性'}</span>
          </button>

          <button
            type="button"
            data-testid="btn-save-ai"
            onClick={handleSaveAiConfig}
            className="inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-2 rounded-xl bg-[var(--brand-primary)] px-4 text-xs font-semibold text-white transition-colors hover:bg-[var(--brand-hover)]"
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

        {/* Private Encrypted Invite Link Action */}
        <div className="mt-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-1.5">
                <Link2 className="h-3.5 w-3.5 shrink-0 text-[var(--brand-ink)]" />
                <span className="text-xs font-bold text-[var(--ink-primary)]">
                  同步到我的手机 / 好友设备
                </span>
              </div>
              <p className="text-[11px] leading-relaxed text-[var(--ink-secondary)]">
                采用 PBKDF2 60万轮 + AES-256-GCM AAD 浏览器本地加密，# 井号后绝不发给服务器；Android App 内可直接点击「粘贴激活链接」免手敲启用 AI。
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="btn-open-import-invite"
                onClick={() => {
                  setImportInviteOpen((v) => !v);
                  setImportInviteError(null);
                }}
                className="inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] px-3 text-xs font-semibold text-[var(--ink-primary)] transition-colors hover:bg-[var(--bg-elevated)]"
              >
                <Download className="h-4 w-4 shrink-0 text-[var(--brand-ink)]" />
                <span>粘贴激活链接</span>
              </button>
              <button
                type="button"
                data-testid="btn-open-share-link"
                onClick={() => setShareModalOpen(true)}
                className="inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] px-3 text-xs font-semibold text-[var(--ink-primary)] transition-colors hover:bg-[var(--bg-elevated)]"
              >
                <Link2 className="h-4 w-4 shrink-0 text-[var(--brand-ink)]" />
                <span>生成私密激活链接</span>
              </button>
            </div>
          </div>

          {importInviteOpen && (
            <div
              data-testid="import-invite-panel"
              className="mt-3 space-y-2 border-t border-[var(--border-hairline)] pt-3"
            >
              <label
                htmlFor="import-invite-input"
                className="block text-[11px] font-semibold text-[var(--ink-secondary)]"
              >
                粘贴收到的私密激活链接（含 #cfg=...）或密文：
              </label>
              <textarea
                id="import-invite-input"
                data-testid="input-import-invite"
                rows={2}
                value={importInviteText}
                onChange={(e) => {
                  setImportInviteText(e.target.value);
                  setImportInviteError(null);
                }}
                placeholder="https://pengzuhao.github.io/openDict/#cfg=..."
                className="w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 py-2 font-mono text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--brand-primary)] focus:outline-none"
              />
              {importInviteError && (
                <p
                  data-testid="import-invite-error"
                  className="text-[11px] font-medium text-rose-600 dark:text-rose-400"
                >
                  {importInviteError}
                </p>
              )}
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setImportInviteOpen(false);
                    setImportInviteError(null);
                  }}
                  className="inline-flex min-h-[38px] touch-manipulation items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-xs font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)]"
                >
                  取消
                </button>
                <button
                  type="button"
                  data-testid="btn-submit-import-invite"
                  onClick={handleImportInviteSubmit}
                  className="inline-flex min-h-[38px] touch-manipulation items-center justify-center rounded-lg bg-[var(--brand-primary)] px-3.5 text-xs font-semibold text-white hover:bg-[var(--brand-hover)]"
                >
                  解析并输入口令解锁
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* 3.5 Issued Invites & Remote Revocation Manager Card */}
      <InviteManagerCard
        settings={settings}
        onUpdateSettings={onUpdateSettings}
      />

      {shareModalOpen && (
        <GenerateInviteModal
          open={shareModalOpen}
          aiConfig={buildCleanedAiConfig()}
          cloudSync={settings.cloudSync}
          inviteRevocation={settings.inviteRevocation}
          issuedInvites={settings.issuedInvites}
          hasUnsavedChanges={isAiDirty}
          onInviteCreated={handleInviteCreated}
          onClose={() => setShareModalOpen(false)}
        />
      )}

      {/* 4. Learning Preferences & Builtin Lexicon Restore */}
      <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 shadow-xs">
        <div className="mb-3 flex items-center gap-2">
          <Sliders className="h-4.5 w-4.5 shrink-0 text-[var(--brand-ink)]" />
          <h2 className="text-base font-bold text-[var(--ink-primary)]">学习偏好</h2>
        </div>

        <div className="space-y-4">
          {/* Default Accent */}
          <div>
            <p className="mb-1.5 text-xs font-semibold text-[var(--ink-secondary)]">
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
                      ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-ink)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Theme */}
          <div>
            <p className="mb-1.5 text-xs font-semibold text-[var(--ink-secondary)]">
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
                      ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-ink)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Desktop Layout Mode */}
          <div>
            <p className="mb-1.5 text-xs font-semibold text-[var(--ink-secondary)]">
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
                        ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-ink)]'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Study toggles */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--ink-secondary)]">
              <span>切词自动播音</span>
              <input
                type="checkbox"
                checked={settings.autoPlayAudio}
                onChange={(e) => void onUpdateSettings({ autoPlayAudio: e.target.checked })}
                className="h-4 w-4 rounded border-[var(--border-strong)] text-[var(--brand-primary)]"
              />
            </label>
            <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--ink-secondary)]">
              <span>卡片显示音标</span>
              <input
                type="checkbox"
                checked={settings.showPhonetics}
                onChange={(e) => void onUpdateSettings({ showPhonetics: e.target.checked })}
                className="h-4 w-4 rounded border-[var(--border-strong)] text-[var(--brand-primary)]"
              />
            </label>
          </div>

          {/* Safe non-destructive restore builtin starter lexicon */}
          <div className="border-t border-[var(--border-hairline)] pt-3.5">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[var(--ink-primary)]">
                  恢复内置示范词库与离线 AI 缓存
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
                  仅补回缺失的内置核心词与示范缓存，绝不覆盖你已编辑的 9 项属性、学习进度或导入词条。
                </p>
              </div>
              <button
                type="button"
                data-testid="btn-restore-builtin"
                onClick={handleRestoreBuiltin}
                disabled={isRestoring}
                className="inline-flex min-h-[44px] shrink-0 touch-manipulation items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] px-3.5 text-xs font-semibold text-[var(--ink-primary)] transition-colors hover:bg-[var(--bg-subtle)] disabled:opacity-50"
              >
                <RotateCcw className={`h-3.5 w-3.5 shrink-0 ${isRestoring ? 'animate-spin' : ''}`} />
                <span>{isRestoring ? '正在检查...' : '恢复内置示范词库'}</span>
              </button>
            </div>
            {restoreMsg && (
              <p
                data-testid="restore-builtin-status"
                className="mt-2 rounded-lg bg-[var(--bg-subtle)] px-3 py-2 text-xs text-[var(--ink-secondary)] ring-1 ring-[var(--border-hairline)]"
              >
                {restoreMsg}
              </p>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
