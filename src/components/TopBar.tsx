import { useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  ArrowClockwise,
  ArrowCounterClockwise,
  ArrowsOutLineHorizontal,
  Check,
  CloudCheck,
  CornersOut,
  Export,
  FolderSimple,
  MagnifyingGlass,
  Microphone,
  Minus,
  Palette,
  Pause,
  PenNib,
  Play,
  Plus,
  PushPin,
  SidebarSimple,
  SquaresFour,
  StopCircle,
  Tag,
  Trash,
  X,
} from '@phosphor-icons/react';
import { APP_THEMES, getTheme } from '../engine/themes';
import { getAsset, saveAsset } from '../storage/db';
import { useAppStore } from '../store/useAppStore';
import type { AudioRecording } from '../types/note';

const EMPTY_AUDIO_RECORDINGS: AudioRecording[] = [];

export function TopBar({
  onFitWidth,
  onToggleFocusMode,
}: {
  onFitWidth: () => void;
  onToggleFocusMode: () => void;
}) {
  const {
    activeNbId,
    activeNbTitle,
    activeNbCoverColor,
    activeNbTags,
    activePageId,
    activePageAudio,
    canUndo,
    canRedo,
    sidebarOpen,
    setSidebarOpen,
    setSearchOpen,
    setExportOpen,
    setPageOverviewOpen,
    zoom,
    setZoom,
    themeId,
    setTheme,
    alwaysOnTop,
    toggleAlwaysOnTop,
    addAudioRecording,
    deleteAudioRecording,
    setAudioPlaybackTime,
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
      const page = nb?.pages.find((p) => p.id === s.activePageId) ?? nb?.pages[0] ?? null;
      const stack = nb ? s.historyByNotebook[nb.id] : undefined;
      return {
        activeNbId: nb?.id ?? null,
        activeNbTitle: nb?.title ?? null,
        activeNbCoverColor: nb?.coverColor ?? null,
        activeNbTags: nb?.tags ?? null,
        activePageId: page?.id ?? null,
        activePageAudio: page?.audioRecordings ?? EMPTY_AUDIO_RECORDINGS,
        canUndo: Boolean(stack && stack.past.length > 0),
        canRedo: Boolean(stack && stack.future.length > 0),
        sidebarOpen: s.sidebarOpen,
        setSidebarOpen: s.setSidebarOpen,
        setSearchOpen: s.setSearchOpen,
        setExportOpen: s.setExportOpen,
        setPageOverviewOpen: s.setPageOverviewOpen,
        zoom: s.zoom,
        setZoom: s.setZoom,
        themeId: s.themeId,
        setTheme: s.setTheme,
        alwaysOnTop: s.alwaysOnTop,
        toggleAlwaysOnTop: s.toggleAlwaysOnTop,
        addAudioRecording: s.addAudioRecording,
        deleteAudioRecording: s.deleteAudioRecording,
        setAudioPlaybackTime: s.setAudioPlaybackTime,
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
  const [audioMenuOpen, setAudioMenuOpen] = useState(false);
  const audioMenuRef = useRef<HTMLDivElement>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [playingRecId, setPlayingRecId] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordStartedAtRef = useRef<number>(0);
  const recordTimerRef = useRef<number | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);

  useEffect(() => {
    if (!audioMenuOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (audioMenuRef.current && !audioMenuRef.current.contains(e.target as Node)) {
        setAudioMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [audioMenuOpen]);

  useEffect(() => {
    return () => {
      if (recordTimerRef.current !== null) window.clearInterval(recordTimerRef.current);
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
    if (!activePageId) return;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      showToast('Trình duyệt / thiết bị không hỗ trợ ghi âm');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      recordChunksRef.current = [];
      recordStartedAtRef.current = Date.now();
      const targetPageId = activePageId;
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const durationMs = Math.max(500, Date.now() - recordStartedAtRef.current);
        const blob = new Blob(recordChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        const assetId = `audio-${crypto.randomUUID()}`;
        const label = `Ghi âm ${new Date(recordStartedAtRef.current).toLocaleTimeString('vi-VN', {
          hour: '2-digit',
          minute: '2-digit',
        })}`;
        void saveAsset({
          id: assetId,
          mimeType: blob.type || 'audio/webm',
          name: label,
          blob,
          createdAt: recordStartedAtRef.current,
        }).then(() => {
          addAudioRecording(targetPageId, {
            id: `rec-${crypto.randomUUID()}`,
            assetId,
            name: label,
            startedAt: recordStartedAtRef.current,
            durationMs,
          });
        });
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
      setRecordingSeconds(0);
      recordTimerRef.current = window.setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);
      showToast('Đang ghi âm bài giảng (đồng bộ mốc nét viết)...');
    } catch {
      showToast('Không thể truy cập micro để ghi âm');
    }
  };

  const stopRecording = () => {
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
      audioElRef.current.pause();
      setPlayingRecId(null);
      setAudioPlaybackTime(null);
      return;
    }
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    const asset = await getAsset(assetId);
    if (!asset) {
      showToast('Không tìm thấy tệp âm thanh');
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
    void audio.play();
  };

  useEffect(() => {
    if (!themeMenuOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (themeMenuRef.current && !themeMenuRef.current.contains(e.target as Node)) {
        setThemeMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [themeMenuOpen]);

  const currentTheme = getTheme(themeId);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [addingTag, setAddingTag] = useState(false);
  const [tagDraft, setTagDraft] = useState('');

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
      style={{ paddingTop: 'env(safe-area-inset-top)' }}
      className="relative z-30 min-h-12 shrink-0 flex items-center justify-between gap-2 border-b border-zinc-200 bg-white/85 px-3 py-1 backdrop-blur-md dark:border-zinc-800 dark:bg-zinc-900/85"
    >
      {/* Left: Sidebar toggle, title & tags */}
      <div className="flex items-center gap-2 min-w-0 flex-1">
        <button
          type="button"
          onClick={() => setSidebarOpen(!sidebarOpen)}
          title="Ẩn/Hiện danh sách sổ tay (Ctrl+\)"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-white transition-colors"
        >
          <SidebarSimple size={18} weight={sidebarOpen ? 'fill' : 'regular'} />
        </button>

        {activeNbId && activeNbTitle !== null ? (
          <div className="flex items-center gap-2 min-w-0">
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
                title="Nhấp để đổi tên sổ tay"
                className="truncate max-w-[220px] sm:max-w-[300px] text-left text-sm font-semibold text-zinc-900 hover:text-blue-600 dark:text-zinc-100 dark:hover:text-blue-400 transition-colors"
              >
                {activeNbTitle}
              </button>
            )}

            <div className="hidden md:flex items-center gap-1 overflow-x-auto">
              {(activeNbTags ?? []).map((t) => (
                <span
                  key={t}
                  className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
                >
                  #{t}
                  <button
                    type="button"
                    onClick={() => removeTagFromNotebook(activeNbId, t)}
                    className="hover:text-red-500"
                    title="Xóa thẻ"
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
                  placeholder="tên-thẻ"
                  className="h-5 w-20 rounded-full border border-blue-500 bg-white px-2 text-[11px] outline-none dark:bg-zinc-800"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setAddingTag(true)}
                  title="Thêm thẻ (tag)"
                  className="inline-flex items-center gap-1 rounded-full border border-dashed border-zinc-300 px-2 py-0.5 text-[11px] text-zinc-500 hover:border-blue-500 hover:text-blue-600 dark:border-zinc-700 dark:text-zinc-400"
                >
                  <Tag size={11} />
                  <span>Thẻ</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <span className="text-sm font-semibold text-zinc-500">InkFolio</span>
        )}
      </div>

      {/* Right: Search, Overview, Undo/Redo, Zoom, Dark Mode, Sync, Export */}
      <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => setPageOverviewOpen(true)}
          disabled={!activeNbId}
          title="Tổng quan trang (Ctrl+G)"
          className="flex h-8 items-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-50 px-2 text-xs font-medium text-zinc-600 hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          <SquaresFour size={15} />
          <span className="hidden xl:inline">Trang</span>
        </button>

        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          title="Tìm kiếm (Ctrl+K)"
          className="flex h-8 items-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 text-xs font-medium text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          <MagnifyingGlass size={15} />
          <span className="hidden lg:inline">Tìm kiếm</span>
          <kbd className="hidden xl:inline rounded bg-zinc-200/80 px-1 py-0.5 text-[10px] font-mono text-zinc-600 dark:bg-zinc-700 dark:text-zinc-300">
            Ctrl+K
          </kbd>
        </button>

        <div className="h-5 w-px bg-zinc-200 dark:bg-zinc-800 mx-0.5" />

        <button
          type="button"
          disabled={!canUndo}
          onClick={undo}
          title="Hoàn tác (Ctrl+Z)"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-700 hover:bg-zinc-100 disabled:opacity-35 disabled:pointer-events-none dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          <ArrowCounterClockwise size={17} />
        </button>
        <button
          type="button"
          disabled={!canRedo}
          onClick={redo}
          title="Làm lại (Ctrl+Y)"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-700 hover:bg-zinc-100 disabled:opacity-35 disabled:pointer-events-none dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          <ArrowClockwise size={17} />
        </button>

        <div className="hidden sm:flex items-center rounded-lg border border-zinc-200 bg-zinc-50/70 px-1 dark:border-zinc-800 dark:bg-zinc-800/50">
          <button
            type="button"
            onClick={() => setZoom(zoom - 0.1)}
            title="Thu nhỏ"
            className="flex h-7 w-7 items-center justify-center rounded text-zinc-600 hover:text-zinc-900 dark:text-zinc-300"
          >
            <Minus size={14} />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            title="Đặt lại 100%"
            className="px-1.5 text-xs font-medium tabular-nums text-zinc-700 dark:text-zinc-200"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => setZoom(zoom + 0.1)}
            title="Phóng to"
            className="flex h-7 w-7 items-center justify-center rounded text-zinc-600 hover:text-zinc-900 dark:text-zinc-300"
          >
            <Plus size={14} />
          </button>
          <button
            type="button"
            onClick={onFitWidth}
            title="Vừa chiều ngang"
            className="flex h-7 w-7 items-center justify-center rounded text-zinc-600 hover:text-blue-600 dark:text-zinc-300"
          >
            <ArrowsOutLineHorizontal size={14} />
          </button>
        </div>

        {stylusDetected && (
          <span
            title="Đã phát hiện bút cảm ứng Stylus"
            className="hidden xl:inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700 dark:bg-blue-950/60 dark:text-blue-300"
          >
            <PenNib size={12} weight="fill" />
            <span>Stylus</span>
          </span>
        )}

        {/* Audio Recording & Ink-Synced Playback */}
        <div ref={audioMenuRef} className="relative">
          <button
            type="button"
            disabled={!activePageId}
            onClick={() => {
              if (isRecording) {
                stopRecording();
              } else {
                setAudioMenuOpen((v) => !v);
              }
            }}
            title={
              isRecording
                ? 'Dừng ghi âm bài giảng'
                : `Ghi âm bài giảng đồng bộ nét viết (${activePageAudio.length} bản ghi)`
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
                  Ghi âm trang này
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
                  <span>Bắt đầu ghi</span>
                </button>
              </div>
              {activePageAudio.length === 0 ? (
                <p className="px-1 py-2 text-xs text-zinc-500">
                  Chưa có bản ghi âm. Nét chữ viết trong lúc ghi sẽ phát sáng đồng bộ khi phát lại.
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
                            if (playing && audioElRef.current) {
                              audioElRef.current.pause();
                              setPlayingRecId(null);
                              setAudioPlaybackTime(null);
                            }
                            if (activePageId) deleteAudioRecording(activePageId, rec.id);
                          }}
                          title="Xóa bản ghi âm"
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
          title={alwaysOnTop ? 'Bỏ ghim cửa sổ luôn nổi' : 'Ghim cửa sổ luôn nổi trên cùng (Always on Top)'}
          className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
            alwaysOnTop
              ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
              : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800'
          }`}
        >
          <PushPin size={16} weight={alwaysOnTop ? 'fill' : 'regular'} />
        </button>

        <button
          type="button"
          onClick={onToggleFocusMode}
          title="Phóng to trang giấy toàn màn hình (F11)"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
        >
          <CornersOut size={17} />
        </button>

        {/* Theme Picker */}
        <div ref={themeMenuRef} className="relative">
          <button
            type="button"
            onClick={() => setThemeMenuOpen((v) => !v)}
            title={`Giao diện: ${currentTheme.label}`}
            className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <Palette size={17} />
            <span
              className="h-3 w-3 rounded-full border border-zinc-300 dark:border-zinc-600"
              style={{ backgroundColor: currentTheme.paperBg }}
            />
          </button>

          {themeMenuOpen && (
            <div className="absolute right-0 top-10 z-40 w-52 rounded-xl border border-zinc-200 bg-white/95 p-1.5 shadow-xl backdrop-blur-md dark:border-zinc-700 dark:bg-zinc-900/95">
              <div className="px-2 py-1 text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">
                Giao diện & Giấy
              </div>
              {APP_THEMES.map((t) => {
                const selected = t.id === themeId;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setTheme(t.id);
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
                        {t.swatchPreview.map((col, idx) => (
                          <span
                            key={idx}
                            className="h-3.5 w-3.5 rounded-full border border-black/15"
                            style={{ backgroundColor: col }}
                          />
                        ))}
                      </span>
                      <span>{t.label}</span>
                    </span>
                    {selected && <Check size={14} weight="bold" />}
                  </button>
                );
              })}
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
              ? `Đang đồng bộ: ${syncDirPath} (${syncStatus}) — nhấp để đổi thư mục`
              : syncDirHandle
                ? `Đang đồng bộ thư mục (${syncStatus})`
                : 'Liên kết thư mục local (OneDrive / Obsidian)'
          }
          className={`flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors ${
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
          <span className="hidden lg:inline">
            {syncDirHandle || syncDirPath ? 'Đã đồng bộ' : 'Thư mục'}
          </span>
        </button>

        <button
          type="button"
          disabled={!activeNbId}
          onClick={() => setExportOpen(true)}
          title="Xuất PDF / PNG / SVG / JSON"
          className="flex h-8 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-medium text-white hover:bg-blue-700 active:scale-[0.98] disabled:opacity-40 transition-all"
        >
          <Export size={15} />
          <span className="hidden sm:inline">Xuất</span>
        </button>
      </div>
    </header>
  );
}
