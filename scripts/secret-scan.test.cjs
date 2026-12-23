const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

test('staged and historical secrets and forced credential paths are blocked', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'secret-scan-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(path.join(__dirname), path.join(dir, 'scripts'), { recursive: true });
  fs.copyFileSync(path.join(__dirname, '../.gitleaks.toml'), path.join(dir, '.gitleaks.toml'));
  const run = (cmd, args) => spawnSync(cmd, args, { cwd: dir, encoding: 'utf8' });
  const git = (...args) => { const r = run('git', args); assert.equal(r.status, 0, r.stderr); };
  const scan = (mode) => run('sh', ['scripts/secret-scan.sh', mode]);
  git('init', '-q');
  git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'user.name', 'Fixture');
  git('config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(dir, 'clean.txt'), 'ordinary content\n');
  git('add', 'clean.txt');
  assert.equal(scan('staged').status, 0);
  git('commit', '-qm', 'clean');
  const secret = 'ghp_' + 'aB3dE5fG7hJ9kL2mN4pQ6rS8tU0vW1xY3zA5';
  fs.writeFileSync(path.join(dir, 'leak.txt'), `token = "${secret}"\n`);
  git('add', 'leak.txt');
  const blocked = scan('staged');
  assert.notEqual(blocked.status, 0);
  assert.ok(!(blocked.stdout + blocked.stderr).includes(secret));
  git('commit', '-qm', 'synthetic secret');
  fs.writeFileSync(path.join(dir, 'leak.txt'), 'removed\n');
  git('add', 'leak.txt');
  git('commit', '-qm', 'remove synthetic secret');
  assert.equal(scan('staged').status, 0);
  const history = scan('history');
  assert.notEqual(history.status, 0);
  assert.ok(!(history.stdout + history.stderr).includes(secret));
  fs.writeFileSync(path.join(dir, '.gitignore'), '.env*\n*.jks\n*.keystore\n!.env.example\n');
  fs.writeFileSync(path.join(dir, '.env.example'), 'example\n');
  git('add', '.gitignore', '.env.example');
  assert.equal(scan('staged').status, 0);
  git('commit', '-qm', 'ignore policy');
  for (const name of ['.env.local', 'test.jks', 'test.keystore']) {
    fs.writeFileSync(path.join(dir, name), 'empty\n');
    assert.notEqual(run('git', ['add', name]).status, 0);
    git('add', '-f', name);
    assert.notEqual(scan('staged').status, 0);
    git('commit', '-qm', 'credential path fixture');
    git('rm', '-q', name);
    git('commit', '-qm', 'remove credential path');
  }
  assert.notEqual(scan('history').status, 0);

});

 test('history rejects a removed credential path with clean contents', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'secret-history-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(__dirname, path.join(dir, 'scripts'), { recursive: true });
  fs.copyFileSync(path.join(__dirname, '../.gitleaks.toml'), path.join(dir, '.gitleaks.toml'));
  const run = (cmd, args) => spawnSync(cmd, args, { cwd: dir, encoding: 'utf8' });
  const git = (...args) => { const r = run('git', args); assert.equal(r.status, 0, r.stderr); };
  git('init', '-q');
  git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'user.name', 'Fixture');
  git('config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(dir, '.env.local'), 'empty\n');
  git('add', '.env.local');
  git('commit', '-qm', 'add path');
  git('rm', '-q', '.env.local');
  git('commit', '-qm', 'remove path');
  const result = run('sh', ['scripts/secret-scan.sh', 'history']);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Credential file path detected/);
});

test('example directory and type-changed credential paths are rejected', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'secret-path-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(__dirname, path.join(dir, 'scripts'), { recursive: true });
  fs.copyFileSync(path.join(__dirname, '../.gitleaks.toml'), path.join(dir, '.gitleaks.toml'));
  const run = (cmd, args) => spawnSync(cmd, args, { cwd: dir, encoding: 'utf8' });
  const git = (...args) => { const r = run('git', args); assert.equal(r.status, 0, r.stderr); };
  git('init', '-q');
  git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'user.name', 'Fixture');
  git('config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(dir, 'x.jks'), 'empty');
  git('add', 'x.jks'); git('commit', '-qm', 'fixture');
  fs.unlinkSync(path.join(dir, 'x.jks')); fs.symlinkSync('missing', path.join(dir, 'x.jks'));
  git('add', 'x.jks');
  assert.notEqual(run('sh', ['scripts/secret-scan.sh', 'staged']).status, 0);
  git('reset', '-q', 'HEAD', '--', 'x.jks');
  fs.mkdirSync(path.join(dir, '.env.example'));
  fs.writeFileSync(path.join(dir, '.env.example', 'secret'), 'empty');
  git('add', '.env.example/secret');
  assert.notEqual(run('sh', ['scripts/secret-scan.sh', 'staged']).status, 0);
});

test('history rejects a credential path introduced only in a merge', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'secret-merge-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(__dirname, path.join(dir, 'scripts'), { recursive: true });
  fs.copyFileSync(path.join(__dirname, '../.gitleaks.toml'), path.join(dir, '.gitleaks.toml'));
  const run = (cmd, args) => spawnSync(cmd, args, { cwd: dir, encoding: 'utf8' });
  const git = (...args) => { const r = run('git', args); assert.equal(r.status, 0, r.stderr); };
  git('init', '-q');
  git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'user.name', 'Fixture');
  git('config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(dir, 'base'), 'base');
  git('add', 'base'); git('commit', '-qm', 'base');
  git('checkout', '-qb', 'side');
  fs.writeFileSync(path.join(dir, 'side'), 'side');
  git('add', 'side'); git('commit', '-qm', 'side');
  git('checkout', '-q', '-');
  fs.writeFileSync(path.join(dir, 'main'), 'main');
  git('add', 'main'); git('commit', '-qm', 'main');
  git('merge', '--no-ff', '--no-commit', 'side');
  fs.writeFileSync(path.join(dir, '.env.merge'), 'empty');
  git('add', '.env.merge'); git('commit', '-qm', 'merge');
  git('rm', '-q', '.env.merge');
  const result = run('sh', ['scripts/secret-scan.sh', 'history']);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Credential file path detected/);
});

test('usage lists the path-only hook mode', () => {
  const result = spawnSync('sh', [path.join(__dirname, 'secret-scan.sh'), 'invalid'], { encoding: 'utf8' });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /staged\|paths-staged\|history/);
});
