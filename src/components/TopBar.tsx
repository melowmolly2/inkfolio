import { useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  ArrowClockwise,
  ArrowCounterClockwise,
  ArrowsOutLineHorizontal,
  Cards,
  Check,
  CloudArrowUp,
  CloudCheck,
  CornersOut,
  DotsThree,
  Export,
  Eye,
  Feather,
  FolderSimple,
  Globe,
  ListBullets,
  MagicWand,
  MagnifyingGlass,
  Microphone,
  Minus,
  Monitor,
  Palette,
  Pause,
  PenNib,
  Play,
  Plus,
  PushPin,
  Question,
  SidebarSimple,
  SquaresFour,
  StopCircle,
  Tag,
  Trash,
  UsersThree,
  X,
} from '@phosphor-icons/react';
import { countNotebookTapes } from '../engine/activeRecall';
import { APP_THEMES, getTheme } from '../engine/themes';
import { stepZoom } from '../engine/zoom';
import { LANGUAGE_OPTIONS, getLocaleCode, useT, type TranslationKey } from '../i18n';
import { getAsset, saveAsset } from '../storage/db';
import { useAppStore } from '../store/useAppStore';
import type { AudioRecording } from '../types/note';
import { PomodoroTimer } from './PomodoroTimer';

const EMPTY_AUDIO_RECORDINGS: AudioRecording[] = [];

export function TopBar({
  onFitWidth,
  onToggleFocusMode,
}: {
  onFitWidth: () => void;
  onToggleFocusMode: () => void;
}) {
  const { t, lang, setLanguage } = useT();
  const {
    activeNbId,
    activeNbTitle,
    activeNbCoverColor,
    activeNbTags,
    activePageId,
    activePageNumber,
    totalPages,
    activePageAudio,
    canUndo,
    canRedo,
    sidebarOpen,
    setSidebarOpen,
    setSearchOpen,
    setExportOpen,
    setActiveRecallOpen,
    activeNbTapeCount,
    setPageOverviewOpen,
    pdfOutlineOpen,
    setPdfOutlineOpen,
    hasPdfPages,
    setWebdavModalOpen,
    setOcrModalOpen,
    setHelpModalOpen,
    setCollabModalOpen,
    collabInfo,
    zoom,
    setZoom,
    themeId,
    setTheme,
    followSystemTheme,
    setFollowSystemTheme,
    colorblindSafePalette,
    toggleColorblindSafePalette,
    alwaysOnTop,
    toggleAlwaysOnTop,
    zenMode,
    toggleZenMode,
    addAudioRecording,
    deleteAudioRecording,
    setAudioPlaybackTime,
    audioSeekRequest,
    showToast,
    stylusDetected,
    renameNotebook,
    addTagToNotebook,
    removeTagFromNotebook,
    undo,
    redo,
    syncDirHandle,
    syncDirPath,
    syncStatus,
    connectLocalSyncFolder,
  } = useAppStore(
    useShallow((s) => {
      const nb = s.notebooks.find((n) => n.id === s.activeNotebookId) ?? null;
      const pageIdx = nb ? nb.pages.findIndex((p) => p.id === s.activePageId) : -1;
      const resolvedPageIdx = nb && nb.pages.length > 0 ? (pageIdx >= 0 ? pageIdx : 0) : -1;
      const page = resolvedPageIdx >= 0 && nb ? nb.pages[resolvedPageIdx] : null;
      const stack = nb ? s.historyByNotebook[nb.id] : undefined;
      return {
        activeNbId: nb?.id ?? null,
        activeNbTitle: nb?.title ?? null,
        activeNbCoverColor: nb?.coverColor ?? null,
        activeNbTags: nb?.tags ?? null,
        activePageId: page?.id ?? null,
        activePageNumber: resolvedPageIdx >= 0 ? resolvedPageIdx + 1 : 0,
        totalPages: nb?.pages.length ?? 0,
        activePageAudio: page?.audioRecordings ?? EMPTY_AUDIO_RECORDINGS,
        canUndo: Boolean(stack && stack.past.length > 0),
        canRedo: Boolean(stack && stack.future.length > 0),
        sidebarOpen: s.sidebarOpen,
        setSidebarOpen: s.setSidebarOpen,
        setSearchOpen: s.setSearchOpen,
        setExportOpen: s.setExportOpen,
        setActiveRecallOpen: s.setActiveRecallOpen,
        activeNbTapeCount: countNotebookTapes(nb),
        setPageOverviewOpen: s.setPageOverviewOpen,
        pdfOutlineOpen: s.pdfOutlineOpen,
        setPdfOutlineOpen: s.setPdfOutlineOpen,
        hasPdfPages: Boolean(nb?.pages.some((p) => Boolean(p.pdfAssetId))),
        setWebdavModalOpen: s.setWebdavModalOpen,
        setOcrModalOpen: s.setOcrModalOpen,
        setHelpModalOpen: s.setHelpModalOpen,
        setCollabModalOpen: s.setCollabModalOpen,
        collabInfo: s.collabInfo,
        zoom: s.zoom,
        setZoom: s.setZoom,
        themeId: s.themeId,
        setTheme: s.setTheme,
        followSystemTheme: s.followSystemTheme,
        setFollowSystemTheme: s.setFollowSystemTheme,
        colorblindSafePalette: s.colorblindSafePalette,
        toggleColorblindSafePalette: s.toggleColorblindSafePalette,
        alwaysOnTop: s.alwaysOnTop,
        toggleAlwaysOnTop: s.toggleAlwaysOnTop,
        zenMode: s.zenMode,
        toggleZenMode: s.toggleZenMode,
        addAudioRecording: s.addAudioRecording,
        deleteAudioRecording: s.deleteAudioRecording,
        setAudioPlaybackTime: s.setAudioPlaybackTime,
        audioSeekRequest: s.audioSeekRequest,
        showToast: s.showToast,
        stylusDetected: s.stylusDetected,
        renameNotebook: s.renameNotebook,
        addTagToNotebook: s.addTagToNotebook,
        removeTagFromNotebook: s.removeTagFromNotebook,
        undo: s.undo,
        redo: s.redo,
        syncDirHandle: s.syncDirHandle,
        syncDirPath: s.syncDirPath,
        syncStatus: s.syncStatus,
        connectLocalSyncFolder: s.connectLocalSyncFolder,
      };
    })
  );

  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const themeMenuRef = useRef<HTMLDivElement>(null);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const langMenuRef = useRef<HTMLDivElement>(null);
  const [audioMenuOpen, setAudioMenuOpen] = useState(false);
  const audioMenuRef = useRef<HTMLDivElement>(null);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const [tagMenuOpen, setTagMenuOpen] = useState(false);
  const tagMenuRef = useRef<HTMLDivElement>(null);
  const [tagDraft, setTagDraft] = useState('');

  const closeAllMenus = () => {
    setThemeMenuOpen(false);
    setLangMenuOpen(false);
    setAudioMenuOpen(false);
    setMoreMenuOpen(false);
    setTagMenuOpen(false);
    setTagDraft('');
  };
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [playingRecId, setPlayingRecId] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordStartedAtRef = useRef<number>(0);
  const recordTimerRef = useRef<number | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  const playReqIdRef = useRef(0);
  const startingRecordingRef = useRef(false);

  const anyMenuOpen = themeMenuOpen || langMenuOpen || audioMenuOpen || moreMenuOpen || tagMenuOpen;
  useEffect(() => {
    if (!anyMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        (audioMenuOpen && audioMenuRef.current?.contains(target)) ||
        (themeMenuOpen && themeMenuRef.current?.contains(target)) ||
        (langMenuOpen && langMenuRef.current?.contains(target)) ||
        (moreMenuOpen && moreMenuRef.current?.contains(target)) ||
        (tagMenuOpen && tagMenuRef.current?.contains(target))
      ) {
        return;
      }
      closeAllMenus();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      closeAllMenus();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [anyMenuOpen, audioMenuOpen, themeMenuOpen, langMenuOpen, moreMenuOpen, tagMenuOpen]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      startingRecordingRef.current = false;
      if (recordTimerRef.current !== null) window.clearInterval(recordTimerRef.current);
      if (mediaRecorderRef.current) {
        const rec = mediaRecorderRef.current;
        rec.onstop = null;
        if (rec.state !== 'inactive') {
          try {
            rec.stop();
          } catch {
            // Ignore stop race on unmount
          }
        }
        rec.stream.getTracks().forEach((tr) => tr.stop());
        mediaRecorderRef.current = null;
      }
      if (audioElRef.current) {
        audioElRef.current.pause();
        audioElRef.current = null;
      }
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
        audioUrlRef.current = null;
      }
      setAudioPlaybackTime(null);
    };
  }, [setAudioPlaybackTime]);

  const startRecording = async () => {
    if (!activePageId || startingRecordingRef.current || mediaRecorderRef.current) return;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      showToast(t('topbar.audioUnsupported'));
      return;
    }
    startingRecordingRef.current = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mountedRef.current || !startingRecordingRef.current) {
        stream.getTracks().forEach((tr) => tr.stop());
        return;
      }
      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(stream);
      } catch (err) {
        stream.getTracks().forEach((tr) => tr.stop());
        throw err;
      }
      recordChunksRef.current = [];
      const startedAt = Date.now();
      recordStartedAtRef.current = startedAt;
      const targetPageId = activePageId;
      const targetNotebookId = activeNbId ?? undefined;
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((tr) => tr.stop());
        const durationMs = Math.max(500, Date.now() - startedAt);
        const blob = new Blob(recordChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        const assetId = `audio-${crypto.randomUUID()}`;
        const label = t('topbar.audioLabel', {
          time: new Date(startedAt).toLocaleTimeString(getLocaleCode(lang), {
            hour: '2-digit',
            minute: '2-digit',
          }),
        });
        void saveAsset({
          id: assetId,
          mimeType: blob.type || 'audio/webm',
          name: label,
          blob,
          createdAt: startedAt,
        })
          .then(() => {
            addAudioRecording(
              targetPageId,
              {
                id: `rec-${crypto.randomUUID()}`,
                assetId,
                name: label,
                startedAt,
                durationMs,
              },
              targetNotebookId
            );
          })
          .catch(() => {
            showToast(t('topbar.audioMicError'));
          });
      };
      if (recordTimerRef.current !== null) {
        window.clearInterval(recordTimerRef.current);
        recordTimerRef.current = null;
      }
      mediaRecorderRef.current = recorder;
      recorder.start();
      startingRecordingRef.current = false;
      setIsRecording(true);
      setRecordingSeconds(0);
      recordTimerRef.current = window.setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);
      showToast(t('topbar.audioRecordingStarted'));
    } catch {
      startingRecordingRef.current = false;
      if (mountedRef.current) showToast(t('topbar.audioMicError'));
    }
  };

  const stopRecording = () => {
    startingRecordingRef.current = false;
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    mediaRecorderRef.current = null;
    setIsRecording(false);
    setRecordingSeconds(0);
  };

  const togglePlayRecording = async (recId: string, assetId: string, startedAt: number) => {
    if (playingRecId === recId && audioElRef.current) {
      playReqIdRef.current++;
      audioElRef.current.pause();
      setPlayingRecId(null);
      setAudioPlaybackTime(null);
      return;
    }
    const reqId = ++playReqIdRef.current;
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    const asset = await getAsset(assetId);
    if (!mountedRef.current || reqId !== playReqIdRef.current) return;
    if (!asset) {
      showToast(t('topbar.audioNotFound'));
      return;
    }
    const url = URL.createObjectURL(asset.blob);
    audioUrlRef.current = url;
    const audio = new Audio(url);
    audioElRef.current = audio;
    audio.ontimeupdate = () => {
      setAudioPlaybackTime(startedAt + audio.currentTime * 1000);
    };
    audio.onended = () => {
      setPlayingRecId(null);
      setAudioPlaybackTime(null);
    };
    setPlayingRecId(recId);
    void audio.play().catch(() => {
      if (audioUrlRef.current === url) {
        URL.revokeObjectURL(url);
        audioUrlRef.current = null;
      }
      if (audioElRef.current === audio) {
        audioElRef.current = null;
      }
      if (mountedRef.current) {
        setPlayingRecId(null);
        setAudioPlaybackTime(null);
      }
    });
  };

  const lastSeekSeqRef = useRef<number>(0);
  const playingRecIdRef = useRef<string | null>(null);
  useEffect(() => {
    playingRecIdRef.current = playingRecId;
  }, [playingRecId]);

  useEffect(() => {
    if (!audioSeekRequest || audioSeekRequest.seq === lastSeekSeqRef.current) return;
    lastSeekSeqRef.current = audioSeekRequest.seq;

    const st = useAppStore.getState();
    const nb = st.notebooks.find((n) => n.id === st.activeNotebookId);
    const targetPage = nb?.pages.find((p) => p.id === audioSeekRequest.pageId);
    const recordings = targetPage?.audioRecordings ?? [];
    const ts = audioSeekRequest.timestamp;
    const match = recordings.find(
      (r) => ts >= r.startedAt - 2000 && ts <= r.startedAt + r.durationMs + 2000
    );
    if (!match) return;

    const targetSec = Math.max(0, Math.min(match.durationMs / 1000, (ts - match.startedAt) / 1000));
    if (playingRecIdRef.current === match.id && audioElRef.current) {
      audioElRef.current.currentTime = targetSec;
      setAudioPlaybackTime(match.startedAt + targetSec * 1000);
      if (audioElRef.current.paused) {
        void audioElRef.current.play().catch(() => {});
      }
      return;
    }

    const reqId = ++playReqIdRef.current;
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }

    void getAsset(match.assetId).then((asset) => {
      if (!mountedRef.current || reqId !== playReqIdRef.current) return;
      if (!asset) {
        showToast(t('topbar.audioNotFound'));
        return;
      }
      const url = URL.createObjectURL(asset.blob);
      audioUrlRef.current = url;
      const audio = new Audio(url);
      audioElRef.current = audio;
      audio.ontimeupdate = () => {
        setAudioPlaybackTime(match.startedAt + audio.currentTime * 1000);
      };
      audio.onended = () => {
        setPlayingRecId(null);
        setAudioPlaybackTime(null);
      };
      audio.addEventListener(
        'loadedmetadata',
        () => {
          if (audioElRef.current === audio) {
            audio.currentTime = Math.min(targetSec, Number.isFinite(audio.duration) ? audio.duration : targetSec);
          }
        },
        { once: true }
      );
      setPlayingRecId(match.id);
      setAudioPlaybackTime(match.startedAt + targetSec * 1000);
      void audio.play().catch(() => {
        if (audioUrlRef.current === url) {
          URL.revokeObjectURL(url);
          audioUrlRef.current = null;
        }
        if (audioElRef.current === audio) {
          audioElRef.current = null;
        }
        if (mountedRef.current) {
          setPlayingRecId(null);
          setAudioPlaybackTime(null);
        }
      });
    });
  }, [audioSeekRequest, setAudioPlaybackTime, showToast, t]);

  const currentTheme = getTheme(themeId);
  const currentLangOption = LANGUAGE_OPTIONS.find((o) => o.id === lang) ?? LANGUAGE_OPTIONS[0];

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [addingTag, setAddingTag] = useState(false);
  const [prevActiveNbId, setPrevActiveNbId] = useState(activeNbId);
  if (activeNbId !== prevActiveNbId) {
    setPrevActiveNbId(activeNbId);
    setEditingTitle(false);
    setAddingTag(false);
    setTagDraft('');
    setTagMenuOpen(false);
  }

  const commitTitle = () => {
    if (activeNbId && titleDraft.trim()) {
      renameNotebook(activeNbId, titleDraft);
    }
    setEditingTitle(false);
  };

  const commitTag = () => {
    if (activeNbId && tagDraft.trim()) {
      addTagToNotebook(activeNbId, tagDraft);
    }
    setTagDraft('');
    setAddingTag(false);
  };

  return (
    <header
      data-tour="topbar"
      style={{ paddingTop: 'env(safe-area-inset-top)' }}
      className="relative z-30 min-h-12 shrink-0 flex items-center justify-between gap-2 border-b border-zinc-200 bg-white/85 px-3 py-1 backdrop-blur-md dark:border-zinc-800 dark:bg-zinc-900/85"
    >
      {/* Left: Sidebar toggle, title & tags */}
      <div className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
        <button
          type="button"
          onClick={() => setSidebarOpen(!sidebarOpen)}
          title={t('topbar.toggleSidebar')}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-white transition-colors"
        >
          <SidebarSimple size={18} weight={sidebarOpen ? 'fill' : 'regular'} />
        </button>

        {activeNbId && activeNbTitle !== null ? (
          <div className="flex items-center gap-2 min-w-0 overflow-hidden">
            <span
              className="h-3 w-3 rounded-sm shrink-0"
              style={{ backgroundColor: activeNbCoverColor ?? '#2563eb' }}
            />
            {editingTitle ? (
              <input
                autoFocus
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={commitTitle}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitTitle();
                  if (e.key === 'Escape') setEditingTitle(false);
                }}
                className="h-7 min-w-[160px] max-w-[260px] rounded-md border border-blue-500 bg-white px-2 text-sm font-semibold text-zinc-900 outline-none dark:bg-zinc-800 dark:text-zinc-100"
              />
            ) : (
              <button
                type="button"
                onClick={() => {
                  setTitleDraft(activeNbTitle);
                  setEditingTitle(true);
                }}
                title={t('topbar.renameNotebook')}
                className="truncate min-w-0 max-w-[140px] 2xl:max-w-[260px] text-left text-sm font-semibold text-zinc-900 hover:text-blue-600 dark:text-zinc-100 dark:hover:text-blue-400 transition-colors"
              >
                {activeNbTitle}
              </button>
            )}

            {/* Compact Tags Popover for narrow screens (< xl) */}
            <div ref={tagMenuRef} className="relative xl:hidden shrink-0">
              <button
                type="button"
                data-testid="topbar-tags-popover-btn"
                onClick={() => {
                  const next = !tagMenuOpen;
                  closeAllMenus();
                  setTagMenuOpen(next);
                }}
                title={lang === 'vi' ? 'Quản lý thẻ (#tag)' : 'Manage tags'}
                className={`inline-flex h-6 items-center gap-1 rounded-full border px-2 text-[11px] font-medium transition-colors ${
                  tagMenuOpen || (activeNbTags && activeNbTags.length > 0)
                    ? 'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300'
                    : 'border-dashed border-zinc-300 text-zinc-500 hover:border-blue-500 hover:text-blue-600 dark:border-zinc-700 dark:text-zinc-400'
                }`}
              >
                <Tag size={11} />
                {activeNbTags && activeNbTags.length > 0 && (
                  <span className="tabular-nums">{activeNbTags.length}</span>
                )}
              </button>

              {tagMenuOpen && (
                <div className="fixed left-14 top-13 z-50 w-60 rounded-xl border border-zinc-200 bg-white/95 p-2.5 shadow-xl backdrop-blur-md dark:border-zinc-700 dark:bg-zinc-900/95 space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                    {t('sidebar.tags')}
                  </div>
                  {(activeNbTags ?? []).length > 0 && (
                    <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto inkfolio-scroll">
                      {(activeNbTags ?? []).map((tag) => (
                        <span
                          key={tag}
                          className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                        >
                          #{tag}
                          <button
                            type="button"
                            onClick={() => removeTagFromNotebook(activeNbId, tag)}
                            className="hover:text-red-500"
                            title={t('topbar.removeTag')}
                          >
                            <X size={10} />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="flex items-center gap-1">
                    <input
                      autoFocus
                      value={tagDraft}
                      onChange={(e) => setTagDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          if (tagDraft.trim()) {
                            addTagToNotebook(activeNbId, tagDraft);
                            setTagDraft('');
                          }
                        } else if (e.key === 'Escape') {
                          setTagDraft('');
                          setTagMenuOpen(false);
                        }
                      }}
                      placeholder={t('topbar.tagPlaceholder')}
                      className="h-7 flex-1 rounded-lg border border-zinc-200 bg-zinc-50 px-2 text-xs outline-none focus:border-blue-500 dark:border-zinc-700 dark:bg-zinc-800"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (tagDraft.trim()) {
                          addTagToNotebook(activeNbId, tagDraft);
                          setTagDraft('');
                        }
                      }}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white hover:bg-blue-700"
                      title={t('topbar.addTag')}
                    >
                      <Plus size={12} weight="bold" />
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="hidden xl:flex items-center gap-1 overflow-x-auto min-w-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {(activeNbTags ?? []).map((tag) => (
                <span
                  key={tag}
                  className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
                >
                  #{tag}
                  <button
                    type="button"
                    onClick={() => removeTagFromNotebook(activeNbId, tag)}
                    className="hover:text-red-500"
                    title={t('topbar.removeTag')}
                  >
                    <X size={10} />
                  </button>
                </span>
              ))}

              {addingTag ? (
                <input
                  autoFocus
                  value={tagDraft}
                  onChange={(e) => setTagDraft(e.target.value)}
                  onBlur={commitTag}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitTag();
                    if (e.key === 'Escape') {
                      setTagDraft('');
                      setAddingTag(false);
                    }
                  }}
                  placeholder={t('topbar.tagPlaceholder')}
                  className="h-5 w-20 shrink-0 whitespace-nowrap rounded-full border border-blue-500 bg-white px-2 text-[11px] outline-none dark:bg-zinc-800"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setAddingTag(true)}
                  title={t('topbar.addTag')}
                  className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-full border border-dashed border-zinc-300 px-2 py-0.5 text-[11px] text-zinc-500 hover:border-blue-500 hover:text-blue-600 dark:border-zinc-700 dark:text-zinc-400"
                >
                  <Tag size={11} />
                  <span className="hidden 2xl:inline">{t('topbar.tag')}</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <span className="text-sm font-semibold text-zinc-500">InkFolio</span>
        )}
      </div>

      {/* Right: Search, Overview, Undo/Redo, Zoom, Dark Mode, Language, Sync, Export */}
      <div className="flex items-center gap-0.5 2xl:gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => setPageOverviewOpen(true)}
          disabled={!activeNbId}
          title={t('topbar.pagesTitle')}
          className="flex h-8 items-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-50 px-2 text-xs font-medium text-zinc-600 hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          <SquaresFour size={15} />
          <span className="hidden 2xl:inline">{t('topbar.pages')}</span>
          {totalPages > 0 && (
            <span
              data-testid="topbar-page-indicator"
              className="text-[11px] font-medium tabular-nums text-zinc-500 dark:text-zinc-400"
            >
              {activePageNumber}/{totalPages}
            </span>
          )}
        </button>

        <button
          type="button"
          disabled={!activeNbId}
          onClick={() => setPdfOutlineOpen(!pdfOutlineOpen)}
          title={
            hasPdfPages
              ? t('pdf.outlineTitle')
              : lang === 'vi'
                ? 'Mục lục tiêu đề & Trang đã ghim'
                : 'Headings TOC & Bookmarks'
          }
          className={`flex h-8 items-center gap-1.5 rounded-lg border px-1.5 2xl:px-2.5 text-xs font-medium disabled:opacity-40 transition-colors ${
            pdfOutlineOpen
              ? 'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300'
              : 'border-zinc-200 bg-zinc-50 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-300 dark:hover:bg-zinc-800'
          }`}
        >
          <ListBullets size={15} />
          <span className="hidden 2xl:inline">
            {hasPdfPages ? t('pdf.outlineButton') : lang === 'vi' ? 'Mục lục' : 'Outline'}
          </span>
        </button>

        <button
          type="button"
          disabled={!activeNbId}
          onClick={() => setOcrModalOpen(true)}
          title={t('ocr.buttonTitle')}
          className="hidden lg:flex h-8 items-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-50 px-1.5 2xl:px-2.5 text-xs font-medium text-zinc-600 hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          <MagicWand size={15} />
          <span className="hidden 2xl:inline">{t('ocr.button')}</span>
        </button>

        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          title={t('topbar.searchTitle')}
          className="flex h-8 items-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-50 px-1.5 2xl:px-2.5 text-xs font-medium text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          <MagnifyingGlass size={15} />
          <span className="hidden 2xl:inline">{t('topbar.search')}</span>
          <kbd className="hidden 2xl:inline rounded bg-zinc-200/80 px-1 py-0.5 text-[10px] font-mono text-zinc-600 dark:bg-zinc-700 dark:text-zinc-300">
            Ctrl+K
          </kbd>
        </button>

        <div className="h-5 w-px bg-zinc-200 dark:bg-zinc-800 mx-0.5" />

        <button
          type="button"
          disabled={!canUndo}
          onClick={undo}
          title={t('topbar.undo')}
          className="flex h-8 w-7 2xl:w-8 items-center justify-center rounded-lg text-zinc-700 hover:bg-zinc-100 disabled:opacity-35 disabled:pointer-events-none dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          <ArrowCounterClockwise size={17} />
        </button>
        <button
          type="button"
          disabled={!canRedo}
          onClick={redo}
          title={t('topbar.redo')}
          className="flex h-8 w-7 2xl:w-8 items-center justify-center rounded-lg text-zinc-700 hover:bg-zinc-100 disabled:opacity-35 disabled:pointer-events-none dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          <ArrowClockwise size={17} />
        </button>

        <div className="hidden sm:flex items-center rounded-lg border border-zinc-200 bg-zinc-50/70 px-1 dark:border-zinc-800 dark:bg-zinc-800/50">
          <button
            type="button"
            onClick={() => setZoom(stepZoom(zoom, -1))}
            title={t('topbar.zoomOut')}
            className="flex h-7 w-6 2xl:w-7 items-center justify-center rounded text-zinc-600 hover:text-zinc-900 dark:text-zinc-300"
          >
            <Minus size={14} />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            title={t('topbar.zoomReset')}
            className="px-1 2xl:px-1.5 text-xs font-medium tabular-nums text-zinc-700 dark:text-zinc-200"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => setZoom(stepZoom(zoom, 1))}
            title={t('topbar.zoomIn')}
            className="flex h-7 w-6 2xl:w-7 items-center justify-center rounded text-zinc-600 hover:text-zinc-900 dark:text-zinc-300"
          >
            <Plus size={14} />
          </button>
          <button
            type="button"
            onClick={onFitWidth}
            title={t('topbar.fitWidth')}
            className="flex h-7 w-6 2xl:w-7 items-center justify-center rounded text-zinc-600 hover:text-blue-600 dark:text-zinc-300"
          >
            <ArrowsOutLineHorizontal size={14} />
          </button>
        </div>

        {stylusDetected && (
          <span
            title={t('topbar.stylusDetected')}
            className="hidden xl:inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700 dark:bg-blue-950/60 dark:text-blue-300"
          >
            <PenNib size={12} weight="fill" />
            <span>Stylus</span>
          </span>
        )}

        {/* Audio Recording & Ink-Synced Playback */}
        <div ref={audioMenuRef} className={`relative ${isRecording ? 'block' : 'hidden lg:block'}`}>
          <button
            type="button"
            disabled={!activePageId}
            onClick={() => {
              if (isRecording) {
                stopRecording();
              } else {
                const next = !audioMenuOpen;
                closeAllMenus();
                setAudioMenuOpen(next);
              }
            }}
            title={
              isRecording
                ? t('topbar.stopRecording')
                : t('topbar.audioTooltip', { count: activePageAudio.length })
            }
            className={`flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium transition-colors disabled:opacity-40 ${
              isRecording
                ? 'bg-red-600 text-white animate-pulse'
                : activePageAudio.length > 0
                  ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                  : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800'
            }`}
          >
            {isRecording ? <StopCircle size={16} weight="fill" /> : <Microphone size={16} />}
            {isRecording ? (
              <span className="tabular-nums">
                {Math.floor(recordingSeconds / 60)}:{String(recordingSeconds % 60).padStart(2, '0')}
              </span>
            ) : activePageAudio.length > 0 ? (
              <span className="text-[11px]">{activePageAudio.length}</span>
            ) : null}
          </button>

          {audioMenuOpen && !isRecording && (
            <div className="absolute right-0 top-10 z-40 w-64 rounded-xl border border-zinc-200 bg-white/95 p-2 shadow-xl backdrop-blur-md dark:border-zinc-700 dark:bg-zinc-900/95">
              <div className="mb-1.5 flex items-center justify-between px-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  {t('topbar.audioHeader')}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setAudioMenuOpen(false);
                    void startRecording();
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-red-700"
                >
                  <Microphone size={12} weight="fill" />
                  <span>{t('topbar.startRecording')}</span>
                </button>
              </div>
              {activePageAudio.length === 0 ? (
                <p className="px-1 py-2 text-xs text-zinc-500">
                  {t('topbar.audioEmpty')}
                </p>
              ) : (
                <div className="max-h-48 space-y-1 overflow-y-auto">
                  {activePageAudio.map((rec) => {
                    const playing = playingRecId === rec.id;
                    const sec = Math.round(rec.durationMs / 1000);
                    return (
                      <div
                        key={rec.id}
                        className="flex items-center justify-between gap-1.5 rounded-lg bg-zinc-50 px-2 py-1.5 text-xs dark:bg-zinc-800/80"
                      >
                        <button
                          type="button"
                          onClick={() => void togglePlayRecording(rec.id, rec.assetId, rec.startedAt)}
                          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                        >
                          {playing ? (
                            <Pause size={14} weight="fill" className="shrink-0 text-blue-600" />
                          ) : (
                            <Play size={14} weight="fill" className="shrink-0 text-zinc-600 dark:text-zinc-300" />
                          )}
                          <span className="truncate font-medium text-zinc-800 dark:text-zinc-100">
                            {rec.name}
                          </span>
                          <span className="shrink-0 text-[10px] text-zinc-400 tabular-nums">
                            {Math.floor(sec / 60)}:{String(sec % 60).padStart(2, '0')}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (playing) {
                              playReqIdRef.current++;
                              if (audioElRef.current) {
                                audioElRef.current.pause();
                                audioElRef.current = null;
                              }
                              if (audioUrlRef.current) {
                                URL.revokeObjectURL(audioUrlRef.current);
                                audioUrlRef.current = null;
                              }
                              setPlayingRecId(null);
                              setAudioPlaybackTime(null);
                            }
                            if (activePageId) deleteAudioRecording(activePageId, rec.id);
                          }}
                          title={t('topbar.deleteRecording')}
                          className="rounded p-1 text-zinc-400 hover:text-red-500"
                        >
                          <Trash size={12} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => void toggleAlwaysOnTop()}
          title={alwaysOnTop ? t('topbar.unpinWindow') : t('topbar.pinWindow')}
          className={`hidden lg:flex h-8 w-7 2xl:w-8 items-center justify-center rounded-lg transition-colors ${
            alwaysOnTop
              ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
              : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800'
          }`}
        >
          <PushPin size={16} weight={alwaysOnTop ? 'fill' : 'regular'} />
        </button>

        <button
          type="button"
          data-testid="topbar-zen-btn"
          onClick={toggleZenMode}
          title={t('topbar.zenMode')}
          className={`hidden lg:flex h-8 w-7 2xl:w-8 items-center justify-center rounded-lg transition-colors ${
            zenMode
              ? 'bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
              : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800'
          }`}
        >
          <Feather size={16} />
        </button>

        <button
          type="button"
          onClick={onToggleFocusMode}
          title={t('topbar.focusMode')}
          className="hidden lg:flex h-8 w-7 2xl:w-8 items-center justify-center rounded-lg text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
        >
          <CornersOut size={17} />
        </button>

        {/* Language Picker */}
        <div ref={langMenuRef} className="relative">
          <button
            type="button"
            onClick={() => {
              const next = !langMenuOpen;
              closeAllMenus();
              setLangMenuOpen(next);
            }}
            title={t('topbar.languageTitle')}
            className="flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <Globe size={16} />
            <span className="hidden 2xl:inline text-[11px] font-semibold">
              {currentLangOption.shortLabel}
            </span>
          </button>

          {langMenuOpen && (
            <div className="absolute right-0 top-10 z-40 w-48 max-h-80 overflow-y-auto inkfolio-scroll rounded-xl border border-zinc-200 bg-white/95 p-1.5 shadow-xl backdrop-blur-md dark:border-zinc-700 dark:bg-zinc-900/95">
              <div className="px-2 py-1 text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">
                {t('topbar.languageHeader')}
              </div>
              {LANGUAGE_OPTIONS.map((opt) => {
                const selected = opt.id === lang;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setLanguage(opt.id);
                      setLangMenuOpen(false);
                    }}
                    className={`w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      selected
                        ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                        : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800'
                    }`}
                  >
                    <span>{opt.label}</span>
                    {selected && <Check size={14} weight="bold" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Theme Picker */}
        <div ref={themeMenuRef} className="relative">
          <button
            type="button"
            onClick={() => {
              const next = !themeMenuOpen;
              closeAllMenus();
              setThemeMenuOpen(next);
            }}
            title={t('topbar.themeTitle', { theme: t(`theme.${themeId}` as TranslationKey) })}
            className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <Palette size={17} />
            <span
              className="h-3 w-3 rounded-full border border-zinc-300 dark:border-zinc-600"
              style={{ backgroundColor: currentTheme.paperBg }}
            />
          </button>

          {themeMenuOpen && (
            <div className="absolute right-0 top-10 z-40 w-64 max-h-[75vh] overflow-y-auto inkfolio-scroll rounded-xl border border-zinc-200 bg-white/95 p-1.5 shadow-xl backdrop-blur-md dark:border-zinc-700 dark:bg-zinc-900/95">
              {/* System Auto */}
              <button
                type="button"
                onClick={() => {
                  setFollowSystemTheme(true);
                  setThemeMenuOpen(false);
                }}
                className={`w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors mb-1 ${
                  followSystemTheme
                    ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                    : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800'
                }`}
              >
                <span className="flex items-center gap-2">
                  <Monitor size={14} />
                  <span>{t('theme.system')}</span>
                </span>
                {followSystemTheme && <Check size={14} weight="bold" />}
              </button>

              <div className="px-2 py-1 text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">
                {t('topbar.themeMenuHeader')}
              </div>
              {APP_THEMES.filter((item) => !item.isHighContrast).map((themeItem) => {
                const selected = !followSystemTheme && themeItem.id === themeId;
                return (
                  <button
                    key={themeItem.id}
                    type="button"
                    onClick={() => {
                      setTheme(themeItem.id);
                      setThemeMenuOpen(false);
                    }}
                    className={`w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      selected
                        ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                        : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span className="flex items-center -space-x-1">
                        {themeItem.swatchPreview.map((col, idx) => (
                          <span
                            key={idx}
                            className="h-3.5 w-3.5 rounded-full border border-black/15"
                            style={{ backgroundColor: col }}
                          />
                        ))}
                      </span>
                      <span>{t(`theme.${themeItem.id}` as TranslationKey)}</span>
                    </span>
                    {selected && <Check size={14} weight="bold" />}
                  </button>
                );
              })}

              <div className="my-1.5 h-px bg-zinc-200 dark:bg-zinc-700/80" />
              <div className="px-2 py-1 text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">
                {t('theme.accessibilityHeader')}
              </div>
              {APP_THEMES.filter((item) => item.isHighContrast).map((themeItem) => {
                const selected = !followSystemTheme && themeItem.id === themeId;
                return (
                  <button
                    key={themeItem.id}
                    type="button"
                    onClick={() => {
                      setTheme(themeItem.id);
                      setThemeMenuOpen(false);
                    }}
                    className={`w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      selected
                        ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                        : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span className="flex items-center -space-x-1">
                        {themeItem.swatchPreview.map((col, idx) => (
                          <span
                            key={idx}
                            className="h-3.5 w-3.5 rounded-full border border-zinc-400"
                            style={{ backgroundColor: col }}
                          />
                        ))}
                      </span>
                      <span>{t(`theme.${themeItem.id}` as TranslationKey)}</span>
                    </span>
                    {selected && <Check size={14} weight="bold" />}
                  </button>
                );
              })}

              <button
                type="button"
                onClick={toggleColorblindSafePalette}
                title={t('theme.colorblindPaletteDesc')}
                className={`mt-1 w-full flex items-start justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                  colorblindSafePalette
                    ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                    : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800'
                }`}
              >
                <span className="flex items-start gap-2 min-w-0">
                  <Eye size={14} className="mt-0.5 shrink-0" />
                  <span className="min-w-0">
                    <span className="block font-medium leading-tight">
                      {t('theme.colorblindPalette')}
                    </span>
                    <span className="block text-[10px] opacity-75 leading-snug mt-0.5">
                      {t('theme.colorblindPaletteDesc')}
                    </span>
                  </span>
                </span>
                {colorblindSafePalette && <Check size={14} weight="bold" className="mt-0.5 shrink-0" />}
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            void connectLocalSyncFolder();
          }}
          title={
            syncDirPath
              ? t('topbar.syncConnectedPath', { path: syncDirPath, status: syncStatus })
              : syncDirHandle
                ? t('topbar.syncConnectedHandle', { status: syncStatus })
                : t('topbar.syncConnectPrompt')
          }
          className={`hidden lg:flex h-8 items-center gap-1.5 rounded-lg px-1.5 2xl:px-2.5 text-xs font-medium transition-colors ${
            syncDirHandle || syncDirPath
              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
              : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800'
          }`}
        >
          {syncDirHandle || syncDirPath ? (
            <CloudCheck size={16} weight="fill" />
          ) : (
            <FolderSimple size={16} />
          )}
          <span className="hidden 2xl:inline">
            {syncDirHandle || syncDirPath ? t('topbar.synced') : t('topbar.folder')}
          </span>
        </button>

        <button
          type="button"
          data-testid="topbar-collab-btn"
          onClick={() => setCollabModalOpen(true)}
          title={t('collab.buttonTitle')}
          className={`hidden lg:flex h-8 items-center gap-1.5 rounded-lg px-1.5 2xl:px-2.5 text-xs font-medium transition-colors ${
            collabInfo
              ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300'
              : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800'
          }`}
        >
          <UsersThree size={16} weight={collabInfo ? 'fill' : 'regular'} />
          <span className="hidden 2xl:inline">{t('collab.button')}</span>
          {collabInfo && (
            <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-600 px-1 text-[10px] font-bold text-white">
              {collabInfo.peerCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setWebdavModalOpen(true)}
          title={t('webdav.buttonTitle')}
          className="hidden lg:flex h-8 items-center gap-1.5 rounded-lg px-1.5 2xl:px-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800 transition-colors"
        >
          <CloudArrowUp size={16} />
          <span className="hidden 2xl:inline">{t('webdav.button')}</span>
        </button>

        <button
          type="button"
          data-tour="help"
          onClick={() => setHelpModalOpen(true)}
          title={t('help.buttonTitle')}
          aria-label={t('help.button')}
          className="hidden lg:flex h-8 w-7 2xl:w-8 items-center justify-center rounded-lg text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800 transition-colors"
        >
          <Question size={17} />
        </button>

        {/* Overflow menu for narrow / tablet split-screen widths (< lg) */}
        <div ref={moreMenuRef} className="relative lg:hidden">
          <button
            type="button"
            onClick={() => {
              const next = !moreMenuOpen;
              closeAllMenus();
              setMoreMenuOpen(next);
            }}
            title={t('topbar.more')}
            aria-label={t('topbar.more')}
            aria-expanded={moreMenuOpen}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <DotsThree size={20} weight="bold" />
          </button>

          {moreMenuOpen && (
            <div className="absolute right-0 top-10 z-50 w-56 rounded-xl border border-zinc-200 bg-white/95 p-1.5 shadow-xl backdrop-blur-md dark:border-zinc-700 dark:bg-zinc-900/95 space-y-0.5">
              <button
                type="button"
                disabled={!activeNbId}
                onClick={() => {
                  setMoreMenuOpen(false);
                  setOcrModalOpen(true);
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-zinc-700 hover:bg-zinc-100 disabled:opacity-40 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <MagicWand size={15} />
                <span>{t('ocr.button')}</span>
              </button>

              <button
                type="button"
                disabled={!activePageId}
                onClick={() => {
                  setMoreMenuOpen(false);
                  if (isRecording) {
                    stopRecording();
                  } else {
                    void startRecording();
                  }
                }}
                className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors disabled:opacity-40 ${
                  isRecording
                    ? 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                    : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800'
                }`}
              >
                {isRecording ? <StopCircle size={15} weight="fill" /> : <Microphone size={15} />}
                <span>{isRecording ? t('topbar.stopRecording') : t('topbar.startRecording')}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMoreMenuOpen(false);
                  void toggleAlwaysOnTop();
                }}
                className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors ${
                  alwaysOnTop
                    ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                    : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800'
                }`}
              >
                <PushPin size={15} weight={alwaysOnTop ? 'fill' : 'regular'} />
                <span>{alwaysOnTop ? t('topbar.unpinWindow') : t('topbar.pinWindow')}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMoreMenuOpen(false);
                  toggleZenMode();
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <Feather size={15} />
                <span>{t('topbar.zenMode')}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMoreMenuOpen(false);
                  onToggleFocusMode();
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <CornersOut size={15} />
                <span>{t('topbar.focusMode')}</span>
              </button>

              <div className="my-1 h-px bg-zinc-200 dark:bg-zinc-700/80" />

              <button
                type="button"
                onClick={() => {
                  setMoreMenuOpen(false);
                  void connectLocalSyncFolder();
                }}
                className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors ${
                  syncDirHandle || syncDirPath
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                    : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800'
                }`}
              >
                {syncDirHandle || syncDirPath ? (
                  <CloudCheck size={15} weight="fill" />
                ) : (
                  <FolderSimple size={15} />
                )}
                <span>{syncDirHandle || syncDirPath ? t('topbar.synced') : t('topbar.folder')}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMoreMenuOpen(false);
                  setCollabModalOpen(true);
                }}
                className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors ${
                  collabInfo
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                    : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800'
                }`}
              >
                <UsersThree size={15} weight={collabInfo ? 'fill' : 'regular'} />
                <span>{t('collab.button')}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMoreMenuOpen(false);
                  setWebdavModalOpen(true);
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <CloudArrowUp size={15} />
                <span>{t('webdav.button')}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMoreMenuOpen(false);
                  setHelpModalOpen(true);
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <Question size={15} />
                <span>{t('help.button')}</span>
              </button>
            </div>
          )}
        </div>

        <PomodoroTimer />

        <button
          type="button"
          disabled={!activeNbId}
          onClick={() => setActiveRecallOpen(true)}
          title={
            lang === 'vi'
              ? `Ôn tập chủ động từ Tape (${activeNbTapeCount} thẻ)`
              : `Active Recall from Tape (${activeNbTapeCount} cards)`
          }
          className="relative flex h-8 items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-1.5 2xl:px-2.5 text-xs font-medium text-zinc-700 hover:border-amber-400 hover:bg-amber-50/70 hover:text-amber-800 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-amber-950/40 dark:hover:text-amber-300 transition-all"
        >
          <Cards size={15} />
          <span className="hidden 2xl:inline">{lang === 'vi' ? 'Ôn tập' : 'Recall'}</span>
          {activeNbTapeCount > 0 && (
            <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-amber-800 dark:bg-amber-900/50 dark:text-amber-200">
              {activeNbTapeCount}
            </span>
          )}
        </button>

        <button
          type="button"
          disabled={!activeNbId}
          onClick={() => setExportOpen(true)}
          title={t('topbar.exportTitle')}
          className="flex h-8 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-medium text-white hover:bg-blue-700 active:scale-[0.98] disabled:opacity-40 transition-all"
        >
          <Export size={15} />
          <span className="hidden sm:inline">{t('topbar.export')}</span>
        </button>
      </div>
    </header>
  );
}
