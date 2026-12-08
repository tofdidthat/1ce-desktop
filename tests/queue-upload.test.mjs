import test from 'node:test';
import assert from 'node:assert/strict';
import { queueUploadItem, uploadJobLabel, UPLOAD_DESTINATIONS } from '../src/queue-upload.ts';
import { canRunQueueAction } from '../src/beat-queue-state.ts';

const project = { kind: 'project', folder: 'C:/beats/Night', folderName: 'Night', projectFile: 'Night.flp', projectCount: 1, state: 'ready', detail: '' };
const audio = { kind: 'audio', folder: 'C:/beats/Moon 95.wav', folderName: 'Moon 95', audioFile: 'Moon 95.wav', projectFile: null, projectCount: 0, state: 'ready', detail: '' };

test('only the 1CE Library is offered as upload destination for now', () => {
  assert.deepEqual(UPLOAD_DESTINATIONS.map(dest => dest.id), ['1ce']);
});

test('standalone WAV/MP3 goes as is with the shown title', () => {
  assert.deepEqual(queueUploadItem(audio, ' Moon 95 '), { audio: 'C:/beats/Moon 95.wav', stems: null, title: 'Moon 95' });
  assert.equal(queueUploadItem({ ...audio, state: 'missing' }, 'Moon 95'), null);
});

test('FL project needs a verified delivery and uploads its master with the stems ZIP', () => {
  assert.equal(queueUploadItem(project, 'Night'), null);
  const delivery = { finalName: 'Night 140 Fm @tofdidthat', uploadReady: true, destinations: ['D:/mp3/Night 140 Fm @tofdidthat.wav', 'D:/mp3/Night 140 Fm @tofdidthat.mp3', 'D:/stems/Night stems.zip'] };
  assert.deepEqual(queueUploadItem(project, 'Night', delivery), { audio: 'D:/mp3/Night 140 Fm @tofdidthat.mp3', stems: 'D:/stems/Night stems.zip', title: 'Night 140 Fm @tofdidthat' });
  assert.equal(queueUploadItem(project, 'Night', { ...delivery, uploadReady: false }), null);
  assert.equal(queueUploadItem(project, 'Night', { ...delivery, destinations: ['D:/other.mp3'] }), null);
});

test('upload jobs map to row statuses', () => {
  assert.equal(uploadJobLabel({ state: 'uploading', message: '' }).tone, 'render');
  assert.equal(uploadJobLabel({ state: 'done', message: 'Already in 1CE Library' }).label, 'Already in 1CE Library');
  assert.equal(uploadJobLabel({ state: 'error', message: 'x' }).tone, 'error');
});

test('compact queue can start and cancel uploads only on the current queue', () => {
  const ready = { queue: 'q', rename: false, export: false, exporting: false, upload: true, uploading: false, error: null };
  assert.equal(canRunQueueAction('upload', ready, 'q'), true);
  assert.equal(canRunQueueAction('upload', ready, 'old'), false);
  assert.equal(canRunQueueAction('export', { ...ready, export: true, uploading: true }, 'q'), false);
  assert.equal(canRunQueueAction('cancel', { ...ready, uploading: true }, 'old'), true);
});
