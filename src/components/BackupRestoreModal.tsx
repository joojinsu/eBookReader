import { useRef, useState, type DragEvent } from 'react';
import {
  Archive,
  CheckCircle2,
  Download,
  FolderCheck,
  FolderOpen,
  HardDrive,
  Upload,
  X,
} from 'lucide-react';
import type { BackupSummary } from '../utils/libraryBackup';
import type { LocalFolderStatus } from '../utils/localFolderSync';

export type RestoreMode = 'replace' | 'merge';

export interface ConnectFolderResult {
  folderName: string;
  restoredBooks: number;
  savedBooks: number;
}

interface BackupRestoreModalProps {
  open: boolean;
  onClose: () => void;
  importedBookCount: number;
  pdfCount: number;
  highlightCount: number;
  bookmarkCount: number;
  bookNoteCount: number;
  progressCount: number;
  unsavedBrowserBookCount: number;
  localFolderStatus: LocalFolderStatus;
  onConnectPcFolder: () => Promise<ConnectFolderResult>;
  onSaveAllUnsavedBooksToLocal: () => Promise<{
    savedCount: number;
    mode: 'folder' | 'download';
    filename?: string;
  }>;
  onExportBackup: () => Promise<{ filename: string; sizeBytes: number }>;
  onRestoreBackup: (file: File, mode: RestoreMode) => Promise<BackupSummary>;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function BackupRestoreModal({
  open,
  onClose,
  importedBookCount,
  pdfCount,
  highlightCount,
  bookmarkCount,
  bookNoteCount,
  progressCount,
  unsavedBrowserBookCount,
  localFolderStatus,
  onConnectPcFolder,
  onSaveAllUnsavedBooksToLocal,
  onExportBackup,
  onRestoreBackup,
}: BackupRestoreModalProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [restoreMode, setRestoreMode] = useState<RestoreMode>('replace');
  const [dragging, setDragging] = useState(false);
  const [connectingFolder, setConnectingFolder] = useState(false);
  const [syncingUnsaved, setSyncingUnsaved] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  if (!open) return null;

  const handleConnectFolder = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    setConnectingFolder(true);
    try {
      const result = await onConnectPcFolder();
      if (result.restoredBooks > 0) {
        setStatusMessage(
          `PC 폴더(${result.folderName})를 연결하고 저장된 도서 ${result.restoredBooks}권을 불러왔습니다. 앞으로 모든 변경사항이 자동 저장됩니다.`
        );
      } else {
        setStatusMessage(
          `PC 폴더(${result.folderName})에 자동 저장을 연결했습니다. 현재 도서 ${result.savedBooks}권과 설정이 파일로 저장되었습니다.`
        );
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      setErrorMessage(
        err instanceof Error ? err.message : 'PC 폴더를 연결하는 중 오류가 발생했습니다.'
      );
    } finally {
      setConnectingFolder(false);
    }
  };

  const handleExport = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    setExporting(true);
    try {
      const { filename, sizeBytes } = await onExportBackup();
      setStatusMessage(
        `백업 파일을 저장했습니다: ${filename} (${formatFileSize(sizeBytes)})`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : '백업 파일을 생성하는 중 오류가 발생했습니다.'
      );
    } finally {
      setExporting(false);
    }
  };

  const handleSyncUnsavedBooks = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    setSyncingUnsaved(true);
    try {
      const res = await onSaveAllUnsavedBooksToLocal();
      if (res.mode === 'folder') {
        setStatusMessage(
          `브라우저 저장소에만 있던 도서 ${res.savedCount}권과 메모를 로컬 폴더에 저장했습니다.`
        );
      } else if (res.filename) {
        setStatusMessage(
          `브라우저 저장소 도서 ${res.savedCount}권과 메모를 로컬 파일(${res.filename})로 저장했습니다.`
        );
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : '로컬 저장 중 오류가 발생했습니다.'
      );
    } finally {
      setSyncingUnsaved(false);
    }
  };

  const handleRestoreFile = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setErrorMessage(null);
    setStatusMessage(null);
    setRestoring(true);
    try {
      const summary = await onRestoreBackup(file, restoreMode);
      setStatusMessage(
        `복원 완료 · 불러온 도서 ${summary.importedBookCount}권 (PDF ${summary.pdfCount}권) · 메모 ${summary.bookNoteCount}개 · 하이라이트 ${summary.highlightCount}개 · 북마크 ${summary.bookmarkCount}개 · 보기 설정 적용됨`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : '백업 파일을 복원하는 중 오류가 발생했습니다.'
      );
    } finally {
      setRestoring(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    void handleRestoreFile(e.dataTransfer.files);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="backup-modal-title"
      data-testid="backup-restore-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl border border-[#E6E4DF] bg-[#FBFBF9] p-6 text-[#1A1918] shadow-2xl dark:border-[#2B2F36] dark:bg-[#1B1D21] dark:text-[#E6E4DF]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#E6E4DF] pb-4 dark:border-[#2B2F36]">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#EFECE5] text-[#1E4D3B] dark:bg-[#25282E] dark:text-[#6BBF9B]">
              <Archive className="h-4.5 w-4.5" aria-hidden="true" />
            </div>
            <div>
              <h2 id="backup-modal-title" className="font-editorial-serif text-xl font-semibold">
                서재 저장소 · 백업 · 복원
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-[#6E6A65] dark:text-[#9A9EA8]">
                추가한 PDF·EPUB·TXT·MD 도서와 읽기 진행률, 하이라이트·밑줄·설명, 북마크, 보기 설정의 저장 위치를 확인하고 파일로 백업·복원할 수 있습니다.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="백업 창 닫기"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#6E6A65] transition-colors hover:bg-[#EFECE6] hover:text-[#1A1918] dark:text-[#9A9EA8] dark:hover:bg-[#25282E] dark:hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Section 0: Automatic Disk / PC Folder Persistence */}
        <section
          data-testid="local-storage-status-card"
          className={`mt-5 rounded-xl border p-4 ${
            localFolderStatus.mode === 'browser-only'
              ? 'border-[#E6E4DF] bg-[#F7F5F0] dark:border-[#2B2F36] dark:bg-[#141517]'
              : 'border-[#BBD6C8] bg-[#EDF5F0] dark:border-[#2C5544] dark:bg-[#172821]'
          }`}
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                {localFolderStatus.mode === 'browser-only' ? (
                  <HardDrive
                    className="h-4 w-4 shrink-0 text-[#6E6A65] dark:text-[#9A9EA8]"
                    aria-hidden="true"
                  />
                ) : (
                  <FolderCheck
                    className="h-4 w-4 shrink-0 text-[#1E4D3B] dark:text-[#6BBF9B]"
                    aria-hidden="true"
                  />
                )}
                <h3 className="text-sm font-semibold">
                  {localFolderStatus.mode === 'local-server'
                    ? '자동 파일 저장 중 (로컬 폴더)'
                    : localFolderStatus.mode === 'fs-access'
                      ? `PC 폴더 자동 저장 연결됨 · ${localFolderStatus.locationLabel}`
                      : localFolderStatus.isFileProtocol
                        ? '단독 HTML 실행 중 (자동 폴더 저장 미연결)'
                        : '브라우저 내부 저장 사용 중'}
                </h3>
              </div>

              {localFolderStatus.mode === 'local-server' && (
                <>
                  <p
                    data-testid="local-storage-path"
                    className="font-mono-tabular mt-1.5 break-all rounded-md bg-white/80 px-2.5 py-1.5 text-[11px] text-[#1B4936] dark:bg-[#101D17] dark:text-[#8CD4B4]"
                  >
                    {localFolderStatus.locationLabel}
                  </p>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#2C5444] dark:text-[#9BCAB5]">
                    PDF 원본(pdfs/), 도서 데이터(books/), 독서 메모(notes/), 하이라이트·진행률·설정(state.json)이 위 폴더에 파일로 자동 저장됩니다. 프로그램 폴더를 통째로 복사하면 메모와 함께 다른 PC에서도 그대로 열립니다.
                  </p>
                </>
              )}

              {localFolderStatus.mode === 'fs-access' && (
                <p className="mt-1.5 text-xs leading-relaxed text-[#2C5444] dark:text-[#9BCAB5]">
                  추가한 PDF와 도서(books/), 독서 메모(notes/), 하이라이트·설정이 선택한 PC 폴더에 실시간으로 파일 저장됩니다.
                </p>
              )}

              {localFolderStatus.mode === 'browser-only' && (
                <p className="mt-1.5 text-xs leading-relaxed text-[#5C5852] dark:text-[#9A9EA8]">
                  {localFolderStatus.isFileProtocol
                    ? 'HTML 파일을 직접 열면 브라우저 보안 정책으로 PDF 원본이 저장되지 않을 수 있습니다. start-windows.bat으로 실행하면 library-data 폴더에 자동 저장되며, 아래 버튼으로 PC 폴더를 직접 연결할 수도 있습니다.'
                    : '다운로드한 폴더에서 start-windows.bat(또는 start-mac-linux.command)으로 실행하면 library-data 폴더에 PDF·도서·메모가 자동 저장됩니다.'}
                </p>
              )}

              {unsavedBrowserBookCount > 0 && (
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-black/10 pt-2.5 dark:border-white/10">
                  <span className="text-xs font-medium text-[#1B4936] dark:text-[#8CD4B4]">
                    {localFolderStatus.mode === 'browser-only'
                      ? `브라우저 저장소에만 있는 도서 ${unsavedBrowserBookCount}권`
                      : `로컬 폴더에 아직 저장되지 않은 도서 ${unsavedBrowserBookCount}권`}
                  </span>
                  <button
                    type="button"
                    data-testid="modal-save-unsaved-books-btn"
                    disabled={syncingUnsaved || exporting || restoring || connectingFolder}
                    onClick={() => void handleSyncUnsavedBooks()}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#1E4D3B] px-3 text-xs font-medium text-white transition-colors hover:bg-[#163A2C] disabled:opacity-60 whitespace-nowrap dark:bg-[#2B6B52] dark:hover:bg-[#358063]"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {syncingUnsaved
                        ? '저장 중…'
                        : localFolderStatus.mode === 'browser-only'
                          ? '로컬 파일로 보관'
                          : '로컬 폴더에 모두 저장'}
                    </span>
                  </button>
                </div>
              )}
            </div>

            {localFolderStatus.mode !== 'local-server' && localFolderStatus.canPickDirectory && (
              <button
                type="button"
                data-testid="connect-pc-folder-btn"
                disabled={connectingFolder || exporting || restoring || syncingUnsaved}
                onClick={() => void handleConnectFolder()}
                className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[#1E4D3B] bg-white px-3 text-xs font-medium text-[#1E4D3B] transition-colors hover:bg-[#EDF5F0] disabled:opacity-60 whitespace-nowrap dark:border-[#6BBF9B] dark:bg-[#1C1E22] dark:text-[#6BBF9B] dark:hover:bg-[#23332C]"
              >
                <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {connectingFolder
                    ? '연결 중…'
                    : localFolderStatus.mode === 'fs-access'
                      ? '폴더 변경'
                      : '내 PC 폴더 연결'}
                </span>
              </button>
            )}
          </div>
        </section>

        {/* Section 1: Export Backup */}
        <section className="mt-4 rounded-xl border border-[#E6E4DF] bg-white p-4 dark:border-[#2B2F36] dark:bg-[#141517]">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold">1. 현재 서재 파일로 보관 (백업)</h3>
              <p
                data-testid="backup-stats-summary"
                className="font-mono-tabular mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-[#6E6A65] dark:text-[#9A9EA8]"
              >
                <span className="whitespace-nowrap">
                  가져온 도서 {importedBookCount}권 (PDF {pdfCount}권)
                </span>
                <span aria-hidden="true">·</span>
                <span className="whitespace-nowrap">메모 {bookNoteCount}개</span>
                <span aria-hidden="true">·</span>
                <span className="whitespace-nowrap">진행률 {progressCount}권</span>
                <span aria-hidden="true">·</span>
                <span className="whitespace-nowrap">하이라이트 {highlightCount}개</span>
                <span aria-hidden="true">·</span>
                <span className="whitespace-nowrap">북마크 {bookmarkCount}개</span>
              </p>
            </div>
            <button
              type="button"
              data-testid="export-backup-btn"
              disabled={exporting || restoring || connectingFolder || syncingUnsaved}
              onClick={() => void handleExport()}
              className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg bg-[#1E4D3B] px-4 text-xs font-medium text-white transition-colors hover:bg-[#163A2C] disabled:opacity-60 whitespace-nowrap dark:bg-[#2B6B52] dark:hover:bg-[#358063]"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{exporting ? '백업 생성 중…' : '백업 파일 저장'}</span>
            </button>
          </div>
        </section>

        {/* Section 2: Restore Backup */}
        <section className="mt-4 rounded-xl border border-[#E6E4DF] bg-white p-4 dark:border-[#2B2F36] dark:bg-[#141517]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">2. 백업 파일 불러오기 (복원)</h3>

            <div
              role="radiogroup"
              aria-label="복원 방식 선택"
              className="inline-flex rounded-lg border border-[#E6E4DF] bg-[#F7F5F0] p-0.5 text-xs dark:border-[#2B2F36] dark:bg-[#1B1D21]"
            >
              <button
                type="button"
                role="radio"
                aria-checked={restoreMode === 'replace'}
                onClick={() => setRestoreMode('replace')}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                  restoreMode === 'replace'
                    ? 'bg-white text-[#1E4D3B] shadow-xs dark:bg-[#25282E] dark:text-[#6BBF9B]'
                    : 'text-[#6E6A65] dark:text-[#9A9EA8]'
                }`}
              >
                그대로 덮어쓰기
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={restoreMode === 'merge'}
                onClick={() => setRestoreMode('merge')}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                  restoreMode === 'merge'
                    ? 'bg-white text-[#1E4D3B] shadow-xs dark:bg-[#25282E] dark:text-[#6BBF9B]'
                    : 'text-[#6E6A65] dark:text-[#9A9EA8]'
                }`}
              >
                기존 서재에 합치기
              </button>
            </div>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            className={`mt-3 flex flex-col items-center justify-center rounded-lg border border-dashed px-4 py-6 text-center transition-colors ${
              dragging
                ? 'border-[#1E4D3B] bg-[#EDF4F0] dark:border-[#6BBF9B] dark:bg-[#1B2B24]'
                : 'border-[#CFCBC2] bg-[#F7F5F0] dark:border-[#343842] dark:bg-[#1B1D21]'
            }`}
          >
            <p className="text-xs font-medium">
              {restoring
                ? '백업 데이터를 복원하고 있습니다…'
                : '보관해 둔 .seojae.zip 파일을 끌어다 놓거나 선택하세요'}
            </p>
            <p className="mt-1 text-[11px] text-[#6E6A65] dark:text-[#9A9EA8]">
              {restoreMode === 'replace'
                ? '현재 브라우저의 서재 데이터를 백업 파일 시점과 동일하게 복원합니다.'
                : '현재 저장된 도서와 메모를 유지하면서 백업 파일의 내용을 추가합니다.'}
            </p>

            <input
              ref={inputRef}
              id="backup-file-input"
              type="file"
              accept=".zip,.seojae,.json,application/zip"
              aria-label="백업 파일 선택"
              onChange={(e) => void handleRestoreFile(e.target.files)}
              className="sr-only"
            />

            <button
              type="button"
              disabled={restoring || exporting}
              onClick={() => inputRef.current?.click()}
              className="mt-3.5 inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#CFCBC2] bg-white px-4 text-xs font-medium text-[#1A1918] transition-colors hover:bg-[#F3F2EE] disabled:opacity-60 whitespace-nowrap dark:border-[#343842] dark:bg-[#25282E] dark:text-[#E6E4DF] dark:hover:bg-[#2E323A]"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>백업 파일 선택하기</span>
            </button>
          </div>
        </section>

        {/* Feedback banners */}
        {statusMessage && (
          <div
            role="status"
            data-testid="backup-status-message"
            className="mt-4 flex items-start gap-2 rounded-lg border border-[#BBD6C8] bg-[#EDF5F0] px-3.5 py-2.5 text-xs text-[#1B4936] dark:border-[#2C5544] dark:bg-[#172821] dark:text-[#8CD4B4]"
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="leading-relaxed">{statusMessage}</span>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-[#E5B7BC] bg-[#FDF2F3] px-3.5 py-2.5 text-xs text-[#8F2433] dark:border-[#6B2A34] dark:bg-[#2B171A] dark:text-[#F29AA6]"
          >
            오류: {errorMessage}
          </div>
        )}
      </div>
    </div>
  );
}
