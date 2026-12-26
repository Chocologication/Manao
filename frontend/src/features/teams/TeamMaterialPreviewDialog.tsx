import { Suspense, lazy, useCallback, useEffect, useRef, useState, useSyncExternalStore, type SyntheticEvent } from 'react';
import { Download, Minus, Plus, RotateCcw, X } from 'lucide-react';
import { fetchTeamMaterialBlob, fetchTeamMaterialPreviewBytes, getTeamMaterialPreview } from '@/api/teamApi';
import { InlineAlert } from '@/components/feedback/InlineAlert';
import { Button } from '@/components/ui/button';
import { authSession } from '@/app/appRuntime';
import type { TeamMaterialDocxBlock, TeamMaterialStructuredPreview, TeamMaterialView } from '@/contracts/team';
import {
  createTeamMaterialObjectUrl,
  revokeTeamMaterialObjectUrl,
} from '@/runtime/teamMaterialObjectUrls';
import { teamErrorMessage } from './teamPresentation';

const TeamMaterialPdfViewer = lazy(() => import('./TeamMaterialPdfViewer'));

type PreviewKind = 'image' | 'pdf' | 'structured';

type PreviewContent =
  | { kind: 'image'; url: string; filename: string }
  | { kind: 'pdf'; bytes: Uint8Array; filename: string }
  | { kind: 'structured'; data: TeamMaterialStructuredPreview };

const getInitialSession = () => authSession.getSnapshot();

function materialKind(filename: string): PreviewKind | null {
  if (/\.jpe?g$/i.test(filename)) return 'image';
  if (/\.pdf$/i.test(filename)) return 'pdf';
  if (/\.docx$|\.xlsx$/i.test(filename)) return 'structured';
  return null;
}

function triggerDownload(url: string, filename: string): void {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener noreferrer';
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
  }
}

function StructuredContent({ preview }: { preview: TeamMaterialStructuredPreview }) {
  const [selectedSheet, setSelectedSheet] = useState(0);

  if (preview.kind === 'DOCX') {
    if (preview.blocks.length === 0) {
      return <p className="p-4 text-sm text-muted-foreground">文档中没有可显示的内容</p>;
    }
    const tableIndexes = new Map<TeamMaterialDocxBlock, number>();
    let tableIndex = 0;
    preview.blocks.forEach((block) => {
      if (block.type === 'table') tableIndexes.set(block, ++tableIndex);
    });
    return (
      <div className="grid gap-4 overflow-auto p-4">
        {preview.blocks.map((block, index) => block.type === 'paragraph' ? (
          <p key={`paragraph-${index}`} className="whitespace-pre-wrap break-words">{block.text || '\u00a0'}</p>
        ) : (
          <div key={`table-${index}`} className="max-w-full overflow-auto">
            <table aria-label={`文档表格 ${tableIndexes.get(block)}`} className="min-w-full border-collapse text-left text-sm">
              <tbody>
                {block.rows.map((row, rowIndex) => (
                  <tr key={`row-${rowIndex}`}>
                    {row.map((cell, cellIndex) => (
                      <td key={`cell-${cellIndex}`} className="border px-3 py-2 align-top">{cell || '\u00a0'}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    );
  }

  const sheet = preview.sheets[selectedSheet];
  if (sheet === undefined) {
    return <p className="p-4 text-sm text-muted-foreground">工作簿中没有可显示的工作表</p>;
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div role="tablist" aria-label="工作表" className="flex shrink-0 gap-1 overflow-x-auto border-b px-3">
        {preview.sheets.map((item, index) => (
          <button
            key={`${item.name}-${index}`}
            type="button"
            role="tab"
            id={`team-material-sheet-tab-${index}`}
            aria-selected={selectedSheet === index}
            aria-controls="team-material-sheet-panel"
            className="min-h-11 shrink-0 border-b-2 px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => setSelectedSheet(index)}
          >
            {item.name}
          </button>
        ))}
      </div>
      <div
        id="team-material-sheet-panel"
        role="tabpanel"
        aria-labelledby={`team-material-sheet-tab-${selectedSheet}`}
        className="min-h-0 flex-1 overflow-auto p-4"
      >
        {sheet.rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">工作表中没有可显示的内容</p>
        ) : (
          <table aria-label={`工作表 ${sheet.name}`} className="min-w-full border-collapse text-left text-sm">
            <tbody>
              {sheet.rows.map((row, rowIndex) => (
                <tr key={`row-${rowIndex}`}>
                  {row.map((cell, cellIndex) => (
                    <td key={`cell-${cellIndex}`} className="border px-3 py-2 align-top">{cell || '\u00a0'}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {(sheet.truncated || preview.truncated) && (
          <p role="status" className="mt-3 text-sm text-muted-foreground">工作表内容已截断</p>
        )}
      </div>
    </div>
  );
}

export function TeamMaterialPreviewDialog({
  teamId,
  material,
  onClose,
}: {
  teamId: string;
  material: TeamMaterialView;
  onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const currentTeamId = useRef(teamId);
  currentTeamId.current = teamId;
  const currentMaterialId = useRef(material.id);
  currentMaterialId.current = material.id;
  const initialSession = useSyncExternalStore(authSession.subscribe, authSession.getSnapshot, getInitialSession);
  const openedUnderSession = useRef(authSession.getSnapshot());
  const [content, setContent] = useState<PreviewContent | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [zoom, setZoom] = useState(100);
  const [downloadPending, setDownloadPending] = useState(false);
  const [downloadError, setDownloadError] = useState(false);
  const objectUrl = useRef<string | null>(null);
  const loadController = useRef<AbortController | null>(null);
  const downloadController = useRef<AbortController | null>(null);

  const revokePreviewUrl = useCallback(() => {
    if (objectUrl.current === null) return;
    revokeTeamMaterialObjectUrl(objectUrl.current);
    objectUrl.current = null;
  }, []);

  useEffect(() => {
    const current = dialog.current;
    if (!current) return;
    if (typeof current.showModal === 'function') current.showModal();
    else current.setAttribute('open', '');
    return () => {
      if (typeof current.close === 'function') current.close();
      else current.removeAttribute('open');
    };
  }, []);

  useEffect(() => {
    const capturedSession = openedUnderSession.current;
    if (capturedSession.status === 'anonymous') {
      onClose();
      return undefined;
    }
    const controller = new AbortController();
    loadController.current = controller;
    const kind = materialKind(material.filename);
    let active = true;
    setContent(null);
    setLoading(true);
    setError(null);
    setDownloadError(false);
    setZoom(100);

    function isCurrent(): boolean {
      return active && !controller.signal.aborted &&
        currentTeamId.current === teamId &&
        currentMaterialId.current === material.id &&
        authSession.getSnapshot() === capturedSession;
    }

    async function load(): Promise<void> {
      if (kind === null) {
        if (isCurrent()) {
          setError('此资料格式暂不支持预览。');
          setLoading(false);
        }
        return;
      }
      try {
        if (kind === 'structured') {
          const preview = await getTeamMaterialPreview(teamId, material.id, controller.signal);
          if (!isCurrent()) return;
          setContent({ kind, data: preview });
        } else if (kind === 'pdf') {
          const bytes = await fetchTeamMaterialPreviewBytes(teamId, material.id, controller.signal);
          if (!isCurrent()) return;
          setContent({ kind: 'pdf', bytes, filename: material.filename });
        } else {
          const bytes = await fetchTeamMaterialPreviewBytes(teamId, material.id, controller.signal);
          if (!isCurrent()) return;
          const blob = new Blob([bytes.slice()], { type: material.mediaType || 'image/jpeg' });
          const url = createTeamMaterialObjectUrl(blob);
          objectUrl.current = url;
          if (!isCurrent()) {
            revokePreviewUrl();
            return;
          }
          setContent({ kind: 'image', url, filename: material.filename });
        }
      } catch (error) {
        if (isCurrent()) setError(teamErrorMessage(error, '无法加载该资料预览，请稍后重试。'));
      } finally {
        if (isCurrent()) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
      controller.abort();
      if (loadController.current === controller) loadController.current = null;
      downloadController.current?.abort();
      downloadController.current = null;
      revokePreviewUrl();
    };
  }, [teamId, material.id, material.filename, retryCount, onClose, revokePreviewUrl]);

  useEffect(() => {
    if (authSession.getSnapshot() !== openedUnderSession.current) {
      loadController.current?.abort();
      downloadController.current?.abort();
      setContent(null);
      setLoading(false);
      setError('登录状态已变化，请重新打开资料预览。');
      onClose();
    }
  }, [initialSession, onClose]);

  async function downloadMaterial(): Promise<void> {
    if (downloadPending) return;
    const session = openedUnderSession.current;
    if (session.status !== 'authenticated' || authSession.getSnapshot() !== session) {
      onClose();
      return;
    }
    setDownloadPending(true);
    setDownloadError(false);
    const controller = new AbortController();
    downloadController.current = controller;
    try {
      if (content?.kind === 'image') {
        if (authSession.getSnapshot() !== session || currentTeamId.current !== teamId || currentMaterialId.current !== material.id) return;
        triggerDownload(content.url, content.filename);
        return;
      }
      if (content?.kind === 'pdf') {
        if (authSession.getSnapshot() !== session || currentTeamId.current !== teamId || currentMaterialId.current !== material.id) return;
        const url = createTeamMaterialObjectUrl(new Blob([content.bytes.slice()], { type: 'application/pdf' }));
        try {
          triggerDownload(url, content.filename);
        } finally {
          revokeTeamMaterialObjectUrl(url);
        }
        return;
      }
      const response = await fetchTeamMaterialBlob(teamId, material.id, material.filename, controller.signal);
      if (controller.signal.aborted || authSession.getSnapshot() !== session ||
        currentTeamId.current !== teamId || currentMaterialId.current !== material.id) return;
      const url = createTeamMaterialObjectUrl(response.blob);
      try {
        triggerDownload(url, response.filename);
      } finally {
        revokeTeamMaterialObjectUrl(url);
      }
    } catch {
      if (!controller.signal.aborted && authSession.getSnapshot() === session &&
        currentTeamId.current === teamId && currentMaterialId.current === material.id) {
        setDownloadError(true);
      }
    } finally {
      if (downloadController.current === controller) downloadController.current = null;
      if (!controller.signal.aborted) setDownloadPending(false);
    }
  }

  const onCancel = (event: SyntheticEvent<HTMLDialogElement>) => {
    event.preventDefault();
    event.stopPropagation();
    onClose();
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby="team-material-preview-title"
      className="fixed inset-0 m-auto flex max-h-[90vh] w-[min(60rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border bg-background p-0 text-foreground shadow-2xl backdrop:bg-black/55"
      onCancel={onCancel}
    >
      <header className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-3">
        <h2 id="team-material-preview-title" className="min-w-0 flex-1 break-all text-base font-semibold">预览 {material.filename}</h2>
        <div className="flex shrink-0 items-center gap-2">
          {(content?.kind === 'image' || content?.kind === 'pdf') && (
            <>
              <Button variant="outline" size="sm" aria-label={content.kind === 'image' ? '缩小图片' : '缩小 PDF'} disabled={zoom <= 50}
                onClick={() => setZoom((value) => Math.max(50, value - 25))}><Minus /></Button>
              <span aria-live="polite" className="min-w-12 text-center text-sm">{zoom}%</span>
              <Button variant="outline" size="sm" aria-label={content.kind === 'image' ? '放大图片' : '放大 PDF'} disabled={zoom >= 300}
                onClick={() => setZoom((value) => Math.min(300, value + 25))}><Plus /></Button>
              <Button variant="outline" size="sm" aria-label="重置缩放" disabled={zoom === 100}
                onClick={() => setZoom(100)}><RotateCcw /></Button>
            </>
          )}
          <Button variant="outline" size="sm" disabled={loading || downloadPending} onClick={() => void downloadMaterial()}>
            <Download />{downloadPending ? '正在下载…' : '下载资料'}
          </Button>
          <Button variant="ghost" size="icon" aria-label="关闭预览" onClick={onClose}><X /></Button>
        </div>
      </header>
      {loading && <p role="status" aria-label="正在加载资料预览" className="p-5 text-sm text-muted-foreground">正在加载资料预览…</p>}
      {error && (
        <div className="flex items-center gap-3 p-5">
          <InlineAlert>{error}</InlineAlert>
          <Button size="sm" variant="outline" onClick={() => setRetryCount((count) => count + 1)}>重试加载预览</Button>
        </div>
      )}
      {downloadError && <InlineAlert className="px-5 pb-3">下载资料失败，请重试。</InlineAlert>}
      {content?.kind === 'image' && (
        <div className="min-h-0 flex-1 overflow-auto bg-muted/30 p-4">
          <img src={content.url} alt={material.filename}
            className="mx-auto max-h-[70vh] max-w-full origin-top object-contain transition-transform"
            style={{ transform: `scale(${zoom / 100})` }} />
        </div>
      )}
      {content?.kind === 'pdf' && (
        <Suspense
          fallback={
            <p role="status" aria-label="正在初始化 PDF 渲染器" className="p-5 text-sm text-muted-foreground">
              正在初始化 PDF 渲染器…
            </p>
          }
        >
          <TeamMaterialPdfViewer
            bytes={content.bytes}
            filename={content.filename}
            zoom={zoom}
            onRenderError={(message) => {
              setContent(null);
              setError(message);
            }}
          />
        </Suspense>
      )}
      {content?.kind === 'structured' && (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {content.data.truncated && <p role="status" className="shrink-0 border-b px-4 py-2 text-sm text-muted-foreground">部分内容未显示</p>}
          <StructuredContent preview={content.data} />
        </div>
      )}
    </dialog>
  );
}
