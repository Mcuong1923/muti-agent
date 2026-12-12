import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { hasOAuthCredential, redact } from '../../server/redact.mjs';

test('masks bearer tokens, API keys and GitHub tokens', () => {
  assert.doesNotMatch(redact('curl -H "Authorization: Bearer abc.def.ghi"'), /abc\.def\.ghi/);
  // Fixture chỉ sinh trong bộ nhớ; không lưu literal giống credential trong mã.
  const apiKey = ['sk', randomBytes(12).toString('hex')].join('-');
  const githubToken = ['ghp', randomBytes(12).toString('hex')].join('_');
  assert.equal(redact(`export KEY=${apiKey}`) === 'export KEY=•••', true, 'API fixture must be masked');
  const clone = redact(`git clone https://${githubToken}@github.com/x/y`);
  assert.equal(clone.includes(githubToken), false, 'GitHub fixture must be hidden');
  assert.equal(clone.includes('•••'), true, 'GitHub fixture must be masked');
  assert.doesNotMatch(redact('token: hunter2'), /hunter2/);
});

test('masks credentials in URLs and IP addresses', () => {
  assert.equal(redact('postgres://admin:s3cret@db.local/app'), 'postgres://•••@db.local/app');
  assert.equal(redact('ssh root@143.198.87.247'), 'ssh root@•••');
});

test('keeps ordinary text', () => {
  assert.equal(redact('npm run build && git status'), 'npm run build && git status');
  assert.equal(redact(null), '');
});

for (const key of ['access_token', 'refresh_token', 'id_token', 'oauth_token', 'client_secret',
  'accessToken', 'refreshToken', 'idToken', 'oauthToken', 'clientSecret',
  'access-token', 'refresh-token', 'id-token', 'oauth-token', 'client-secret', 'ACCESS_TOKEN']) {
  test(`masks short OAuth JSON field ${key} including escaped strings`, () => {
    const marker = randomBytes(2).toString('hex');
    for (const value of [marker, marker + ' space "quote" \\ slash', 'x']) {
      const input = JSON.stringify({ profile: { [key]: value }, status: 'ready' }, null, 2);
      const output = redact(input);
      // Boolean assertions không in marker khi hồi quy.
      assert.equal(output.includes(marker), false, 'OAuth marker must be hidden');
      let parsed;
      try { parsed = JSON.parse(output); }
      catch { assert.fail('Redacted JSON must remain valid'); }
      assert.equal(parsed.profile[key] === '•••', true, 'OAuth value must be masked');
      assert.equal(parsed.status === 'ready', true, 'Clean status must be kept');
      if (value.length >= 4) assert.equal(hasOAuthCredential(input), true);
    }
  });
}

test('OAuth scanner and redactor keep clean metadata and references', () => {
  const input = JSON.stringify({ accessTokenExpiresAt: 123, tokenCount: 7, status: 'ready',
    fields: ['access_token', 'refreshToken', 'client_secret'] });
  assert.equal(redact(input), input);
  assert.equal(hasOAuthCredential(input), false);
  assert.equal(hasOAuthCredential(null), false);
});
