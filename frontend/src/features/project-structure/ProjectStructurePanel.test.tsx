import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '@/api/ApiRequestError';
import {
  getFileContent,
  getFileMetadata,
  listDirectory,
} from '@/api/fileApi';
import {
  parseProjectDirectoryPath,
  parseProjectRelativePath,
} from '@/features/files/pathPolicy';
import { parseWorkspaceRevision } from '@/contracts/file';
import { ProjectStructurePanel } from './ProjectStructurePanel';

vi.mock('@/api/fileApi', () => ({
  getFileContent: vi.fn(),
  getFileMetadata: vi.fn(),
  listDirectory: vi.fn(),
}));

function installProjectFiles() {
  const revision = parseWorkspaceRevision('structure-rev-1');
  vi.mocked(listDirectory).mockImplementation(async (_projectId, directory) => {
    if (directory === '') {
      return {
        directory: parseProjectDirectoryPath(''),
        entries: [{
          path: parseProjectRelativePath('src'),
          name: 'src',
          kind: 'directory',
          hidden: false,
          sizeBytes: null,
          hasChildren: true,
        }],
        workspaceRevision: revision,
      };
    }
    if (directory === 'src') {
      return {
        directory: parseProjectDirectoryPath('src'),
        entries: [
          {
            path: parseProjectRelativePath('src/node_modules'),
            name: 'node_modules',
            kind: 'directory',
            hidden: false,
            sizeBytes: null,
            hasChildren: true,
          },
          {
            path: parseProjectRelativePath('src/app.ts'),
            name: 'app.ts',
            kind: 'file',
            hidden: false,
            sizeBytes: 25,
            hasChildren: null,
          },
          {
            path: parseProjectRelativePath('src/view.ts'),
            name: 'view.ts',
            kind: 'file',
            hidden: false,
            sizeBytes: 22,
            hasChildren: null,
          },
        ],
        workspaceRevision: revision,
      };
    }
    throw new Error('Unexpected directory request');
  });
  vi.mocked(getFileMetadata).mockImplementation(async (_projectId, path) => ({
    path,
    name: path.slice(path.lastIndexOf('/') + 1),
    sizeBytes: 25,
    mediaType: 'text/typescript',
    encoding: 'UTF-8',
    language: 'typescript',
    renderMode: 'MONACO_TEXT',
    blockReason: null,
  }));
  vi.mocked(getFileContent).mockImplementation(async (_projectId, path) => ({
    path,
    content: path.endsWith('app.ts')
      ? "import { view } from './view';"
      : 'export const view = true;',
    workspaceRevision: revision,
  }));
}

function renderPanel(onOpenFile = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <ProjectStructurePanel projectId="project-1" onOpenFile={onOpenFile} />
    </QueryClientProvider>,
  );
  return { ...view, client, onOpenFile };
}

beforeEach(() => {
  vi.clearAllMocks();
  installProjectFiles();
});

afterEach(() => cleanup());

describe('ProjectStructurePanel', () => {
  it('waits for activation and then displays accessible file and dependency lists', async () => {
    renderPanel();
    expect(listDirectory).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '项目结构' }));

    expect(await screen.findByRole('dialog', { name: '项目结构' })).toBeInTheDocument();
    await screen.findByRole('button', { name: 'src/app.ts' });
    expect(document.querySelector('.project-structure-files')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'src/app.ts' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '相对依赖 → src/view.ts' })).toBeInTheDocument();
    expect(screen.getByText(/路径别名、外部 package/)).toBeInTheDocument();
  });

  it('opens a selected dependency through the provided editor callback', async () => {
    const onOpenFile = vi.fn();
    renderPanel(onOpenFile);
    fireEvent.click(screen.getByRole('button', { name: '项目结构' }));
    const dependency = await screen.findByRole('button', { name: '相对依赖 → src/view.ts' });

    fireEvent.click(dependency);

    await waitFor(() => expect(onOpenFile).toHaveBeenCalledWith(parseProjectRelativePath('src/view.ts')));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('stops the analysis and exposes a retry when a file request fails', async () => {
    vi.mocked(getFileMetadata).mockRejectedValueOnce(new Error('读取文件失败'));
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: '项目结构' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('读取文件失败');
    expect(screen.getByRole('button', { name: '重试分析' })).toBeInTheDocument();
  });

  it('rejects a mixed-revision graph when the workspace changes while files are read', async () => {
    vi.mocked(getFileContent).mockImplementationOnce(async (_projectId, path) => ({
      path,
      content: "import './view';",
      workspaceRevision: parseWorkspaceRevision('structure-rev-2'),
    }));
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: '项目结构' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('分析期间项目文件发生变化');
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it('serializes file reads and retries a transient project lock conflict', async () => {
    let activeReads = 0;
    let maxActiveReads = 0;
    const read = async <T,>(value: T) => {
      activeReads += 1;
      maxActiveReads = Math.max(maxActiveReads, activeReads);
      await new Promise(resolve => setTimeout(resolve, 5));
      activeReads -= 1;
      return value;
    };
    vi.mocked(getFileMetadata)
      .mockRejectedValueOnce(new ApiRequestError(409, {
        code: 'PROJECT_BUSY', message: 'busy', traceId: 'structure-lock-test',
      }))
      .mockImplementation((_projectId, path) => read({
        path, name: path.slice(path.lastIndexOf('/') + 1), sizeBytes: 25,
        mediaType: 'text/typescript', encoding: 'UTF-8', language: 'typescript',
        renderMode: 'MONACO_TEXT', blockReason: null,
      }));
    vi.mocked(getFileContent).mockImplementation((_projectId, path) => read({
      path, content: path.endsWith('app.ts') ? "import './view';" : 'export const view = true;',
      workspaceRevision: parseWorkspaceRevision('structure-rev-1'),
    }));
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: '项目结构' }));

    expect(await screen.findByRole('button', { name: '相对依赖 → src/view.ts' })).toBeInTheDocument();
    expect(maxActiveReads).toBe(1);
    expect(getFileMetadata).toHaveBeenCalledTimes(3);
    expect(getFileContent).toHaveBeenCalledTimes(2);
  });

  it('skips dependency directories and hides file content after graph analysis', async () => {
    const { client } = renderPanel();
    fireEvent.click(screen.getByRole('button', { name: '项目结构' }));
    await screen.findByRole('button', { name: 'src/app.ts' });

    expect(vi.mocked(listDirectory)).not.toHaveBeenCalledWith(
      'project-1',
      parseProjectDirectoryPath('src/node_modules'),
      expect.anything(),
    );
    for (const query of client.getQueryCache().getAll()) {
      expect(JSON.stringify(query.state.data)).not.toContain("import { view }");
    }
  });
});
