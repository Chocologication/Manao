import { parse, type ParserPlugin } from '@babel/parser';
import type { Node } from '@babel/types';
import { parseProjectRelativePath } from '../files/pathPolicy';

export type ProjectSource = {
  path: string;
  content: string;
};

export type StructureEdgeKind = 'relative' | 'unresolved-relative' | 'alias' | 'package';

export type StructureEdge = {
  from: string;
  specifier: string;
  kind: StructureEdgeKind;
  targetPath: string | null;
};

export type StructureGraph = {
  files: string[];
  edges: StructureEdge[];
  cycles: string[][];
  analyzedBytes: number;
  omittedFiles: number;
  rejectedPaths: number;
  dynamicImportFiles: string[];
  unparsedFiles: string[];
  omittedEdges: number;
};

export type StructureGraphLimits = {
  maxFiles?: number;
  maxBytes?: number;
};

const SOURCE_PATH_PATTERN = /\.(?:[cm]?[jt]sx?)$/i;
const DEFAULT_MAX_FILES = 100;
const DEFAULT_MAX_BYTES = 1024 * 1024;
const MAX_STATIC_SPECIFIERS_PER_FILE = 200;
const MAX_TOTAL_EDGES = 3000;

function safeProjectPath(path: string): string | null {
  try {
    return parseProjectRelativePath(path);
  } catch {
    return null;
  }
}

function parentPath(path: string): string {
  const index = path.lastIndexOf('/');
  return index < 0 ? '' : path.slice(0, index);
}

function normalizeRelativeSpecifier(from: string, specifier: string): string | null {
  if (!specifier.startsWith('.') || specifier.includes('\\') || specifier.includes('\0')) {
    return null;
  }
  const segments = parentPath(from) === '' ? [] : parentPath(from).split('/');
  for (const part of specifier.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (segments.length === 0) return null;
      segments.pop();
      continue;
    }
    segments.push(part);
  }
  if (segments.length === 0) return null;
  return segments.join('/');
}

// TypeScript templates import the emitted JS filename even when only source exists.
const SOURCE_EXTENSIONS: Record<string, readonly string[]> = {
  '.js': ['.ts', '.tsx'],
  '.jsx': ['.tsx', '.ts'],
  '.mjs': ['.mts'],
  '.cjs': ['.cts'],
};

function resolveRelative(from: string, specifier: string, knownPaths: Set<string>): string | null {
  const base = normalizeRelativeSpecifier(from, specifier);
  if (base === null || knownPaths.has(base)) return base;
  const extension = base.match(SOURCE_PATH_PATTERN)?.[0];
  if (extension) {
    const stem = base.slice(0, -extension.length);
    const candidates = SOURCE_EXTENSIONS[extension.toLowerCase()] ?? [];
    return candidates.map(ext => stem + ext).find(path => knownPaths.has(path)) ?? null;
  }
  const candidates = [
    ...['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'].map((ext) => base + ext),
    ...['index.ts', 'index.tsx', 'index.mts', 'index.cts', 'index.js', 'index.jsx'].map(
      (name) => base + '/' + name,
    ),
  ];
  return candidates.find((candidate) => knownPaths.has(candidate)) ?? null;
}

// Walk parser output only. The Babel types runtime depends on Node's process.env.
function visitNodes(value: unknown, visit: (node: Node) => void): void {
  if (Array.isArray(value)) {
    for (const child of value) visitNodes(child, visit);
  } else if (value && typeof value === 'object' && 'type' in value && typeof value.type === 'string') {
    visit(value as Node);
    for (const child of Object.values(value)) visitNodes(child, visit);
  }
}

function importedSpecifiers(path: string, content: string) {
  const plugins: ParserPlugin[] = [];
  if (/\.[cm]?tsx?$/i.test(path)) plugins.push('typescript');
  if (/\.(?:[cm]?jsx?|tsx)$/i.test(path)) plugins.push('jsx');
  const ast = parse(content, {
    sourceType: 'unambiguous', plugins, createImportExpressions: true, attachComment: false,
    allowUndeclaredExports: true,
  });
  const specifiers = new Set<string>();
  let omittedSpecifiers = 0;
  let hasDynamicImport = false;
  visitNodes(ast.program, node => {
    if (node.type === 'ImportExpression') hasDynamicImport = true;
    else if (node.type !== 'ImportDeclaration' && node.type !== 'ExportNamedDeclaration'
      && node.type !== 'ExportAllDeclaration') return;
    if (node.source?.type !== 'StringLiteral' || specifiers.has(node.source.value)) return;
    if (specifiers.size >= MAX_STATIC_SPECIFIERS_PER_FILE) omittedSpecifiers++;
    else specifiers.add(node.source.value);
  });
  return { specifiers, hasDynamicImport, omittedSpecifiers };
}

function findCycles(files: string[], edges: StructureEdge[]): string[][] {
  const adjacency = new Map<string, string[]>();
  for (const path of files) adjacency.set(path, []);
  for (const edge of edges) {
    if (edge.kind === 'relative' && edge.targetPath !== null) {
      adjacency.get(edge.from)?.push(edge.targetPath);
    }
  }

  let nextIndex = 0;
  const indices = new Map<string, number>();
  const lowLinks = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const cycles: string[][] = [];
  const visit = (path: string) => {
    const index = nextIndex++;
    indices.set(path, index);
    lowLinks.set(path, index);
    stack.push(path);
    onStack.add(path);

    for (const target of adjacency.get(path) ?? []) {
      if (!indices.has(target)) {
        visit(target);
        lowLinks.set(path, Math.min(lowLinks.get(path)!, lowLinks.get(target)!));
      } else if (onStack.has(target)) {
        lowLinks.set(path, Math.min(lowLinks.get(path)!, indices.get(target)!));
      }
    }

    if (lowLinks.get(path) !== indices.get(path)) return;
    const component: string[] = [];
    let member: string;
    do {
      member = stack.pop()!;
      onStack.delete(member);
      component.push(member);
    } while (member !== path);
    const selfCycle = component.length === 1 && (adjacency.get(path) ?? []).includes(path);
    if (component.length > 1 || selfCycle) cycles.push(component.sort());
  };

  for (const path of files) {
    if (!indices.has(path)) visit(path);
  }
  return cycles.sort((left, right) => left[0]!.localeCompare(right[0]!));
}

export function buildStructureGraph(
  input: readonly ProjectSource[],
  limits: StructureGraphLimits = {},
): StructureGraph {
  const maxFiles = Math.max(0, Math.floor(limits.maxFiles ?? DEFAULT_MAX_FILES));
  const maxBytes = Math.max(0, Math.floor(limits.maxBytes ?? DEFAULT_MAX_BYTES));
  const accepted = new Map<string, string>();
  let analyzedBytes = 0;
  let omittedFiles = 0;
  let rejectedPaths = 0;

  for (const source of input) {
    const path = safeProjectPath(source.path);
    if (path === null) {
      rejectedPaths += 1;
      continue;
    }
    if (!SOURCE_PATH_PATTERN.test(path) || accepted.has(path)) continue;
    if (accepted.size >= maxFiles) {
      omittedFiles += 1;
      continue;
    }
    const bytes = new TextEncoder().encode(source.content).byteLength;
    if (bytes > maxBytes - analyzedBytes) {
      omittedFiles += 1;
      continue;
    }
    accepted.set(path, source.content);
    analyzedBytes += bytes;
  }

  const files = [...accepted.keys()].sort();
  const knownPaths = new Set(files);
  const edges: StructureEdge[] = [];
  const dynamicImportFiles: string[] = [];
  const unparsedFiles: string[] = [];
  let omittedEdges = 0;

  for (const [from, content] of accepted) {
    let parsed;
    try {
      parsed = importedSpecifiers(from, content);
    } catch {
      unparsedFiles.push(from);
      continue;
    }
    omittedEdges += parsed.omittedSpecifiers;
    if (parsed.hasDynamicImport) dynamicImportFiles.push(from);
    for (const specifier of parsed.specifiers) {
      if (edges.length >= MAX_TOTAL_EDGES) {
        omittedEdges += 1;
        continue;
      }
      if (specifier.startsWith('.')) {
        const targetPath = resolveRelative(from, specifier, knownPaths);
        edges.push({
          from,
          specifier,
          kind: targetPath === null ? 'unresolved-relative' : 'relative',
          targetPath,
        });
      } else {
        const kind =
          specifier.startsWith('@/') || specifier.startsWith('~/') || specifier.startsWith('#')
            ? 'alias'
            : 'package';
        edges.push({ from, specifier, kind, targetPath: null });
      }
    }
  }

  return {
    files,
    edges,
    cycles: findCycles(files, edges),
    analyzedBytes,
    omittedFiles,
    rejectedPaths,
    dynamicImportFiles: dynamicImportFiles.sort(),
    unparsedFiles: unparsedFiles.sort(),
    omittedEdges,
  };
}
