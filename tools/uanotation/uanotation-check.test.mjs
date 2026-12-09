// #3766: тест самой проверки UAnotation. Запуск: node --test tools/uanotation/ (входит в test.ps1 BTIdoc).
// Фикстуры с нарушениями — красно; чистые (с var / DateTime.Now / timestamp в строках и комментариях) — зелено;
// во временном git-репозитории: старый код вне diff не валит, новая строка с var — валит.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fnCheckText } from './uanotation-check.mjs';

const S_DIR = path.dirname(fileURLToPath(import.meta.url));
const S_CHECK = path.join(S_DIR, 'uanotation-check.mjs');
const S_FIXTURES = path.join(S_DIR, 'fixtures');
const DC_LANG = new Map([['.cs', 'cs'], ['.js', 'js'], ['.ts', 'ts'], ['.sql', 'sql'], ['.py', 'py'], ['.html', 'html']]);

function fnCheckFixture(sName) {
  const sText = fs.readFileSync(path.join(S_FIXTURES, sName), 'utf8');
  return fnCheckText(sText, DC_LANG.get(path.extname(sName)), null);
}

function fnCodes(lFound) {
  return lFound.map((eItem) => `${eItem.iLine}:${eItem.sCode}`);
}

function fnRunCheck(lArgs) {
  return spawnSync(process.execPath, [S_CHECK, ...lArgs], { encoding: 'utf8' });
}

test('var в C# — ошибки на каждой строке объявления', () => {
  assert.deepEqual(fnCodes(fnCheckFixture('bad_var.cs').lErrors), ['5:UA-VAR', '6:UA-VAR', '7:UA-VAR']);
});

test('DateTime.Now, DateTime.Today, DateTimeOffset.Now в C# — ошибки', () => {
  assert.deepEqual(fnCodes(fnCheckFixture('bad_now.cs').lErrors), ['4:UA-NOW', '5:UA-NOW', '6:UA-NOW']);
});

test('var в JS, TS и в <script> HTML — ошибки, текст страницы — нет', () => {
  assert.deepEqual(fnCodes(fnCheckFixture('bad_var.js').lErrors), ['1:UA-VAR', '3:UA-VAR']);
  assert.deepEqual(fnCodes(fnCheckFixture('bad_var.ts').lErrors), ['1:UA-VAR', '3:UA-VAR']);
  assert.deepEqual(fnCodes(fnCheckFixture('bad_var.html').lErrors), ['4:UA-VAR']);
});

test('TIMESTAMP без часового пояса и CREATE TABLE без t_ в SQL — ошибки', () => {
  assert.deepEqual(fnCodes(fnCheckFixture('bad_timestamp.sql').lErrors), ['1:UA-TIMESTAMP', '2:UA-TIMESTAMP', '2:UA-TABLE', '3:UA-TIMESTAMP']);
});

// #3790 (v6, III): префиксы обязательны только в JS без TS; в C#, TypeScript и Python — по желанию
test('имена без префикса в C#, TypeScript и Python — ни предупреждений, ни ошибок (v6)', () => {
  for (const sName of ['noprefix.cs', 'noprefix.ts', 'bad_names.py']) {
    const oResult = fnCheckFixture(sName);
    assert.deepEqual(fnCodes(oResult.lErrors), [], sName);
    assert.deepEqual(oResult.lWarnings.map((eItem) => eItem.sMsg), [], sName);
  }
});

test('имена без префикса в JS — предупреждения со ссылкой на раздел III, не ошибки', () => {
  const oResult = fnCheckFixture('noprefix.js');
  assert.equal(oResult.lErrors.length, 0);
  assert.deepEqual(oResult.lWarnings.map((eItem) => eItem.sMsg.split('»')[0].slice(1)), ['symbol', 'range', 'count', 'items']);
  assert.ok(oResult.lWarnings.every((eItem) => eItem.sMsg.endsWith('без префикса (III)')));
});

test('сообщения ядра ссылаются на разделы v6: var — II п.1, время — V, имена БД — IV', () => {
  assert.match(fnCheckFixture('bad_var.cs').lErrors[0].sMsg, /\(II п\.1\)/);
  assert.match(fnCheckFixture('bad_var.ts').lErrors[0].sMsg, /\(II п\.1\)/);
  assert.match(fnCheckFixture('bad_now.cs').lErrors[0].sMsg, /\(V\)/);
  const lSql = fnCheckFixture('bad_timestamp.sql').lErrors;
  assert.match(lSql.find((eItem) => eItem.sCode === 'UA-TIMESTAMP').sMsg, /\(V\)/);
  assert.match(lSql.find((eItem) => eItem.sCode === 'UA-TABLE').sMsg, /\(IV\)/);
});

for (const sName of ['clean.cs', 'clean.js', 'clean.ts', 'clean.sql', 'clean.py', 'clean.html']) {
  test(`чистая фикстура ${sName} — ни ошибок, ни предупреждений`, () => {
    const oResult = fnCheckFixture(sName);
    assert.deepEqual(fnCodes(oResult.lErrors), []);
    assert.deepEqual(oResult.lWarnings.map((eItem) => `${eItem.iLine}: ${eItem.sMsg}`), []);
  });
}

test('CLI --files: нарушение — код выхода 1, чистые — 0', () => {
  const eBad = fnRunCheck(['--files', path.join(S_FIXTURES, 'bad_var.ts')]);
  assert.equal(eBad.status, 1, eBad.stdout + eBad.stderr);
  assert.match(eBad.stdout, /КРАСНЫЙ/);
  const lClean = ['clean.cs', 'clean.js', 'clean.ts', 'clean.sql', 'clean.py', 'clean.html'].map((sName) => path.join(S_FIXTURES, sName));
  const eClean = fnRunCheck(['--files', ...lClean]);
  assert.equal(eClean.status, 0, eClean.stdout + eClean.stderr);
  assert.match(eClean.stdout, /ЗЕЛЁНЫЙ/);
});

test('git diff: старый var вне diff не валит, новая строка с var валит, var в комментарии — нет', () => {
  const sRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'uanotation-'));
  const fnGit = (...lArgs) => execFileSync('git', ['-C', sRepo, ...lArgs], { encoding: 'utf8' });
  try {
    fnGit('init', '-q');
    fnGit('config', 'user.name', 'uanotation-test');
    fnGit('config', 'user.email', 'uanotation-test@example.invalid');
    fnGit('config', 'core.autocrlf', 'false');
    const sFile = path.join(sRepo, 'old.js');
    fs.writeFileSync(sFile, 'var sOld = 1;\nconst sKeep = 2;\n');
    fnGit('add', '.');
    fnGit('commit', '-q', '-m', 'база');

    fs.appendFileSync(sFile, 'const sNew = 3;\n');
    const eClean = fnRunCheck(['--repo', sRepo, '--base', 'HEAD']);
    assert.equal(eClean.status, 0, eClean.stdout + eClean.stderr);

    fs.appendFileSync(sFile, '// var sComment = 4;\n');
    const eComment = fnRunCheck(['--repo', sRepo, '--base', 'HEAD']);
    assert.equal(eComment.status, 0, eComment.stdout + eComment.stderr);

    fs.appendFileSync(sFile, 'var sBad = 5;\n');
    const eBad = fnRunCheck(['--repo', sRepo, '--base', 'HEAD']);
    assert.equal(eBad.status, 1, eBad.stdout + eBad.stderr);
    assert.match(eBad.stdout, /old\.js:5 \[UA-VAR\]/);
    assert.doesNotMatch(eBad.stdout, /old\.js:1 /);

    fs.writeFileSync(sFile, 'var sOld = 1;\nconst sKeep = 2;\n');
    fs.writeFileSync(path.join(sRepo, 'fresh.cs'), 'class CFresh { void fnRun() { var iX = 1; } }\n');
    const eUntracked = fnRunCheck(['--repo', sRepo, '--base', 'HEAD']);
    assert.equal(eUntracked.status, 1, eUntracked.stdout + eUntracked.stderr);
    assert.match(eUntracked.stdout, /fresh\.cs:1 \[UA-VAR\]/);

    fs.writeFileSync(path.join(sRepo, '.uanotation-ignore'), 'fresh.cs\n');
    const eIgnored = fnRunCheck(['--repo', sRepo, '--base', 'HEAD']);
    assert.equal(eIgnored.status, 0, eIgnored.stdout + eIgnored.stderr);
  } finally {
    fs.rmSync(sRepo, { recursive: true, force: true });
  }
});
