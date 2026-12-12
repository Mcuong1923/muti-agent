import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createParser } from '../server/hq/adapters.mjs';

test('Codex chỉ xem thông báo nối lại tạm thời là cảnh báo', () => {
  const parse = createParser('codex');
  const read = event => parse(JSON.stringify(event));
  assert.deepEqual(read({ type: 'error', message: 'Reconnecting... 1/5' }),
    [{ t: 'warning', text: 'Reconnecting... 1/5' }]);
  assert.equal(read({ type: 'error', message: 'reconnecting... 2/5' })[0].t, 'warning');
  assert.deepEqual(read({ type: 'item.completed', item: { type: 'agent_message', text: 'Xong' } }),
    [{ t: 'text', text: 'Xong' }]);
  assert.deepEqual(read({ type: 'turn.completed' }), [{ t: 'result', ok: true, text: '' }]);
  for (const event of [
    { type: 'turn.failed', error: { message: 'Reconnecting... 1/5' } },
    { type: 'error', message: 'Connection failed' },
    { type: 'error', message: 'Reconnecting... HTTP 429 Too Many Requests' },
    { type: 'error', message: 'Reconnecting... 1/5', error: { status: 429 } },
    { type: 'error', message: 'ReconnectingLater' },
  ]) assert.equal(read(event)[0].ok, false);
});
