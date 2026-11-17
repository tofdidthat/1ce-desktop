import { emit } from '@tauri-apps/api/event';

export type BeatFolder = {
  folder: string;
  folderName: string;
  projectFile: string | null;
  projectCount: number;
  state: 'ready' | 'missing' | 'multiple' | 'invalid';
  detail: string;
  bpm?: number | null;
  bpmSource?: string | null;
  bpmWarning?: string | null;
  namePreview?: string | null;
  missingKey?: boolean;
  needsTempoReview?: boolean;
  displayName?: string;
  keyHint?: string;
};

export const BEAT_QUEUE_STORAGE_KEY = 'onece.beatQueue.v1';
export const BEAT_QUEUE_EVENT = 'beat-queue-sync';
export const QUEUE_ACTION = 'beat-queue-action';
export const QUEUE_ACTION_STATE = 'beat-queue-action-state';
export type QueueActionState = { queue: string; rename: boolean; export: boolean; exporting: boolean; error: string | null };

export function readBeatQueue(): BeatFolder[] {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(BEAT_QUEUE_STORAGE_KEY) || '[]');
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is BeatFolder => !!item && typeof item === 'object' &&
      typeof item.folder === 'string' && typeof item.folderName === 'string' &&
      ['ready', 'missing', 'multiple', 'invalid'].includes(item.state)).slice(0, 250);
  } catch { return []; }
}

export async function publishBeatQueue(folders: BeatFolder[]) {
  try { window.localStorage.setItem(BEAT_QUEUE_STORAGE_KEY, JSON.stringify(folders)); } catch { /* keep in-memory queue */ }
  try { await emit(BEAT_QUEUE_EVENT, { folders }); } catch { /* browser preview or closed peer */ }
}

export function canRunQueueAction(action: 'rename' | 'export' | 'cancel', state: QueueActionState, queue: string): boolean {
  if (action === 'cancel') return state.exporting;
  if (state.queue !== queue || state.exporting) return false;
  return action === 'rename' ? state.rename : state.export;
}
