import type { BookNote } from '../types/ebook';

export interface PopupRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

export interface SizeBounds {
  minWidth: number;
  minHeight: number;
  margin?: number;
}

export type ResizeHandle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export interface NoteStats {
  chars: number;
  charsNoSpaces: number;
  words: number;
  lines: number;
}

export const DEFAULT_NOTEPAD_MIN_SIZE: SizeBounds = {
  minWidth: 360,
  minHeight: 340,
  margin: 12,
};

export function getDefaultNotepadRect(viewport: ViewportSize): PopupRect {
  const margin = 20;
  const width = Math.min(500, Math.max(360, Math.round(viewport.width * 0.35)));
  const height = Math.min(560, Math.max(380, Math.round(viewport.height * 0.66)));
  const x = Math.max(margin, viewport.width - width - margin);
  const y = Math.max(68, Math.round((viewport.height - height) * 0.42));
  return clampPopupRect({ x, y, width, height }, viewport, DEFAULT_NOTEPAD_MIN_SIZE);
}

export function clampPopupRect(
  rect: PopupRect,
  viewport: ViewportSize,
  bounds: SizeBounds = DEFAULT_NOTEPAD_MIN_SIZE
): PopupRect {
  const margin = bounds.margin ?? 12;
  const maxWidth = Math.max(260, viewport.width - margin * 2);
  const maxHeight = Math.max(240, viewport.height - margin * 2);
  const minWidth = Math.min(bounds.minWidth, maxWidth);
  const minHeight = Math.min(bounds.minHeight, maxHeight);

  const width = Math.round(Math.max(minWidth, Math.min(maxWidth, rect.width)));
  const height = Math.round(Math.max(minHeight, Math.min(maxHeight, rect.height)));

  const maxX = Math.max(margin, viewport.width - width - margin);
  const maxY = Math.max(margin, viewport.height - height - margin);
  const x = Math.round(Math.max(margin, Math.min(maxX, rect.x)));
  const y = Math.round(Math.max(margin, Math.min(maxY, rect.y)));

  return { x, y, width, height };
}

export function computeDraggedRect(
  startRect: PopupRect,
  dx: number,
  dy: number,
  viewport: ViewportSize,
  bounds: SizeBounds = DEFAULT_NOTEPAD_MIN_SIZE
): PopupRect {
  return clampPopupRect(
    {
      ...startRect,
      x: startRect.x + dx,
      y: startRect.y + dy,
    },
    viewport,
    bounds
  );
}

export function computeResizedRect(
  startRect: PopupRect,
  handle: ResizeHandle,
  dx: number,
  dy: number,
  viewport: ViewportSize,
  bounds: SizeBounds = DEFAULT_NOTEPAD_MIN_SIZE
): PopupRect {
  const margin = bounds.margin ?? 12;
  const maxWidth = Math.max(260, viewport.width - margin * 2);
  const maxHeight = Math.max(240, viewport.height - margin * 2);
  const minWidth = Math.min(bounds.minWidth, maxWidth);
  const minHeight = Math.min(bounds.minHeight, maxHeight);

  let left = startRect.x;
  let top = startRect.y;
  let right = startRect.x + startRect.width;
  let bottom = startRect.y + startRect.height;

  if (handle.includes('e')) {
    const nextRight = Math.min(viewport.width - margin, Math.max(left + minWidth, right + dx));
    right = Math.min(left + maxWidth, nextRight);
  }
  if (handle.includes('s')) {
    const nextBottom = Math.min(viewport.height - margin, Math.max(top + minHeight, bottom + dy));
    bottom = Math.min(top + maxHeight, nextBottom);
  }
  if (handle.includes('w')) {
    const nextLeft = Math.max(margin, Math.min(right - minWidth, left + dx));
    left = Math.max(right - maxWidth, nextLeft);
  }
  if (handle.includes('n')) {
    const nextTop = Math.max(margin, Math.min(bottom - minHeight, top + dy));
    top = Math.max(bottom - maxHeight, nextTop);
  }

  return {
    x: Math.round(left),
    y: Math.round(top),
    width: Math.round(right - left),
    height: Math.round(bottom - top),
  };
}

const ALLOWED_TAGS = new Set([
  'p',
  'div',
  'br',
  'span',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'strike',
  'del',
  'h1',
  'h2',
  'h3',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
  'code',
  'hr',
  'mark',
  'label',
  'input',
]);

const SAFE_COLOR_REGEX = /^(#[0-9a-fA-F]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|transparent|inherit)$/;
const SAFE_ALIGN_REGEX = /^(left|center|right|justify)$/;

function sanitizeStyleAttribute(rawStyle: string): string {
  const safeParts: string[] = [];
  for (const decl of rawStyle.split(';')) {
    const colonIdx = decl.indexOf(':');
    if (colonIdx <= 0) continue;
    const prop = decl.slice(0, colonIdx).trim().toLowerCase();
    const val = decl.slice(colonIdx + 1).trim();
    if (!val) continue;
    if ((prop === 'color' || prop === 'background-color') && SAFE_COLOR_REGEX.test(val)) {
      safeParts.push(`${prop}: ${val}`);
    } else if (prop === 'text-align' && SAFE_ALIGN_REGEX.test(val.toLowerCase())) {
      safeParts.push(`text-align: ${val.toLowerCase()}`);
    }
  }
  return safeParts.join('; ');
}

function sanitizeTagAttributes(tagName: string, rawAttrs: string): string {
  if (!rawAttrs.trim()) return '';
  const attrs: string[] = [];

  if (tagName === 'input') {
    const isCheckbox = /type\s*=\s*["']?checkbox["']?/i.test(rawAttrs);
    if (!isCheckbox) return 'type="checkbox"';
    attrs.push('type="checkbox"');
    if (/\bchecked\b/i.test(rawAttrs)) {
      attrs.push('checked');
    }
    attrs.push('data-note-checkbox="true"');
    return attrs.join(' ');
  }

  const styleMatch = rawAttrs.match(/\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  if (styleMatch) {
    const safeStyle = sanitizeStyleAttribute(styleMatch[1] ?? styleMatch[2] ?? '');
    if (safeStyle) {
      attrs.push(`style="${safeStyle}"`);
    }
  }

  const dataChecklistMatch = rawAttrs.match(/\bdata-checklist\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  if (dataChecklistMatch && (tagName === 'div' || tagName === 'li' || tagName === 'ul')) {
    const v = (dataChecklistMatch[1] ?? dataChecklistMatch[2] ?? '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (v) attrs.push(`data-checklist="${v}"`);
  }

  const dataCheckedMatch = rawAttrs.match(/\bdata-checked\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  if (dataCheckedMatch && (tagName === 'div' || tagName === 'li')) {
    const v = (dataCheckedMatch[1] ?? dataCheckedMatch[2] ?? '') === 'true' ? 'true' : 'false';
    attrs.push(`data-checked="${v}"`);
  }

  const dataLocationMatch = rawAttrs.match(/\bdata-note-location\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  if (dataLocationMatch && (tagName === 'span' || tagName === 'div' || tagName === 'p')) {
    attrs.push('data-note-location="true"');
  }

  return attrs.join(' ');
}

/**
 * Strict allowlist HTML sanitizer for notepad rich-text content.
 * Strips dangerous elements (<script>, <style>, <iframe>, <object>, <svg>),
 * removes all inline event handlers and unsafe URLs, and retains only safe formatting tags.
 */
export function sanitizeNoteHtml(rawHtml: string): string {
  if (!rawHtml || typeof rawHtml !== 'string') return '';

  // Remove dangerous elements along with their content completely
  let cleaned = rawHtml
    .replace(/<\s*(script|style|iframe|object|embed|svg|math|form|textarea|select|button)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*(script|style|iframe|object|embed|svg|math|meta|link|base)[^>]*\/?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');

  // Filter every remaining HTML tag against allowlist
  cleaned = cleaned.replace(/<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9]*)([^>]*)>/g, (_full, closing: string, rawTag: string, rawAttrs: string) => {
    const tag = rawTag.toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) {
      return '';
    }
    if (closing) {
      if (tag === 'br' || tag === 'hr' || tag === 'input') return '';
      return `</${tag}>`;
    }
    if (tag === 'input' && !/type\s*=\s*["']?checkbox["']?/i.test(rawAttrs)) {
      return '';
    }
    const safeAttrs = sanitizeTagAttributes(tag, rawAttrs);
    const selfClose = tag === 'br' || tag === 'hr' || tag === 'input';
    return safeAttrs ? `<${tag} ${safeAttrs}${selfClose ? ' /' : ''}>` : `<${tag}${selfClose ? ' /' : ''}>`;
  });

  return cleaned;
}

function decodeBasicEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

export function htmlToPlainText(html: string): string {
  if (!html) return '';
  const normalized = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h1|h2|h3|li|blockquote|pre)>/gi, '\n')
    .replace(/<hr\s*\/?>/gi, '\n---\n')
    .replace(/<input[^>]*checked[^>]*>/gi, '[x] ')
    .replace(/<input[^>]*type=["']?checkbox["']?[^>]*>/gi, '[ ] ')
    .replace(/<[^>]+>/g, '');

  return decodeBasicEntities(normalized)
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function htmlToMarkdown(html: string): string {
  if (!html) return '';
  let md = sanitizeNoteHtml(html);

  md = md
    .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, '\n# $1\n\n')
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, '\n## $1\n\n')
    .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, '\n### $1\n\n')
    .replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_m, inner: string) => {
      const lines = htmlToPlainText(inner)
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n');
      return `\n${lines}\n\n`;
    })
    .replace(/<hr\s*\/?>/gi, '\n---\n\n')
    .replace(/<li[^>]*>\s*<input[^>]*checked[^>]*>\s*([\s\S]*?)<\/li>/gi, '- [x] $1\n')
    .replace(/<li[^>]*>\s*<input[^>]*>\s*([\s\S]*?)<\/li>/gi, '- [ ] $1\n')
    .replace(/<div[^>]*data-checklist="item"[^>]*data-checked="true"[^>]*>([\s\S]*?)<\/div>/gi, '- [x] $1\n')
    .replace(/<div[^>]*data-checklist="item"[^>]*>([\s\S]*?)<\/div>/gi, '- [ ] $1\n')
    .replace(/<ol[^>]*>([\s\S]*?)<\/ol>/gi, (_m, inner: string) => {
      let idx = 1;
      const rendered = inner.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_li, item: string) => {
        return `${idx++}. ${item.trim()}\n`;
      });
      return `\n${rendered}\n`;
    })
    .replace(/<ul[^>]*>([\s\S]*?)<\/ul>/gi, (_m, inner: string) => {
      const rendered = inner.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_li, item: string) => {
        return `- ${item.trim()}\n`;
      });
      return `\n${rendered}\n`;
    })
    .replace(/<(strong|b)[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**')
    .replace(/<(em|i)[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*')
    .replace(/<(s|strike|del)[^>]*>([\s\S]*?)<\/\1>/gi, '~~$2~~')
    .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div)>/gi, '\n')
    .replace(/<input[^>]*checked[^>]*>/gi, '')
    .replace(/<input[^>]*>/gi, '')
    .replace(/<[^>]+>/g, '');

  return decodeBasicEntities(md)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function computeNoteStats(plainText: string): NoteStats {
  const trimmed = plainText.trim();
  if (!trimmed) {
    return { chars: 0, charsNoSpaces: 0, words: 0, lines: 0 };
  }
  const chars = plainText.length;
  const charsNoSpaces = plainText.replace(/\s+/g, '').length;
  const words = trimmed.split(/\s+/).filter(Boolean).length;
  const lines = plainText.split(/\r?\n/).length;
  return { chars, charsNoSpaces, words, lines };
}

export function createBookNote(
  bookId: string,
  options?: { title?: string; chapterTitle?: string; now?: number }
): BookNote {
  const now = options?.now ?? Date.now();
  const baseTitle = options?.title?.trim() || (options?.chapterTitle ? `${options.chapterTitle} 메모` : '독서 메모');
  return {
    id: `note-${now}-${Math.random().toString(36).slice(2, 7)}`,
    bookId,
    title: baseTitle,
    contentHtml: '',
    chapterTitle: options?.chapterTitle,
    createdAt: now,
    updatedAt: now,
  };
}

export function upsertBookNote(notes: BookNote[], nextNote: BookNote): BookNote[] {
  const exists = notes.some((n) => n.id === nextNote.id);
  const sanitizedNote: BookNote = {
    ...nextNote,
    title: nextNote.title.trim() || '제목 없는 메모',
    contentHtml: sanitizeNoteHtml(nextNote.contentHtml),
  };
  const updated = exists
    ? notes.map((n) => (n.id === nextNote.id ? sanitizedNote : n))
    : [sanitizedNote, ...notes];
  return updated.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function deleteBookNote(notes: BookNote[], noteId: string): BookNote[] {
  return notes.filter((n) => n.id !== noteId);
}

export function mergeBookNotes(current: BookNote[], incoming: BookNote[]): BookNote[] {
  const map = new Map<string, BookNote>();
  for (const n of current) {
    map.set(n.id, n);
  }
  for (const n of incoming) {
    const existing = map.get(n.id);
    if (!existing || n.updatedAt >= existing.updatedAt) {
      map.set(n.id, {
        ...n,
        contentHtml: sanitizeNoteHtml(n.contentHtml),
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => b.updatedAt - a.updatedAt);
}

export function formatNoteTimestamp(timestamp: number): string {
  const d = new Date(timestamp);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
