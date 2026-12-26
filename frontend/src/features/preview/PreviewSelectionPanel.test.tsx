import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ELEMENT_SELECTION_MESSAGE_TYPE,
  MAX_ELEMENT_SELECTION_MESSAGE_BYTES,
  parsePreviewElementSelection,
  parseTrustedPreviewMessage,
  validatePreviewEndpoint,
  type PreviewElementSelection,
} from './elementSelection';
import { PreviewSelectionPanel } from './PreviewSelectionPanel';

afterEach(cleanup);

const ORIGIN = 'https://preview.manao.test';
const SESSION = '0123456789abcdef0123456789abcdef';
const validSelection: PreviewElementSelection = {
  type: ELEMENT_SELECTION_MESSAGE_TYPE,
  version: 1,
  sessionId: SESSION,
  tag: 'button',
  selector: 'main > button.primary:nth-of-type(1)',
  pathname: '/settings/profile',
  text: '保存',
};

describe('preview selection message contract', () => {
  it('accepts a bounded, simple selector payload and trims display text', () => {
    expect(parsePreviewElementSelection({ ...validSelection, text: '  保存\n设置  ' })).toEqual({
      ...validSelection,
      text: '保存 设置',
    });
  });

  it.each([
    ['unexpected property', { ...validSelection, html: '<script>' }],
    ['large payload', { ...validSelection, text: 'x'.repeat(MAX_ELEMENT_SELECTION_MESSAGE_BYTES) }],
    ['invalid selector', { ...validSelection, selector: 'button, body *' }],
    ['mismatched selector', { ...validSelection, selector: 'section > p' }],
    ['script-shaped path', { ...validSelection, pathname: '/' + 'x'.repeat(235) + '?' }],
    ['bad percent escape', { ...validSelection, pathname: '/h%' }],
    ['invalid path', { ...validSelection, pathname: '/private?token=secret' }],
    ['invalid tag', { ...validSelection, tag: 'script><img' }],
    ['control character', { ...validSelection, text: 'hello\u0000world' }],
    ['invalid session', { ...validSelection, sessionId: 'old' }],
  ])('rejects %s', (_label, payload) => {
    expect(parsePreviewElementSelection(payload)).toBeNull();
  });

  it('requires both the exact iframe WindowProxy and exact origin', () => {
    const expectedWindow = {} as Window;
    const event = { source: expectedWindow, origin: ORIGIN, data: validSelection };
    expect(parseTrustedPreviewMessage(event, expectedWindow, ORIGIN, SESSION)).toEqual(validSelection);
    expect(parseTrustedPreviewMessage({ ...event, source: {} as Window }, expectedWindow, ORIGIN, SESSION)).toBeNull();
    expect(parseTrustedPreviewMessage({ ...event, origin: 'null' }, expectedWindow, ORIGIN, SESSION)).toBeNull();
    expect(parseTrustedPreviewMessage(event, expectedWindow, ORIGIN, SESSION + 'stale')).toBeNull();
  });
});

describe('validatePreviewEndpoint', () => {
  it('requires an independently hosted, explicitly trusted preview origin', () => {
    expect(validatePreviewEndpoint('https://preview.manao.test/app', null, 'https://manao.test').ok).toBe(false);
    expect(validatePreviewEndpoint('https://preview.manao.test/app', ORIGIN, 'https://manao.test')).toMatchObject({ ok: true, origin: ORIGIN });
  });

  it.each([
    ['same origin', 'https://manao.test/preview', 'https://manao.test'],
    ['same hostname with another port', 'https://manao.test:30081/app', 'https://manao.test'],
    ['mixed content', 'http://preview.manao.test/app', 'http://preview.manao.test'],
    ['source mismatch', 'https://other.test/app', ORIGIN],
    ['non-web scheme', 'javascript:alert(1)', 'javascript:'],
    ['credentials', 'https://user:pass@preview.manao.test/app', ORIGIN],
    ['null endpoint', null, ORIGIN],
  ])('blocks %s', (_label, endpoint, trusted) => {
    expect(validatePreviewEndpoint(endpoint, trusted, 'https://manao.test').ok).toBe(false);
  });

  it('rejects a trusted endpoint that reuses the workbench hostname on another port', () => {
    expect(validatePreviewEndpoint('https://manao.test:30081/app', 'https://manao.test:30081', 'https://manao.test').ok).toBe(false);
  });
});

describe('PreviewSelectionPanel', () => {
  it('shows why selection is unavailable until a dedicated trusted proxy is configured', () => {
    const onSelection = vi.fn();
    render(<PreviewSelectionPanel projectId="p1" runId="r1" endpointUrl="https://service.test" onSelection={onSelection} />);
    expect(screen.getByRole('button', { name: '开始选取' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('未确认项目预览来源');
    expect(screen.queryByTitle('独立来源的项目预览')).not.toBeInTheDocument();
    expect(onSelection).not.toHaveBeenCalled();
  });

  it('does not embed an endpoint that shares the workbench origin', () => {
    render(<PreviewSelectionPanel projectId="p1" runId="r1" endpointUrl={window.location.origin + '/app'} trustedPreviewOrigin={window.location.origin} onSelection={vi.fn()} />);
    expect(screen.getByRole('status')).toHaveTextContent('与工作台共用主机');
    expect(screen.queryByTitle('独立来源的项目预览')).not.toBeInTheDocument();
  });

  it('sends an explicit start command and accepts only the active frame and run session', () => {
    const onSelection = vi.fn();
    render(<PreviewSelectionPanel projectId="p1" runId="r1" staticDocument="<p>controlled</p>" onSelection={onSelection} />);
    const frame = screen.getByTitle('独立来源的项目预览') as HTMLIFrameElement;
    expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
    expect(frame).toHaveAttribute('srcdoc', '<p>controlled</p>');
    const postMessage = vi.spyOn(frame.contentWindow!, 'postMessage');
    fireEvent.click(screen.getByRole('button', { name: '开始选取' }));
    expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({
      type: 'manao:element-picker', active: true, parentOrigin: window.location.origin,
    }), '*');
    const activeSessionId = (postMessage.mock.calls[0]?.[0] as { sessionId: string }).sessionId;
    const currentSelection = { ...validSelection, sessionId: activeSessionId };

    act(() => {
      window.dispatchEvent(new MessageEvent('message', { source: frame.contentWindow, origin: 'null', data: { ...validSelection, sessionId: 'ffffffffffffffffffffffffffffffff' } }));
      window.dispatchEvent(new MessageEvent('message', { source: {} as Window, origin: 'null', data: currentSelection }));
    });
    expect(onSelection).not.toHaveBeenCalled();

    act(() => window.dispatchEvent(new MessageEvent('message', { source: frame.contentWindow, origin: 'null', data: currentSelection })));
    expect(onSelection).toHaveBeenCalledWith(expect.objectContaining({
      projectId: 'p1', runId: 'r1', endpointOrigin: 'null', selector: validSelection.selector,
    }));
    expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({
      type: 'manao:element-picker', active: false, parentOrigin: window.location.origin,
    }), '*');
    expect(screen.getByRole('button', { name: '开始选取' })).toBeEnabled();
    act(() => window.dispatchEvent(new MessageEvent('message', { source: frame.contentWindow, origin: 'null', data: currentSelection })));
    expect(onSelection).toHaveBeenCalledTimes(1);
  });

  it('stops accepting selections after selection mode ends', () => {
    const onSelection = vi.fn();
    render(<PreviewSelectionPanel projectId="p1" runId="r1" staticDocument="<p>controlled</p>" onSelection={onSelection} />);
    const frame = screen.getByTitle('独立来源的项目预览') as HTMLIFrameElement;
    const postMessage = vi.spyOn(frame.contentWindow!, 'postMessage');
    fireEvent.click(screen.getByRole('button', { name: '开始选取' }));
    fireEvent.click(screen.getByRole('button', { name: '退出选取' }));
    const activeSessionId = (postMessage.mock.calls[0]?.[0] as { sessionId: string }).sessionId;
    act(() => window.dispatchEvent(new MessageEvent('message', { source: frame.contentWindow, origin: 'null', data: { ...validSelection, sessionId: activeSessionId } })));
    expect(onSelection).not.toHaveBeenCalled();
  });

  it('uses a separate-origin bridge only when an exact trusted origin is configured', () => {
    const onSelection = vi.fn();
    render(<PreviewSelectionPanel projectId="p1" runId="r1" endpointUrl={ORIGIN + '/app'} trustedPreviewOrigin={ORIGIN} onSelection={onSelection} />);
    const frame = screen.getByTitle('独立来源的项目预览') as HTMLIFrameElement;
    expect(frame).toHaveAttribute('sandbox', 'allow-scripts allow-same-origin');
    const postMessage = vi.spyOn(frame.contentWindow!, 'postMessage');
    fireEvent.click(screen.getByRole('button', { name: '开始选取' }));
    const sessionId = (postMessage.mock.calls[0]![0] as { sessionId: string }).sessionId;
    expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ active: true }), ORIGIN);
    const data = { ...validSelection, sessionId };
    act(() => window.dispatchEvent(new MessageEvent('message', { source: frame.contentWindow, origin: 'null', data })));
    expect(onSelection).not.toHaveBeenCalled();
    act(() => window.dispatchEvent(new MessageEvent('message', { source: frame.contentWindow, origin: ORIGIN, data })));
    expect(onSelection).toHaveBeenCalledWith(expect.objectContaining({ endpointOrigin: ORIGIN }));
  });

  it('drops the previous frame and session when a new run starts', () => {
    const onSelection = vi.fn();
    const props = { projectId: 'p1', staticDocument: '<p>controlled</p>', onSelection };
    const { rerender } = render(<PreviewSelectionPanel {...props} runId="r1" />);
    const oldWindow = (screen.getByTitle('独立来源的项目预览') as HTMLIFrameElement).contentWindow!;
    const postMessage = vi.spyOn(oldWindow, 'postMessage');
    fireEvent.click(screen.getByRole('button', { name: '开始选取' }));
    const sessionId = (postMessage.mock.calls[0]![0] as { sessionId: string }).sessionId;
    rerender(<PreviewSelectionPanel {...props} runId="r2" />);
    expect(screen.getByRole('button', { name: '开始选取' })).toBeEnabled();
    act(() => window.dispatchEvent(new MessageEvent('message', { source: oldWindow, origin: 'null', data: { ...validSelection, sessionId } })));
    expect(onSelection).not.toHaveBeenCalled();
  });
});
