import test from 'node:test';
import assert from 'node:assert/strict';
import { driveAllowed, driveProjectIds } from '../server/hq/drive-projects.mjs';

test('danh sách dự án mặc định rỗng và loại ID trùng', () => {
  assert.deepEqual(driveProjectIds(undefined), []);
  assert.deepEqual(driveProjectIds([]), []);
  assert.deepEqual(driveProjectIds(['hypexus', 'bot-page', 'hypexus']), ['hypexus', 'bot-page']);
  assert.deepEqual(driveProjectIds(['a', 'a'.repeat(32), 'abc-123']), ['a', 'a'.repeat(32), 'abc-123']);
});

test('danh sách sai kiểu hoặc ID không phải slug an toàn bị từ chối', () => {
  for (const value of [null, {}, 'hypexus', 1, [null], [1], Array(1), [''], ['*'], ['bot_page'], ['Bot-page'], ['-bot'], ['bot-'], ['bot--page'], ['../bot'], ['a'.repeat(33)], ['hypexus', '*']]) {
    assert.throws(() => driveProjectIds(value), /Danh sách ID dự án Drive không hợp lệ/);
  }
});

test('chỉ cấu hình bật và danh sách hợp lệ mới cho phép đúng dự án', () => {
  for (const config of [null, undefined, {}, { enabled: false, projectIds: ['hypexus'] }, { enabled: 'true', projectIds: ['hypexus'] }, { enabled: true }, { enabled: true, projectIds: [] }, { enabled: true, projectIds: null }, { enabled: true, projectIds: ['hypexus', '*'] }]) {
    assert.equal(driveAllowed(config, 'hypexus'), false);
  }
  const config = { enabled: true, projectIds: ['hypexus', 'another-project'] };
  assert.equal(driveAllowed(config, 'hypexus'), true);
  assert.equal(driveAllowed(config, 'another-project'), true);
  for (const id of ['bot-page', 'bot_page', '*', '', null, undefined]) {
    assert.equal(driveAllowed(config, id), false);
  }
});
