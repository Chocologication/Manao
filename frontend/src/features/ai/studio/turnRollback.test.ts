import { describe, expect, it } from 'vitest';
import type { Turn } from './types';
import { canRollbackTurn, getExpectedAppliedContent, getTurnRollbackFiles } from './turnRollback.ts';

const file: Turn['files'][number] = {
  path: 'src/App.tsx',
  before: 'first\nold\nlast\n',
  after: 'first\nnew\nlast\nadded\n',
  beforeSha256: 'before',
  hunks: [
    { id: 'replace', start: 1, before: ['old'], after: ['new'] },
    { id: 'append', start: 3, before: [], after: ['added'] },
  ],
};
const createdFile: Turn['files'][number] = {
  path: 'src/New.tsx', before: null, after: 'one\ntwo',
  beforeSha256: null, hunks: [{ id: 'new-file', start: 0, before: [], after: ['one', 'two'] }],
};
const turn = (overrides: Partial<Turn> = {}): Turn => ({
  id: 'turn', conversationId: 'conversation', version: 1, mode: 'TASK', applyPolicy: 'REVIEW', modelId: 'model',
  prompt: 'change file', reply: 'done', state: 'REVIEW', expectedRevision: '1', createdAt: '2026-12-25T00:00:00Z',
  attachmentIds: [], references: [], tools: [], files: [file], task: {
    taskId: 'task', state: 'COMPLETED', workspaceRevision: '3', writesLocked: false,
    progress: [], changedPaths: ['src/App.tsx'], summary: 'done', failureCode: null,
  },
  application: { state: 'COMPLETED', requestId: 'apply', hunkIds: ['replace', 'append'], workspaceRevision: '4' },
  ...overrides,
});

describe('turnRollback', () => {
  it('distinguishes an empty file from a newly created file following StudioDiff.lines', () => {
    const existing = { ...createdFile, before: '', beforeSha256: 'before' };
    const restored = getTurnRollbackFiles(turn({ files: [existing], application: {
      state: 'COMPLETED', hunkIds: ['new-file'], workspaceRevision: '4',
    } }));
    expect(restored[0]).toMatchObject({ expectedAppliedContent: 'one\ntwo', rollbackContent: '' });
    expect(canRollbackTurn(turn({ files: [{ ...file, after: 'tampered' }] }))).toBe(false);
  });
  it('reconstructs complete and partial applied content without losing blank lines or final newline', () => {
    expect(getExpectedAppliedContent(file, ['replace', 'append'])).toBe('first\nnew\nlast\nadded\n');
    expect(getExpectedAppliedContent(file, ['replace'])).toBe('first\nnew\nlast\n');
  });

  it('preserves blank lines and rejects duplicate, empty, unknown, overlapping, and malformed hunk evidence', () => {
    const blank: Turn['files'][number] = {
      ...file, before: 'a\n\nb', hunks: [{ id: 'blank', start: 1, before: [''], after: ['x'] }],
    };
    expect(getExpectedAppliedContent(blank, ['blank'])).toBe('a\nx\nb');
    expect(() => getExpectedAppliedContent(file, [])).toThrow();
    expect(() => getExpectedAppliedContent(file, ['replace', 'replace'])).toThrow();
    expect(() => getExpectedAppliedContent(file, ['missing'])).toThrow();
    expect(() => getExpectedAppliedContent({ ...file, hunks: [
      { id: 'one', start: 1, before: ['old'], after: ['first'] },
      { id: 'two', start: 1, before: ['old'], after: ['second'] },
    ] }, ['one', 'two'])).toThrow();
    expect(() => getExpectedAppliedContent({ ...file, hunks: [
      { id: 'one', start: 1, before: ['old', 'last'], after: ['first'] },
      { id: 'two', start: 2, before: ['last'], after: ['second'] },
    ] }, ['one', 'two'])).toThrow(/重叠/);
  });

  it('lists only receipt-backed files and requires all new-file hunks before allowing deletion', () => {
    expect(getTurnRollbackFiles(turn({ files: [file, createdFile] })).map(item => item.path)).toEqual(['src/App.tsx']);
    const added = turn({ files: [createdFile], application: { state: 'COMPLETED', hunkIds: ['new-file'], workspaceRevision: '4' } });
    expect(getTurnRollbackFiles(added)[0]).toMatchObject({
      path: 'src/New.tsx', expectedAppliedContent: 'one\ntwo', rollbackContent: null,
    });
    expect(() => getTurnRollbackFiles(turn({
      files: [{ ...createdFile, hunks: [
        ...createdFile.hunks, { id: 'other', start: 2, before: [], after: ['three'] },
      ] }],
      application: { state: 'COMPLETED', hunkIds: ['new-file'], workspaceRevision: '4' },
    }))).toThrow(/部分应用/);
  });

  it.each([
    ['automatic apply', { applyPolicy: 'AUTO' } as Partial<Turn>],
    ['running turn', { state: 'RUNNING' } as Partial<Turn>],
    ['missing task settlement', { task: undefined } as Partial<Turn>],
    ['write lock', { task: { ...turn().task!, writesLocked: true } } as Partial<Turn>],
    ['unsettled application', { application: { state: 'APPLYING', hunkIds: ['replace'], workspaceRevision: '4' } } as Partial<Turn>],
    ['missing revision', { application: { state: 'COMPLETED', hunkIds: ['replace'], workspaceRevision: '' } } as Partial<Turn>],
    ['unknown receipt hunk', { application: { state: 'COMPLETED', hunkIds: ['unknown'], workspaceRevision: '4' } } as Partial<Turn>],
    ['unsafe path', { files: [{ ...file, path: '../outside' }] } as Partial<Turn>],
  ])('fails closed for %s', (_name, overrides) => {
    expect(canRollbackTurn(turn(overrides))).toBe(false);
  });
});
