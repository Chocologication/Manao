import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildStructureGraph, type ProjectSource } from './structureGraph';

const sources = (...files: ProjectSource[]) => buildStructureGraph(files);

describe('buildStructureGraph', () => {
  it('recognizes compact and multiline imports without inventing cycles from comments or strings', () => {
    const graph = sources(
      { path: 'main.ts', content: [
        "// import { old } from './old.js';",
        "/* export * from './old.js'; */",
        "const example = \"import('./old.js')\";",
        "import{real}from'./real.js';",
        "export type {\n T\n} from './types.js';",
      ].join('\n') },
      { path: 'old.ts', content: "import './main.js';" },
      { path: 'real.ts', content: 'export const real = 1;' },
      { path: 'types.ts', content: 'export type T = string;' },
    );
    expect(graph.edges.filter(edge => edge.from === 'main.ts').map(edge => edge.targetPath))
      .toEqual(['real.ts', 'types.ts']);
    expect(graph.cycles).toEqual([]);
    expect(graph.dynamicImportFiles).toEqual([]);
  });

  it('keeps other files navigable when a saved source cannot be parsed', () => {
    const graph = sources({ path: 'bad.ts', content: 'export const a = {' },
      { path: 'ok.js', content: "import './bad.js';" });
    expect(graph.edges[0]?.targetPath).toBe('bad.ts');
    expect(graph.unparsedFiles).toEqual(['bad.ts']);
  });

  it('resolves common relative import and export paths and finds cycles', () => {
    const graph = sources(
      { path: 'src/a.ts', content: "import { b } from './b'; export * from './folder';" },
      { path: 'src/b.tsx', content: "export { a } from './a';" },
      { path: 'src/folder/index.ts', content: 'export const value = 1;' },
    );

    expect(graph.edges).toEqual([
      { from: 'src/a.ts', specifier: './b', kind: 'relative', targetPath: 'src/b.tsx' },
      { from: 'src/a.ts', specifier: './folder', kind: 'relative', targetPath: 'src/folder/index.ts' },
      { from: 'src/b.tsx', specifier: './a', kind: 'relative', targetPath: 'src/a.ts' },
    ]);
    expect(graph.cycles).toEqual([['src/a.ts', 'src/b.tsx']]);
  });

  it('labels aliases, packages, and unresolved relative imports without guessing targets', () => {
    const graph = sources({
      path: 'src/main.ts',
      content: "import local from './missing'; import app from '@/app'; import React from 'react';",
    });

    expect(graph.edges.map((edge) => edge.kind)).toEqual([
      'unresolved-relative',
      'alias',
      'package',
    ]);
    expect(graph.edges.every((edge) => edge.targetPath === null)).toBe(true);
  });

  it.each(['console', 'web'])('links both entry points in the TypeScript %s template to app.ts', template => {
    const root = '../backend/src/main/resources/workspace-template-node-typescript-' + template;
    const graph = buildStructureGraph(['src/main.ts', 'src/app.test.ts', 'src/app.ts'].map(path => ({
      path, content: readFileSync(root + '/' + path, 'utf8'),
    })));
    expect(graph.edges.filter(edge => edge.specifier === './app.js')).toEqual([
      { from: 'src/main.ts', specifier: './app.js', kind: 'relative', targetPath: 'src/app.ts' },
      { from: 'src/app.test.ts', specifier: './app.js', kind: 'relative', targetPath: 'src/app.ts' },
    ]);
  });

  it('prefers an exact match and respects module-specific extensions', () => {
    const graph = sources(
      { path: 'main.ts', content: "import './a.js'; import './b.mjs'; import './c.cjs'; import './d.jsx'; import './e.mjs';" },
      ...['a.ts', 'a.js', 'b.mts', 'c.cts', 'd.tsx', 'e.cts'].map(path => ({ path, content: '' })),
    );
    expect(graph.edges.map(edge => edge.targetPath)).toEqual(['a.js', 'b.mts', 'c.cts', 'd.tsx', null]);
  });

  it('marks dynamic imports and resolves only literal paths', () => {
    const graph = sources(
      { path: 'src/main.ts', content: "import('./lazy'); import(pathFromUser);" },
      { path: 'src/lazy.ts', content: 'export const ready = true;' },
    );

    expect(graph.edges).toEqual([
      { from: 'src/main.ts', specifier: './lazy', kind: 'relative', targetPath: 'src/lazy.ts' },
    ]);
    expect(graph.dynamicImportFiles).toEqual(['src/main.ts']);
  });

  it('does not resolve paths escaping the project and rejects unsafe source paths', () => {
    const graph = sources(
      { path: 'src/main.ts', content: "import x from '../../../outside';" },
      { path: '../outside.ts', content: 'export {};' },
      { path: '/root.ts', content: 'export {};' },
      { path: 'C:/root.ts', content: 'export {};' },
      { path: 'src\\bad.ts', content: 'export {};' },
      { path: 'src/child/entry.ts', content: "import x from '../main';" },
    );

    expect(graph.rejectedPaths).toBe(4);
    expect(graph.edges.find((edge) => edge.specifier === '../../../outside')).toMatchObject({
      kind: 'unresolved-relative',
      targetPath: null,
    });
    expect(graph.edges.find((edge) => edge.specifier === '../main')).toMatchObject({
      kind: 'relative',
      targetPath: 'src/main.ts',
    });
  });

  it('enforces source-count and UTF-8 byte limits', () => {
    const graph = buildStructureGraph([
      { path: 'src/a.ts', content: '界' },
      { path: 'src/b.ts', content: 'ok' },
      { path: 'src/c.ts', content: 'export {};' },
      { path: 'README.md', content: 'outside source scope' },
    ], { maxFiles: 2, maxBytes: 6 });

    expect(graph.files).toEqual(['src/a.ts', 'src/b.ts']);
    expect(graph.analyzedBytes).toBe(5);
    expect(graph.omittedFiles).toBe(1);
  });

  it('enforces file-count and byte limits independently', () => {
    const byCount = buildStructureGraph([
      { path: 'src/a.ts', content: 'a' },
      { path: 'src/b.ts', content: 'b' },
      { path: 'src/c.ts', content: 'c' },
    ], { maxFiles: 2, maxBytes: 100 });
    const byBytes = buildStructureGraph([
      { path: 'src/a.ts', content: '界' },
      { path: 'src/b.ts', content: 'ab' },
      { path: 'src/c.ts', content: 'x' },
    ], { maxFiles: 10, maxBytes: 5 });

    expect(byCount.files).toHaveLength(2);
    expect(byCount.omittedFiles).toBe(1);
    expect(byBytes.analyzedBytes).toBe(5);
    expect(byBytes.omittedFiles).toBe(1);
  });

  it('recognizes self-cycles and leaves unrelated files out of cycle groups', () => {
    const graph = sources(
      { path: 'src/self.ts', content: "import './self';" },
      { path: 'src/isolated.ts', content: 'export {};' },
    );
    expect(graph.cycles).toEqual([['src/self.ts']]);
  });

  it('bounds dependency extraction for a source file with an excessive import list', () => {
    const imports = Array.from({ length: 230 }, (_, index) => "import './module-" + index + "';").join('\n');
    const graph = sources({ path: 'src/main.ts', content: imports });

    expect(graph.edges).toHaveLength(200);
    expect(graph.omittedEdges).toBe(30);
  });
});
