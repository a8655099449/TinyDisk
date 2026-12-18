import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  canGoBack,
  canGoForward,
  createNavHistory,
  pushNavHistory,
  stepNavBack,
  stepNavForward,
} from './navHistory.ts';

describe('navHistory', () => {
  it('pushes unique paths, deduplicates consecutive duplicates, and navigates back/forward', () => {
    let h = createNavHistory('/');
    assert.equal(canGoBack(h), false);
    assert.equal(canGoForward(h), false);

    h = pushNavHistory(h, '/Users');
    h = pushNavHistory(h, '/Users'); // duplicate ignored
    h = pushNavHistory(h, '/Users/alex');
    assert.deepEqual(h.entries, ['/', '/Users', '/Users/alex']);
    assert.equal(canGoBack(h), true);
    assert.equal(canGoForward(h), false);

    const back1 = stepNavBack(h);
    assert.equal(back1.path, '/Users');
    assert.equal(canGoBack(back1.next), true);
    assert.equal(canGoForward(back1.next), true);

    const fwd1 = stepNavForward(back1.next);
    assert.equal(fwd1.path, '/Users/alex');
    assert.equal(canGoForward(fwd1.next), false);
  });

  it('truncates forward history branch when pushing a new path after going back', () => {
    let h = createNavHistory('/');
    h = pushNavHistory(h, '/Users');
    h = pushNavHistory(h, '/Users/alex');
    const back = stepNavBack(h);
    const branched = pushNavHistory(back.next, '/Applications');
    assert.deepEqual(branched.entries, ['/', '/Users', '/Applications']);
    assert.equal(canGoForward(branched), false);
  });
});
