import { useEffect, useRef, useState, type DragEvent } from 'react';
import { Check, FileText, Folder, FolderOpen, Trash2, Upload, X } from 'lucide-react';
import type { Book, BookFolder } from '../types/ebook';
import { importEbookFile } from '../utils/ebookParser';
import {
  filterSupportedEbookFiles,
  getFileExtension,
  normalizeFolderName,
} from '../utils/libraryOrganization';

export interface ImportedBookItem {
  book: Book;
  pdfBuffer?: ArrayBuffer;
}

interface ImportBookModalProps {
  open: boolean;
  folders: BookFolder[];
  onClose: () => void;
  onImportedBatch: (
    items: ImportedBookItem[],
    options?: {
      targetFolderId?: string | null;
      autoCreateFolderName?: string | null;
      openFirstBook?: boolean;
    }
  ) => void;
}

interface QueuedImportFile {
  id: string;
  file: File;
  relativePath: string;
  ext: string;
}

interface WebkitFileEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath?: string;
  file?: (success: (file: File) => void, error?: (err: unknown) => void) => void;
  createReader?: () => {
    readEntries: (
      success: (entries: WebkitFileEntry[]) => void,
      error?: (err: unknown) => void
    ) => void;
  };
}

async function readDroppedEntryFiles(
  entry: WebkitFileEntry,
  prefix = ''
): Promise<{ file: File; relativePath: string }[]> {
  if (entry.isFile && entry.file) {
    return new Promise((resolve) => {
      entry.file!(
        (file) => {
          const rel = prefix ? `${prefix}/${file.name}` : file.name;
          resolve([{ file, relativePath: rel }]);
        },
        () => resolve([])
      );
    });
  }

  if (entry.isDirectory && entry.createReader) {
    const dirReader = entry.createReader();
    const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
    const allEntries: WebkitFileEntry[] = [];

    const readBatch = (): Promise<WebkitFileEntry[]> =>
      new Promise((resolve) => {
        dirReader.readEntries(
          (entries) => resolve(entries),
          () => resolve([])
        );
      });

    // DirectoryReader may return entries in chunks until empty array
    while (true) {
      const batch = await readBatch();
      if (batch.length === 0) break;
      allEntries.push(...batch);
    }

    const nested = await Promise.all(
      allEntries.map((child) => readDroppedEntryFiles(child, nextPrefix))
    );
    return nested.flat();
  }

  return [];
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ImportBookModal({
  open,
  folders,
  onClose,
  onImportedBatch,
}: ImportBookModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; currentName: string } | null>(
    null
  );
  const [queuedFiles, setQueuedFiles] = useState<QueuedImportFile[]>([]);
  const [skippedCount, setSkippedCount] = useState(0);
  const [detectedFolderName, setDetectedFolderName] = useState<string | null>(null);
  const [autoCreateFolder, setAutoCreateFolder] = useState(true);
  const [customFolderName, setCustomFolderName] = useState('');
  const [selectedFolderId, setSelectedFolderId] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [failedFiles, setFailedFiles] = useState<{ name: string; reason: string }[]>([]);

  // Apply non-standard webkitdirectory / directory attributes imperatively so all browsers & TS stay happy
  useEffect(() => {
    const el = folderInputRef.current;
    if (!el) return;
    el.setAttribute('webkitdirectory', '');
    el.setAttribute('directory', '');
  }, [open]);

  if (!open) return null;

  const resetModalState = () => {
    setQueuedFiles([]);
    setSkippedCount(0);
    setDetectedFolderName(null);
    setAutoCreateFolder(true);
    setCustomFolderName('');
    setSelectedFolderId('');
    setError(null);
    setFailedFiles([]);
    setProgress(null);
    setLoading(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (folderInputRef.current) folderInputRef.current.value = '';
  };

  const handleClose = () => {
    if (loading) return;
    resetModalState();
    onClose();
  };

  const runBatchImport = async (
    itemsToImport: QueuedImportFile[],
    options: {
      targetFolderId: string | null;
      autoCreateFolderName: string | null;
      openFirstBook: boolean;
    }
  ) => {
    if (itemsToImport.length === 0) return;
    setError(null);
    setFailedFiles([]);
    setLoading(true);
    setProgress({ done: 0, total: itemsToImport.length, currentName: itemsToImport[0].file.name });

    const imported: ImportedBookItem[] = [];
    const failures: { name: string; reason: string }[] = [];

    for (let i = 0; i < itemsToImport.length; i++) {
      const entry = itemsToImport[i];
      setProgress({ done: i, total: itemsToImport.length, currentName: entry.file.name });
      try {
        const res = await importEbookFile(entry.file);
        imported.push(res);
      } catch (err) {
        failures.push({
          name: entry.file.name,
          reason: err instanceof Error ? err.message : '파일을 불러올 수 없습니다.',
        });
      }
      setProgress({ done: i + 1, total: itemsToImport.length, currentName: entry.file.name });
    }

    setLoading(false);

    if (imported.length > 0) {
      onImportedBatch(imported, options);
    }

    if (failures.length > 0) {
      setFailedFiles(failures);
      if (imported.length === 0) {
        setError(failures[0].reason);
      } else {
        setError(
          `${imported.length}권은 서재에 추가되었으나, ${failures.length}개 파일은 불러오지 못했습니다.`
        );
      }
      setQueuedFiles([]);
      return;
    }

    resetModalState();
    onClose();
  };

  const ingestCandidateFiles = async (
    rawItems: { file: File; relativePath: string }[],
    source: 'files' | 'folder' | 'drop'
  ) => {
    setError(null);
    setFailedFiles([]);

    const { supported, skippedCount: skipped, detectedFolderName: detected } =
      filterSupportedEbookFiles(
        rawItems.map((item) => ({
          name: item.file.name,
          webkitRelativePath: item.relativePath || item.file.webkitRelativePath || '',
          file: item.file,
        }))
      );

    if (supported.length === 0) {
      setSkippedCount(skipped);
      setQueuedFiles([]);
      setError(
        skipped > 0
          ? '선택한 항목에 지원하는 전자책(PDF, EPUB, TXT, MD) 파일이 없습니다.'
          : '선택된 파일이 없습니다.'
      );
      return;
    }

    const mapped: QueuedImportFile[] = supported.map((item, idx) => ({
      id: `${Date.now()}-${idx}-${item.name}`,
      file: item.file,
      relativePath: item.webkitRelativePath || item.name,
      ext: getFileExtension(item.name).toUpperCase() || 'FILE',
    }));

    // Fast path: picking a single plain file (not a folder) imports immediately just like before
    if (source === 'files' && mapped.length === 1 && !detected) {
      await runBatchImport(mapped, {
        targetFolderId: selectedFolderId || null,
        autoCreateFolderName: null,
        openFirstBook: true,
      });
      return;
    }

    setQueuedFiles(mapped);
    setSkippedCount(skipped);
    setDetectedFolderName(detected);
    if (detected) {
      setAutoCreateFolder(true);
      setCustomFolderName(detected);
    } else {
      setAutoCreateFolder(false);
      setCustomFolderName('');
    }
  };

  const handleFileInputChange = (files: FileList | null, source: 'files' | 'folder') => {
    if (!files || files.length === 0) return;
    const list = Array.from(files).map((file) => ({
      file,
      relativePath:
        (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
    }));
    void ingestCandidateFiles(list, source).finally(() => {
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (folderInputRef.current) folderInputRef.current.value = '';
    });
  };

  const handleDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    if (loading) return;

    const dtItems = e.dataTransfer.items;
    if (dtItems && dtItems.length > 0) {
      const entries: WebkitFileEntry[] = [];
      for (const item of Array.from(dtItems)) {
        const entry = (
          item as DataTransferItem & { webkitGetAsEntry?: () => WebkitFileEntry | null }
        ).webkitGetAsEntry?.();
        if (entry) entries.push(entry);
      }

      if (entries.length > 0) {
        const collected = (await Promise.all(entries.map((entry) => readDroppedEntryFiles(entry)))).flat();
        if (collected.length > 0) {
          const hasDir = entries.some((entry) => entry.isDirectory);
          await ingestCandidateFiles(collected, hasDir ? 'folder' : 'drop');
          return;
        }
      }
    }

    const fallbackList = Array.from(e.dataTransfer.files || []).map((file) => ({
      file,
      relativePath:
        (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
    }));
    if (fallbackList.length > 0) {
      await ingestCandidateFiles(fallbackList, fallbackList.length > 1 ? 'drop' : 'files');
    }
  };

  const handleRemoveQueuedFile = (id: string) => {
    setQueuedFiles((prev) => prev.filter((item) => item.id !== id));
  };

  const handleConfirmBatchImport = () => {
    if (queuedFiles.length === 0 || loading) return;
    const normalizedAutoName =
      autoCreateFolder && detectedFolderName
        ? normalizeFolderName(customFolderName || detectedFolderName)
        : null;

    void runBatchImport(queuedFiles, {
      targetFolderId: normalizedAutoName ? null : selectedFolderId || null,
      autoCreateFolderName: normalizedAutoName || null,
      openFirstBook: false,
    });
  };

  const progressPercent =
    progress && progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-modal-title"
      data-testid="import-book-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={handleClose}
    >
      <div
        className="w-full max-w-xl rounded-xl border border-[#E6E4DF] bg-[#FBFBF9] p-6 text-[#1A1918] shadow-2xl dark:border-[#2E323A] dark:bg-[#1A1C20] dark:text-[#E6E4DF]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[#E6E4DF] pb-4 dark:border-[#2B2F36]">
          <div>
            <h2
              id="import-modal-title"
              className="font-editorial-serif text-xl font-semibold text-[#1A1918] dark:text-[#F3F2EE]"
            >
              전자책 불러오기
            </h2>
            <p className="mt-1 text-sm text-[#6E6A65] dark:text-[#9A9EA8]">
              파일 한 권부터 여러 권, 또는 폴더 전체의 PDF·EPUB·TXT·MD를 한 번에 추가합니다.
            </p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={handleClose}
            aria-label="창 닫기"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#6E6A65] transition-colors hover:bg-[#EFECE6] hover:text-[#1A1918] disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-[#1E4D3B] dark:text-[#9A9EA8] dark:hover:bg-[#25282E] dark:hover:text-[#E6E4DF]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Hidden file & directory pickers */}
        <input
          ref={fileInputRef}
          id="ebook-file-input"
          data-testid="ebook-file-input"
          type="file"
          multiple
          accept=".pdf,.epub,.txt,.md,.markdown,application/pdf"
          aria-label="전자책 파일 선택 (복수 선택 가능)"
          onChange={(e) => handleFileInputChange(e.target.files, 'files')}
          className="sr-only"
        />
        <input
          ref={folderInputRef}
          id="ebook-folder-input"
          data-testid="ebook-folder-input"
          type="file"
          multiple
          aria-label="전자책 폴더 선택 (일괄 불러오기)"
          onChange={(e) => handleFileInputChange(e.target.files, 'folder')}
          className="sr-only"
        />

        {/* Dropzone & Picker Actions (shown when queue is empty and not importing) */}
        {queuedFiles.length === 0 && !loading && (
          <>
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => void handleDrop(e)}
              className={`mt-5 flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-9 text-center transition-colors ${
                dragging
                  ? 'border-[#1E4D3B] bg-[#EDF4F0] dark:border-[#6BBF9B] dark:bg-[#1B2B24]'
                  : 'border-[#CFCBC2] bg-[#F4F2ED] dark:border-[#343842] dark:bg-[#14161A]'
              }`}
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-white text-[#1E4D3B] shadow-sm dark:bg-[#23262C] dark:text-[#6BBF9B]">
                <Upload className="h-5 w-5" />
              </div>
              <p className="mt-4 text-sm font-medium text-[#1A1918] dark:text-[#F0EFEA]">
                파일이나 폴더를 이곳으로 끌어다 놓거나 아래에서 선택하세요
              </p>
              <p className="mt-1.5 text-xs text-[#6E6A65] dark:text-[#9A9EA8]">
                지원 형식 · PDF (.pdf) · EPUB (.epub) · 텍스트 (.txt) · 마크다운 (.md)
              </p>

              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  data-testid="select-files-btn"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-[#1E4D3B] px-4 text-sm font-medium text-white transition-colors hover:bg-[#163A2C] whitespace-nowrap dark:bg-[#2B6B52] dark:hover:bg-[#358063]"
                >
                  <FileText className="h-4 w-4" aria-hidden="true" />
                  <span>파일 선택 (복수 가능)</span>
                </button>
                <button
                  type="button"
                  data-testid="select-folder-btn"
                  onClick={() => folderInputRef.current?.click()}
                  className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-[#CFCBC2] bg-white px-4 text-sm font-medium text-[#1A1918] transition-colors hover:bg-[#EFECE6] whitespace-nowrap dark:border-[#383C46] dark:bg-[#23262C] dark:text-[#E6E4DF] dark:hover:bg-[#2D3139]"
                >
                  <FolderOpen className="h-4 w-4 text-[#1E4D3B] dark:text-[#6BBF9B]" aria-hidden="true" />
                  <span>폴더 선택 (여러 권 일괄)</span>
                </button>
              </div>
            </div>

            {folders.length > 0 && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E6E4DF] bg-white px-3.5 py-2.5 dark:border-[#2C3038] dark:bg-[#1E2025]">
                <label
                  htmlFor="import-target-folder-initial"
                  className="flex items-center gap-1.5 text-xs font-medium text-[#4A4742] dark:text-[#C4C7D0]"
                >
                  <Folder className="h-3.5 w-3.5 text-[#1E4D3B] dark:text-[#6BBF9B]" aria-hidden="true" />
                  <span>바로 담을 서재 폴더</span>
                </label>
                <select
                  id="import-target-folder-initial"
                  value={selectedFolderId}
                  onChange={(e) => setSelectedFolderId(e.target.value)}
                  className="h-8 rounded-md border border-[#DFDCD5] bg-[#FAF9F6] px-2.5 text-xs text-[#1A1918] focus:border-[#1E4D3B] focus:outline-none dark:border-[#343842] dark:bg-[#141517] dark:text-[#E6E4DF]"
                >
                  <option value="">미분류 (폴더 없음)</option>
                  {folders.map((folder) => (
                    <option key={folder.id} value={folder.id}>
                      {folder.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </>
        )}

        {/* Queued Batch Preview List */}
        {queuedFiles.length > 0 && !loading && (
          <div className="mt-5" data-testid="batch-import-queue">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-[#1A1918] dark:text-[#F0EFEA]">
                  불러올 도서 {queuedFiles.length}권
                </span>
                {skippedCount > 0 && (
                  <span className="text-xs text-[#7D7871] dark:text-[#9A9EA8]">
                    (지원하지 않는 파일 {skippedCount}개 제외)
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setQueuedFiles([]);
                  setSkippedCount(0);
                  setDetectedFolderName(null);
                  setError(null);
                }}
                className="text-xs font-medium text-[#6E6A65] hover:text-[#1A1918] hover:underline dark:text-[#9A9EA8] dark:hover:text-[#E6E4DF]"
              >
                다시 선택
              </button>
            </div>

            <ul className="mt-2.5 max-h-52 divide-y divide-[#EEECE6] overflow-y-auto rounded-xl border border-[#E2DFD8] bg-white dark:divide-[#2A2D34] dark:border-[#2E323A] dark:bg-[#14161A]">
              {queuedFiles.map((item) => (
                <li
                  key={item.id}
                  data-testid="queued-import-item"
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="font-mono-tabular shrink-0 rounded border border-[#DFDCD5] bg-[#F5F3EE] px-1.5 py-0.5 text-[10px] font-semibold text-[#4A4742] dark:border-[#343842] dark:bg-[#23262C] dark:text-[#C4C7D0]">
                      {item.ext}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-[#1A1918] dark:text-[#E6E4DF]">
                        {item.file.name}
                      </p>
                      <p className="font-mono-tabular truncate text-[11px] text-[#7D7871] dark:text-[#8E939E]">
                        {item.relativePath !== item.file.name ? `${item.relativePath} · ` : ''}
                        {formatByteSize(item.file.size)}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemoveQueuedFile(item.id)}
                    aria-label={`${item.file.name} 목록에서 제외`}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#8E8982] transition-colors hover:bg-[#F3F2EE] hover:text-[#9A3442] dark:hover:bg-[#25282E] dark:hover:text-[#E8919E]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>

            {/* Shelf Folder Assignment Options for Batch Import */}
            <div className="mt-3.5 space-y-2.5 rounded-xl border border-[#E2DFD8] bg-[#F5F3EE] p-3.5 dark:border-[#2E323A] dark:bg-[#1E2025]">
              {detectedFolderName && (
                <label className="flex items-start gap-2 text-xs text-[#1A1918] dark:text-[#E6E4DF]">
                  <input
                    type="checkbox"
                    data-testid="auto-folder-checkbox"
                    checked={autoCreateFolder}
                    onChange={(e) => setAutoCreateFolder(e.target.checked)}
                    className="mt-0.5 h-3.5 w-3.5 rounded accent-[#1E4D3B]"
                  />
                  <span className="flex-1">
                    선택한 폴더 이름으로 서재 폴더를 만들어 자동 분류하기
                  </span>
                </label>
              )}

              {detectedFolderName && autoCreateFolder ? (
                <div className="flex items-center gap-2 pl-5">
                  <Folder className="h-3.5 w-3.5 shrink-0 text-[#1E4D3B] dark:text-[#6BBF9B]" aria-hidden="true" />
                  <input
                    type="text"
                    data-testid="auto-folder-name-input"
                    value={customFolderName}
                    onChange={(e) => setCustomFolderName(e.target.value)}
                    maxLength={32}
                    aria-label="자동 생성할 서재 폴더 이름"
                    placeholder="폴더 이름 입력"
                    className="h-8 flex-1 rounded-lg border border-[#D4D0C7] bg-white px-2.5 text-xs text-[#1A1918] focus:border-[#1E4D3B] focus:outline-none dark:border-[#343842] dark:bg-[#141517] dark:text-[#E6E4DF]"
                  />
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="import-target-folder-batch"
                    className="flex items-center gap-1.5 text-xs font-medium text-[#4A4742] dark:text-[#C4C7D0]"
                  >
                    <Folder className="h-3.5 w-3.5 text-[#1E4D3B] dark:text-[#6BBF9B]" aria-hidden="true" />
                    <span>담을 서재 폴더</span>
                  </label>
                  <select
                    id="import-target-folder-batch"
                    data-testid="import-target-folder-select"
                    value={selectedFolderId}
                    onChange={(e) => setSelectedFolderId(e.target.value)}
                    className="h-8 rounded-lg border border-[#D4D0C7] bg-white px-2.5 text-xs text-[#1A1918] focus:border-[#1E4D3B] focus:outline-none dark:border-[#343842] dark:bg-[#141517] dark:text-[#E6E4DF]"
                  >
                    <option value="">미분류 (폴더 없음)</option>
                    {folders.map((folder) => (
                      <option key={folder.id} value={folder.id}>
                        {folder.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={handleClose}
                className="inline-flex h-10 items-center justify-center rounded-lg border border-[#D8D4CC] bg-white px-4 text-sm font-medium text-[#4A4742] hover:bg-[#F3F2EE] whitespace-nowrap dark:border-[#343842] dark:bg-[#23262C] dark:text-[#C4C7D0]"
              >
                취소
              </button>
              <button
                type="button"
                data-testid="confirm-batch-import-btn"
                onClick={handleConfirmBatchImport}
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#1E4D3B] px-5 text-sm font-medium text-white transition-colors hover:bg-[#163A2C] whitespace-nowrap dark:bg-[#2B6B52] dark:hover:bg-[#358063]"
              >
                <Check className="h-4 w-4" aria-hidden="true" />
                <span>{queuedFiles.length}권 서재에 불러오기</span>
              </button>
            </div>
          </div>
        )}

        {/* Active Import Progress State */}
        {loading && progress && (
          <div className="mt-5 rounded-xl border border-[#DFDCD5] bg-[#F4F2ED] p-6 text-center dark:border-[#2E323A] dark:bg-[#14161A]">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-white text-[#1E4D3B] shadow-xs dark:bg-[#23262C] dark:text-[#6BBF9B]">
              <FileText className="h-5 w-5" />
            </div>
            <p className="mt-3.5 text-sm font-semibold text-[#1A1918] dark:text-[#F0EFEA]">
              전자책을 불러오고 있습니다 ({progress.done} / {progress.total}권)
            </p>
            <p className="mt-1 truncate text-xs text-[#6E6A65] dark:text-[#9A9EA8]">
              {progress.currentName}
            </p>
            <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-[#E2DFD8] dark:bg-[#2A2D34]">
              <div
                className="h-full bg-[#1E4D3B] transition-all duration-200 dark:bg-[#6BBF9B]"
                style={{ width: `${Math.max(8, progressPercent)}%` }}
              />
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-[#E5B7BC] bg-[#FDF2F3] px-4 py-3 text-xs text-[#8F2433] dark:border-[#5C2B33] dark:bg-[#2B181C] dark:text-[#F2A6B1]"
          >
            <p className="font-medium">{error}</p>
            {failedFiles.length > 0 && (
              <ul className="mt-1.5 list-disc space-y-0.5 pl-4">
                {failedFiles.map((f) => (
                  <li key={f.name}>
                    {f.name}: {f.reason}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {queuedFiles.length === 0 && !loading && (
          <div className="mt-5 flex items-center justify-between text-xs text-[#6E6A65] dark:text-[#9A9EA8]">
            <span>불러온 책은 내 기기에 안전하게 저장되며 외부 서버로 전송되지 않습니다.</span>
            <button
              type="button"
              onClick={handleClose}
              className="ml-4 font-medium text-[#1A1918] hover:underline whitespace-nowrap shrink-0 dark:text-[#E6E4DF]"
            >
              닫기
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
