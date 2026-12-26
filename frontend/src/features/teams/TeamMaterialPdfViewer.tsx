import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { GlobalWorkerOptions, getDocument, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { Button } from '@/components/ui/button';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const DEFAULT_CONTAINER_WIDTH = 760;

export type TeamMaterialPdfViewerProps = {
  bytes: Uint8Array;
  filename: string;
  zoom: number;
  onRenderError?: (message: string) => void;
};

function isCancelledRender(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'name' in error && error.name === 'RenderingCancelledException';
}

function PdfPageCanvas({
  pdfDoc,
  pageNumber,
  zoom,
  containerWidth,
  eager,
  registerPage,
}: {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  zoom: number;
  containerWidth: number;
  eager: boolean;
  registerPage(pageNumber: number, node: HTMLDivElement | null): void;
}) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [visible, setVisible] = useState(eager);
  const [rendered, setRendered] = useState(false);

  useEffect(() => {
    if (eager) {
      setVisible(true);
      return undefined;
    }
    const node = wrapperRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '400px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [eager]);

  useEffect(() => {
    if (!visible) return undefined;
    let cancelled = false;
    let renderTask: RenderTask | null = null;

    async function renderPage(): Promise<void> {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;
        const canvas = canvasRef.current;
        if (!canvas) return;

        const unscaled = page.getViewport({ scale: 1 });
        const availableWidth = Math.max(320, containerWidth - 32);
        const fitScale = Math.min(1.5, Math.max(0.5, availableWidth / unscaled.width));
        const viewport = page.getViewport({ scale: fitScale * (zoom / 100) });
        const outputScale = Math.min(window.devicePixelRatio || 1, 2);

        canvas.width = Math.max(1, Math.floor(viewport.width * outputScale));
        canvas.height = Math.max(1, Math.floor(viewport.height * outputScale));
        canvas.style.width = `${Math.max(1, Math.floor(viewport.width))}px`;
        canvas.style.height = `${Math.max(1, Math.floor(viewport.height))}px`;

        renderTask = page.render({
          canvas,
          viewport,
          transform: outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined,
        });
        await renderTask.promise;
        if (!cancelled) setRendered(true);
      } catch (error) {
        if (!cancelled && !isCancelledRender(error)) {
          setRendered(false);
        }
      }
    }

    void renderPage();
    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [pdfDoc, pageNumber, zoom, containerWidth, visible]);

  return (
    <div
      ref={(node) => {
        wrapperRef.current = node;
        registerPage(pageNumber, node);
      }}
      data-pdf-page={pageNumber}
      className="flex flex-col items-center gap-1"
    >
      <div className="relative rounded border border-border bg-white shadow-sm">
        <canvas
          ref={canvasRef}
          aria-label={`第 ${pageNumber} 页`}
          data-rendered={rendered ? 'true' : 'false'}
          className="block"
        />
      </div>
      <span className="text-xs text-muted-foreground">第 {pageNumber} 页</span>
    </div>
  );
}

export default function TeamMaterialPdfViewer({
  bytes,
  filename,
  zoom,
  onRenderError,
}: TeamMaterialPdfViewerProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const pageNodes = useRef<Map<number, HTMLDivElement>>(new Map());
  const onRenderErrorRef = useRef(onRenderError);
  onRenderErrorRef.current = onRenderError;

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [activePage, setActivePage] = useState(1);
  const [loadingDoc, setLoadingDoc] = useState(true);
  const [containerWidth, setContainerWidth] = useState(DEFAULT_CONTAINER_WIDTH);

  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return undefined;
    const measure = () => {
      if (node.clientWidth > 0) setContainerWidth(node.clientWidth);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    setPdfDoc(null);
    setPageCount(0);
    setActivePage(1);
    setLoadingDoc(true);

    // Copy the buffer because pdf.js transfers/detaches the ArrayBuffer to its worker.
    const loadingTask = getDocument({
      data: bytes.slice(),
      cMapUrl: '/pdfjs/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: '/pdfjs/standard_fonts/',
      wasmUrl: '/pdfjs/wasm/',
    });

    loadingTask.promise
      .then((doc) => {
        if (cancelled) {
          void loadingTask.destroy();
          return;
        }
        setPdfDoc(doc);
        setPageCount(doc.numPages);
        setLoadingDoc(false);
      })
      .catch(() => {
        if (cancelled) return;
        setLoadingDoc(false);
        onRenderErrorRef.current?.('无法解析该 PDF 文件，请尝试下载后查看。');
      });

    return () => {
      cancelled = true;
      void loadingTask.destroy();
    };
  }, [bytes]);

  const registerPage = (pageNumber: number, node: HTMLDivElement | null) => {
    if (node) pageNodes.current.set(pageNumber, node);
    else pageNodes.current.delete(pageNumber);
  };

  function jumpToPage(nextPage: number) {
    const clamped = Math.min(pageCount, Math.max(1, nextPage));
    setActivePage(clamped);
    const node = pageNodes.current.get(clamped);
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function handleScroll() {
    const container = scrollRef.current;
    if (!container || pageCount <= 1) return;
    const containerTop = container.getBoundingClientRect().top;
    let closestPage = activePage;
    let closestDistance = Number.POSITIVE_INFINITY;
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      const node = pageNodes.current.get(pageNumber);
      if (!node) continue;
      const distance = Math.abs(node.getBoundingClientRect().top - containerTop - 16);
      if (distance < closestDistance) {
        closestDistance = distance;
        closestPage = pageNumber;
      }
    }
    if (closestPage !== activePage) setActivePage(closestPage);
  }

  return (
    <div
      role="region"
      aria-label={`PDF 预览：${filename}`}
      className="flex min-h-[420px] flex-1 flex-col overflow-hidden"
    >
      {pageCount > 0 && (
        <div className="flex shrink-0 items-center justify-center gap-2 border-b bg-muted/20 px-4 py-2 text-sm">
          <Button
            variant="outline"
            size="sm"
            aria-label="上一页"
            disabled={activePage <= 1}
            onClick={() => jumpToPage(activePage - 1)}
          >
            <ChevronLeft />上一页
          </Button>
          <span aria-live="polite" className="min-w-24 text-center text-muted-foreground">
            第 {activePage} / {pageCount} 页
          </span>
          <Button
            variant="outline"
            size="sm"
            aria-label="下一页"
            disabled={activePage >= pageCount}
            onClick={() => jumpToPage(activePage + 1)}
          >
            下一页<ChevronRight />
          </Button>
        </div>
      )}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="min-h-0 flex-1 overflow-auto bg-muted/30 p-4"
      >
        {loadingDoc && (
          <p role="status" aria-label="正在渲染 PDF 页面" className="py-8 text-center text-sm text-muted-foreground">
            正在渲染 PDF 页面…
          </p>
        )}
        {pdfDoc && (
          <div className="flex flex-col items-center gap-4">
            {Array.from({ length: pageCount }, (_, index) => (
              <PdfPageCanvas
                key={index + 1}
                pdfDoc={pdfDoc}
                pageNumber={index + 1}
                zoom={zoom}
                containerWidth={containerWidth}
                eager={index === 0 || Math.abs(index + 1 - activePage) <= 1}
                registerPage={registerPage}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
