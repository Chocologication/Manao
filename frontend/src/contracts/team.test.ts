import { expect, it } from 'vitest';
import { parseTeamMaterialStructuredPreview, validateTeamMaterialFile } from './team';

it.each(['photo.jpg', 'photo.JPEG', 'guide.pdf', 'guide.docx', 'grades.xlsx'])(
  'accepts %s at the 8 MiB upload limit',
  (name) => {
    expect(validateTeamMaterialFile({ name, size: 8 * 1024 * 1024 })).toBeNull();
  },
);

it('rejects unsupported final extensions', () => {
  expect(validateTeamMaterialFile({ name: 'guide.pdf.exe', size: 10 })).toBe('TEAM_MATERIAL_UNSUPPORTED');
});

it('rejects files over the upload limit', () => {
  expect(validateTeamMaterialFile({ name: 'guide.pdf', size: 8 * 1024 * 1024 + 1 }))
    .toBe('TEAM_MATERIAL_TOO_LARGE');
});

it('parses DOCX preview paragraphs and tables without changing their text', () => {
  expect(parseTeamMaterialStructuredPreview({
    kind: 'DOCX',
    blocks: [
      { type: 'paragraph', text: '<b>plain text</b>' },
      { type: 'table', rows: [['name', 'value'], ['student', '1']] },
    ],
    truncated: true,
  })).toEqual({
    kind: 'DOCX',
    blocks: [
      { type: 'paragraph', text: '<b>plain text</b>' },
      { type: 'table', rows: [['name', 'value'], ['student', '1']] },
    ],
    truncated: true,
  });
});

it('parses XLSX sheets with per-sheet and overall truncation flags', () => {
  expect(parseTeamMaterialStructuredPreview({
    kind: 'XLSX',
    sheets: [{ name: 'Grades', rows: [['Student', 'Score'], ['Ana', '100']], truncated: true }],
    truncated: false,
  })).toEqual({
    kind: 'XLSX',
    sheets: [{ name: 'Grades', rows: [['Student', 'Score'], ['Ana', '100']], truncated: true }],
    truncated: false,
  });
});

it('accepts DOCX tables larger than the XLSX per-sheet row limit', () => {
  const rows = Array.from({ length: 201 }, (_, index) => [`Row ${index + 1}`]);
  const preview = { kind: 'DOCX', blocks: [{ type: 'table', rows }], truncated: false };

  expect(parseTeamMaterialStructuredPreview(preview)).toEqual(preview);
});

it('rejects a structured preview beyond the backend JSON byte budget', () => {
  const preview = {
    kind: 'DOCX',
    blocks: Array.from({ length: 3000 }, () => ({ type: 'paragraph', text: 'x'.repeat(100) })),
    truncated: false,
  };

  expect(() => parseTeamMaterialStructuredPreview(preview)).toThrow('Invalid team material preview response');
});

it.each([
  null,
  [],
  { kind: 'HTML', blocks: [], truncated: false },
  { kind: 'DOCX', blocks: [{ type: 'script', text: 'ignored' }], truncated: false },
  { kind: 'DOCX', blocks: [{ type: 'paragraph', text: 12 }], truncated: false },
  { kind: 'DOCX', blocks: [{ type: 'table', rows: [['valid'], [null]] }], truncated: false },
  { kind: 'DOCX', blocks: [], truncated: 'false' },
  { kind: 'DOCX', blocks: [], truncated: false, markup: '<script />' },
  { kind: 'XLSX', sheets: [{ name: '', rows: [], truncated: false }], truncated: false },
  { kind: 'XLSX', sheets: [], truncated: false },
  { kind: 'XLSX', sheets: [{ name: 'Sheet', rows: [[2]], truncated: false }], truncated: false },
  { kind: 'XLSX', sheets: [{ name: 'Sheet', rows: [], truncated: false, formulas: ['=1+1'] }], truncated: false },
])('rejects malformed structured preview %j', (payload) => {
  expect(() => parseTeamMaterialStructuredPreview(payload)).toThrow('Invalid team material preview response');
});
