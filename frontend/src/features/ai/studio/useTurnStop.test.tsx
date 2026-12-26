import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTurn, stopTurn } from './api';
import type { Turn } from './types';
import { useTurnStop } from './useTurnStop';

vi.mock('./api', () => ({
  getTurn: vi.fn(),
  stopTurn: vi.fn(),
}));

const turn = (overrides: Partial<Turn> = {}): Turn => ({
  id: 'turn-a', conversationId: 'conversation-a', mode: 'TASK', applyPolicy: 'REVIEW', modelId: 'model',
  expectedRevision: '1', createdAt: '2026-12-25T00:00:00Z', version: 1, state: 'RUNNING',
  prompt: 'test', reply: '', tools: [], files: [], references: [], attachmentIds: [], ...overrides,
});
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('useTurnStop', () => {
  it('deduplicates rapid clicks and publishes the server stop receipt', async () => {
    vi.mocked(stopTurn).mockResolvedValueOnce(turn({ state: 'STOPPED', version: 2 }));
    const onUpdate = vi.fn();
    const { result } = renderHook(() => useTurnStop('project', turn(), onUpdate));
    act(() => { result.current.stop(); result.current.stop(); });
    expect(stopTurn).toHaveBeenCalledExactlyOnceWith('project', 'turn-a');
    await waitFor(() => expect(onUpdate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ state: 'STOPPED' })));
    expect(result.current.stopping).toBe(false);
    expect(result.current.stopError).toBe('');
    expect(getTurn).not.toHaveBeenCalled();
  });

  it('reconciles an ambiguous stop response by reading once and never resubmits automatically', async () => {
    vi.mocked(stopTurn).mockRejectedValueOnce(new Error('secret token raw API body'));
    vi.mocked(getTurn).mockResolvedValueOnce(turn({ state: 'RUNNING', version: 2 }));
    const onUpdate = vi.fn();
    const { result } = renderHook(() => useTurnStop('project', turn(), onUpdate));
    act(() => result.current.stop());
    await waitFor(() => expect(result.current.stopError).toContain('可再次手动停止'));
    expect(getTurn).toHaveBeenCalledExactlyOnceWith('project', 'turn-a');
    expect(stopTurn).toHaveBeenCalledOnce();
    expect(result.current.stopError).not.toContain('secret token');
    expect(onUpdate).toHaveBeenCalledOnce();
    expect(result.current.stopping).toBe(false);
  });

  it('allows the owner to manually retry the same task after status reconciliation', async () => {
    vi.mocked(stopTurn)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(turn({ state: 'STOPPED', version: 3 }));
    vi.mocked(getTurn).mockResolvedValueOnce(turn({ state: 'RUNNING', version: 2 }));
    const { result } = renderHook(() => useTurnStop('project', turn(), vi.fn()));
    act(() => result.current.stop());
    await waitFor(() => expect(result.current.stopError).not.toBe(''));
    act(() => result.current.stop());
    await waitFor(() => expect(stopTurn).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.stopping).toBe(false));
    expect(result.current.stopError).toBe('');
    expect(getTurn).toHaveBeenCalledOnce();
  });

  it('does not leak raw stop or status errors when both calls fail', async () => {
    vi.mocked(stopTurn).mockRejectedValueOnce(new Error('Bearer private-secret-value'));
    vi.mocked(getTurn).mockRejectedValueOnce(new Error('apiKey=private-secret-value'));
    const { result } = renderHook(() => useTurnStop('project', turn(), vi.fn()));
    act(() => result.current.stop());
    await waitFor(() => expect(result.current.stopError).not.toBe(''));
    expect(result.current.stopError).toContain('暂时无法获取');
    expect(result.current.stopError).not.toContain('private-secret-value');
  });

  it('isolates a stop response after the active turn changes', async () => {
    const pending = deferred<Turn>();
    vi.mocked(stopTurn).mockReturnValueOnce(pending.promise);
    const onUpdate = vi.fn();
    const { result, rerender } = renderHook(({ active }) => useTurnStop('project', active, onUpdate), {
      initialProps: { active: turn() as Turn | undefined },
    });
    act(() => result.current.stop());
    rerender({ active: turn({ id: 'turn-b', conversationId: 'conversation-b' }) });
    await waitFor(() => expect(result.current.stopping).toBe(false));
    await act(async () => { pending.resolve(turn({ state: 'STOPPED', version: 2 })); await pending.promise; });
    expect(onUpdate).not.toHaveBeenCalled();
    expect(getTurn).not.toHaveBeenCalled();
  });

  it('does not publish or retain busy state after unmount', async () => {
    const pending = deferred<Turn>();
    vi.mocked(stopTurn).mockReturnValueOnce(pending.promise);
    const onUpdate = vi.fn();
    const hook = renderHook(() => useTurnStop('project', turn(), onUpdate));
    act(() => hook.result.current.stop());
    hook.unmount();
    await act(async () => { pending.resolve(turn({ state: 'STOPPED', version: 2 })); await pending.promise; });
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it('does not stop completed or missing turns and permits a manual retry after STOPPING is rechecked', async () => {
    const onUpdate = vi.fn();
    vi.mocked(stopTurn)
      .mockRejectedValueOnce(new Error('lost response'))
      .mockResolvedValueOnce(turn({ state: 'STOPPED', version: 3 }));
    vi.mocked(getTurn).mockResolvedValueOnce(turn({ state: 'STOPPING', version: 2 }));
    const { result, rerender } = renderHook(({ active }) => useTurnStop('project', active, onUpdate), {
      initialProps: { active: undefined as Turn | undefined },
    });
    act(() => result.current.stop());
    rerender({ active: turn() });
    act(() => result.current.stop());
    expect(stopTurn).toHaveBeenCalledOnce();
    await waitFor(() => expect(result.current.stopError).not.toBe(''));
    rerender({ active: turn({ state: 'STOPPING' }) });
    expect(result.current.stopping).toBe(false);
    act(() => result.current.stop());
    await waitFor(() => expect(stopTurn).toHaveBeenCalledTimes(2));
    rerender({ active: turn({ state: 'COMPLETED' }) });
    act(() => result.current.stop());
    expect(stopTurn).toHaveBeenCalledTimes(2);
  });
});
