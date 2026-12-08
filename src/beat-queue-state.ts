import { emit } from '@tauri-apps/api/event';

export type BeatFolder = {
  kind?: 'project' | 'audio';
  audioFile?: string | null;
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
export const BEAT_QUEUE_SOURCE = globalThis.crypto.randomUUID();
export type BeatQueueUpdate = { folders: BeatFolder[]; source?: string };
export const isOwnQueueUpdate = (update: BeatQueueUpdate) => update.source === BEAT_QUEUE_SOURCE;
export function receiveBeatQueue(current: BeatFolder[], update: BeatQueueUpdate): BeatFolder[] {
  return isOwnQueueUpdate(update) || JSON.stringify(current) === JSON.stringify(update.folders) ? current : update.folders;
}
export type QueueActionState = { queue: string; rename: boolean; export: boolean; exporting: boolean; findKey?: boolean; analyzing?: boolean; busy?: boolean; mode?: 'export' | 'upload'; upload?: boolean; uploading?: boolean; connected?: boolean; error: string | null };

export const isAudioBeat = (beat: BeatFolder) => beat.kind === 'audio';
export const exportableBeat = (beat: BeatFolder) => !isAudioBeat(beat) && beat.state === 'ready' && !!beat.projectFile;
export const analyzableBeat = (beat: BeatFolder) => isAudioBeat(beat) && beat.state === 'ready';

// Windows paths are case insensitive; the native scanner also canonicalizes them.
export function mergeQueuePaths(current: string[], added: string[]): string[] {
  const seen = new Set<string>();
  return [...current, ...added].filter(path => {
    const key = path.replace(/\\/g, '/').replace(/^\/\/\?\/UNC\//i, '//').replace(/^\/\/\?\//, '').replace(/\/$/, '').toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function readBeatQueue(): BeatFolder[] {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(BEAT_QUEUE_STORAGE_KEY) || '[]');
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is BeatFolder => !!item && typeof item === 'object' &&
      typeof item.folder === 'string' && typeof item.folderName === 'string' &&
      (item.kind === undefined || item.kind === 'project' || item.kind === 'audio') &&
      ['ready', 'missing', 'multiple', 'invalid'].includes(item.state)).slice(0, 250);
  } catch { return []; }
}

export async function publishBeatQueue(folders: BeatFolder[]) {
  try { window.localStorage.setItem(BEAT_QUEUE_STORAGE_KEY, JSON.stringify(folders)); } catch { /* keep in-memory queue */ }
  try { await emit(BEAT_QUEUE_EVENT, { folders, source: BEAT_QUEUE_SOURCE }); } catch { /* browser preview or closed peer */ }
}

export function canRunQueueAction(action: 'rename' | 'export' | 'findKey' | 'upload' | 'cancel', state: QueueActionState, queue: string): boolean {
  if (action === 'cancel') return state.exporting || !!state.analyzing || !!state.uploading;
  if (state.queue !== queue || state.exporting || state.analyzing || state.uploading || state.busy) return false;
  return action === 'rename' ? state.rename : action === 'findKey' ? !!state.findKey : action === 'upload' ? !!state.upload : state.export;
}
