import { Search, X } from 'lucide-react';
import type { Book } from '../types/ebook';
import { splitTextBySearchQuery, type SearchMatch } from '../utils/readerEngine';

interface SearchDrawerProps {
  open: boolean;
  book: Book;
  query: string;
  caseSensitive: boolean;
  results: SearchMatch[];
  activeMatchIndex: number;
  onQueryChange: (nextQuery: string) => void;
  onCaseSensitiveChange: (next: boolean) => void;
  onClose: () => void;
  onSelectMatch: (match: SearchMatch, index: number) => void;
}

export function SearchDrawer({
  open,
  book,
  query,
  caseSensitive,
  results,
  activeMatchIndex,
  onQueryChange,
  onCaseSensitiveChange,
  onClose,
  onSelectMatch,
}: SearchDrawerProps) {
  if (!open) return null;

  const trimmedQuery = query.trim();

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="책 내용 검색"
      onClick={(e) => e.stopPropagation()}
    >
      <div
        className="fixed inset-0 bg-black/35 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        data-testid="search-drawer"
        className="relative z-10 flex h-full w-[380px] max-w-[90vw] flex-col border-l shadow-2xl"
        style={{
          backgroundColor: 'var(--reader-surface)',
          borderColor: 'var(--reader-border)',
          color: 'var(--reader-ink)',
        }}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-4"
          style={{ borderColor: 'var(--reader-border)' }}
        >
          <div>
            <h2 className="text-sm font-semibold">본문 검색</h2>
            <p className="mt-0.5 text-[11px]" style={{ color: 'var(--reader-ink-muted)' }}>
              키워드를 선택하면 해당 페이지로 즉시 이동합니다
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="본문 검색 닫기"
            className="flex h-8 w-8 items-center justify-center rounded-lg hover:opacity-75"
            style={{ color: 'var(--reader-ink-muted)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="border-b px-4 py-3" style={{ borderColor: 'var(--reader-border)' }}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (results.length > 0) {
                onSelectMatch(results[0], 0);
                onClose();
              }
            }}
            className="relative"
          >
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
              style={{ color: 'var(--reader-ink-muted)' }}
              aria-hidden="true"
            />
            <input
              type="search"
              autoFocus
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              placeholder="책 안에서 찾을 키워드를 입력하세요…"
              aria-label="책 본문 검색어 입력"
              className="h-10 w-full rounded-lg border pl-9 pr-9 text-sm focus:outline-none"
              style={{
                backgroundColor: 'var(--reader-bg)',
                borderColor: 'var(--reader-border)',
                color: 'var(--reader-ink)',
              }}
            />
            {query && (
              <button
                type="button"
                onClick={() => onQueryChange('')}
                aria-label="검색어 지우기"
                className="absolute right-2.5 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded opacity-70 hover:opacity-100"
                style={{ color: 'var(--reader-ink-muted)' }}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </form>

          <div className="mt-2.5 flex items-center justify-between gap-2 text-xs">
            <label
              className="inline-flex cursor-pointer items-center gap-1.5 select-none"
              style={{ color: 'var(--reader-ink-muted)' }}
            >
              <input
                type="checkbox"
                checked={caseSensitive}
                onChange={(e) => onCaseSensitiveChange(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-[#1E4D3B]"
              />
              <span>대소문자 구분</span>
            </label>

            {trimmedQuery && (
              <span
                data-testid="search-result-count"
                className="font-mono-tabular"
                style={{ color: 'var(--reader-ink-muted)' }}
              >
                검색 결과 {results.length}건
              </span>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3">
          {!trimmedQuery ? (
            <p className="py-10 text-center text-xs leading-relaxed" style={{ color: 'var(--reader-ink-muted)' }}>
              찾고 싶은 단어나 문구를 입력하면 책 전체에서 일치하는 구절과 페이지 위치를 보여줍니다.
            </p>
          ) : results.length === 0 ? (
            <p className="py-10 text-center text-xs" style={{ color: 'var(--reader-ink-muted)' }}>
              “{trimmedQuery}”에 해당하는 문장을 찾지 못했습니다.
            </p>
          ) : (
            <ul className="space-y-2" data-testid="search-results-list">
              {results.map((match, idx) => {
                const isActive = idx === activeMatchIndex;
                const snippetParts = splitTextBySearchQuery(
                  match.snippet,
                  trimmedQuery,
                  caseSensitive
                );
                const pageLabel =
                  book.format === 'PDF'
                    ? `${match.chapterIndex + 1} / ${book.chapters.length} 페이지`
                    : `${match.pageIndex + 1} / ${match.chapterTotalPages} 페이지`;

                return (
                  <li key={`${match.paragraphId}-${match.matchIndex}-${idx}`}>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectMatch(match, idx);
                        onClose();
                      }}
                      className="w-full rounded-lg border p-3 text-left transition-colors hover:opacity-95"
                      style={{
                        borderColor: isActive ? 'var(--reader-accent)' : 'var(--reader-border)',
                        backgroundColor: isActive
                          ? 'var(--reader-surface-muted)'
                          : 'var(--reader-bg)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span
                          className="truncate font-medium"
                          style={{ color: 'var(--reader-accent)' }}
                        >
                          {match.chapterTitle}
                        </span>
                        <span
                          className="font-mono-tabular shrink-0 text-[11px]"
                          style={{ color: 'var(--reader-ink-muted)' }}
                        >
                          {pageLabel}
                        </span>
                      </div>
                      <p
                        className="mt-1.5 text-xs leading-relaxed"
                        style={{ color: 'var(--reader-ink)' }}
                      >
                        {snippetParts.map((part, pIdx) =>
                          part.isMatch ? (
                            <mark key={pIdx} className="search-match-mark">
                              {part.text}
                            </mark>
                          ) : (
                            <span key={pIdx}>{part.text}</span>
                          )
                        )}
                      </p>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>
    </div>
  );
}
