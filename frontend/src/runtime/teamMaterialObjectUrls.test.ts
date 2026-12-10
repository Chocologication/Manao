import { afterEach, expect, it, vi } from 'vitest';
import {
  createTeamMaterialObjectUrl,
  revokeAllTeamMaterialObjectUrls,
  revokeTeamMaterialObjectUrl,
} from './teamMaterialObjectUrls';

afterEach(() => {
  revokeAllTeamMaterialObjectUrls();
  vi.unstubAllGlobals();
});

it('tracks a created material URL and revokes it once', () => {
  const createObjectURL = vi.fn(() => 'blob:material-1');
  const revokeObjectURL = vi.fn();
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL }));

  const url = createTeamMaterialObjectUrl(new Blob(['image']));
  revokeTeamMaterialObjectUrl(url);
  revokeTeamMaterialObjectUrl(url);

  expect(createObjectURL).toHaveBeenCalledOnce();
  expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith(url);
});

it('revokes every active material URL on session cleanup', () => {
  let sequence = 0;
  const createObjectURL = vi.fn(() => `blob:material-${++sequence}`);
  const revokeObjectURL = vi.fn();
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL }));

  createTeamMaterialObjectUrl(new Blob(['first']));
  createTeamMaterialObjectUrl(new Blob(['second']));
  revokeAllTeamMaterialObjectUrls();
  revokeAllTeamMaterialObjectUrls();

  expect(revokeObjectURL.mock.calls).toEqual([['blob:material-1'], ['blob:material-2']]);
});
