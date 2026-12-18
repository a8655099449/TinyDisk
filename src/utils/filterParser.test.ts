import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isFilterTokenActive,
  serializeFilterRules,
  toggleFilterToken,
} from './filterParser.ts';

describe('filterParser combinable quick chips and serialization', () => {
  it('combines multiple quick filter chips without overwriting and toggles them cleanly', () => {
    let q = '';
    q = toggleFilterToken(q, '>1GB');
    assert.equal(q, '>1GB');
    assert.equal(isFilterTokenActive(q, '>1GB'), true);

    q = toggleFilterToken(q, '*.mp4;*.mov;*.mkv');
    assert.equal(q, '>1GB *.mp4;*.mov;*.mkv');
    assert.equal(isFilterTokenActive(q, '>1GB'), true);
    assert.equal(isFilterTokenActive(q, '*.mp4;*.mov;*.mkv'), true);

    // Toggle off >1GB while keeping video globs
    q = toggleFilterToken(q, '>1GB');
    assert.equal(q, '*.mp4;*.mov;*.mkv');
    assert.equal(isFilterTokenActive(q, '>1GB'), false);
    assert.equal(isFilterTokenActive(q, '*.mp4;*.mov;*.mkv'), true);
  });

  it('serializes size, age, glob, and negated rules cleanly for Rust Arena queries', () => {
    const serialized = serializeFilterRules('>500MB *.mp4;*.mov !cache >30days');
    assert.equal(serialized.length, 5);
    assert.deepEqual(serialized[0], {
      negate: false,
      kind: 'size',
      op: '>',
      threshold: 500 * 1024 * 1024,
      glob: undefined,
      text: undefined,
    });
    assert.equal(serialized[1].kind, 'glob');
    assert.equal(serialized[1].glob, '*.mp4');
    assert.equal(serialized[3].negate, true);
    assert.equal(serialized[3].text, 'cache');
    assert.equal(serialized[4].kind, 'age');
    assert.equal(serialized[4].threshold, 30);
  });
});
