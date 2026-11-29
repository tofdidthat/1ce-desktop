const preferenceKey = 'onece.smartRename';

export function loadSmartRenamePreference(storage: Pick<Storage, 'getItem'>): boolean {
  return storage.getItem(preferenceKey) === 'true';
}

export function saveSmartRenamePreference(storage: Pick<Storage, 'setItem'>, enabled: boolean) {
  storage.setItem(preferenceKey, String(enabled));
}

export function smartRenamePreview(
  enabled: boolean,
  projectFile: string | null,
  suggestedName: string | null | undefined,
): string | null {
  if (!projectFile) return null;
  return enabled ? (suggestedName || null) : projectFile.replace(/\.flp$/i, '');
}
