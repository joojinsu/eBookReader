import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eraser,
  Maximize2,
  MessageSquareText,
  Pencil,
  Star,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  HIGHLIGHT_COLOR_META,
  type Highlight,
  type HighlightColor,
  type PdfHighlightRect,
  type ReaderLayoutMode,
  type ReaderTheme,
} from '../types/ebook';
import { createPdfDocumentParams, pdfjsLib } from '../utils/pdfParser';
import {
  ANNOTATION_STYLE_META,
  buildPdfTextSpans,
  copyTextToClipboard,
  findPdfSearchMatchRects,
  hitTestPdfAnnotation,
  normalizePdfSelectionRects,
  resolveAnnotationStyle,
  type PdfTextSpan,
  type RawPdfTextItem,
} from '../utils/pdfAnnotations';
import {
  computeFitWidthZoom,
  isPageWithinRenderWindow,
  PDF_MAX_ZOOM,
  PDF_MIN_ZOOM,
} from '../utils/pdfLayout';
import {
  cleanRasterWatermarkPixels,
  createWatermarkFilterContext,
  type WatermarkRemovalMode,
} from '../utils/pdfWatermark';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';

interface PdfPageCanvasProps {
  pdfBuffer: ArrayBuffer | null;
  pageNumber: number; // 1-indexed active page
  totalPages: number;
  layoutMode: ReaderLayoutMode;
  theme: ReaderTheme;
  annotations: Highlight[];
  allAnnotations?: Highlight[];
  chapterIds?: string[];
  searchQuery?: string;
  caseSensitiveSearch?: boolean;
  activePageMatchOrdinal?: number;
  scrollContainerRef?: RefObject<HTMLDivElement | null>;
  pageJumpSignal?: number;
  onPageChange?: (pageNumber: number) => void;
  onPrevPage: () => void;
  onNextPage: () => void;
  onSelectPdfText: (payload: {
    selectedText: string;
    rects: PdfHighlightRect[];
    pdfPageNumber: number;
    anchorTop: number;
    anchorLeft: number;
  }) => void;
  onClickAnnotation: (highlight: Highlight, anchor: { top: number; left: number }) => void;
}

interface PositionedPdfSpan extends PdfTextSpan {
  scaleX: number;
}

const PDF_FILL_COLOR: Record<HighlightColor, { light: string; dark: string; stroke: string }> = {
  amber: {
    light: 'rgba(245, 194, 66, 0.38)',
    dark: 'rgba(245, 194, 66, 0.34)',
    stroke: '#D99B06',
  },
  sage: {
    light: 'rgba(114, 184, 137, 0.36)',
    dark: 'rgba(114, 184, 137, 0.32)',
    stroke: '#2F7D4E',
  },
  sky: {
    light: 'rgba(110, 174, 232, 0.36)',
    dark: 'rgba(110, 174, 232, 0.32)',
    stroke: '#296BA8',
  },
  rose: {
    light: 'rgba(235, 146, 162, 0.38)',
    dark: 'rgba(235, 146, 162, 0.34)',
    stroke: '#C44662',
  },
};

interface PdfSinglePageViewProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  totalPages: number;
  zoom: number;
  watermarkMode: WatermarkRemovalMode;
  theme: ReaderTheme;
  canvasFilter: string;
  shouldRender: boolean;
  estimatedSize: { width: number; height: number };
  showPageCaption: boolean;
  annotations: Highlight[];
  searchQuery: string;
  caseSensitiveSearch: boolean;
  activePageMatchOrdinal: number;
  onWatermarkStats?: (suppressedCount: number) => void;
  onSelectPdfText: PdfPageCanvasProps['onSelectPdfText'];
  onClickAnnotation: PdfPageCanvasProps['onClickAnnotation'];
}

function PdfSinglePageView({
  pdfDoc,
  pageNumber,
  totalPages,
  zoom,
  watermarkMode,
  theme,
  canvasFilter,
  shouldRender,
  estimatedSize,
  showPageCaption,
  annotations,
  searchQuery,
  caseSensitiveSearch,
  activePageMatchOrdinal,
  onWatermarkStats,
  onSelectPdfText,
  onClickAnnotation,
}: PdfSinglePageViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);

  const [rendering, setRendering] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [pageSize, setPageSize] = useState<{ width: number; height: number }>({
    width: Math.round(estimatedSize.width * zoom),
    height: Math.round(estimatedSize.height * zoom),
  });
  const [textSpans, setTextSpans] = useState<PositionedPdfSpan[]>([]);

  useEffect(() => {
    if (!shouldRender) {
      setPageSize({
        width: Math.round(estimatedSize.width * zoom),
        height: Math.round(estimatedSize.height * zoom),
      });
    }
  }, [shouldRender, estimatedSize.width, estimatedSize.height, zoom]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!shouldRender || !canvas) return;

    let cancelled = false;
    setRendering(true);
    setPageError(null);

    const safePage = Math.max(1, Math.min(pdfDoc.numPages, pageNumber));

    void pdfDoc
      .getPage(safePage)
      .then(async (page) => {
        if (cancelled) return;
        if (renderTaskRef.current) {
          renderTaskRef.current.cancel();
          renderTaskRef.current = null;
        }

        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const viewport = page.getViewport({ scale: zoom });
        const outputViewport = page.getViewport({ scale: zoom * dpr });

        const cssWidth = Math.round(viewport.width);
        const cssHeight = Math.round(viewport.height);

        canvas.width = Math.round(outputViewport.width);
        canvas.height = Math.round(outputViewport.height);
        canvas.style.width = `${cssWidth}px`;
        canvas.style.height = `${cssHeight}px`;
        setPageSize({ width: cssWidth, height: cssHeight });

        const ctx = canvas.getContext('2d', { willReadFrequently: watermarkMode !== 'off' });
        if (!ctx) return;

        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        let suppressedOps = 0;
        const renderCtx = createWatermarkFilterContext(ctx, {
          mode: watermarkMode,
          viewportScale: zoom * dpr,
          onSuppress: () => {
            suppressedOps++;
          },
        });

        const task = page.render({
          canvasContext: renderCtx,
          viewport: outputViewport,
          canvas: null,
        });
        renderTaskRef.current = task;

        const textContentPromise = page.getTextContent().catch(() => null);
        await task.promise;

        if (!cancelled && watermarkMode !== 'off' && canvas.width > 0 && canvas.height > 0) {
          try {
            const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const cleanedPixels = cleanRasterWatermarkPixels(
              imageData.data,
              watermarkMode,
              canvas.width,
              canvas.height
            );
            if (cleanedPixels > 0) {
              ctx.putImageData(imageData, 0, 0);
              suppressedOps += cleanedPixels > 50 ? 1 : 0;
            }
          } catch {
            // Ignore pixel readback errors if canvas is tainted
          }
        }

        const textContent = await textContentPromise;
        if (!cancelled && textContent) {
          const rawItems: RawPdfTextItem[] = [];
          for (const item of textContent.items) {
            if ('str' in item && typeof item.str === 'string' && Array.isArray(item.transform)) {
              rawItems.push({
                str: item.str,
                transform: item.transform as number[],
                width: typeof item.width === 'number' ? item.width : undefined,
                height: typeof item.height === 'number' ? item.height : undefined,
                hasEOL: 'hasEOL' in item ? Boolean(item.hasEOL) : undefined,
              });
            }
          }

          const baseSpans = buildPdfTextSpans(
            rawItems,
            viewport.transform,
            zoom,
            watermarkMode
          );

          const measureCanvas = document.createElement('canvas');
          const measureCtx = measureCanvas.getContext('2d');
          const positioned: PositionedPdfSpan[] = baseSpans.map((span) => {
            let scaleX = 1;
            if (measureCtx && span.text.trim().length > 0 && span.width > 0) {
              measureCtx.font = `${span.fontSize}px sans-serif`;
              const measured = measureCtx.measureText(span.text).width;
              if (measured > 1) {
                scaleX = Math.max(0.55, Math.min(1.85, Number((span.width / measured).toFixed(3))));
              }
            }
            return { ...span, scaleX };
          });

          setTextSpans(positioned);
        }

        if (!cancelled) {
          onWatermarkStats?.(suppressedOps);
          setRendering(false);
        }
      })
      .catch((err: unknown) => {
        if (
          !cancelled &&
          !(
            err &&
            typeof err === 'object' &&
            'name' in err &&
            err.name === 'RenderingCancelledException'
          )
        ) {
          setPageError('페이지를 표시하지 못했습니다.');
          setRendering(false);
        }
      });

    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        renderTaskRef.current.cancel();
        renderTaskRef.current = null;
      }
    };
  }, [pdfDoc, pageNumber, zoom, watermarkMode, shouldRender, onWatermarkStats]);

  const pageVisualAnnotations = useMemo(
    () => annotations.filter((a) => a.pdfRects && a.pdfRects.length > 0),
    [annotations]
  );

  const pdfSearchMatches = useMemo(
    () =>
      shouldRender
        ? findPdfSearchMatchRects(
            textSpans,
            searchQuery,
            pageSize.width,
            pageSize.height,
            caseSensitiveSearch
          )
        : [],
    [shouldRender, textSpans, searchQuery, pageSize.width, pageSize.height, caseSensitiveSearch]
  );

  useEffect(() => {
    if (!shouldRender || !searchQuery.trim() || pdfSearchMatches.length === 0) return;
    if (activePageMatchOrdinal < 0) return;
    const stageEl = stageRef.current;
    if (!stageEl) return;
    const target =
      stageEl.querySelector('[data-testid="pdf-search-match"][data-search-active="true"]') ??
      stageEl.querySelector('[data-testid="pdf-search-match"]');
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    }
  }, [shouldRender, searchQuery, pdfSearchMatches, activePageMatchOrdinal, pageNumber]);

  const handleStageMouseUp = (e: ReactMouseEvent<HTMLDivElement>) => {
    const stageEl = stageRef.current;
    const textLayerEl = textLayerRef.current;
    if (!stageEl || !textLayerEl) return;

    const stageRect = stageEl.getBoundingClientRect();
    const sel = window.getSelection();

    if (sel && !sel.isCollapsed && sel.rangeCount > 0) {
      const selectedText = sel.toString().replace(/\s+/g, ' ').trim();
      if (selectedText.length >= 1) {
        const range = sel.getRangeAt(0);
        const startInLayer = textLayerEl.contains(range.startContainer);
        const endInLayer = textLayerEl.contains(range.endContainer);

        if (startInLayer || endInLayer) {
          const clientRects = Array.from(range.getClientRects()).map((r) => ({
            left: r.left,
            top: r.top,
            width: r.width,
            height: r.height,
          }));
          const normalized = normalizePdfSelectionRects(clientRects, {
            left: stageRect.left,
            top: stageRect.top,
            width: stageRect.width,
            height: stageRect.height,
          });

          if (normalized.length > 0) {
            const bounds = range.getBoundingClientRect();
            const anchorTop = bounds.top >= 204 ? bounds.top - 128 : bounds.bottom + 12;
            onSelectPdfText({
              selectedText,
              rects: normalized,
              pdfPageNumber: pageNumber,
              anchorTop,
              anchorLeft: bounds.left + bounds.width / 2,
            });
            return;
          }
        }
      }
    }

    if (stageRect.width > 0 && stageRect.height > 0 && pageVisualAnnotations.length > 0) {
      const normX = (e.clientX - stageRect.left) / stageRect.width;
      const normY = (e.clientY - stageRect.top) / stageRect.height;
      const hit = hitTestPdfAnnotation(pageVisualAnnotations, normX, normY);
      if (hit) {
        e.stopPropagation();
        onClickAnnotation(hit, {
          top: Math.max(80, e.clientY + 14),
          left: e.clientX,
        });
      }
    }
  };

  return (
    <div className="flex w-full flex-col items-center">
      <div
        data-testid="pdf-canvas-wrapper"
        className="relative max-w-full overflow-x-auto rounded-sm border shadow-md"
        style={{
          borderColor: 'var(--reader-border)',
          backgroundColor: theme === 'dark' ? '#1E2025' : '#FFFFFF',
        }}
      >
        {pageError ? (
          <div
            role="alert"
            className="flex items-center justify-center p-8 text-xs"
            style={{
              width: pageSize.width > 0 ? `${pageSize.width}px` : '480px',
              minHeight: '280px',
              color: 'var(--reader-ink-muted)',
            }}
          >
            {pageError}
          </div>
        ) : !shouldRender ? (
          <div
            data-testid="pdf-page-placeholder"
            className="flex items-center justify-center text-xs"
            style={{
              width: pageSize.width > 0 ? `${pageSize.width}px` : '640px',
              height: pageSize.height > 0 ? `${pageSize.height}px` : '860px',
              color: 'var(--reader-ink-muted)',
            }}
          >
            {pageNumber}페이지 대기 중…
          </div>
        ) : (
          <>
            {rendering && (
              <div
                className="absolute inset-0 z-40 flex items-center justify-center text-xs"
                style={{
                  backgroundColor: 'rgba(0,0,0,0.06)',
                  color: 'var(--reader-ink-muted)',
                }}
              >
                페이지 렌더링 중…
              </div>
            )}

            <div
              ref={stageRef}
              data-testid="pdf-page-stage"
              data-pdf-page-number={pageNumber}
              onMouseUp={handleStageMouseUp}
              className="relative mx-auto"
              style={{
                width: pageSize.width > 0 ? `${pageSize.width}px` : undefined,
                height: pageSize.height > 0 ? `${pageSize.height}px` : undefined,
              }}
            >
              {/* Layer 0: Rasterized PDF Page Canvas */}
              <canvas
                ref={canvasRef}
                data-testid="pdf-page-canvas"
                aria-label={`PDF ${pageNumber}페이지 원본`}
                className="pointer-events-none block select-none"
                style={{ filter: canvasFilter }}
              />

              {/* Layer 1: Rendered PDF Annotations + Live Search Result Highlights */}
              <div
                data-testid="pdf-annotations-layer"
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 z-10 overflow-hidden"
              >
                {pageVisualAnnotations.map((hl) => {
                  const style = resolveAnnotationStyle(hl);
                  const palette = PDF_FILL_COLOR[hl.color];
                  const fillColor = theme === 'dark' ? palette.dark : palette.light;

                  return (
                    <div key={hl.id}>
                      {hl.pdfRects?.map((r, rIdx) => (
                        <div
                          key={`${hl.id}-rect-${rIdx}`}
                          data-testid="pdf-annotation-mark"
                          data-annotation-id={hl.id}
                          data-annotation-style={style}
                          className="absolute rounded-[2px]"
                          style={{
                            left: `${r.left * 100}%`,
                            top: `${r.top * 100}%`,
                            width: `${r.width * 100}%`,
                            height: `${r.height * 100}%`,
                            backgroundColor:
                              style === 'underline' ? 'transparent' : fillColor,
                            borderBottom:
                              style === 'underline' || style === 'important'
                                ? `2.5px solid ${palette.stroke}`
                                : hl.note.trim()
                                  ? `1.5px dotted ${palette.stroke}`
                                  : 'none',
                            mixBlendMode:
                              style !== 'underline' && theme !== 'dark' ? 'multiply' : 'normal',
                          }}
                        />
                      ))}
                    </div>
                  );
                })}

                {pdfSearchMatches.map((group) => {
                  const isActive =
                    activePageMatchOrdinal >= 0 && group.matchOrdinal === activePageMatchOrdinal;
                  return (
                    <div key={`pdf-search-${pageNumber}-${group.matchOrdinal}`}>
                      {group.rects.map((r, rIdx) => (
                        <div
                          key={`pdf-search-${pageNumber}-${group.matchOrdinal}-${rIdx}`}
                          data-testid="pdf-search-match"
                          data-search-active={isActive ? 'true' : 'false'}
                          className="absolute rounded-[3px] transition-all"
                          style={{
                            left: `${r.left * 100}%`,
                            top: `${r.top * 100}%`,
                            width: `${r.width * 100}%`,
                            height: `${r.height * 100}%`,
                            backgroundColor: isActive
                              ? 'rgba(245, 158, 11, 0.56)'
                              : 'rgba(245, 194, 66, 0.38)',
                            boxShadow: isActive
                              ? '0 0 0 2px rgba(180, 83, 9, 0.85)'
                              : 'inset 0 0 0 1px rgba(217, 155, 6, 0.55)',
                            mixBlendMode: theme === 'dark' ? 'normal' : 'multiply',
                          }}
                        />
                      ))}
                    </div>
                  );
                })}
              </div>

              {/* Layer 2: Transparent Selectable PDF Text Layer */}
              <div
                ref={textLayerRef}
                data-testid="pdf-text-layer"
                className="pdf-text-layer absolute inset-0 z-20 overflow-hidden"
              >
                {textSpans.map((span) => (
                  <span
                    key={span.id}
                    style={{
                      left: `${span.left}px`,
                      top: `${span.top}px`,
                      fontSize: `${span.fontSize}px`,
                      height: `${span.height}px`,
                      lineHeight: `${span.height}px`,
                      fontFamily: 'sans-serif',
                      transform:
                        span.angleDeg !== 0
                          ? `rotate(${span.angleDeg}deg) scaleX(${span.scaleX})`
                          : `scaleX(${span.scaleX})`,
                    }}
                  >
                    {span.text}
                  </span>
                ))}
              </div>

              {/* Layer 3: Interactive Micro-Badges for Important Stars & Explanations */}
              <div className="pointer-events-none absolute inset-0 z-30 overflow-hidden">
                {pageVisualAnnotations.map((hl) => {
                  const style = resolveAnnotationStyle(hl);
                  const firstRect = hl.pdfRects?.[0];
                  const lastRect = hl.pdfRects?.[hl.pdfRects.length - 1];
                  const hasNote = Boolean(hl.note.trim());
                  if (!firstRect || !lastRect) return null;
                  if (style !== 'important' && !hasNote) return null;

                  const palette = PDF_FILL_COLOR[hl.color];
                  const badgeLeft = Math.min(96, (lastRect.left + lastRect.width) * 100 + 0.5);
                  const badgeTop = Math.max(0.5, firstRect.top * 100);

                  return (
                    <button
                      key={`badge-${hl.id}`}
                      type="button"
                      data-testid="pdf-annotation-badge"
                      aria-label={`${hl.selectedText.slice(0, 24)} 표시 및 설명 보기`}
                      title={hasNote ? `설명: ${hl.note}` : '중요 표시 편집'}
                      onMouseDown={(e) => e.stopPropagation()}
                      onMouseUp={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        const rect = e.currentTarget.getBoundingClientRect();
                        onClickAnnotation(hl, {
                          top: Math.max(80, rect.bottom + 8),
                          left: rect.left,
                        });
                      }}
                      className="pointer-events-auto absolute flex h-5 items-center gap-0.5 rounded-full border px-1.5 text-[10px] font-semibold shadow-xs transition-transform hover:scale-105"
                      style={{
                        left: `${badgeLeft}%`,
                        top: `${badgeTop}%`,
                        backgroundColor: 'var(--reader-surface)',
                        borderColor: palette.stroke,
                        color: palette.stroke,
                      }}
                    >
                      {style === 'important' && (
                        <Star className="h-2.5 w-2.5" fill="currentColor" aria-hidden="true" />
                      )}
                      {hasNote && <MessageSquareText className="h-2.5 w-2.5" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </div>

      {showPageCaption && (
        <div
          className="font-mono-tabular mt-2 text-[11px]"
          style={{ color: 'var(--reader-ink-muted)' }}
        >
          {pageNumber} / {totalPages} 페이지
        </div>
      )}
    </div>
  );
}

export function PdfPageCanvas({
  pdfBuffer,
  pageNumber,
  totalPages,
  layoutMode,
  theme,
  annotations,
  allAnnotations,
  chapterIds = [],
  searchQuery = '',
  caseSensitiveSearch = false,
  activePageMatchOrdinal = -1,
  scrollContainerRef,
  pageJumpSignal = 0,
  onPageChange,
  onPrevPage,
  onNextPage,
  onSelectPdfText,
  onClickAnnotation,
}: PdfPageCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const pdfDocRef = useRef<PDFDocumentProxy | null>(null);
  const pageSlotRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const suppressScrollSyncUntilRef = useRef<number>(0);

  const [fitMode, setFitMode] = useState<'width' | 'manual'>('width');
  const [manualZoom, setManualZoom] = useState(1.4);
  const [containerWidth, setContainerWidth] = useState(0);
  const [basePageSize, setBasePageSize] = useState<{ width: number; height: number }>({
    width: 612,
    height: 792,
  });
  const [watermarkMode, setWatermarkMode] = useState<WatermarkRemovalMode>('standard');
  const [removedOpsCount, setRemovedOpsCount] = useState(0);
  const [docReady, setDocReady] = useState(false);
  const [numDocPages, setNumDocPages] = useState(totalPages);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [visibleScrollPages, setVisibleScrollPages] = useState<Set<number>>(
    () => new Set([pageNumber])
  );

  // Measure available stage width cleanly so PDFs fit generously without horizontal scroll
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateWidth = () => {
      const w = el.clientWidth;
      if (w > 0) {
        setContainerWidth(w);
      }
    };

    updateWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Load PDF document once per buffer & measure natural page dimensions
  useEffect(() => {
    let cancelled = false;
    setDocReady(false);
    setError(null);

    if (!pdfBuffer) {
      setError('원본 PDF 데이터를 불러올 수 없습니다. 텍스트 보기로 계속 읽을 수 있습니다.');
      return;
    }

    const dataCopy = new Uint8Array(pdfBuffer.slice(0));
    const loadingTask = pdfjsLib.getDocument(createPdfDocumentParams(dataCopy));

    void loadingTask.promise
      .then(async (doc) => {
        if (cancelled) {
          void loadingTask.destroy();
          return;
        }
        pdfDocRef.current = doc;
        setNumDocPages(doc.numPages);
        try {
          const firstPage = await doc.getPage(1);
          if (!cancelled) {
            const vp = firstPage.getViewport({ scale: 1 });
            setBasePageSize({
              width: Math.max(100, vp.width),
              height: Math.max(100, vp.height),
            });
          }
        } catch {
          // Keep default Letter dimensions
        }
        if (!cancelled) {
          setDocReady(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError('PDF 원본 페이지를 렌더링하는 중 오류가 발생했습니다.');
        }
      });

    return () => {
      cancelled = true;
      pdfDocRef.current = null;
      void loadingTask.destroy();
    };
  }, [pdfBuffer]);

  const effectiveZoom = useMemo(() => {
    if (fitMode === 'width' && containerWidth > 0 && basePageSize.width > 0) {
      return computeFitWidthZoom(basePageSize.width, containerWidth, 12);
    }
    return manualZoom;
  }, [fitMode, containerWidth, basePageSize.width, manualZoom]);

  const effectiveTotalPages = Math.max(1, numDocPages || totalPages);

  // Lazy-render visible pages in continuous scroll mode
  useEffect(() => {
    if (layoutMode !== 'scroll' || !docReady) return;
    const rootEl = scrollContainerRef?.current ?? null;
    if (typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        setVisibleScrollPages((prev) => {
          const next = new Set(prev);
          let changed = false;
          for (const entry of entries) {
            const p = Number((entry.target as HTMLElement).dataset.pdfPageSlot);
            if (!Number.isFinite(p)) continue;
            if (entry.isIntersecting && !next.has(p)) {
              next.add(p);
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      },
      {
        root: rootEl,
        rootMargin: '700px 0px',
        threshold: 0.01,
      }
    );

    for (const el of pageSlotRefs.current.values()) {
      observer.observe(el);
    }

    return () => observer.disconnect();
  }, [layoutMode, docReady, effectiveTotalPages, scrollContainerRef]);

  // Track active page while user scrolls continuously through PDF pages
  useEffect(() => {
    if (layoutMode !== 'scroll' || !docReady || !onPageChange) return;
    const scroller = scrollContainerRef?.current;
    if (!scroller) return;

    let rafId = 0;
    const handleScrollTrack = () => {
      if (Date.now() < suppressScrollSyncUntilRef.current) return;
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        const scrollerRect = scroller.getBoundingClientRect();
        const anchorY = scrollerRect.top + scrollerRect.height * 0.32;
        let bestPage = pageNumber;
        let bestDistance = Number.POSITIVE_INFINITY;

        for (const [p, el] of pageSlotRefs.current.entries()) {
          const rect = el.getBoundingClientRect();
          if (rect.top <= anchorY && rect.bottom >= anchorY) {
            bestPage = p;
            bestDistance = 0;
            break;
          }
          const dist = Math.min(Math.abs(rect.top - anchorY), Math.abs(rect.bottom - anchorY));
          if (dist < bestDistance) {
            bestDistance = dist;
            bestPage = p;
          }
        }

        if (bestPage !== pageNumber) {
          onPageChange(bestPage);
        }
      });
    };

    scroller.addEventListener('scroll', handleScrollTrack, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', handleScrollTrack);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [layoutMode, docReady, onPageChange, pageNumber, scrollContainerRef]);

  // Smoothly jump to target page in continuous scroll mode when user clicks TOC, prev/next, slider, or search
  useEffect(() => {
    if (layoutMode !== 'scroll' || !docReady) return;
    const slotEl = pageSlotRefs.current.get(pageNumber);
    if (!slotEl) return;
    suppressScrollSyncUntilRef.current = Date.now() + 650;
    slotEl.scrollIntoView({
      behavior: pageJumpSignal > 0 ? 'smooth' : 'auto',
      block: 'start',
    });
  }, [layoutMode, docReady, pageJumpSignal]);

  const handleWatermarkStats = useCallback((count: number) => {
    setRemovedOpsCount((prev) => (count > 0 ? count : prev));
  }, []);

  const handleCopyCardText = async (hl: Highlight) => {
    const ok = await copyTextToClipboard(hl.selectedText);
    if (ok) {
      setCopiedId(hl.id);
      window.setTimeout(() => setCopiedId((prev) => (prev === hl.id ? null : prev)), 1600);
    }
  };

  const handleZoomOut = () => {
    const next = Math.max(PDF_MIN_ZOOM, Number((effectiveZoom - 0.15).toFixed(2)));
    setFitMode('manual');
    setManualZoom(next);
  };

  const handleZoomIn = () => {
    const next = Math.min(PDF_MAX_ZOOM, Number((effectiveZoom + 0.15).toFixed(2)));
    setFitMode('manual');
    setManualZoom(next);
  };

  const handleFitWidth = () => {
    setFitMode('width');
  };

  const canvasFilter =
    theme === 'dark'
      ? 'invert(0.88) hue-rotate(180deg) contrast(0.95)'
      : theme === 'sepia'
        ? 'sepia(0.24) brightness(0.97)'
        : 'none';

  const isWatermarkRemovalOn = watermarkMode !== 'off';
  const pdfDoc = pdfDocRef.current;

  const pageNumbers = useMemo(
    () => Array.from({ length: effectiveTotalPages }, (_, idx) => idx + 1),
    [effectiveTotalPages]
  );

  const getAnnotationsForPage = useCallback(
    (pNum: number): Highlight[] => {
      if (layoutMode === 'paginated') return annotations;
      const source = allAnnotations ?? annotations;
      const chId = chapterIds[pNum - 1];
      return source.filter((h) => h.pdfPageNumber === pNum || (chId && h.chapterId === chId));
    },
    [layoutMode, annotations, allAnnotations, chapterIds]
  );

  return (
    <div
      ref={containerRef}
      data-testid="pdf-reader-container"
      data-pdf-layout={layoutMode}
      className="flex w-full flex-col items-center"
    >
      {/* Compact Sticky Top Page Navigation, Zoom, Fit-Width & Watermark Removal Toolbar */}
      <div
        data-testid="pdf-top-toolbar"
        className="sticky top-0 z-30 mb-4 flex flex-wrap items-center justify-center gap-2 rounded-lg border px-3 py-1.5 text-xs shadow-xs"
        style={{
          backgroundColor: 'var(--reader-surface)',
          borderColor: 'var(--reader-border)',
          color: 'var(--reader-ink)',
        }}
      >
        <div className="flex items-center gap-1" role="group" aria-label="상단 PDF 페이지 이동">
          <button
            type="button"
            data-testid="pdf-top-prev-btn"
            onClick={onPrevPage}
            disabled={pageNumber <= 1}
            aria-label="이전 페이지"
            title="이전 페이지"
            className="inline-flex h-7 items-center gap-0.5 rounded-md px-2 text-xs font-medium transition-opacity hover:opacity-75 disabled:opacity-35 whitespace-nowrap shrink-0"
          >
            <ChevronLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>이전</span>
          </button>
          <span
            data-testid="pdf-top-page-indicator"
            className="font-mono-tabular min-w-[44px] text-center text-[11px]"
            style={{ color: 'var(--reader-ink-muted)' }}
          >
            {pageNumber} / {effectiveTotalPages}
          </span>
          <button
            type="button"
            data-testid="pdf-top-next-btn"
            onClick={onNextPage}
            disabled={pageNumber >= effectiveTotalPages}
            aria-label="다음 페이지"
            title="다음 페이지"
            className="inline-flex h-7 items-center gap-0.5 rounded-md px-2 text-xs font-medium transition-opacity hover:opacity-75 disabled:opacity-35 whitespace-nowrap shrink-0"
          >
            <span>다음</span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          </button>
        </div>

        <span
          aria-hidden="true"
          className="h-4 w-px"
          style={{ backgroundColor: 'var(--reader-border)' }}
        />

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleZoomOut}
            aria-label="PDF 축소"
            className="flex h-7 w-7 items-center justify-center rounded-md hover:opacity-75"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span
            data-testid="pdf-zoom-percent"
            className="font-mono-tabular min-w-[46px] text-center"
          >
            {Math.round(effectiveZoom * 100)}%
          </span>
          <button
            type="button"
            onClick={handleZoomIn}
            aria-label="PDF 확대"
            className="flex h-7 w-7 items-center justify-center rounded-md hover:opacity-75"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            data-testid="pdf-fit-width-btn"
            aria-pressed={fitMode === 'width'}
            onClick={handleFitWidth}
            title="화면 폭에 맞춰 가로 스크롤 없이 확대합니다"
            className="ml-0.5 inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0"
            style={{
              backgroundColor: fitMode === 'width' ? 'var(--reader-surface-muted)' : 'transparent',
              color: fitMode === 'width' ? 'var(--reader-accent)' : 'var(--reader-ink-muted)',
            }}
          >
            <Maximize2 className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>폭 맞춤</span>
          </button>
        </div>

        <span
          aria-hidden="true"
          className="h-4 w-px"
          style={{ backgroundColor: 'var(--reader-border)' }}
        />

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="watermark-toggle-btn"
            aria-pressed={isWatermarkRemovalOn}
            onClick={() => setWatermarkMode((prev) => (prev === 'off' ? 'standard' : 'off'))}
            className="inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
            style={{
              backgroundColor: isWatermarkRemovalOn ? 'var(--reader-surface-muted)' : 'transparent',
              color: isWatermarkRemovalOn ? 'var(--reader-accent)' : 'var(--reader-ink-muted)',
            }}
          >
            <Eraser className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>워터마크 제거</span>
          </button>

          {isWatermarkRemovalOn && (
            <div
              role="group"
              aria-label="워터마크 제거 강도"
              className="flex items-center rounded-md border p-0.5 text-[11px]"
              style={{
                borderColor: 'var(--reader-border)',
                backgroundColor: 'var(--reader-bg)',
              }}
            >
              <button
                type="button"
                aria-pressed={watermarkMode === 'standard'}
                onClick={() => setWatermarkMode('standard')}
                className="rounded px-2 py-0.5 font-medium transition-colors whitespace-nowrap"
                style={{
                  backgroundColor:
                    watermarkMode === 'standard' ? 'var(--reader-surface-muted)' : 'transparent',
                  color:
                    watermarkMode === 'standard' ? 'var(--reader-ink)' : 'var(--reader-ink-muted)',
                }}
              >
                표준
              </button>
              <button
                type="button"
                aria-pressed={watermarkMode === 'strong'}
                onClick={() => setWatermarkMode('strong')}
                title="스캔·이미지 PDF의 연한 회색/컬러 배경 워터마크까지 함께 정리합니다"
                className="rounded px-2 py-0.5 font-medium transition-colors whitespace-nowrap"
                style={{
                  backgroundColor:
                    watermarkMode === 'strong' ? 'var(--reader-surface-muted)' : 'transparent',
                  color:
                    watermarkMode === 'strong' ? 'var(--reader-ink)' : 'var(--reader-ink-muted)',
                }}
              >
                강력
              </button>
            </div>
          )}

          {isWatermarkRemovalOn && removedOpsCount > 0 && (
            <span
              data-testid="watermark-removed-status"
              className="hidden text-[11px] sm:inline whitespace-nowrap"
              style={{ color: 'var(--reader-ink-muted)' }}
            >
              · 제거됨
            </span>
          )}
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="max-w-md rounded-xl border p-6 text-center text-sm"
          style={{
            backgroundColor: 'var(--reader-surface)',
            borderColor: 'var(--reader-border)',
            color: 'var(--reader-ink-muted)',
          }}
        >
          {error}
        </div>
      ) : !docReady || !pdfDoc ? (
        <div
          className="flex h-96 w-full max-w-3xl items-center justify-center rounded-lg border text-xs"
          style={{
            backgroundColor: 'var(--reader-surface)',
            borderColor: 'var(--reader-border)',
            color: 'var(--reader-ink-muted)',
          }}
        >
          PDF 문서를 불러오는 중…
        </div>
      ) : layoutMode === 'scroll' ? (
        <div
          data-testid="pdf-scroll-stack"
          className="flex w-full flex-col items-center gap-6"
        >
          {pageNumbers.map((pNum) => {
            const shouldRender =
              visibleScrollPages.has(pNum) ||
              isPageWithinRenderWindow(pNum, pageNumber, effectiveTotalPages, 2);
            const pageAnn = getAnnotationsForPage(pNum);

            return (
              <div
                key={`pdf-scroll-page-${pNum}`}
                data-pdf-page-slot={pNum}
                ref={(el) => {
                  if (el) {
                    pageSlotRefs.current.set(pNum, el);
                  } else {
                    pageSlotRefs.current.delete(pNum);
                  }
                }}
                className="flex w-full scroll-mt-14 flex-col items-center"
              >
                <PdfSinglePageView
                  pdfDoc={pdfDoc}
                  pageNumber={pNum}
                  totalPages={effectiveTotalPages}
                  zoom={effectiveZoom}
                  watermarkMode={watermarkMode}
                  theme={theme}
                  canvasFilter={canvasFilter}
                  shouldRender={shouldRender}
                  estimatedSize={basePageSize}
                  showPageCaption
                  annotations={pageAnn}
                  searchQuery={searchQuery}
                  caseSensitiveSearch={caseSensitiveSearch}
                  activePageMatchOrdinal={pNum === pageNumber ? activePageMatchOrdinal : -1}
                  onWatermarkStats={handleWatermarkStats}
                  onSelectPdfText={onSelectPdfText}
                  onClickAnnotation={onClickAnnotation}
                />
              </div>
            );
          })}
        </div>
      ) : (
        <PdfSinglePageView
          pdfDoc={pdfDoc}
          pageNumber={pageNumber}
          totalPages={effectiveTotalPages}
          zoom={effectiveZoom}
          watermarkMode={watermarkMode}
          theme={theme}
          canvasFilter={canvasFilter}
          shouldRender
          estimatedSize={basePageSize}
          showPageCaption={false}
          annotations={annotations}
          searchQuery={searchQuery}
          caseSensitiveSearch={caseSensitiveSearch}
          activePageMatchOrdinal={activePageMatchOrdinal}
          onWatermarkStats={handleWatermarkStats}
          onSelectPdfText={onSelectPdfText}
          onClickAnnotation={onClickAnnotation}
        />
      )}

      {/* Subtle Per-Page Explanations & Annotations Summary below PDF Canvas */}
      {annotations.length > 0 && (
        <section
          aria-label="이 페이지의 표시 및 설명"
          data-testid="pdf-page-annotations"
          className="mt-6 w-full max-w-3xl space-y-2.5"
        >
          <div className="flex items-center justify-between text-xs">
            <h3 className="font-semibold" style={{ color: 'var(--reader-ink)' }}>
              {pageNumber}페이지 표시 · 설명
            </h3>
            <span className="font-mono-tabular" style={{ color: 'var(--reader-ink-muted)' }}>
              총 {annotations.length}개
            </span>
          </div>

          <ul className="space-y-2">
            {annotations.map((hl) => {
              const style = resolveAnnotationStyle(hl);
              const styleMeta = ANNOTATION_STYLE_META[style];
              const colorMeta = HIGHLIGHT_COLOR_META[hl.color];
              const isCopied = copiedId === hl.id;

              return (
                <li
                  key={hl.id}
                  className="rounded-lg border p-3.5 text-xs transition-colors"
                  style={{
                    backgroundColor: 'var(--reader-surface)',
                    borderColor: 'var(--reader-border)',
                    color: 'var(--reader-ink)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: colorMeta.swatch }}
                        aria-hidden="true"
                      />
                      {style === 'important' && (
                        <Star
                          className="h-3.5 w-3.5 shrink-0 text-[#C44662]"
                          fill="currentColor"
                          aria-hidden="true"
                        />
                      )}
                      <span className="font-medium shrink-0">{styleMeta.label}</span>
                      <span aria-hidden="true" style={{ color: 'var(--reader-ink-muted)' }}>
                        ·
                      </span>
                      <span className="shrink-0" style={{ color: 'var(--reader-ink-muted)' }}>
                        {colorMeta.label}
                      </span>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleCopyCardText(hl)}
                        className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-opacity hover:opacity-80 whitespace-nowrap"
                        style={{ color: 'var(--reader-ink-muted)' }}
                      >
                        {isCopied ? (
                          <Check className="h-3 w-3" aria-hidden="true" />
                        ) : (
                          <Copy className="h-3 w-3" aria-hidden="true" />
                        )}
                        <span>{isCopied ? '복사됨' : '복사'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          const rect = e.currentTarget.getBoundingClientRect();
                          onClickAnnotation(hl, {
                            top: Math.max(80, rect.top - 160),
                            left: rect.left - 80,
                          });
                        }}
                        className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-opacity hover:opacity-80 whitespace-nowrap"
                        style={{ color: 'var(--reader-accent)' }}
                      >
                        <Pencil className="h-3 w-3" aria-hidden="true" />
                        <span>편집</span>
                      </button>
                    </div>
                  </div>

                  <p className="mt-2 font-editorial-serif text-[13px] leading-relaxed">
                    “{hl.selectedText}”
                  </p>

                  {hl.note.trim() && (
                    <div
                      className="mt-2 flex items-start gap-2 rounded-md px-2.5 py-2 text-xs leading-relaxed"
                      style={{
                        backgroundColor: 'var(--reader-surface-muted)',
                        color: 'var(--reader-ink)',
                      }}
                    >
                      <MessageSquareText
                        className="mt-0.5 h-3.5 w-3.5 shrink-0"
                        style={{ color: 'var(--reader-accent)' }}
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1 whitespace-pre-wrap">{hl.note}</span>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
