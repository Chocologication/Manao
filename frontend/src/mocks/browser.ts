import { setupWorker } from 'msw/browser';
import { handlers } from './handlers';
import { runLogsSocketHandler } from './runSocket';
import { terminalSocketHandler } from './terminalSocket';
import { setMockWebDemoEnabled } from './state';

export const worker = setupWorker(...handlers, runLogsSocketHandler, terminalSocketHandler);

export async function startMockWorker(): Promise<void> {
  setMockWebDemoEnabled(import.meta.env?.VITE_MANAO_WEB_DEMO === 'true');
  if (import.meta.env?.VITE_AI_UI_FIXTURE === 'true') {
    const { aiUiHandlers } = await import('./aiUiFixture');
    worker.use(...aiUiHandlers);
  }
  await worker.start({
    onUnhandledRequest: 'bypass',
    serviceWorker: {
      url: '/mockServiceWorker.js',
    },
  });
}
