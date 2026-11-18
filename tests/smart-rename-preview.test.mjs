import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSmartRenamePreference, saveSmartRenamePreference, smartRenamePreview } from '../src/smart-rename-preview.ts';

test('restores both Smart Rename selections from storage on reopen', () => {
  const values = new Map();
  const open = () => ({
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  });
  assert.equal(loadSmartRenamePreference(open()), false);
  saveSmartRenamePreference(open(), true);
  assert.equal(loadSmartRenamePreference(open()), true);
  saveSmartRenamePreference(open(), false);
  assert.equal(loadSmartRenamePreference(open()), false);
});

test('disabled preview preserves the original project name', () => {
  assert.equal(smartRenamePreview(false, 'night 140 F# @producer.FLP', 'changed'), 'night 140 F# @producer');
});

test('enabled preview uses only an actual suggestion and never invents one', () => {
  assert.equal(smartRenamePreview(true, 'night.flp', 'night 140 F# @producer'), 'night 140 F# @producer');
  assert.equal(smartRenamePreview(true, 'night.flp', null), null);
  assert.equal(smartRenamePreview(true, null, 'night 140'), null);
});
