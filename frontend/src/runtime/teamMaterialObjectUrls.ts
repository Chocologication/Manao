const activeObjectUrls = new Set<string>();

export function createTeamMaterialObjectUrl(blob: Blob): string {
  const objectUrl = URL.createObjectURL(blob);
  activeObjectUrls.add(objectUrl);
  return objectUrl;
}

export function revokeTeamMaterialObjectUrl(objectUrl: string): void {
  if (!activeObjectUrls.delete(objectUrl)) return;
  try {
    URL.revokeObjectURL(objectUrl);
  } catch {
    // Release the remaining session URLs even if one browser revoke fails.
  }
}

export function revokeAllTeamMaterialObjectUrls(): void {
  const objectUrls = [...activeObjectUrls];
  activeObjectUrls.clear();
  for (const objectUrl of objectUrls) {
    try {
      URL.revokeObjectURL(objectUrl);
    } catch {
      // One unavailable URL must not prevent revoking the rest.
    }
  }
}
