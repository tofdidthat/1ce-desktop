import test from 'node:test';
import assert from 'node:assert/strict';
import { generatedTitle, latestTracks, matchedGroup, metadataOnly, reviewAudioBlob, reviewUploadDraft, selectedAudio } from '../src/beat-review-model.ts';

const track = (id, group, name, created, path = name) => ({ id, group, name, created, path, modified: 0, parentId: null });
const catalog = (...tracks) => ({ tracks, folders: [] });

test('matches a stack by a prior title and compares its newest audio', () => {
  const old = track('v1', 'stack', 'Moon Garden 142 Fm.wav', 1, 'Group / Moon Garden / v1');
  const latest = track('v2', 'stack', 'Master v2.wav', 2, 'Group / Moon Garden / v2');
  const tracks = catalog(old, latest);
  assert.equal(matchedGroup(tracks, ['@tofdidthat Moon Garden 142 Fm']), 'stack');
  assert.deepEqual(latestTracks(tracks), [latest]);
  assert.equal(matchedGroup(catalog(old, latest, track('other', 'other', 'Moon Garden', 3)), ['Moon Garden']), '');
});

test('generates a distinct English name for metadata-only filenames', () => {
  assert.equal(metadataOnly('140 F#m @0xthf.wav'), true);
  assert.equal(metadataOnly('a melody 140 F#m.wav'), false);
  const title = generatedTitle('same', {}, []);
  assert.equal(generatedTitle('same', { same: title }, []), title);
  assert.notEqual(generatedTitle('same', {}, [title + ' 142 Fm @test']), title);
  const assigned = {};
  for (let index = 0; index < 250; index++) {
    const id = String(index);
    assigned[id] = generatedTitle(id, assigned, []);
  }
  assert.equal(new Set(Object.values(assigned)).size, 250);
});

test('does not guess a master when multiple equally plausible local mixes exist', () => {
  const local = { folderName: 'Dawn', projectFile: 'Dawn.flp', audioFiles: ['Dawn.wav', 'Dawn.mp3'] };
  assert.equal(selectedAudio(local), '');
  assert.equal(selectedAudio({ ...local, audioFiles: ['Dawn.wav', 'alternate.mp3'] }), 'Dawn.wav');
  assert.equal(selectedAudio({ ...local, audioFiles: ['mix.mp3'] }), 'mix.mp3');
});

test('builds the same playable WAV blob from binary IPC and the array fallback', async () => {
  const wave = Uint8Array.from([82, 73, 70, 70, 0, 0, 0, 0, 87, 65, 86, 69]);
  for (const raw of [wave.buffer, wave, Array.from(wave)]) {
    const blob = reviewAudioBlob(raw);
    assert.equal(blob.type, 'audio/wav');
    assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), wave);
  }
});

const project = { folder: 'C:\\Beats\\Dawn' };
const local = { projectFile: 'Dawn.flp', audioFiles: ['Alternate.wav'] };
const delivery = { finalName: 'Dawn', uploadReady: true, destinations: ['C:\\Exports\\Dawn.wav', 'C:\\Exports\\Dawn.mp3', 'C:\\Beats\\Dawn\\Dawn.zip'] };

test('hands off the selected audio and edited title without mixing in stems from another render', () => {
  assert.deepEqual(reviewUploadDraft(project, local, 'Alternate.wav', '  New title  ', delivery), {
    audio: 'C:\\Beats\\Dawn\\Alternate.wav', stems: '', title: 'New title', project: 'Dawn.flp',
  });
  const audio = { kind: 'audio', folder: 'C:/Beats/Alternate.wav' };
  assert.deepEqual(reviewUploadDraft(audio, { ...local, projectFile: null }, 'Alternate.wav', 'Audio only'), {
    audio: audio.folder, stems: '', title: 'Audio only', project: '',
  });
});

test('uses a finalized master with its stems when the project has no local audio', () => {
  const unrendered = { ...local, audioFiles: [] };
  assert.deepEqual(reviewUploadDraft(project, unrendered, '', 'Edited', delivery), {
    audio: delivery.destinations[1], stems: delivery.destinations[2], title: 'Edited', project: 'Dawn.flp',
  });
  assert.equal(reviewUploadDraft(project, unrendered, '', 'Edited', { ...delivery, uploadReady: false }).audio, '');
  assert.equal(reviewUploadDraft(project, local, '', 'Edited', delivery).audio, '');
});
