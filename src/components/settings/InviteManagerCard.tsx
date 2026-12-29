import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cloud,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  ShieldOff,
  Trash2,
} from 'lucide-react';
import { syncRevocationListToGist } from '../../core/inviteRevocation';
import type { AppSettings, IssuedInviteRecord } from '../../types';

function formatInviteTime(iso?: string): string {
  if (!iso) return '未知时间';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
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

export interface InviteManagerCardProps {
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  embedded?: boolean;
}

export function InviteManagerCard({
  settings,
  onUpdateSettings,
  embedded = false,
}: InviteManagerCardProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [isSyncingList, setIsSyncingList] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const invites = useMemo(() => {
    const list = settings.issuedInvites ?? [];
    return [...list].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }, [settings.issuedInvites]);

  const token = settings.cloudSync?.token?.trim() ?? '';
  const hasToken = token.length > 0;
  const revocationGistId = settings.inviteRevocation?.revocationGistId?.trim() ?? '';
  const revocationRawUrl = settings.inviteRevocation?.revocationRawUrl?.trim() ?? '';
  const hasRemoteRevocation = revocationRawUrl.length > 0;

  const revokedCount = useMemo(
    () => invites.filter((item) => item.status === 'revoked').length,
    [invites],
  );

  const publishRevocationList = async (
    nextInvites: IssuedInviteRecord[],
  ): Promise<{ synced: boolean; error?: string }> => {
    if (!hasToken) {
      return { synced: false };
    }
    const allRevokedIds = nextInvites
      .filter((item) => item.status === 'revoked')
      .map((item) => item.inviteId);
    try {
      const res = await syncRevocationListToGist(
        token,
        allRevokedIds,
        revocationGistId || undefined,
      );
      await onUpdateSettings({
        inviteRevocation: {
          revocationGistId: res.gistId,
          revocationRawUrl: res.rawUrl,
        },
      });
      return { synced: true };
    } catch (err) {
      return {
        synced: false,
        error: err instanceof Error ? err.message : '同步在线吊销清单失败',
      };
    }
  };

  const handleInitOrSyncRevocationList = async () => {
    if (!hasToken) return;
    setIsSyncingList(true);
    setStatusMsg(null);
    try {
      const allRevokedIds = invites
        .filter((item) => item.status === 'revoked')
        .map((item) => item.inviteId);
      const res = await syncRevocationListToGist(
        token,
        allRevokedIds,
        revocationGistId || undefined,
      );
      await onUpdateSettings({
        inviteRevocation: {
          revocationGistId: res.gistId,
          revocationRawUrl: res.rawUrl,
        },
      });
      setStatusMsg({
        ok: true,
        text: hasRemoteRevocation
          ? `已同步在线吊销清单（当前共 ${allRevokedIds.length} 条已吊销 ID，零密钥）`
          : `已初始化在线吊销清单（Gist: ${res.gistId}，后续生成的链接将自动绑定远程吊销能力）`,
      });
    } catch (err) {
      setStatusMsg({
        ok: false,
        text: err instanceof Error ? err.message : '同步在线吊销清单失败，请检查网络或 Token 权限',
      });
    } finally {
      setIsSyncingList(false);
    }
  };

  const handleRevoke = async (record: IssuedInviteRecord) => {
    setBusyId(record.inviteId);
    setStatusMsg(null);
    try {
      const now = new Date().toISOString();
      const nextInvites = (settings.issuedInvites ?? []).map((item) =>
        item.inviteId === record.inviteId
          ? { ...item, status: 'revoked' as const, revokedAt: now }
          : item,
      );
      await onUpdateSettings({ issuedInvites: nextInvites });

      if (hasToken) {
        const remote = await publishRevocationList(nextInvites);
        if (remote.synced) {
          setStatusMsg({
            ok: true,
            text: `已吊销「${record.label || '未命名链接'}」（${record.inviteId}）并同步至在线吊销清单。`,
          });
        } else {
          setStatusMsg({
            ok: false,
            text: `已在本地标记吊销「${record.label || '未命名链接'}」，但在线同步失败：${remote.error ?? '请稍后点击手动同步'}`,
          });
        }
      } else {
        setStatusMsg({
          ok: true,
          text: `已在本地吊销「${record.label || '未命名链接'}」（${record.inviteId}）。如需远程同步给已分享设备，请先配置 GitHub Token。`,
        });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleRestore = async (record: IssuedInviteRecord) => {
    setBusyId(record.inviteId);
    setStatusMsg(null);
    try {
      const nextInvites = (settings.issuedInvites ?? []).map((item) =>
        item.inviteId === record.inviteId
          ? { ...item, status: 'active' as const, revokedAt: undefined }
          : item,
      );
      await onUpdateSettings({ issuedInvites: nextInvites });

      if (hasToken && revocationGistId) {
        const remote = await publishRevocationList(nextInvites);
        if (remote.synced) {
          setStatusMsg({
            ok: true,
            text: `已恢复「${record.label || '未命名链接'}」（${record.inviteId}）生效并更新在线吊销清单。`,
          });
        } else {
          setStatusMsg({
            ok: false,
            text: `已在本地恢复「${record.label || '未命名链接'}」，但在线同步失败：${remote.error ?? '请稍后重试'}`,
          });
        }
      } else {
        setStatusMsg({
          ok: true,
          text: `已恢复「${record.label || '未命名链接'}」（${record.inviteId}）生效。`,
        });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (record: IssuedInviteRecord) => {
    setBusyId(record.inviteId);
    setStatusMsg(null);
    try {
      const nextInvites = (settings.issuedInvites ?? []).filter(
        (item) => item.inviteId !== record.inviteId,
      );
      await onUpdateSettings({ issuedInvites: nextInvites });
      setStatusMsg({
        ok: true,
        text: `已从本地列表删除记录「${record.label || '未命名链接'}」（${record.inviteId}）。`,
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section
      data-testid="invite-manager-card"
      className={
        embedded
          ? 'min-w-0 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3.5'
          : 'rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 shadow-xs'
      }
    >
      {/* Header */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <ShieldCheck className="h-4.5 w-4.5 shrink-0 text-[var(--brand-ink)]" />
          <h3 className={embedded ? 'text-sm font-bold text-[var(--ink-primary)]' : 'text-base font-bold text-[var(--ink-primary)]'}>
            已分享激活链接管理
          </h3>
        </div>
        <span className="shrink-0 rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-secondary)]">
          共 {invites.length} 条{revokedCount > 0 ? ` · ${revokedCount} 已停用` : ''}
        </span>
      </div>

      {/* Revocation List Status Strip */}
      <div
        data-testid="revocation-list-status-strip"
        className={`rounded-xl border p-3 text-xs ${
          hasRemoteRevocation
            ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-800/60 dark:bg-emerald-950/30 dark:text-emerald-200'
            : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--ink-secondary)]'
        }`}
      >
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-start gap-2">
            {hasRemoteRevocation ? (
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <ShieldOff className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ink-muted)]" />
            )}
            <div className="min-w-0 space-y-0.5">
              {hasRemoteRevocation ? (
                <>
                  <p className="font-semibold">
                    已启用在线吊销清单（零密钥，仅存随机邀请 ID）
                  </p>
                  {revocationGistId && (
                    <p className="truncate font-mono text-[11px] opacity-85">
                      Gist: {revocationGistId}
                    </p>
                  )}
                </>
              ) : hasToken ? (
                <>
                  <p className="font-semibold text-[var(--ink-primary)]">
                    尚未初始化在线吊销清单
                  </p>
                  <p className="text-[11px] leading-relaxed">
                    初始化后将创建一个仅含随机邀请 ID（零 API Key、零 Token）的公开 Gist，发给好友的链接即可远程一键失效。
                  </p>
                </>
              ) : (
                <>
                  <p className="font-semibold text-[var(--ink-primary)]">
                    当前为本机吊销模式
                  </p>
                  <p className="text-[11px] leading-relaxed">
                    如需对好友设备远程一键吊销，请先在上方「GitHub 私有 Gist 云同步」填入具备 gist 权限的 Token，再回来初始化在线吊销清单。
                  </p>
                </>
              )}
            </div>
          </div>

          {hasRemoteRevocation ? (
            <button
              type="button"
              data-testid="btn-sync-revocation-list"
              onClick={() => void handleInitOrSyncRevocationList()}
              disabled={isSyncingList || !hasToken}
              className="inline-flex min-h-[44px] shrink-0 touch-manipulation items-center justify-center gap-1.5 rounded-xl border border-emerald-300 bg-[var(--bg-card)] px-3.5 text-xs font-semibold text-emerald-900 transition-colors hover:bg-emerald-50 disabled:opacity-50 dark:border-emerald-700 dark:text-emerald-200 dark:hover:bg-emerald-950/50"
            >
              <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${isSyncingList ? 'animate-spin' : ''}`} />
              <span>{isSyncingList ? '同步中...' : '同步吊销清单'}</span>
            </button>
          ) : hasToken ? (
            <button
              type="button"
              data-testid="btn-init-revocation-list"
              onClick={() => void handleInitOrSyncRevocationList()}
              disabled={isSyncingList}
              className="inline-flex min-h-[44px] shrink-0 touch-manipulation items-center justify-center gap-1.5 rounded-xl bg-[var(--brand-primary)] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[var(--brand-hover)] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${isSyncingList ? 'animate-spin' : ''}`} />
              <span>
                {isSyncingList ? '正在初始化...' : '初始化在线吊销清单（使用当前 GitHub Token）'}
              </span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Inline Feedback Banner */}
      {statusMsg && (
        <div
          role={statusMsg.ok ? 'status' : 'alert'}
          data-testid="invite-manager-status"
          className={`mt-2.5 flex items-start gap-2 rounded-xl border p-2.5 text-xs ${
            statusMsg.ok
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-200'
              : 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-200'
          }`}
        >
          {statusMsg.ok ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          ) : (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
          )}
          <span className="break-words">{statusMsg.text}</span>
        </div>
      )}

      {/* Issued Invites List */}
      {invites.length === 0 ? (
        <div
          data-testid="invite-manager-empty"
          className="mt-3 rounded-xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3.5 py-4 text-center text-xs text-[var(--ink-muted)]"
        >
          暂未签发私密激活链接。通过上方「生成私密激活链接」创建后，每条永久链接会记录在此，支持随时一键吊销。
        </div>
      ) : (
        <ul className="mt-3 space-y-2.5" data-testid="invite-manager-list">
          {invites.map((record) => {
            const isRevoked = record.status === 'revoked';
            const isRowBusy = busyId === record.inviteId || isSyncingList;

            return (
              <li
                key={record.inviteId}
                data-testid={`invite-row-${record.inviteId}`}
                className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="break-words text-xs font-bold text-[var(--ink-primary)]">
                        {record.label || '未命名链接'}
                      </span>
                      <span
                        data-testid={`invite-status-${record.inviteId}`}
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                          isRevoked
                            ? 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-200'
                            : 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-200'
                        }`}
                      >
                        {isRevoked ? '已吊销' : '生效中'}
                      </span>
                      {record.includesCloudSync && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-800 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-200">
                          <Cloud className="h-3 w-3 shrink-0" />
                          <span>含云同步</span>
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-[var(--ink-muted)]">
                      <span>创建于 {formatInviteTime(record.createdAt)}</span>
                      {isRevoked && record.revokedAt && (
                        <span className="text-rose-700 dark:text-rose-300">
                          停用于 {formatInviteTime(record.revokedAt)}
                        </span>
                      )}
                      <span
                        data-testid={`invite-id-${record.inviteId}`}
                        className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ink-muted)]"
                      >
                        编号 {record.inviteId}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] text-[var(--ink-secondary)]">
                      <span className="break-all">
                        主: {record.primaryHost} · {record.primaryModel}
                      </span>
                      {record.fallbackHost && (
                        <span className="break-all text-[var(--brand-ink)]">
                          备: {record.fallbackHost}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Row Actions */}
                  <div className="flex w-full shrink-0 flex-wrap items-center gap-2 sm:w-auto">
                    {isRevoked ? (
                      <>
                        <button
                          type="button"
                          data-testid={`btn-restore-invite-${record.inviteId}`}
                          onClick={() => void handleRestore(record)}
                          disabled={isRowBusy}
                          className="inline-flex min-h-[44px] flex-1 touch-manipulation items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] px-3 text-xs font-semibold text-[var(--ink-primary)] transition-colors hover:bg-[var(--bg-subtle)] disabled:opacity-50 sm:flex-initial"
                        >
                          <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                          <span>恢复生效</span>
                        </button>
                        <button
                          type="button"
                          data-testid={`btn-delete-invite-${record.inviteId}`}
                          onClick={() => void handleDelete(record)}
                          disabled={isRowBusy}
                          className="inline-flex min-h-[44px] flex-1 touch-manipulation items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-800 transition-colors hover:bg-rose-100 disabled:opacity-50 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-200 dark:hover:bg-rose-950/70 sm:flex-initial"
                        >
                          <Trash2 className="h-3.5 w-3.5 shrink-0" />
                          <span>删除记录</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        data-testid={`btn-revoke-invite-${record.inviteId}`}
                        onClick={() => void handleRevoke(record)}
                        disabled={isRowBusy}
                        className="inline-flex min-h-[44px] w-full touch-manipulation items-center justify-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-3.5 text-xs font-semibold text-rose-800 transition-colors hover:bg-rose-100 disabled:opacity-50 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200 dark:hover:bg-rose-950/70 sm:w-auto"
                      >
                        <ShieldOff className="h-3.5 w-3.5 shrink-0" />
                        <span>{isRowBusy ? '吊销中...' : '吊销失效'}</span>
                      </button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {/* Honest Cryptographic Transparency Footer */}
      <p className="mt-3 border-t border-[var(--border-hairline)] pt-2.5 text-[11px] leading-relaxed text-[var(--ink-muted)]">
        说明：远程吊销会立即拦截未解锁链接并在已激活设备下次联网启动时清除共享配置；若需从根源彻底作废底层密钥，请在魔搭/百度千帆后台吊销原 API Key。
      </p>
    </section>
  );
}
