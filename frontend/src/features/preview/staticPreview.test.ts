import { describe, expect, it } from 'vitest';
import { MAX_PREVIEW_BYTES, staticPreview } from './staticPreview';

describe('staticPreview', () => {
  const document = `<!doctype html><html><head><title>页面标题</title><style>button{color:#315fae}</style></head><body>
    <main><h1>网页示例</h1><button id="start" style="background:#315fae" onclick="alert(1)">开始学习</button></main>
    <script>globalThis.manaoPreviewExecuted = true</script>
  </body></html>`;

  it('keeps sanitized markup and styles and installs only the optional picker bridge', () => {
    const result = staticPreview(document, true);
    expect(result).toContain('<style>button{color:#315fae}</style>');
    expect(result).toContain('<button id="start" style="background:#315fae">开始学习</button>');
    expect(result).toContain('manao:element-picker');
    expect(result).not.toContain('onclick');
    expect(result).not.toContain('页面标题');
    expect(result).not.toContain('globalThis.manaoPreviewExecuted');
    expect(result).toContain("default-src 'none'");
    expect(result).toContain("form-action 'none'");
  });

  it('does not include any script when the picker bridge is disabled', () => {
    const result = staticPreview(document);
    expect(result).toContain('<button id="start"');
    expect(result).not.toContain('manao:element-picker');
    expect(result).toContain("script-src 'none'");
  });

  it('rejects HTML above the UTF-8 byte budget', () => {
    expect(() => staticPreview('界'.repeat(Math.ceil(MAX_PREVIEW_BYTES / 2)))).toThrow(/256 KiB/);
  });
});
