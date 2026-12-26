import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Cloud,
  CloudDownload,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  Lock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Unlock,
  X,
} from 'lucide-react';
import { pullSyncFromGist, GistSyncError } from '../../core/gistSync';
import {
  buildEncryptedInviteUrl,
  decryptShareBundleFromHashPayload,
  encryptShareBundleToHashPayload,
  maskApiKey,
  type EncryptedShareBundle,
} from '../../core/shareConfigCrypto';
import type { ManualPullResult } from '../../hooks/useCloudAutoSync';
import type { AiProviderConfig, CloudSyncConfig } from '../../types';

function formatHost(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '未填写';
  try {
    const parsed = new URL(trimmed);
    return parsed.host || trimmed;
  } catch {
    return trimmed;
  }
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function buildEncryptableAiConfig(ai: AiProviderConfig): AiProviderConfig {
  const base: AiProviderConfig = {
    provider: ai.provider,
    baseUrl: ai.baseUrl.trim(),
    apiKey: ai.apiKey.trim(),
    model: ai.model.trim(),
  };
  if (ai.label?.trim()) {
    base.label = ai.label.trim();
  }
  if (typeof ai.temperature === 'number' && Number.isFinite(ai.temperature)) {
    base.temperature = ai.temperature;
  }
  if (typeof ai.timeoutMs === 'number' && Number.isFinite(ai.timeoutMs) && ai.timeoutMs > 0) {
    base.timeoutMs = ai.timeoutMs;
  }
  if (ai.fallback?.enabled) {
    base.fallback = {
      enabled: true,
      provider: ai.fallback.provider,
      baseUrl: ai.fallback.baseUrl.trim(),
      apiKey: ai.fallback.apiKey.trim(),
      model: ai.fallback.model.trim(),
    };
  }
  return base;
}

export interface GenerateInviteModalProps {
  open: boolean;
  aiConfig: AiProviderConfig;
  cloudSync?: CloudSyncConfig;
  hasUnsavedChanges?: boolean;
  onClose: () => void;
}

export function GenerateInviteModal({
  open,
  aiConfig,
  cloudSync,
  hasUnsavedChanges = false,
  onClose,
}: GenerateInviteModalProps) {
  const [passphrase, setPassphrase] = useState('');
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [includeCloudSync, setIncludeCloudSync] = useState(true);
  const [isGenerating, setIsGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [generatedUrl, setGeneratedUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    setPassphrase('');
    setShowPassphrase(false);
    setIncludeCloudSync(true);
    setErrorMsg(null);
    setGeneratedUrl(null);
    setCopied(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const fallbackEnabled = Boolean(aiConfig.fallback?.enabled);
  const hasShareableCloudSync = Boolean(cloudSync?.enabled && cloudSync.token.trim());

  const handleGenerate = async (e?: FormEvent) => {
    e?.preventDefault();
    setErrorMsg(null);
    setCopied(false);

    const trimmedPass = passphrase.trim();
    if (trimmedPass.length < 4) {
      setErrorMsg('解锁口令至少需要 4 位字符，请设置更安全的口令');
      return;
    }

    setIsGenerating(true);
    try {
      const sanitizedAi = buildEncryptableAiConfig(aiConfig);
      const bundle: EncryptedShareBundle = {
        ai: sanitizedAi,
        ...(hasShareableCloudSync && includeCloudSync && cloudSync
          ? {
              cloudSync: {
                enabled: true,
                provider: 'github_gist',
                token: cloudSync.token.trim(),
                gistId: cloudSync.gistId.trim(),
                autoSync: Boolean(cloudSync.autoSync),
              },
            }
          : {}),
      };
      const payload = await encryptShareBundleToHashPayload(bundle, trimmedPass);
      const url = buildEncryptedInviteUrl(window.location.href, payload);
      setGeneratedUrl(url);
    } catch (err) {
      setGeneratedUrl(null);
      setErrorMsg(err instanceof Error ? err.message : '生成加密激活链接失败，请检查配置');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleCopy = async () => {
    if (!generatedUrl) return;
    const ok = await copyTextToClipboard(generatedUrl);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } else {
      setErrorMsg('当前浏览器不允许自动复制，请长按或手动选中上方链接复制');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="invite-generate-title"
      data-testid="invite-generate-modal"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-3 backdrop-blur-[1px] sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 shadow-xl sm:p-5">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--brand-soft)] text-[var(--brand-ink)]">
              <Lock className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <h3
                id="invite-generate-title"
                className="text-base font-bold text-[var(--ink-primary)]"
              >
                生成私密激活链接
              </h3>
              <p className="text-[11px] text-[var(--ink-muted)]">
                AES-256-GCM 浏览器端加密 · 零服务器中转
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭弹窗"
            className="inline-flex h-10 w-10 shrink-0 touch-manipulation items-center justify-center rounded-xl text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)]"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Summary of channels being packed */}
        <div className="mt-3.5 space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-[var(--ink-secondary)]">主通道</span>
            <span className="truncate font-mono text-[11px] text-[var(--ink-primary)]">
              {formatHost(aiConfig.baseUrl)} · {aiConfig.model.trim() || '未填模型'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--ink-muted)]">
            <span>主 API Key</span>
            <span className="font-mono">{maskApiKey(aiConfig.apiKey)}</span>
          </div>

          {fallbackEnabled && aiConfig.fallback && (
            <div className="border-t border-[var(--border-hairline)] pt-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[var(--brand-ink)]">备用容灾通道</span>
                <span className="truncate font-mono text-[11px] text-[var(--ink-primary)]">
                  {formatHost(aiConfig.fallback.baseUrl)} ·{' '}
                  {aiConfig.fallback.model.trim() || '未填模型'}
                </span>
              </div>
              <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-[var(--ink-muted)]">
                <span>备用 API Key</span>
                <span className="font-mono">{maskApiKey(aiConfig.fallback.apiKey)}</span>
              </div>
            </div>
          )}

          {hasShareableCloudSync && includeCloudSync && cloudSync && (
            <div className="border-t border-[var(--border-hairline)] pt-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-300">
                  <Cloud className="h-3.5 w-3.5 shrink-0" />
                  <span>GitHub 私有云同步</span>
                </span>
                <span className="truncate font-mono text-[11px] text-[var(--ink-primary)]">
                  {cloudSync.gistId.trim() || '自动发现已有备份'}
                </span>
              </div>
              <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-[var(--ink-muted)]">
                <span>Gist Token</span>
                <span className="font-mono">{maskApiKey(cloudSync.token)}</span>
              </div>
            </div>
          )}

          {hasUnsavedChanges && (
            <p className="border-t border-[var(--border-hairline)] pt-2 text-[11px] text-amber-800 dark:text-amber-300">
              提示：当前将按表单中的最新草稿加密，关闭后别忘了点击「保存 AI 配置」保留在本机。
            </p>
          )}
        </div>

        {/* Optional Cloud Sync inclusion checkbox */}
        {hasShareableCloudSync && (
          <label className="mt-3 flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--ink-primary)]">
            <input
              type="checkbox"
              data-testid="checkbox-include-cloud-sync"
              checked={includeCloudSync}
              onChange={(e) => {
                setIncludeCloudSync(e.target.checked);
                setGeneratedUrl(null);
              }}
              className="h-4 w-4 shrink-0 rounded border-[var(--border-strong)] text-[var(--brand-primary)] focus:ring-[var(--brand-primary)]"
            />
            <span className="leading-snug font-medium">
              同时打包 GitHub 私有云同步（新 iPhone 解锁后一键拉回全部进度）
            </span>
          </label>
        )}

        {/* Passphrase form */}
        <form onSubmit={handleGenerate} className="mt-3.5 space-y-3">
          <div>
            <label
              htmlFor="invite-generate-passphrase"
              className="mb-1 flex items-center justify-between gap-2 text-xs font-semibold text-[var(--ink-secondary)]"
            >
              <span>设置解锁口令（至少 4 位）</span>
              <span className="font-normal text-[11px] text-[var(--ink-muted)]">
                用于 PBKDF2 派生密钥
              </span>
            </label>
            <div className="relative flex items-center">
              <input
                id="invite-generate-passphrase"
                data-testid="input-generate-passphrase"
                type={showPassphrase ? 'text' : 'password'}
                value={passphrase}
                onChange={(e) => {
                  setPassphrase(e.target.value);
                  setErrorMsg(null);
                }}
                autoComplete="new-password"
                placeholder="例如：ielts2026"
                className="min-h-[44px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] py-2 pr-11 pl-3 text-base text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--brand-primary)] focus:outline-none sm:text-sm"
              />
              <button
                type="button"
                onClick={() => setShowPassphrase((v) => !v)}
                aria-label={showPassphrase ? '隐藏口令' : '显示口令'}
                className="absolute right-1 inline-flex h-10 w-10 touch-manipulation items-center justify-center rounded-lg text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)]"
              >
                {showPassphrase ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            data-testid="btn-generate-invite-url"
            disabled={isGenerating}
            className="inline-flex min-h-[44px] w-full touch-manipulation items-center justify-center gap-2 rounded-xl bg-[var(--brand-primary)] px-4 text-sm font-semibold text-white transition-colors hover:bg-[var(--brand-hover)] disabled:opacity-50"
          >
            <Link2 className="h-4 w-4 shrink-0" />
            <span>{isGenerating ? '正在本地加密生成...' : '生成加密链接'}</span>
          </button>
        </form>

        {errorMsg && (
          <div
            role="alert"
            data-testid="invite-generate-error"
            className="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <span className="break-words">{errorMsg}</span>
          </div>
        )}

        {/* Generated URL result */}
        {generatedUrl && (
          <div className="mt-3.5 space-y-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 dark:border-emerald-800/60 dark:bg-emerald-950/30">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-900 dark:text-emerald-200">
              <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>加密激活链接已就绪（# 井号后仅本机可见）</span>
            </div>

            <div
              data-testid="generated-invite-url"
              className="max-h-28 overflow-y-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-card)] p-2.5 font-mono text-[11px] leading-relaxed break-all select-all text-[var(--ink-primary)]"
            >
              {generatedUrl}
            </div>

            <button
              type="button"
              data-testid="btn-copy-invite-url"
              onClick={handleCopy}
              className="inline-flex min-h-[44px] w-full touch-manipulation items-center justify-center gap-2 rounded-xl bg-[var(--brand-primary)] px-4 text-xs font-semibold text-white transition-colors hover:bg-[var(--brand-hover)]"
            >
              {copied ? (
                <>
                  <Check className="h-4 w-4 shrink-0" />
                  <span>已复制加密激活链接</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4 shrink-0" />
                  <span>复制链接</span>
                </>
              )}
            </button>

            <p className="text-[11px] leading-relaxed text-[var(--ink-secondary)]">
              安全提醒：<strong>请把链接和解锁口令分开发送</strong>（例如聊天发链接，口头或另一渠道告知口令）；接收方打开后网址栏密文会自动清除。
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

export interface UnlockInviteModalProps {
  payload: string | null;
  onApplyShareBundle: (bundle: EncryptedShareBundle) => Promise<void>;
  onPullCloudBackup?: (cloudSync: CloudSyncConfig) => Promise<ManualPullResult>;
  onDismiss: () => void;
}

export function UnlockInviteModal({
  payload,
  onApplyShareBundle,
  onPullCloudBackup,
  onDismiss,
}: UnlockInviteModalProps) {
  const [passphrase, setPassphrase] = useState('');
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [unlockedBundle, setUnlockedBundle] = useState<EncryptedShareBundle | null>(null);
  const [isPullingCloud, setIsPullingCloud] = useState(false);
  const [cloudPullResult, setCloudPullResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  useEffect(() => {
    if (payload) {
      setPassphrase('');
      setShowPassphrase(false);
      setErrorMsg(null);
      setUnlockedBundle(null);
      setIsPullingCloud(false);
      setCloudPullResult(null);
    }
  }, [payload]);

  if (!payload && !unlockedBundle) return null;

  const handleUnlock = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!payload) return;
    setErrorMsg(null);

    if (!passphrase.trim()) {
      setErrorMsg('请输入解锁口令后再试');
      return;
    }

    setIsUnlocking(true);
    try {
      const decrypted = await decryptShareBundleFromHashPayload(payload, passphrase);
      await onApplyShareBundle(decrypted);
      setUnlockedBundle(decrypted);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : '解锁口令错误或激活链接已损坏，请核对后重试',
      );
    } finally {
      setIsUnlocking(false);
    }
  };

  const handlePullCloudNow = async () => {
    if (!unlockedBundle?.cloudSync?.enabled || !unlockedBundle.cloudSync.token.trim()) return;
    setIsPullingCloud(true);
    setCloudPullResult(null);
    const syncConfig: CloudSyncConfig = {
      enabled: true,
      provider: 'github_gist',
      token: unlockedBundle.cloudSync.token.trim(),
      gistId: unlockedBundle.cloudSync.gistId.trim(),
      autoSync: unlockedBundle.cloudSync.autoSync,
    };

    try {
      if (onPullCloudBackup) {
        const res = await onPullCloudBackup(syncConfig);
        setCloudPullResult({
          ok: res.ok,
          message: res.message,
        });
      } else {
        const res = await pullSyncFromGist(syncConfig);
        if (!res.foundRemote) {
          setCloudPullResult({
            ok: true,
            message: '云端暂未找到已有备份，稍后学习进度将自动同步。',
          });
        } else {
          setCloudPullResult({
            ok: true,
            message: `已从云端拉回全部数据（合并 ${res.mergedWords} 条词条、${res.mergedAiCache} 条 AI 缓存）`,
          });
        }
      }
    } catch (err) {
      setCloudPullResult({
        ok: false,
        message:
          err instanceof GistSyncError
            ? err.hint
            : err instanceof Error
              ? err.message
              : '从云端拉取备份失败，请稍后在设置页重试',
      });
    } finally {
      setIsPullingCloud(false);
    }
  };

  const handleFinish = () => {
    setUnlockedBundle(null);
    setPassphrase('');
    setErrorMsg(null);
    setCloudPullResult(null);
    onDismiss();
  };

  const unlockedConfig = unlockedBundle?.ai ?? null;
  const hasUnlockedCloudSync = Boolean(
    unlockedBundle?.cloudSync?.enabled && unlockedBundle.cloudSync.token.trim(),
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="invite-unlock-title"
      data-testid="invite-unlock-modal"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-3 backdrop-blur-[1px] sm:items-center sm:p-4"
    >
      <div className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 shadow-xl sm:p-5">
        {unlockedConfig ? (
          <div data-testid="invite-unlock-success" className="space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                <CheckCircle2 className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h3
                  id="invite-unlock-title"
                  className="text-base font-bold text-[var(--ink-primary)]"
                >
                  {hasUnlockedCloudSync ? 'AI 通道与云同步已激活' : 'AI 通道已解密并激活'}
                </h3>
                <p className="text-xs text-[var(--ink-secondary)]">
                  配置已安全写入本机 IndexedDB，可立即离线/直连使用
                </p>
              </div>
            </div>

            <div className="space-y-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 text-xs">
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--ink-primary)]">主通道</span>
                  <span className="rounded-md bg-[var(--bg-card)] px-2 py-0.5 font-mono text-[11px] text-[var(--ink-secondary)]">
                    {formatHost(unlockedConfig.baseUrl)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--ink-secondary)]">
                  <span className="truncate font-mono">{unlockedConfig.model}</span>
                  <span className="shrink-0 font-mono text-[var(--ink-muted)]">
                    Key: {maskApiKey(unlockedConfig.apiKey)}
                  </span>
                </div>
              </div>

              {unlockedConfig.fallback?.enabled && (
                <div className="space-y-1 border-t border-[var(--border-hairline)] pt-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 font-semibold text-[var(--brand-ink)]">
                      <Sparkles className="h-3.5 w-3.5 shrink-0" />
                      <span>备用容灾通道（自动切换）</span>
                    </span>
                    <span className="rounded-md bg-[var(--bg-card)] px-2 py-0.5 font-mono text-[11px] text-[var(--ink-secondary)]">
                      {formatHost(unlockedConfig.fallback.baseUrl)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--ink-secondary)]">
                    <span className="truncate font-mono">{unlockedConfig.fallback.model}</span>
                    <span className="shrink-0 font-mono text-[var(--ink-muted)]">
                      Key: {maskApiKey(unlockedConfig.fallback.apiKey)}
                    </span>
                  </div>
                </div>
              )}

              {hasUnlockedCloudSync && unlockedBundle?.cloudSync && (
                <div className="space-y-1 border-t border-[var(--border-hairline)] pt-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-300">
                      <Cloud className="h-3.5 w-3.5 shrink-0" />
                      <span>GitHub 私有 Gist 云同步（已包含）</span>
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--ink-secondary)]">
                    <span className="truncate font-mono">
                      {unlockedBundle.cloudSync.gistId || '自动发现已有备份'}
                    </span>
                    <span className="shrink-0 font-mono text-[var(--ink-muted)]">
                      Token: {maskApiKey(unlockedBundle.cloudSync.token)}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {cloudPullResult && (
              <div
                role={cloudPullResult.ok ? 'status' : 'alert'}
                data-testid="unlock-pull-status"
                className={`flex items-start gap-2 rounded-xl border p-3 text-xs ${
                  cloudPullResult.ok
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-200'
                    : 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-200'
                }`}
              >
                {cloudPullResult.ok ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                )}
                <span className="break-words font-medium">{cloudPullResult.message}</span>
              </div>
            )}

            {hasUnlockedCloudSync ? (
              <div className="space-y-2">
                <button
                  type="button"
                  data-testid="btn-unlock-pull-cloud"
                  onClick={() => void handlePullCloudNow()}
                  disabled={isPullingCloud}
                  className="inline-flex min-h-[44px] w-full touch-manipulation items-center justify-center gap-2 rounded-xl bg-[var(--brand-primary)] px-4 text-sm font-semibold text-white transition-colors hover:bg-[var(--brand-hover)] disabled:opacity-50"
                >
                  {isPullingCloud ? (
                    <RefreshCw className="h-4 w-4 shrink-0 animate-spin" />
                  ) : (
                    <CloudDownload className="h-4 w-4 shrink-0" />
                  )}
                  <span>
                    {isPullingCloud ? '正在从云端拉回全部数据...' : '立即从云端拉回全部数据'}
                  </span>
                </button>

                <button
                  type="button"
                  data-testid="btn-invite-start-using"
                  onClick={handleFinish}
                  disabled={isPullingCloud}
                  className="inline-flex min-h-[44px] w-full touch-manipulation items-center justify-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] px-4 text-sm font-semibold text-[var(--ink-primary)] transition-colors hover:bg-[var(--bg-subtle)] disabled:opacity-50"
                >
                  <span>{cloudPullResult?.ok ? '完成并开始使用' : '直接开始使用'}</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                data-testid="btn-invite-start-using"
                onClick={handleFinish}
                className="inline-flex min-h-[44px] w-full touch-manipulation items-center justify-center gap-2 rounded-xl bg-[var(--brand-primary)] px-4 text-sm font-semibold text-white transition-colors hover:bg-[var(--brand-hover)]"
              >
                <span>开始使用</span>
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-3.5">
            <div className="flex items-start gap-2.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--brand-soft)] text-[var(--brand-ink)]">
                <KeyRound className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h3
                  id="invite-unlock-title"
                  className="text-base font-bold text-[var(--ink-primary)]"
                >
                  收到私密 AI 通道激活链接
                </h3>
                <p className="mt-0.5 text-xs leading-relaxed text-[var(--ink-secondary)]">
                  地址栏中的加密载荷已自动抹除。请输入分享者提供的口令，解密后仅保存在你的本机浏览器。
                </p>
              </div>
            </div>

            <form onSubmit={handleUnlock} className="space-y-3">
              <div>
                <label
                  htmlFor="invite-unlock-passphrase"
                  className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]"
                >
                  解锁口令
                </label>
                <div className="relative flex items-center">
                  <input
                    id="invite-unlock-passphrase"
                    data-testid="input-invite-passphrase"
                    type={showPassphrase ? 'text' : 'password'}
                    value={passphrase}
                    onChange={(e) => {
                      setPassphrase(e.target.value);
                      setErrorMsg(null);
                    }}
                    autoComplete="off"
                    autoFocus
                    placeholder="输入分享者告知的解锁口令"
                    className="min-h-[44px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] py-2 pr-11 pl-3 text-base text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--brand-primary)] focus:outline-none sm:text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassphrase((v) => !v)}
                    aria-label={showPassphrase ? '隐藏口令' : '显示口令'}
                    className="absolute right-1 inline-flex h-10 w-10 touch-manipulation items-center justify-center rounded-lg text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)]"
                  >
                    {showPassphrase ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  data-testid="invite-unlock-error"
                  className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-200"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                  <span className="break-words">{errorMsg}</span>
                </div>
              )}

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="submit"
                  data-testid="btn-unlock-invite"
                  disabled={isUnlocking}
                  className="inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-2 rounded-xl bg-[var(--brand-primary)] px-4 text-xs font-semibold text-white transition-colors hover:bg-[var(--brand-hover)] disabled:opacity-50 sm:order-2"
                >
                  <Unlock className="h-4 w-4 shrink-0" />
                  <span>{isUnlocking ? '正在解密...' : '解密并启用 AI 通道'}</span>
                </button>

                <button
                  type="button"
                  data-testid="btn-dismiss-invite"
                  onClick={handleFinish}
                  disabled={isUnlocking}
                  className="inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] px-4 text-xs font-semibold text-[var(--ink-primary)] transition-colors hover:bg-[var(--bg-subtle)] disabled:opacity-50 sm:order-1"
                >
                  <span>暂不激活</span>
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
