import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzableBeat, exportableBeat, mergeQueuePaths, readBeatQueue, canRunQueueAction, receiveBeatQueue, BEAT_QUEUE_SOURCE } from '../src/beat-queue-state.ts';
import { reviewedKey } from '../src/audio-queue.ts';

const project = { folder: 'C:/beats/project', folderName: 'project', projectFile: 'beat.flp', projectCount: 1, state: 'ready', detail: '' };
const audio = { ...project, kind: 'audio', folder: 'C:/beats/song.WAV', folderName: 'song', projectFile: null, audioFile: 'song.WAV', projectCount: 0 };

test('self echoes cannot restore stale pre-rename paths; peer updates are accepted', () => {
  const renamed = [{ ...audio, folder: 'C:/beats/renamed.WAV', folderName: 'renamed', audioFile: 'renamed.WAV' }];
  assert.equal(receiveBeatQueue(renamed, { folders: [audio], source: BEAT_QUEUE_SOURCE }), renamed);
  assert.deepEqual(receiveBeatQueue(renamed, { folders: [project], source: 'another-window' }), [project]);
  assert.deepEqual(receiveBeatQueue(renamed, { folders: [project] }), [project]);
});

test('mixed queue routes only FLPs to export and only ready audio to Find Key', () => {
  const queue = [project, audio, { ...audio, folder: 'C:/beats/song.mp3', audioFile: 'song.mp3' }, { ...audio, state: 'invalid' }];
  assert.deepEqual(queue.filter(exportableBeat), [project]);
  assert.equal(queue.filter(analyzableBeat).length, 2);
  // Audio metadata can never turn an audio item into an FLP export.
  assert.equal(exportableBeat({ ...audio, projectFile: 'bogus.flp' }), false);
});

test('paths deduplicate Windows spelling while keeping different files in one folder', () => {
  assert.deepEqual(mergeQueuePaths(['C:\\Beats\\Song.WAV'], ['\\\\?\\C:\\beats\\song.wav', 'c:/beats/song.wav', 'C:/beats/song.mp3', 'C:/beats/other.wav']),
    ['C:\\Beats\\Song.WAV', 'C:/beats/song.mp3', 'C:/beats/other.wav']);
});

test('stored mixed queues remain compatible with legacy FLPs', () => {
  const previous = globalThis.window;
  globalThis.window = { localStorage: { getItem: () => JSON.stringify([project, audio, { ...audio, kind: 'unknown' }]) } };
  try { assert.deepEqual(readBeatQueue(), [project, audio]); }
  finally { globalThis.window = previous; }
});

test('analysis locks mutation actions; cancel works despite stale overlay snapshot', () => {
  const state = { queue: 'current', rename: true, export: true, findKey: true, exporting: false, analyzing: true, error: null };
  for (const action of ['rename', 'export', 'findKey']) assert.equal(canRunQueueAction(action, state, 'current'), false);
  assert.equal(canRunQueueAction('cancel', state, 'stale'), true);
  assert.equal(canRunQueueAction('findKey', { ...state, analyzing: false }, 'stale'), false);
  assert.equal(canRunQueueAction('findKey', { ...state, analyzing: false }, 'current'), true);
});

test('only a concrete reviewable key can enter the explicit name preview', () => {
  const result = { status: 'needs_review', candidate: { root: 'F#', mode: 'minor', score: 1 } };
  assert.equal(reviewedKey(result), 'F#m');
  assert.equal(reviewedKey({ ...result, candidate: { root: 'B', mode: 'major', score: 1 } }), 'Bmaj');
  assert.equal(reviewedKey({ ...result, status: 'inconclusive' }), null);
  assert.equal(reviewedKey({ ...result, candidate: null }), null);
  assert.equal(reviewedKey({ ...result, candidate: { root: 'E', mode: '' } }), null);
});
