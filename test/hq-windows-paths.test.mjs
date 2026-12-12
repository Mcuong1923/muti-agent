import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  checkedOutAt,
  dependencyLinkType,
  ensureIntegration,
  ensureWorktree,
  git,
  gitDirOf,
  initRepo,
  normalizeGitPath,
  removeWorktree,
  sameGitPath,
  topLevel,
} from '../server/hq/git.mjs';
import { relatedRoots } from '../server/hq/lanes.mjs';

function mockWin32Worktree({
  repo = 'C:\\work\\repo',
  dir = 'C:\\data\\worktrees\\t-83\\repo',
  topLevelOut = 'c:/data/worktrees/t-83/repo',
  excludeOut = 'C:/work/repo/.git/worktrees/repo/info/exclude',
  reused = false,
  existingTargetRealpath = null,
} = {}) {
  const symlinks = [];
  const appended = [];
  const mkdirs = [];
  const gitCalls = [];
  let excluded = false;

  const repoModules = path.win32.join(repo, 'node_modules');
  const dirModules = path.win32.join(dir, 'node_modules');
  const dirGit = path.win32.join(dir, '.git');

  const fsImpl = {
    existsSync(target) {
      return reused && sameGitPath(target, dirGit, 'win32');
    },
    mkdirSync(target, opts) {
      mkdirs.push({ target, opts });
    },
    statSync(target) {
      if (sameGitPath(target, repoModules, 'win32')) return { isDirectory: () => true };
      return undefined;
    },
    lstatSync(target) {
      if (existingTargetRealpath && sameGitPath(target, dirModules, 'win32')) {
        return { isSymbolicLink: () => true };
      }
      return undefined;
    },
    realpathSync(target) {
      if (existingTargetRealpath && sameGitPath(target, dirModules, 'win32')) return existingTargetRealpath;
      if (sameGitPath(target, repoModules, 'win32')) return repoModules;
      return normalizeGitPath(target, 'win32');
    },
    symlinkSync(target, link, type) {
      symlinks.push({ target, link, type });
    },
    appendFileSync(file, content) {
      appended.push({ file, content });
      if (content.includes('/node_modules')) excluded = true;
    },
  };
  fsImpl.realpathSync.native = fsImpl.realpathSync;

  const runGit = async (cwd, args) => {
    gitCalls.push({ cwd, args });
    if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return { code: 0, out: topLevelOut, err: '' };
    if (args[0] === 'rev-parse' && args[1] === '--verify') return { code: 1, out: '', err: '' };
    if (args[0] === 'rev-parse' && args.includes('info/exclude')) return { code: 0, out: excludeOut, err: '' };
    if (args[0] === 'worktree') return { code: 0, out: '', err: '' };
    if (args[0] === 'ls-files') return { code: 0, out: '', err: '' };
    if (args[0] === 'check-ignore') return { code: excluded ? 0 : 1, out: '', err: '' };
    throw new Error('Lệnh git bất ngờ: ' + args.join(' '));
  };

  return { repo, dir, fsImpl, runGit, symlinks, appended, mkdirs, gitCalls };
}

test('dependencyLinkType dùng junction trên win32 và giữ dir trên macOS/Linux', () => {
  assert.equal(dependencyLinkType('win32'), 'junction');
  assert.equal(dependencyLinkType('darwin'), 'dir');
  assert.equal(dependencyLinkType('linux'), 'dir');
});

test('ensureWorktree win32 tạo junction, khớp gốc khi Git trả dấu / và ghi đúng info/exclude', async () => {
  const fx = mockWin32Worktree();
  const result = await ensureWorktree(fx.repo, fx.dir, 'hq/t-83', {
    platform: 'win32',
    runGit: fx.runGit,
    fs: fx.fsImpl,
  });
  assert.deepEqual(result, { dir: fx.dir, branch: 'hq/t-83', reused: false });
  assert.deepEqual(fx.symlinks, [{
    target: 'C:\\work\\repo\\node_modules',
    link: 'C:\\data\\worktrees\\t-83\\repo\\node_modules',
    type: 'junction',
  }]);
  assert.deepEqual(fx.appended, [{
    file: 'C:\\work\\repo\\.git\\worktrees\\repo\\info\\exclude',
    content: '\n/node_modules\n',
  }]);
  assert.ok(fx.mkdirs.some((m) => m.target === 'C:\\work\\repo\\.git\\worktrees\\repo\\info'));
});

test('ensureWorktree win32 đối chiếu tên 8.3 của worktree và đích junction bằng tên dài', async () => {
  const shortParent = 'C:/Users/RUNNER~1';
  const longParent = 'C:/Users/Runner Admin';
  const fx = mockWin32Worktree({
    repo: shortParent + '/project',
    dir: shortParent + '/ticket',
    topLevelOut: longParent + '/ticket',
    reused: true,
    existingTargetRealpath: longParent + '/project/node_modules',
  });
  const calls = [];
  fx.fsImpl.realpathSync.native = (value) => {
    calls.push(normalizeGitPath(value, 'win32'));
    const resolved = fx.fsImpl.realpathSync(value).replaceAll('\\', '/');
    return resolved.replace(shortParent, longParent).toLowerCase();
  };
  const result = await ensureWorktree(fx.repo, fx.dir, 'hq/t-96', {
    platform: 'win32', runGit: fx.runGit, fs: fx.fsImpl,
  });
  assert.equal(result.reused, true);
  assert.deepEqual(fx.symlinks, []);
  assert.deepEqual(new Set(calls), new Set([
    longParent + '/ticket', fx.dir, fx.dir + '/node_modules', fx.repo + '/node_modules',
  ].map((p) => normalizeGitPath(p, 'win32'))));
});

test('ensureWorktree win32 dùng lại junction khớp khác chữ hoa/dấu /, chặn đích sai và gốc worktree sai', async () => {
  const reusedOk = mockWin32Worktree({
    reused: true,
    existingTargetRealpath: 'c:/work/repo/node_modules',
  });
  const ok = await ensureWorktree(reusedOk.repo, reusedOk.dir, 'hq/t-83', {
    platform: 'win32',
    runGit: reusedOk.runGit,
    fs: reusedOk.fsImpl,
  });
  assert.equal(ok.reused, true);
  assert.deepEqual(reusedOk.symlinks, []);

  const wrongLink = mockWin32Worktree({
    reused: true,
    existingTargetRealpath: 'D:\\other\\node_modules',
  });
  await assert.rejects(
    ensureWorktree(wrongLink.repo, wrongLink.dir, 'hq/t-83', {
      platform: 'win32',
      runGit: wrongLink.runGit,
      fs: wrongLink.fsImpl,
    }),
    /liên kết sai thư mục phụ thuộc/,
  );

  const wrongRoot = mockWin32Worktree({
    reused: true,
    topLevelOut: 'C:/other/repo',
  });
  await assert.rejects(
    ensureWorktree(wrongRoot.repo, wrongRoot.dir, 'hq/t-83', {
      platform: 'win32',
      runGit: wrongRoot.runGit,
      fs: wrongRoot.fsImpl,
    }),
    /không khớp gốc git/,
  );

  // Không gộp tên Unicode khác nhau (vd NFKC ① -> 1 hoặc ß -> SS) ở cả đích liên kết lẫn gốc worktree.
  const unicodeLink = mockWin32Worktree({
    repo: 'C:\\project1',
    dir: 'C:\\data\\worktrees\\t-83\\project1',
    topLevelOut: 'C:/data/worktrees/t-83/project1',
    reused: true,
    existingTargetRealpath: 'C:/project①/node_modules',
  });
  await assert.rejects(
    ensureWorktree(unicodeLink.repo, unicodeLink.dir, 'hq/t-83', {
      platform: 'win32',
      runGit: unicodeLink.runGit,
      fs: unicodeLink.fsImpl,
    }),
    /liên kết sai thư mục phụ thuộc/,
  );

  const sharpSLink = mockWin32Worktree({
    repo: 'C:\\projectSS',
    dir: 'C:\\data\\worktrees\\t-83\\projectSS',
    topLevelOut: 'C:/data/worktrees/t-83/projectSS',
    reused: true,
    existingTargetRealpath: 'C:/projectß/node_modules',
  });
  await assert.rejects(
    ensureWorktree(sharpSLink.repo, sharpSLink.dir, 'hq/t-83', {
      platform: 'win32',
      runGit: sharpSLink.runGit,
      fs: sharpSLink.fsImpl,
    }),
    /liên kết sai thư mục phụ thuộc/,
  );

  const unicodeRoot = mockWin32Worktree({
    repo: 'C:\\project1',
    dir: 'C:\\data\\worktrees\\t-83\\project1',
    topLevelOut: 'C:/data/worktrees/t-83/project①',
    reused: true,
  });
  await assert.rejects(
    ensureWorktree(unicodeRoot.repo, unicodeRoot.dir, 'hq/t-83', {
      platform: 'win32',
      runGit: unicodeRoot.runGit,
      fs: unicodeRoot.fsImpl,
    }),
    /không khớp gốc git/,
  );
});

test('ensureWorktree darwin giữ loại symlink dir và từ chối đích/gốc khác khoảng trắng cuối', async () => {
  const repo = '/project';
  const dir = '/data/worktrees/t-83/project';
  const symlinks = [];
  let excluded = false;
  const fsImpl = {
    existsSync: () => false,
    mkdirSync() {},
    statSync: (p) => (p === '/project/node_modules' ? { isDirectory: () => true } : undefined),
    lstatSync: () => undefined,
    realpathSync: (p) => p,
    symlinkSync: (target, link, type) => symlinks.push({ target, link, type }),
    appendFileSync() { excluded = true; },
  };
  const runGit = async (_cwd, args) => {
    if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return { code: 0, out: dir, err: '' };
    if (args[0] === 'rev-parse' && args[1] === '--verify') return { code: 1, out: '', err: '' };
    if (args[0] === 'rev-parse' && args.includes('info/exclude')) return { code: 0, out: '/project/.git/worktrees/project/info/exclude', err: '' };
    if (args[0] === 'check-ignore') return { code: excluded ? 0 : 1, out: '', err: '' };
    return { code: 0, out: '', err: '' };
  };
  await ensureWorktree(repo, dir, 'hq/t-83', { platform: 'darwin', runGit, fs: fsImpl });
  assert.deepEqual(symlinks, [{
    target: '/project/node_modules',
    link: '/data/worktrees/t-83/project/node_modules',
    type: 'dir',
  }]);

  // Đích liên kết trên POSIX có khoảng trắng cuối là thư mục khác, phải bị từ chối.
  const trailingSpaceLinkFs = {
    ...fsImpl,
    existsSync: (p) => p === '/data/worktrees/t-83/project/.git',
    lstatSync: (p) => (p === '/data/worktrees/t-83/project/node_modules' ? { isSymbolicLink: () => true } : undefined),
    realpathSync: (p) => (p === '/data/worktrees/t-83/project/node_modules' ? '/project/node_modules ' : p),
  };
  await assert.rejects(
    ensureWorktree(repo, dir, 'hq/t-83', { platform: 'darwin', runGit, fs: trailingSpaceLinkFs }),
    /liên kết sai thư mục phụ thuộc/,
  );

  const trailingSpaceRootGit = async (cwd, args) => {
    if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return { code: 0, out: dir + ' \n', err: '' };
    return runGit(cwd, args);
  };
  await assert.rejects(
    ensureWorktree(repo, dir, 'hq/t-83', { platform: 'darwin', runGit: trailingSpaceRootGit, fs: trailingSpaceLinkFs }),
    /không khớp gốc git/,
  );
});

test('chuẩn hóa đường dẫn Git win32 cho topLevel, gitDirOf và checkedOutAt với dấu /, CRLF và giữ khoảng trắng hợp lệ', async () => {
  assert.equal(normalizeGitPath('C:/Users/dev/repo/', 'win32'), 'C:\\Users\\dev\\repo');
  assert.equal(normalizeGitPath('//server/share/repo/', 'win32'), '\\\\server\\share\\repo');
  assert.equal(normalizeGitPath('\\\\?\\C:\\Users\\dev\\repo', 'win32'), 'C:\\Users\\dev\\repo');
  assert.equal(normalizeGitPath('\\\\?\\UNC\\server\\share\\repo', 'win32'), '\\\\server\\share\\repo');
  assert.equal(normalizeGitPath('/tmp/repo/', 'darwin'), '/tmp/repo');
  assert.equal(normalizeGitPath('/project/node_modules ', 'darwin'), '/project/node_modules ');

  assert.equal(sameGitPath('c:/Users/Dev/Repo/', 'C:\\users\\dev\\repo', 'win32'), true);
  assert.equal(sameGitPath('\\\\?\\C:\\Users\\Dev\\Repo', 'C:/users/dev/repo', 'win32'), true);
  assert.equal(sameGitPath('C:\\Users\\Dev\\Repo', 'D:\\Users\\Dev\\Repo', 'win32'), false);
  assert.equal(sameGitPath('C:/project①/node_modules', 'C:/project1/node_modules', 'win32'), false);
  assert.equal(sameGitPath('C:/projectß/node_modules', 'C:/projectSS/node_modules', 'win32'), false);
  assert.equal(sameGitPath('/project/node_modules ', '/project/node_modules', 'darwin'), false);
  assert.equal(sameGitPath('/tmp/Repo', '/tmp/repo', 'linux'), false);

  const runGit = async (_cwd, args) => {
    if (args[1] === '--show-toplevel') return { code: 0, out: 'C:/Users/dev/hq\r\n', err: '' };
    if (args[1] === '--absolute-git-dir') return { code: 0, out: 'C:/Users/dev/hq/.git/worktrees/t-83\r\n', err: '' };
    if (args[0] === 'worktree' && args[1] === 'list') {
      return {
        code: 0,
        out: [
          'worktree C:/Users/dev/hq',
          'HEAD 1111111',
          'branch refs/heads/main',
          '',
          'worktree C:/Users/dev/wt/t-83',
          'HEAD 2222222',
          'branch refs/heads/hq/t-83',
        ].join('\r\n') + '\r\n',
        err: '',
      };
    }
    return { code: 1, out: '', err: '' };
  };

  assert.equal(await topLevel('C:\\Users\\dev\\hq', { platform: 'win32', runGit }), 'C:\\Users\\dev\\hq');
  assert.equal(await gitDirOf('C:\\Users\\dev\\wt\\t-83', { platform: 'win32', runGit }), 'C:\\Users\\dev\\hq\\.git\\worktrees\\t-83');
  assert.equal(await checkedOutAt('C:\\Users\\dev\\hq', 'hq/t-83', { platform: 'win32', runGit }), 'C:\\Users\\dev\\wt\\t-83');
  assert.equal(await checkedOutAt('C:\\Users\\dev\\hq', 'khong-ton-tai', { platform: 'win32', runGit }), '');

  const spacedGit = async () => ({ code: 0, out: '/tmp/repo \r\n', err: '' });
  assert.equal(await topLevel('/tmp/repo ', { platform: 'darwin', runGit: spacedGit }), '/tmp/repo ');
});

test('relatedRoots xử lý đúng dấu phân cách, gốc ổ đĩa, khác ổ và đường dẫn UNC trên win32', () => {
  // Không tra các ổ đĩa và máy chủ UNC giả trên Windows CI.
  const absent = () => { throw Object.assign(new Error('Thiếu thư mục'), { code: 'ENOENT' }); };
  const fsImpl = { realpathSync: { native: absent } };
  for (const [a, b, expected] of [
    ['C:\\work\\repo', 'C:\\work\\repo\\sub', true],
    ['C:\\work\\repo\\sub\\deep', 'c:/Work/Repo', true],
    ['C:\\work\\repo', 'C:\\work\\repo\\', true],
    ['C:\\work\\repo', 'C:\\work\\repo2', false],
    ['C:\\', 'C:\\work\\repo', true],
    ['C:\\work\\repo', 'C:\\', true],
    ['C:\\', 'D:\\work\\repo', false],
    ['C:\\', 'D:\\', false],
    ['C:\\repo', 'D:\\repo', false],
    ['\\\\server\\share', '\\\\server\\share\\sub', true],
    ['//server/share/', '\\\\SERVER\\SHARE\\sub', true],
    ['\\\\server\\share', '\\\\server\\share2', false],
    ['\\\\server\\share', '\\\\server\\other', false],
    ['\\\\server\\share', 'C:\\share', false],
    ['\\\\?\\C:\\work\\repo', 'C:\\work\\repo\\sub', true],
    ['\\\\?\\UNC\\server\\share', '\\\\server\\share\\sub', true],
    ['C:\\dự-án\\café', 'c:\\DỰ-ÁN\\cafe\u0301\\src', true],
  ]) {
    assert.equal(relatedRoots(a, b, 'win32', fsImpl), expected, `${a} vs ${b}`);
    assert.equal(relatedRoots(b, a, 'win32', fsImpl), expected, `${b} vs ${a}`);
  }

  assert.equal(relatedRoots('/work/repo', '/work/repo/sub', 'darwin'), true);
  assert.equal(relatedRoots('/work/repo', '/work/repo2', 'darwin'), false);
  assert.equal(relatedRoots('/', '/work/repo', 'darwin'), true);
  assert.equal(relatedRoots('/work/repo', '/', 'darwin'), true);
});

test('gốc direct lưu qua junction và gốc con 8.3 giữ cùng khóa, phân biệt gốc bên cạnh', () => {
  const paths = new Map([
    ['D:/alias', 'C:/Runner Admin/repo'],
    ['C:/RUNNER~1/repo/sub', 'c:\\Runner Admin\\Repo\\sub'],
    ['C:/RUNNER~1/repo2', 'C:/Runner Admin/repo2'],
  ]);
  const fsImpl = { realpathSync: { native: (value) => {
    assert.ok(paths.has(value));
    return paths.get(value);
  } } };
  for (const [other, nested] of [['C:/RUNNER~1/repo/sub', true], ['C:/RUNNER~1/repo2', false]]) {
    assert.equal(relatedRoots('D:/alias', other, 'win32', fsImpl), nested);
    assert.equal(relatedRoots(other, 'D:/alias', 'win32', fsImpl), nested);
  }
});

test('removeWorktree win32 bảo vệ cây đang khóa và dọn thư mục sót sau khi Git gỡ đăng ký', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-remove-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  const repo = path.join(root, 'repo');
  const wt = path.join(root, 'wt');
  const pkg = path.join(repo, 'node_modules');
  const link = path.join(wt, 'node_modules');
  fs.mkdirSync(pkg, { recursive: true });
  fs.writeFileSync(path.join(pkg, 'index.js'), 'ok');
  fs.mkdirSync(wt);
  fs.writeFileSync(path.join(wt, '.git'), 'gitdir: fixture');
  fs.symlinkSync(pkg, link, dependencyLinkType());

  const registered = fs.realpathSync.native(wt).replaceAll('\\', '/');
  const main = 'worktree ' + repo + '\0HEAD a\0branch refs/heads/main\0\0';
  const ticket = 'worktree ' + registered + '\0HEAD b\0branch refs/heads/hq/t-102\0';
  let list = main;
  let dropRegistration = false;
  const runGit = async (_cwd, args) => {
    if (args[1] === 'list') return { code: 0, out: list, err: '' };
    if (args[1] === 'prune') return { code: 0, out: '', err: '' };
    assert.deepEqual(args, ['worktree', 'remove', '--force', '--', registered]);
    assert.equal(fs.lstatSync(link, { throwIfNoEntry: false }), undefined);
    if (dropRegistration) list = main;
    return { code: 1, out: '', err: 'Permission denied' };
  };
  const options = { platform: 'win32', runGit };
  await assert.rejects(removeWorktree(repo, wt, options), /chưa đăng ký/);
  list = main + ticket + 'locked bảo trì\0\0';
  await assert.rejects(removeWorktree(repo, wt, options), /bị khóa/);
  assert.ok(fs.lstatSync(link).isSymbolicLink());

  list = main + ticket + '\0';
  await assert.rejects(removeWorktree(repo, wt, options), /Permission denied/);
  assert.ok(fs.existsSync(path.join(wt, '.git')));
  dropRegistration = true;
  await removeWorktree(repo, wt, options);
  assert.equal(fs.existsSync(wt), false);
  assert.equal(fs.readFileSync(path.join(pkg, 'index.js'), 'utf8'), 'ok');
  await removeWorktree(repo, wt, options);
});

test('worktree thật kiểm tra gốc git và giữ nguyên node_modules gốc khi gỡ worktree', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-win-paths-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  const repo = path.join(root, 'repo');
  const wt = path.join(root, 'wt');
  const pkg = path.join(repo, 'node_modules', 'demo');
  fs.mkdirSync(pkg, { recursive: true });
  fs.writeFileSync(path.join(pkg, 'index.js'), 'module.exports = "ok";');
  fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n');
  await initRepo(repo);
  await ensureIntegration(repo, 'main');

  await ensureWorktree(repo, wt, 'hq/t-83');
  const wtLink = path.join(wt, 'node_modules');
  assert.equal(fs.lstatSync(wtLink).isSymbolicLink(), true);
  assert.equal(fs.realpathSync.native(await topLevel(wt)), fs.realpathSync.native(wt));
  assert.equal((await git(wt, ['status', '--porcelain'])).out, '');

  await removeWorktree(repo, wt);
  assert.equal(fs.existsSync(wt), false);
  assert.equal(await checkedOutAt(repo, 'hq/t-83'), '');
  assert.equal(fs.readFileSync(path.join(pkg, 'index.js'), 'utf8'), 'module.exports = "ok";');

  if (process.platform !== 'win32') {
    // Chạy cả nhánh gỡ của Windows với danh sách worktree do Git thật xuất ra.
    await ensureWorktree(repo, wt, 'hq/t-83');
    await removeWorktree(repo, wt, { platform: 'win32' });
    assert.equal(fs.existsSync(wt), false);
    assert.equal(await checkedOutAt(repo, 'hq/t-83'), '');
    assert.equal(fs.readFileSync(path.join(pkg, 'index.js'), 'utf8'), 'module.exports = "ok";');
  }
});
