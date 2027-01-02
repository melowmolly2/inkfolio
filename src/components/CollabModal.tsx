import { useState } from 'react';
import {
  Broadcast,
  Check,
  Copy,
  Eye,
  Link as LinkIcon,
  LockKey,
  NavigationArrow,
  SignOut,
  UsersThree,
  X,
} from '@phosphor-icons/react';
import { useT } from '../i18n';
import { parseCollabInviteLink } from '../storage/collabCrypto';
import {
  getActiveCollabSession,
  leaveCollabSession,
  startCollabSession,
} from '../storage/collabSession';
import type { CollabRole } from '../storage/collabTypes';
import { useAppStore } from '../store/useAppStore';

const COLLAB_NAME_KEY = 'inkfolio:collab:name';
const COLLAB_RELAY_KEY = 'inkfolio:collab:relay';

function readStorage(key: string): string {
  try {
    return typeof localStorage !== 'undefined' ? (localStorage.getItem(key) ?? '') : '';
  } catch {
    return '';
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
  } catch {
    // Ignore storage failures
  }
}

export function CollabModal() {
  const open = useAppStore((s) => s.collabModalOpen);
  if (!open) return null;
  return <CollabModalContent />;
}

function CollabModalContent() {
  const { t } = useT();
  const setCollabModalOpen = useAppStore((s) => s.setCollabModalOpen);
  const collabInfo = useAppStore((s) => s.collabInfo);
  const remotePeers = useAppStore((s) => s.remotePeers);
  const setCollabInfo = useAppStore((s) => s.setCollabInfo);
  const setRemotePeers = useAppStore((s) => s.setRemotePeers);
  const applyCollabNotebookUpdate = useAppStore((s) => s.applyCollabNotebookUpdate);
  const showToast = useAppStore((s) => s.showToast);

  const [displayName, setDisplayName] = useState(() => readStorage(COLLAB_NAME_KEY));
  const [relayUrl, setRelayUrl] = useState(() => readStorage(COLLAB_RELAY_KEY));
  const [joinInput, setJoinInput] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);
  const [copiedEdit, setCopiedEdit] = useState(false);
  const [copiedView, setCopiedView] = useState(false);

  const launchSession = (opts: {
    roomId?: string;
    key?: string;
    relayUrl?: string;
    role?: CollabRole;
  }) => {
    const state = useAppStore.getState();
    let targetNb = opts.roomId
      ? state.notebooks.find((n) => n.id === `collab-${opts.roomId}`)
      : (state.notebooks.find((n) => n.id === state.activeNotebookId) ?? state.notebooks[0]);

    if (opts.roomId && !targetNb) {
      const now = Date.now();
      targetNb = {
        id: `collab-${opts.roomId}`,
        title: `Shared Room ${opts.roomId.slice(0, 8)}`,
        folderId: null,
        tags: ['collab'],
        coverColor: '#2563eb',
        defaultTemplate: 'blank',
        defaultPageSize: 'a4',
        starred: false,
        createdAt: now,
        updatedAt: now,
        pages: [
          {
            id: `page-${crypto.randomUUID()}`,
            width: 794,
            height: 1123,
            template: 'blank',
            lineSpacing: 28,
            strokes: [],
            textBlocks: [],
            imageBlocks: [],
          },
        ],
      };
      useAppStore.setState((s) => ({
        notebooks: [targetNb!, ...s.notebooks],
        openTabIds: s.openTabIds.includes(targetNb!.id)
          ? s.openTabIds
          : [...s.openTabIds, targetNb!.id],
        activeNotebookId: targetNb!.id,
        activePageId: targetNb!.pages[0]?.id ?? null,
        selection: null,
      }));
    } else if (opts.roomId && targetNb) {
      state.selectNotebook(targetNb.id);
    }

    if (!targetNb) return;
    const boundId = targetNb.id;

    const cleanName = displayName.trim();
    const cleanRelay = (opts.relayUrl ?? relayUrl).trim();
    if (opts.relayUrl !== undefined) {
      setRelayUrl(cleanRelay);
    }
    writeStorage(COLLAB_NAME_KEY, cleanName);
    writeStorage(COLLAB_RELAY_KEY, cleanRelay);

    const session = startCollabSession({
      roomId: opts.roomId,
      key: opts.key,
      role: opts.role,
      notebookId: boundId,
      relayUrl: cleanRelay || undefined,
      localName: cleanName || undefined,
      callbacks: {
        onRemoteUpdate: (pages, title, metaPatch) => {
          applyCollabNotebookUpdate(boundId, pages, title, metaPatch);
        },
        onPeersChange: (peers) => {
          setRemotePeers(peers);
          const cur = useAppStore.getState().collabInfo;
          if (cur) setCollabInfo({ ...cur, peerCount: peers.length + 1 });
        },
        onStatusChange: (status) => {
          const cur = useAppStore.getState().collabInfo;
          if (cur) setCollabInfo({ ...cur, status });
        },
      },
    });

    // Only seed when hosting a brand-new room as editor; joiners request existing state first
    if (!opts.roomId && opts.role !== 'view') {
      session.seedFromNotebook(targetNb);
    }
    setCollabInfo(session.getInfo());
    setRemotePeers([]);
  };

  const handleJoin = () => {
    setJoinError(null);
    const parsed = parseCollabInviteLink(joinInput);
    if (!parsed) {
      setJoinError(t('collab.invalidLink'));
      return;
    }
    launchSession({
      roomId: parsed.roomId,
      key: parsed.key,
      relayUrl: parsed.relayUrl ?? relayUrl,
      role: parsed.role,
    });
    setJoinInput('');
  };

  const handleLeave = () => {
    leaveCollabSession();
    setCollabInfo(null);
    setRemotePeers([]);
  };

  const handleCopyInvite = async (kind: 'edit' | 'view') => {
    if (!collabInfo) return;
    const url = kind === 'view' ? collabInfo.readOnlyShareUrl : collabInfo.shareUrl;
    try {
      await navigator.clipboard.writeText(url);
      if (kind === 'view') {
        setCopiedView(true);
        setTimeout(() => setCopiedView(false), 1800);
      } else {
        setCopiedEdit(true);
        setTimeout(() => setCopiedEdit(false), 1800);
      }
      showToast(t('collab.copiedToast'));
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleTogglePresent = () => {
    if (!collabInfo || collabInfo.role === 'view') return;
    const next = !collabInfo.isPresenter;
    getActiveCollabSession()?.setPresenterMode(next);
    setCollabInfo({
      ...collabInfo,
      isPresenter: next,
      followingPresenterId: next ? null : collabInfo.followingPresenterId,
    });
  };

  const handleToggleFollow = (presenterId: number) => {
    if (!collabInfo) return;
    const next = collabInfo.followingPresenterId === presenterId ? null : presenterId;
    if (next !== null && collabInfo.isPresenter) {
      getActiveCollabSession()?.setPresenterMode(false);
    }
    setCollabInfo({
      ...collabInfo,
      isPresenter: next !== null ? false : collabInfo.isPresenter,
      followingPresenterId: next,
    });
  };

  return (
    <div
      onClick={() => setCollabModalOpen(false)}
      role="dialog"
      aria-modal="true"
      aria-label={t('collab.title')}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-700 dark:bg-zinc-900"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400">
              <UsersThree size={18} weight="duotone" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {t('collab.title')}
              </h2>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                {t('collab.subtitle')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setCollabModalOpen(false)}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800"
          >
            <X size={16} />
          </button>
        </div>

        <div className="space-y-4 p-4">
          <div className="flex items-center gap-2 rounded-xl border border-emerald-200/80 bg-emerald-50/70 px-3 py-2 text-[11px] text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
            <LockKey size={14} className="shrink-0" />
            <span>{t('collab.e2eeBadge')}</span>
          </div>

          {!collabInfo ? (
            <>
              <div className="space-y-2.5">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                    {t('collab.displayName')}
                  </label>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Alex"
                    className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs text-zinc-900 outline-none focus:border-blue-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                    {t('collab.relayUrl')}
                  </label>
                  <input
                    type="url"
                    value={relayUrl}
                    onChange={(e) => setRelayUrl(e.target.value)}
                    placeholder="wss://inkfolio-relay.workers.dev"
                    className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs text-zinc-900 outline-none focus:border-blue-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                  />
                  <p className="mt-1 text-[10px] text-zinc-500 dark:text-zinc-400">
                    {t('collab.relayHint')}
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="collab-start-btn"
                  onClick={() => launchSession({})}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <UsersThree size={15} />
                  <span>{t('collab.startBtn')}</span>
                </button>
              </div>

              <div className="flex items-center gap-2 text-[10px] uppercase tracking-wider text-zinc-400">
                <div className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
                <span>{t('collab.joinHeading')}</span>
                <div className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
              </div>

              <div className="space-y-2">
                <div className="flex gap-2">
                  <input
                    type="text"
                    data-testid="collab-join-input"
                    value={joinInput}
                    onChange={(e) => {
                      setJoinInput(e.target.value);
                      setJoinError(null);
                    }}
                    placeholder={t('collab.joinPlaceholder')}
                    className="min-w-0 flex-1 rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs text-zinc-900 outline-none focus:border-blue-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                  />
                  <button
                    type="button"
                    data-testid="collab-join-btn"
                    onClick={handleJoin}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                  >
                    <LinkIcon size={13} />
                    <span>{t('collab.joinBtn')}</span>
                  </button>
                </div>
                {joinError && (
                  <p className="text-[11px] text-red-600 dark:text-red-400">{joinError}</p>
                )}
              </div>
            </>
          ) : (
            <div className="space-y-3">
              {collabInfo.role === 'view' && (
                <div
                  data-testid="collab-readonly-notice"
                  className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2 text-[11px] font-medium text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200"
                >
                  <Eye size={14} className="shrink-0" />
                  <span>{t('collab.readOnlyNotice')}</span>
                </div>
              )}

              {collabInfo.role === 'edit' && (
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                    {t('collab.inviteEditLink')}
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      readOnly
                      data-testid="collab-invite-url"
                      value={collabInfo.shareUrl}
                      className="min-w-0 flex-1 rounded-lg border border-zinc-300 bg-zinc-50 px-2.5 py-1.5 font-mono text-[11px] text-zinc-800 outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                    />
                    <button
                      type="button"
                      onClick={() => void handleCopyInvite('edit')}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
                    >
                      {copiedEdit ? <Check size={13} /> : <Copy size={13} />}
                      <span>{t('collab.copyLink')}</span>
                    </button>
                  </div>
                </div>
              )}

              <div>
                <label className="mb-1 flex items-center gap-1 text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                  <Eye size={12} />
                  <span>{t('collab.inviteViewLink')}</span>
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    readOnly
                    data-testid="collab-readonly-url"
                    value={collabInfo.readOnlyShareUrl}
                    className="min-w-0 flex-1 rounded-lg border border-zinc-300 bg-zinc-50 px-2.5 py-1.5 font-mono text-[11px] text-zinc-800 outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCopyInvite('view')}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                  >
                    {copiedView ? <Check size={13} /> : <Copy size={13} />}
                    <span>{t('collab.copyLink')}</span>
                  </button>
                </div>
              </div>

              {collabInfo.role === 'edit' && (
                <button
                  type="button"
                  data-testid="collab-present-btn"
                  onClick={handleTogglePresent}
                  className={`flex w-full items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                    collabInfo.isPresenter
                      ? 'border-indigo-500 bg-indigo-600 text-white hover:bg-indigo-700'
                      : 'border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700'
                  }`}
                >
                  <Broadcast size={15} weight={collabInfo.isPresenter ? 'fill' : 'regular'} />
                  <span>
                    {collabInfo.isPresenter ? t('collab.presentStop') : t('collab.presentStart')}
                  </span>
                </button>
              )}

              <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-2.5 dark:border-zinc-800 dark:bg-zinc-800/40">
                <div className="mb-2 text-[11px] font-semibold text-zinc-700 dark:text-zinc-200">
                  {t('collab.peersOnline', { count: remotePeers.length + 1 })}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <span
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium text-white"
                    style={{ backgroundColor: collabInfo.localColor }}
                  >
                    <span>{collabInfo.localName} (you)</span>
                    {collabInfo.role === 'view' && (
                      <span className="rounded bg-black/25 px-1 text-[9px] uppercase">
                        {t('collab.readOnlyShort')}
                      </span>
                    )}
                    {collabInfo.isPresenter && (
                      <span className="rounded bg-black/25 px-1 text-[9px] uppercase">
                        {t('collab.presenterBadge')}
                      </span>
                    )}
                  </span>
                  {remotePeers.map((peer) => {
                    const isFollowing = collabInfo.followingPresenterId === peer.clientId;
                    return (
                      <span
                        key={peer.clientId}
                        className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium text-white"
                        style={{ backgroundColor: peer.color }}
                      >
                        <span>{peer.name}</span>
                        {peer.role === 'view' && (
                          <span className="rounded bg-black/25 px-1 text-[9px] uppercase">
                            {t('collab.readOnlyShort')}
                          </span>
                        )}
                        {peer.isPresenter && (
                          <button
                            type="button"
                            onClick={() => handleToggleFollow(peer.clientId)}
                            className="ml-0.5 inline-flex items-center gap-0.5 rounded-full bg-white/25 px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-white/35"
                          >
                            <NavigationArrow size={10} weight="fill" />
                            <span>
                              {isFollowing ? t('collab.stopFollowing') : t('collab.followPresenter')}
                            </span>
                          </button>
                        )}
                      </span>
                    );
                  })}
                </div>
              </div>

              <button
                type="button"
                data-testid="collab-leave-btn"
                onClick={handleLeave}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-red-300 bg-red-50 px-4 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
              >
                <SignOut size={14} />
                <span>{t('collab.leaveBtn')}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
