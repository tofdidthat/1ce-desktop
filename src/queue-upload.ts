// Queue mode: Export renders FL projects; Upload sends ready audio to a destination.
// For now the only upload destination is the private 1CE Library.
import type { BeatFolder } from './beat-queue-state';

export type QueueMode = 'export' | 'upload';
export type UploadDraft = { audio: string; stems: string; title: string; project: string };
export type UploadDestination = { id: '1ce'; label: string; detail: string };
export const UPLOAD_DESTINATIONS: readonly UploadDestination[] = [{ id: '1ce', label: '1CE Library', detail: 'Private' }];
export const QUEUE_MODE_KEY = 'onece.queueMode';

export function readQueueMode(): QueueMode {
  try { return window.localStorage.getItem(QUEUE_MODE_KEY) === 'upload' ? 'upload' : 'export'; } catch { return 'export'; }
}

export function writeQueueMode(mode: QueueMode) {
  try { window.localStorage.setItem(QUEUE_MODE_KEY, mode); } catch { /* storage unavailable */ }
}

type Delivery = { finalName: string; destinations: string[]; uploadReady: boolean } | null | undefined;
export type QueueUploadItem = { audio: string; stems: string | null; title: string };

const fileName = (path: string) => path.split(/[\\/]/).at(-1)?.toLowerCase() || '';

// Audio already on disk that can go to the 1CE: a standalone WAV/MP3, or the verified master of an exported project.
export function queueUploadItem(beat: BeatFolder, title: string, delivery?: Delivery): QueueUploadItem | null {
  const name = title.trim();
  if (!name || beat.state !== 'ready') return null;
  if (beat.kind === 'audio') return /\.(mp3|wav)$/i.test(beat.folder) ? { audio: beat.folder, stems: null, title: name } : null;
  if (!delivery?.uploadReady) return null;
  const finalName = delivery.finalName.toLowerCase();
  const audio = delivery.destinations.filter(path => /\.(mp3|wav)$/i.test(path));
  const master = audio.find(path => fileName(path) === `${finalName}.mp3`) || audio.find(path => fileName(path) === `${finalName}.wav`);
  if (!master) return null;
  const stems = delivery.destinations.find(path => /\.zip$/i.test(path)) || null;
  return { audio: master, stems, title: delivery.finalName || name };
}

export type UploadJob = { state: 'queued' | 'uploading' | 'done' | 'error'; message: string };

export function uploadJobLabel(job: UploadJob): { tone: 'render' | 'disk' | 'error' | 'idle'; label: string } {
  if (job.state === 'uploading') return { tone: 'render', label: 'Uploading to 1CE' };
  if (job.state === 'done') return { tone: 'disk', label: job.message || 'In 1CE Library' };
  if (job.state === 'error') return { tone: 'error', label: 'Upload failed' };
  return { tone: 'idle', label: 'Waiting to upload' };
}
