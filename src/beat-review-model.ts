import type { BeatFolder } from './beat-queue-state';
import type { DeliveryReceipt } from './DeliveryPanel';
import type { UploadDraft } from './queue-upload';

export type Project = { id: string; name: string };
export type Track = { id: string; group: string; name: string; path: string; parentId: string | null; created: number; modified: number };
export type Catalog = { tracks: Track[]; folders: { id: string; path: string }[] };
export type Local = { folderName: string; projectFile: string | null; audioFiles: string[]; bpm: number | null; needsTempoReview: boolean };
export type Operation = 'rename_local' | 'rename_samply' | 'upload_samply';
export type Outcome = { newPath: string | null; oldAudio: string | null; newAudio: string | null; newFile: string | null };
export type Preview = { id: string; revision: string; beatId: string; operation: Operation; before: string[]; after: string[] };

const titles = [
  'Afterglow', 'Amber Skyline', 'Blue Hour', 'Broken Compass', 'Burning Signal', 'Cold Orbit',
  'Copper Rain', 'Daybreak', 'Distant Echo', 'Dust Circuit', 'Eastbound', 'Empty Avenue',
  'False Dawn', 'Fields of Glass', 'Fire Escape', 'Frost Line', 'Ghost Station', 'Golden Static',
  'Half Light', 'Hidden Current', 'High Tide', 'Hollow Veil', 'Idle City', 'Iron Bloom',
  'Jetstream', 'Last Lantern', 'Late Arrival', 'Lunar Drift', 'Midnight Ferry', 'Moon Garden',
  'Neon Haze', 'Nightfall', 'North Wind', 'Open Water', 'Out of Reach', 'Paper Trail',
  'Quiet Thunder', 'Radio Mirage', 'Red Horizon', 'Riverbed', 'Sandglass', 'Shallow Sky',
  'Silver Current', 'Slow Motion', 'Soft Collision', 'Solar Flare', 'Stillwater', 'Streetlight',
  'Summer Ash', 'Tidal Ghost', 'Twilight Run', 'Underpass', 'Violet Glass', 'Westward',
  'Wild Signal', 'Winter Arcade', 'Wrong Turn', 'Zero Hour',
];

export function readReviewPreference<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem('onece.beatReview.' + key) ?? 'null') ?? fallback; }
  catch { return fallback; }
}

export function writeReviewPreference(key: string, value: unknown) {
  try { localStorage.setItem('onece.beatReview.' + key, JSON.stringify(value)); }
  catch { /* The review remains usable without persistent preferences. */ }
}

export function audioStem(name: string): string {
  return name.replace(/\.(mp3|wav|flp)$/i, '');
}

export function reviewTitleKey(title: string): string {
  return audioStem(title).trim().toLowerCase()
    .replace(/^@?(0xthf|tofdidthat)\s+/, '')
    .replace(/\s+@\S+$/, '')
    .replace(/\s+\d{2,3}(?:\.\d+)?(?:\s*bpm)?(?:\s+[a-g][#b]?(?:m|maj|minor|major)?)?$/, '')
    .replace(/\s+/g, ' ');
}

export function metadataOnly(title: string): boolean {
  const name = reviewTitleKey(title);
  if (!name) return true;
  const parts = name.split(' ');
  return parts.every(part => /^(?:\d{2,3}(?:\.\d+)?(?:bpm)?|bpm|[a-g][#b]?(?:m|maj|minor|major)?)$/i.test(part));
}

export function generatedTitle(beatId: string, assigned: Record<string, string>, existing: string[]): string {
  if (assigned[beatId]) return assigned[beatId];
  const used = new Set([...existing, ...Object.values(assigned)].map(reviewTitleKey));
  const hash = [...beatId].reduce((value, char) => (Math.imul(value, 31) + char.charCodeAt(0)) >>> 0, 0);
  for (let offset = 0; offset <= used.size; offset++) {
    const index = (hash % titles.length) + offset;
    const base = titles[index % titles.length];
    const round = Math.floor(index / titles.length);
    const title = round ? base + ' ' + titles[(round - 1) % titles.length] + (round > titles.length ? ' ' + Math.ceil(round / titles.length) : '') : base;
    if (!used.has(reviewTitleKey(title))) return title;
  }
  throw new Error('Could not find an unused beat title.');
}

export function latestTracks(catalog: Catalog): Track[] {
  const groups = new Map<string, Track>();
  for (const track of catalog.tracks) {
    const prior = groups.get(track.group);
    if (!prior || track.created > prior.created || (track.created === prior.created && track.id < prior.id)) groups.set(track.group, track);
  }
  return [...groups.values()];
}

export function matchedGroup(catalog: Catalog, aliases: string[]): string {
  const names = new Set(aliases.filter(alias => alias && !metadataOnly(alias)).map(reviewTitleKey));
  const groups = new Set(catalog.tracks.filter(track => {
    const path = track.path.split(' / ');
    const stack = track.group !== track.id ? path.at(-2) : undefined;
    return names.has(reviewTitleKey(track.name)) || (stack && names.has(reviewTitleKey(stack)));
  }).map(track => track.group));
  return groups.size === 1 ? [...groups][0] : '';
}

export function selectedAudio(local: Local): string {
  if (local.audioFiles.length === 1) return local.audioFiles[0];
  const stem = audioStem(local.projectFile || local.folderName).toLowerCase();
  const matching = local.audioFiles.filter(file => audioStem(file).toLowerCase() === stem);
  return matching.length === 1 ? matching[0] : '';
}

export function reviewUploadDraft(beat: BeatFolder, local: Local, audio: string, title: string, delivery?: DeliveryReceipt | null): UploadDraft {
  const fileName = (path: string) => path.split(/[\\/]/).at(-1)?.toLowerCase();
  const normalize = (path: string) => path.replace(/\\/g, '/').toLowerCase();
  const destinations = delivery?.uploadReady ? delivery.destinations : [];
  const deliveredAudio = destinations.filter(path => /\.(mp3|wav)$/i.test(path));
  const finalName = delivery?.finalName.toLowerCase();
  const master = deliveredAudio.find(path => fileName(path) === `${finalName}.mp3`)
    || deliveredAudio.find(path => fileName(path) === `${finalName}.wav`) || '';

  let audioPath = '';
  if (audio && local.audioFiles.includes(audio)) {
    if (beat.kind === 'audio') audioPath = beat.folder;
    else audioPath = beat.folder.replace(/[\\/]+$/, '') + (beat.folder.includes('\\') ? '\\' : '/') + audio;
  } else if (!local.audioFiles.length && beat.kind !== 'audio') {
    audioPath = master;
  }
  const stems = audioPath && deliveredAudio.some(path => normalize(path) === normalize(audioPath))
    ? destinations.find(path => /\.zip$/i.test(path)) || '' : '';
  return { audio: audioPath, stems, title: title.trim(), project: local.projectFile || '' };
}

export function reviewAudioBlob(raw: unknown): Blob {
  const bytes = raw instanceof ArrayBuffer ? new Uint8Array(raw)
    : ArrayBuffer.isView(raw) ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
    : Array.isArray(raw) ? Uint8Array.from(raw) : null;
  if (!bytes?.length) throw new Error('The review player received no audio bytes.');
  const header = String.fromCharCode(...bytes.subarray(0, 12));
  const type = header.startsWith('RIFF') && header.slice(8) === 'WAVE' ? 'audio/wav'
    : header.startsWith('ID3') || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) ? 'audio/mpeg'
    : header.startsWith('fLaC') ? 'audio/flac'
    : header.startsWith('OggS') ? 'audio/ogg'
    : header.slice(4, 8) === 'ftyp' ? 'audio/mp4' : 'application/octet-stream';
  // Tauri can deliver raw IPC as a number array when its binary channel falls back.
  const data = bytes.buffer instanceof ArrayBuffer ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    : new Uint8Array(bytes).buffer;
  return new Blob([data], { type });
}
