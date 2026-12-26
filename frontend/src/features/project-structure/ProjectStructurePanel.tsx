import { useQuery } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { getFileContent, getFileMetadata, listDirectory } from '@/api/fileApi';
import type { ProjectDirectoryPath, ProjectRelativePath, WorkspaceRevision } from '@/contracts/file';
import { useWorkspaceSession } from '@/features/editor/workspaceSession';
import { parseProjectRelativePath } from '@/features/files/pathPolicy';
import { buildStructureGraph, type ProjectSource, type StructureEdge } from './structureGraph';
import './ProjectStructurePanel.css';

const MAX_SOURCE_FILES = 100;
const MAX_SOURCE_BYTES = 1024 * 1024;
const MAX_DIRECTORY_REQUESTS = 32;
const MAX_CONCURRENT_FILE_READS = 5;
const SKIPPED_DIRECTORIES = new Set([
  '.git', '.next', '.turbo', 'build', 'coverage', 'dist', 'node_modules',
]);

type LoadedProjectSources = {
  sources: ProjectSource[];
  revision: WorkspaceRevision;
  partial: boolean;
};

function isSourcePath(path: string): boolean {
  return /\.(?:[cm]?[jt]sx?)$/i.test(path);
}

function throwIfAborted(signal: AbortSignal): void {
  if (!signal.aborted) return;
  throw signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
}

function requireCurrentRevision(expected: WorkspaceRevision, actual: WorkspaceRevision): void {
  if (actual !== expected) throw new RevisionChangedError();
}

class RevisionChangedError extends Error {}

async function mapBounded<Input, Output>(
  input: readonly Input[],
  concurrency: number,
  signal: AbortSignal,
  map: (value: Input) => Promise<Output>,
): Promise<Output[]> {
  const output = new Array<Output>(input.length);
  let failed = false;
  let nextIndex = 0;
  const runWorker = async () => {
    while (!failed) {
      throwIfAborted(signal);
      const index = nextIndex++;
      if (index >= input.length) return;
      try {
        output[index] = await map(input[index]!);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, input.length) }, runWorker));
  return output;
}

async function readProjectSources(projectId: string, signal: AbortSignal): Promise<LoadedProjectSources> {
  const queue: ProjectDirectoryPath[] = [''];
  const visited = new Set<string>();
  const candidatePaths: ProjectRelativePath[] = [];
  let expectedRevision: WorkspaceRevision | null = null;
  let discoveryLimited = false;

  while (queue.length > 0) {
    throwIfAborted(signal);
    if (visited.size >= MAX_DIRECTORY_REQUESTS || candidatePaths.length >= MAX_SOURCE_FILES) {
      discoveryLimited = true;
      break;
    }
    const directory = queue.shift()!;
    if (visited.has(directory)) continue;
    visited.add(directory);
    const tree = await listDirectory(projectId, directory, signal);
    if (expectedRevision === null) expectedRevision = tree.workspaceRevision;
    else requireCurrentRevision(expectedRevision, tree.workspaceRevision);
    for (const entry of tree.entries.slice().sort((left, right) => left.path.localeCompare(right.path))) {
      let path: ProjectRelativePath;
      try {
        path = parseProjectRelativePath(entry.path);
      } catch {
        continue;
      }
      if (entry.hidden || entry.name.startsWith('.')) continue;
      if (entry.kind === 'directory') {
        if (SKIPPED_DIRECTORIES.has(entry.name) || !entry.hasChildren) continue;
        if (queue.length + visited.size >= MAX_DIRECTORY_REQUESTS) discoveryLimited = true;
        else queue.push(path);
      } else if (isSourcePath(path) && !path.endsWith('.min.js')) {
        if (entry.sizeBytes === null || entry.sizeBytes > MAX_SOURCE_BYTES) {
          discoveryLimited = true;
          continue;
        }
        if (candidatePaths.length >= MAX_SOURCE_FILES) {
          discoveryLimited = true;
          break;
        }
        candidatePaths.push(path);
      }
    }
  }
  if (expectedRevision === null) throw new Error('项目文件列表为空，无法分析结构。');

  const metadata = await mapBounded(candidatePaths, MAX_CONCURRENT_FILE_READS, signal, async (path) => {
    const file = await getFileMetadata(projectId, path, signal);
    return { path, sizeBytes: file.sizeBytes, blocked: file.renderMode === 'BLOCKED' };
  });
  const eligible: typeof metadata = [];
  let reservedBytes = 0;
  for (const file of metadata) {
    if (file.blocked || file.sizeBytes > MAX_SOURCE_BYTES - reservedBytes) {
      discoveryLimited = true;
      continue;
    }
    reservedBytes += file.sizeBytes;
    eligible.push(file);
  }

  const contents = await mapBounded(eligible, MAX_CONCURRENT_FILE_READS, signal, async (file) => {
    const content = await getFileContent(projectId, file.path, signal);
    requireCurrentRevision(expectedRevision, content.workspaceRevision);
    return content;
  });

  const sources: ProjectSource[] = [];
  let consumedBytes = 0;
  for (const content of contents) {
    throwIfAborted(signal);
    const actualBytes = new TextEncoder().encode(content.content).byteLength;
    if (actualBytes > MAX_SOURCE_BYTES - consumedBytes) {
      discoveryLimited = true;
      continue;
    }
    sources.push({ path: content.path, content: content.content });
    consumedBytes += actualBytes;
  }
  return { sources, revision: expectedRevision, partial: discoveryLimited };
}

function edgeLabel(edge: StructureEdge): string {
  switch (edge.kind) {
    case 'relative': return '相对依赖 → ' + edge.targetPath;
    case 'unresolved-relative': return '相对依赖未解析：' + edge.specifier;
    case 'alias': return '路径别名，未解析：' + edge.specifier;
    case 'package': return '外部包，未展开：' + edge.specifier;
  }
}

export type ProjectStructurePanelProps = {
  projectId: string;
  onOpenFile?: (path: ProjectRelativePath) => void;
  disabled?: boolean;
};

function ProjectStructureSummary({
  fileCount,
  edgeCount,
  partial,
  omittedEdges,
}: {
  fileCount: number;
  edgeCount: number;
  partial: boolean;
  omittedEdges: number;
}) {
  if (fileCount === 0) {
    return (
      <div className="project-structure-empty" role="status">
        <strong>在分析范围内没有可读的 JS/TS 文件。</strong>
        <span>目前支持 JavaScript 和 TypeScript。可在左侧文件树查看其他语言源码。</span>
      </div>
    );
  }
  return (
    <p className="project-structure-summary" role="status">
      已分析 {fileCount} 个 JS/TS 文件，共 {edgeCount} 条依赖。点击文件名可打开源码。
      {partial ? ' 部分文件超出分析范围或不可读。' : ''}
      {omittedEdges > 0 ? ` 还有 ${omittedEdges} 项依赖因显示上限省略。` : ''}
    </p>
  );
}

export function ProjectStructurePanel({ projectId, onOpenFile, disabled = false }: ProjectStructurePanelProps) {
  const [openProject, setOpenProject] = useState<string | null>(null);
  return (
    <div className="project-structure">
      <button type="button" className="project-structure-trigger" disabled={disabled || !projectId}
        onClick={() => setOpenProject(projectId)} aria-haspopup="dialog">
        项目结构
      </button>
      {openProject === projectId && !disabled && (
        <StructureDialog projectId={projectId} onOpenFile={onOpenFile} close={() => setOpenProject(null)} />
      )}
    </div>
  );
}

function StructureDialog({ projectId, onOpenFile, close }: ProjectStructurePanelProps & { close(): void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const query = useQuery({
    queryKey: ['project-structure', projectId, titleId],
    queryFn: async ({ signal }) => {
      const { sources, revision, partial } = await readProjectSources(projectId, signal);
      // Keep only file relationships, never retain the user's source in this cache.
      const graph = buildStructureGraph(sources, { maxFiles: MAX_SOURCE_FILES, maxBytes: MAX_SOURCE_BYTES });
      return { graph, revision, partial };
    },
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  });
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    return () => {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    };
  }, []);
  const graph = query.isSuccess ? query.data.graph : null;
  const openFile = (path: string) => {
    let safePath: ProjectRelativePath;
    try {
      safePath = parseProjectRelativePath(path);
    } catch {
      return;
    }
    const session = useWorkspaceSession.getState();
    if (onOpenFile) onOpenFile(safePath);
    else if (session.projectId === projectId) {
      session.selectPath(safePath);
      session.openFile(safePath);
    }
    close();
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="project-structure-dialog"
      onCancel={(event) => { event.preventDefault(); close(); }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <header className="project-structure-header">
        <div><span className="project-structure-eyebrow">静态依赖概览</span><h2 id={titleId}>项目结构</h2></div>
        <button type="button" className="project-structure-close" onClick={close}>关闭</button>
      </header>
      <div className="project-structure-body">
        {query.isPending ? <p role="status">正在读取项目源码…</p> : null}
        {query.isError ? (
          <div className="project-structure-error" role="alert">
            <p>{query.error instanceof RevisionChangedError ? '分析期间项目文件发生变化，请重新分析。' : '读取文件失败，请重新分析。'}</p>
            <button type="button" onClick={() => void query.refetch()}>重试分析</button>
          </div>
        ) : null}
        {graph ? (
          <>
            <ProjectStructureSummary fileCount={graph.files.length} edgeCount={graph.edges.length} partial={query.data?.partial ?? false} omittedEdges={graph.omittedEdges} />
            {graph.files.length > 0 && <ul className="project-structure-files" aria-label="源码依赖">
              {graph.files.map((path) => {
                const outgoing = graph.edges.filter((edge) => edge.from === path);
                const inCycle = graph.cycles.some((cycle) => cycle.includes(path));
                return (
                  <li className="project-structure-file" key={path}>
                    <button type="button" className="project-structure-file-link" onClick={() => openFile(path)}>{path}</button>
                    {inCycle ? <span className="project-structure-cycle">循环依赖</span> : null}
                    {outgoing.length > 0 ? (
                      <ul className="project-structure-dependencies">
                        {outgoing.map((edge, index) => (
                          <li key={edge.specifier + ':' + index}>
                            {edge.kind === 'relative' && edge.targetPath ? (
                              <button type="button" className="project-structure-dependency-link" onClick={() => openFile(edge.targetPath!)}>
                                {edgeLabel(edge)}
                              </button>
                            ) : <span className={'project-structure-edge-' + edge.kind}>{edgeLabel(edge)}</span>}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                );
              })}
            </ul>}
            {graph.cycles.length > 0 ? <p className="project-structure-note" role="status">检测到 {graph.cycles.length} 组循环依赖，涉及的文件已标记。</p> : null}
            {graph.dynamicImportFiles.length > 0 ? <p className="project-structure-note">{graph.dynamicImportFiles.length} 个文件含动态导入，仅展示字面量路径，变量路径未解析。</p> : null}
            <details className="project-structure-limits">
              <summary>分析范围说明</summary>
              <p>已保存版本 {query.data?.revision}。最多读取 {MAX_DIRECTORY_REQUESTS} 个目录和 {MAX_SOURCE_FILES} 个 JS/TS 文件，源码总量上限为 1 MiB，依赖最多显示 3000 项。</p>
              <p>按常见后缀分析 import/export 和字面量 import()，结果仅供参考。跳过隐藏目录、构建产物和 node_modules。</p>
              <p>路径别名、外部 package 和非字面量动态 import 不会展开。</p>
            </details>
          </>
        ) : null}
      </div>
    </dialog>
  );
}
