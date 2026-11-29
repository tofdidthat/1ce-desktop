import test from 'node:test';
import assert from 'node:assert/strict';
import { canRunQueueAction } from '../src/beat-queue-state.ts';

test('queue actions require current queue and app guard; cancel requires running export', () => {
  const ready = { queue: 'current', rename: true, export: true, exporting: false, error: null };
  assert.equal(canRunQueueAction('rename', ready, 'current'), true);
  assert.equal(canRunQueueAction('export', ready, 'stale'), false);
  assert.equal(canRunQueueAction('rename', { ...ready, rename: false }, 'current'), false);
  const running = { ...ready, exporting: true };
  assert.equal(canRunQueueAction('export', running, 'current'), false);
  assert.equal(canRunQueueAction('cancel', running, 'stale'), true);
  assert.equal(canRunQueueAction('cancel', ready, 'current'), false);
});
