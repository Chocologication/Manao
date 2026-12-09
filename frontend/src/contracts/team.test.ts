import { expect, it } from 'vitest';
import { validateTeamMaterialFile } from './team';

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
