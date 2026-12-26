import assert from 'node:assert/strict';
import test from 'node:test';
import { covered } from '../src/keyboard.ts';

test('the chat makes room for exactly what the keyboard covers', () => {
  // A 12.9-inch iPad on its side: the chat starts below the header and ends above the home bar.
  assert.equal(covered({ y: 59, height: 945 }, { screenY: 598, height: 426 }), 406);
  // An iPhone.
  assert.equal(covered({ y: 82, height: 728 }, { screenY: 508, height: 336 }), 302);
  // The short bar shown with a hardware keyboard, no keyboard, and one lower than the chat.
  assert.equal(covered({ y: 59, height: 945 }, { screenY: 969, height: 55 }), 35);
  assert.equal(covered({ y: 59, height: 945 }, null), 0);
  assert.equal(covered({ y: 59, height: 945 }, { screenY: 0, height: 0 }), 0);
  assert.equal(covered({ y: 59, height: 945 }, { screenY: 1024, height: 426 }), 0);
});
