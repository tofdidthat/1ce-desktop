import test from 'node:test';
import assert from 'node:assert/strict';
import { DAILY_TASKS, localDate, readTaskDay, saveTaskDay } from '../src/daily-tasks.ts';

test('daily completion and custom tasks survive reload and reset for the next local day', () => {
  const values = new Map();
  globalThis.localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const date = localDate(new Date(2026, 10, 16, 23, 59));
  const custom = { id: 'custom-local-test', title: 'Prepare tomorrow', category: 'custom' };
  saveTaskDay({ date, completed: [DAILY_TASKS[0].id, custom.id], custom: [custom] });
  assert.deepEqual(readTaskDay(date), { date, completed: [DAILY_TASKS[0].id, custom.id], custom: [custom] });
  const tomorrow = localDate(new Date(2026, 10, 17, 0, 0));
  assert.deepEqual(readTaskDay(tomorrow), { date: tomorrow, completed: [], custom: [] });
  assert.equal(readTaskDay(date).completed.length, 2, 'prior day remains available in local storage');
});

test('invalid stored tasks cannot corrupt daily progress', () => {
  globalThis.localStorage = { getItem: () => JSON.stringify({ custom: [null, { id: 'produce-beat', title: 'Bad duplicate' }], completed: ['unknown', 'produce-beat', 'produce-beat'] }) };
  const day = readTaskDay('2026-11-16');
  assert.deepEqual(day.custom, []);
  assert.deepEqual(day.completed, ['produce-beat']);
});
