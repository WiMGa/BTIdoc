// #3856: тест установщика хука pre-push (install-pre-push.ps1) через pwsh -File, как его зовут на машинах.
// Три пути в -lsRepos — поставлено три; список через запятую; core.hooksPath внутри рабочего дерева — git status пуст;
// несуществующий путь — сообщение «нет репозитория», остальные ставятся. Запуск: node --test tools/uanotation/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const S_DIR = path.dirname(fileURLToPath(import.meta.url));
const S_INSTALL = path.join(S_DIR, 'install-pre-push.ps1');
const S_MARK = '# #3834 UAnotation pre-push';

function fnRepo(sRoot, sName) {
  const sRepo = path.join(sRoot, sName);
  fs.mkdirSync(sRepo, { recursive: true });
  execFileSync('git', ['-C', sRepo, 'init', '-q', '-b', 'master']);
  return sRepo;
}

// Вывод pwsh при перенаправлении — в кодировке консоли (на Windows обычно cp866): ищем строку в обоих прочтениях.
function fnRun(lArgs) {
  const oRes = spawnSync('pwsh', ['-NoProfile', '-File', S_INSTALL, ...lArgs], { encoding: 'buffer' });
  const sOut = new TextDecoder('utf-8').decode(oRes.stdout) + '\n' + new TextDecoder('ibm866').decode(oRes.stdout);
  return { iCode: oRes.status, sOut, sErr: oRes.stderr.toString() };
}

function fnHookOk(sFile) {
  return fs.existsSync(sFile) && fs.readFileSync(sFile, 'utf8').includes(S_MARK);
}

test('pwsh -File с тремя путями в -lsRepos — поставлено в три репозитория', () => {
  const sRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ua-inst-'));
  const lsRepos = ['r1', 'r2', 'r3'].map((sName) => fnRepo(sRoot, sName));
  const oRes = fnRun(['-lsRepos', ...lsRepos]);
  assert.equal(oRes.iCode, 0, oRes.sErr);
  for (const sRepo of lsRepos) {
    assert.ok(fnHookOk(path.join(sRepo, '.git', 'hooks', 'pre-push')), sRepo);
    const sExclude = path.join(sRepo, '.git', 'info', 'exclude');   // обычный .git/hooks — exclude не трогается
    assert.ok(!fs.existsSync(sExclude) || !fs.readFileSync(sExclude, 'utf8').includes('pre-push'), sExclude);
  }
});

test('список через запятую — поставлено в оба', () => {
  const sRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ua-inst-'));
  const lsRepos = ['a1', 'a2'].map((sName) => fnRepo(sRoot, sName));
  const oRes = fnRun(['-lsRepos', lsRepos.join(',')]);
  assert.equal(oRes.iCode, 0, oRes.sErr);
  for (const sRepo of lsRepos) assert.ok(fnHookOk(path.join(sRepo, '.git', 'hooks', 'pre-push')), sRepo);
});

test('core.hooksPath внутри рабочего дерева — хук на месте, git status пуст, строка exclude одна', () => {
  const sRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ua-inst-'));
  const sRepo = fnRepo(sRoot, 'hp');
  execFileSync('git', ['-C', sRepo, 'config', 'core.hooksPath', 'tools/hooks']);
  assert.equal(fnRun(['-lsRepos', sRepo]).iCode, 0);
  assert.ok(fnHookOk(path.join(sRepo, 'tools', 'hooks', 'pre-push')));
  assert.equal(execFileSync('git', ['-C', sRepo, 'status', '--porcelain'], { encoding: 'utf8' }).trim(), '');
  fnRun(['-lsRepos', sRepo]);   // повторная установка не дублирует строку
  const lsExclude = fs.readFileSync(path.join(sRepo, '.git', 'info', 'exclude'), 'utf8').split(/\r?\n/);
  assert.equal(lsExclude.filter((sLine) => sLine === '/tools/hooks/pre-push').length, 1);
});

test('несуществующий путь — сообщение «нет репозитория», остальные ставятся', () => {
  const sRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ua-inst-'));
  const sRepo = fnRepo(sRoot, 'ok');
  const sMissing = path.join(sRoot, 'nope');
  const oRes = fnRun(['-lsRepos', sMissing, sRepo]);
  assert.equal(oRes.iCode, 0, oRes.sErr);
  assert.ok(oRes.sOut.includes(`нет репозитория: ${sMissing}`), oRes.sOut);
  assert.ok(fnHookOk(path.join(sRepo, '.git', 'hooks', 'pre-push')));
});
