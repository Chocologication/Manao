import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { getTurn, stopTurn } from './api';
import { isActive, type Turn } from './types';

const STOP_UNCONFIRMED = '停止请求未确认，已重新检查任务状态。任务仍在执行，可再次手动停止。';
const STOP_CHECK_FAILED = '停止请求未确认，暂时无法获取任务状态。请稍后重试，不要重复提交任务。';

export function useTurnStop(projectId: string, active: Turn | undefined, onUpdate: (turn: Turn) => void) {
  const activeId = active?.id ?? null;
  const conversationId = active?.conversationId ?? null;
  const scope = [projectId, conversationId ?? '', activeId ?? ''].join('\0');
  const currentScope = useRef(scope);
  const inFlight = useRef<symbol | null>(null);
  const [stopping, setStopping] = useState(false);
  const [stopError, setStopError] = useState('');

  useLayoutEffect(() => {
    currentScope.current = scope;
    inFlight.current = null;
    setStopping(false);
    setStopError('');
    return () => {
      if (currentScope.current === scope) {
        currentScope.current = '';
        inFlight.current = null;
      }
    };
  }, [scope]);

  const stop = useCallback(() => {
    if (!projectId || !activeId || !conversationId || !active || !isActive(active)
      || inFlight.current !== null) return;

    const requestToken = Symbol('turn-stop');
    const current = () => currentScope.current === scope && inFlight.current === requestToken;
    inFlight.current = requestToken;
    setStopping(true);
    setStopError('');

    void (async () => {
      try {
        let latest: Turn;
        let receivedStopResponse = false;
        try {
          latest = await stopTurn(projectId, activeId);
          if (latest.id !== activeId || latest.conversationId !== conversationId) throw new Error('Stop identity mismatch');
          receivedStopResponse = true;
        } catch {
          if (!current()) return;
          // A lost POST response is ambiguous; reconcile by reading only.
          try {
            latest = await getTurn(projectId, activeId);
            if (latest.id !== activeId || latest.conversationId !== conversationId) throw new Error('Turn identity mismatch');
          } catch {
            if (current()) setStopError(STOP_CHECK_FAILED);
            return;
          }
        }
        if (!current()) return;
        onUpdate(latest);
        if (!receivedStopResponse && isActive(latest)) setStopError(STOP_UNCONFIRMED);
      } finally {
        if (current()) {
          inFlight.current = null;
          setStopping(false);
        }
      }
    })();
  }, [projectId, activeId, conversationId, active, onUpdate, scope]);

  return { stop, stopping, stopError };
}
