import { useState } from 'react';
import { BookOpen } from 'lucide-react';
import { BUNDLED_COVERS } from '../data/coverAssets';
import type { Book } from '../types/ebook';

interface BookCoverProps {
  book: Book;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export function BookCover({ book, size = 'md', className = '' }: BookCoverProps) {
  const [imgError, setImgError] = useState(false);
  const resolvedCoverUrl = BUNDLED_COVERS[book.id] ?? book.coverUrl;
  const showImage = Boolean(resolvedCoverUrl && !imgError);

  const paddingClass =
    size === 'lg' ? 'p-6' : size === 'sm' ? 'p-3' : 'p-4';

  return (
    <div
      className={`relative aspect-[3/4] w-full overflow-hidden rounded-sm border border-[#E4E1DA] bg-[#F2F0EB] shadow-[0_8px_24px_-12px_rgba(26,25,24,0.22)] ${className}`}
    >
      {showImage ? (
        <img
          src={resolvedCoverUrl}
          alt={`${book.title} 표지`}
          draggable={false}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="h-full w-full select-none object-cover transition-transform duration-300 ease-out group-hover:scale-[1.02]"
        />
      ) : (
        <div
          className={`flex h-full w-full flex-col justify-between text-[#F7F5F0] ${paddingClass}`}
          style={{
            background: `linear-gradient(155deg, ${book.coverTone} 0%, #1A1B1E 100%)`,
          }}
        >
          <div className="flex items-center justify-between border-b border-white/15 pb-2 text-[11px] tracking-wider text-white/70">
            <span className="truncate">{book.format}</span>
            <BookOpen className="h-3.5 w-3.5 shrink-0 opacity-75" aria-hidden="true" />
          </div>
          <div className="my-auto py-2">
            <p
              className={`font-editorial-serif font-semibold leading-snug tracking-tight text-white [text-wrap:balance] ${
                size === 'lg' ? 'text-xl' : size === 'sm' ? 'text-xs' : 'text-base'
              }`}
            >
              {book.title}
            </p>
          </div>
          <div className="border-t border-white/15 pt-2 text-[11px] text-white/75 truncate">
            {book.author}
          </div>
        </div>
      )}
      {/* Subtle spine crease highlight for tactile book framing */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 w-2.5 bg-gradient-to-r from-black/15 via-white/10 to-transparent"
      />
    </div>
  );
}
