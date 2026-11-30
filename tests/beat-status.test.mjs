import test from 'node:test';
import assert from 'node:assert/strict';
import { beatStatus } from '../src/beat-status.ts';

const project = { kind: 'project', folder: 'a', folderName: 'a 140 f', projectFile: 'a.flp', projectCount: 1, state: 'ready', detail: '' };
const audio = { kind: 'audio', folder: 'b.wav', folderName: 'b', projectFile: null, projectCount: 0, state: 'ready', detail: '' };

test('a beat without an export job reports the next action by type', () => {
  assert.deepEqual(beatStatus(project), { label: 'Pronto para exportar', tone: 'idle' });
  assert.deepEqual(beatStatus(audio), { label: 'Pronto para revisar', tone: 'idle' });
});

test('an unstable folder is flagged before any job state', () => {
  assert.equal(beatStatus({ ...project, state: 'multiple' }, { state: 'done' }).tone, 'error');
});

test('rendering and Find Key show progress per beat', () => {
  assert.deepEqual(beatStatus(project, { state: 'rendering' }), { label: 'Renderizando', tone: 'render' });
  assert.deepEqual(beatStatus(project, { state: 'analyzing', progress: 48.4 }), { label: 'Find Key · 48%', tone: 'validate' });
  assert.deepEqual(beatStatus(audio, null, { state: 'analyzing', progress: 12 }), { label: 'Find Key · 12%', tone: 'validate' });
  assert.equal(beatStatus(audio, null, { state: 'queued' }).label, 'Find Key na fila');
});

test('an inconclusive key asks for a tonality before delivery', () => {
  assert.deepEqual(beatStatus(project, { state: 'done', keyAnalysis: { candidate: null }, audioExported: true }), { label: 'Precisa de tonalidade', tone: 'key' });
});

test('a delivered beat is ready on disk and wins over a stale key note', () => {
  assert.deepEqual(beatStatus(project, { state: 'done', delivery: { finalName: 'a' }, keyAnalysis: { candidate: null } }), { label: 'Pronto no disco', tone: 'disk' });
  assert.equal(beatStatus(project, { state: 'done', audioExported: true }).label, 'Entrega pendente');
});

test('failures surface as errors and a tempo mismatch asks for review', () => {
  assert.deepEqual(beatStatus(project, { state: 'key_failed' }), { label: 'Erro', tone: 'error' });
  assert.deepEqual(beatStatus({ ...project, needsTempoReview: true }), { label: 'Revisar BPM', tone: 'key' });
});
