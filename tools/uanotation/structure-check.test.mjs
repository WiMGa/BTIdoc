// #3834: тест проверки структуры (длина функций и файлов, дубли) и хука pre-push. Запуск: node --test tools/uanotation/
// Во временном git-репозитории: старый длинный метод вне diff не валит; новый длинный — валит; тронутый старый — предупреждение;
// перенос старого метода в другой файл — предупреждение; скопированный блок — валит; pre-push по коммиту — push блокируется.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fnMask } from './uanotation-check.mjs';
import { fnFunctions, I_FN_ERR } from './structure-check.mjs';

const S_DIR = path.dirname(fileURLToPath(import.meta.url));
const S_CHECK = path.join(S_DIR, 'uanotation-check.mjs');
const S_HOOK = path.join(S_DIR, 'pre-push.mjs');

function fnBody(iLines, sTag) {
  const lOut = [];
  for (let k = 0; k < iLines; k++) lOut.push(`            int i${sTag}${k} = ${k} * 2 + ${sTag.length};`);
  return lOut.join('\n');
}

function fnMethod(sName, iLines, sTag) {
  return `        public void ${sName}()\n        {\n${fnBody(iLines, sTag)}\n        }\n`;
}

function fnClass(sName, lMethods) {
  return `namespace Demo\n{\n    public class ${sName}\n    {\n${lMethods.join('\n')}    }\n}\n`;
}

function fnRepo() {
  const sRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'ua-struct-'));
  const fnGit = (...lArgs) => execFileSync('git', ['-C', sRepo, ...lArgs], { encoding: 'utf8' }).trim();
  fnGit('init', '-q', '-b', 'master');
  fnGit('config', 'user.email', 't@t');
  fnGit('config', 'user.name', 't');
  fnGit('config', 'core.autocrlf', 'false');
  return { sRepo, fnGit };
}

function fnWrite(sRepo, sRel, sText) {
  fs.mkdirSync(path.dirname(path.join(sRepo, sRel)), { recursive: true });
  fs.writeFileSync(path.join(sRepo, sRel), sText);
}

function fnRun(sRepo, lArgs) {
  return spawnSync(process.execPath, [S_CHECK, '--repo', sRepo, ...lArgs], { encoding: 'utf8' });
}

test('функции C#: своя длина без вложенной лямбды; Python — по отступам', () => {
  const sCs = 'class A {\n  public void Run(int a)\n  {\n    int i = 1;\n    Do(() =>\n    {\n      int j = 2;\n    });\n  }\n  public int P { get; set; }\n}\n';
  const lCs = fnFunctions(fnMask(sCs, 'cs'), 'cs');
  assert.deepEqual(lCs.map((e) => `${e.sName}:${e.iStart}-${e.iEnd}:${e.iOwn}`), ['Run:2-9:4', '<лямбда>:5-8:4']);
  const sPy = 'def fn_a(x):\n    y = 1\n    def fn_b():\n        return 2\n    return y\n\ndef fn_c():\n    pass\n';
  const lPy = fnFunctions(fnMask(sPy, 'py'), 'py');
  assert.deepEqual(lPy.map((e) => `${e.sName}:${e.iStart}-${e.iEnd}:${e.iOwn}`), ['fn_a:1-5:3', 'fn_b:3-4:2', 'fn_c:7-8:2']);
});

test('if, catch, new, свойства — не функции', () => {
  const sCs = 'class A {\n  void M()\n  {\n    if (x) { y(); }\n    try { } catch (Exception e) { }\n    object o = new Foo(1) { A = 2 };\n  }\n}\n';
  assert.deepEqual(fnFunctions(fnMask(sCs, 'cs'), 'cs').map((e) => e.sName), ['M']);
});

test('diff: старый длинный метод вне diff — зелено; новый длинный — красно; тронутый старый — предупреждение', () => {
  const { sRepo, fnGit } = fnRepo();
  fnWrite(sRepo, 'Old.cs', fnClass('Old', [fnMethod('Legacy', I_FN_ERR + 30, 'L'), fnMethod('Small', 5, 'S')]));
  fnGit('add', '.');
  fnGit('commit', '-q', '-m', 'база');
  const sBase = fnGit('rev-parse', 'HEAD');

  fnWrite(sRepo, 'Old.cs', fnClass('Old', [fnMethod('Legacy', I_FN_ERR + 30, 'L'), fnMethod('Small', 6, 'S')]));
  let oRun = fnRun(sRepo, ['--base', sBase]);
  assert.equal(oRun.status, 0, oRun.stdout);

  fnWrite(sRepo, 'Old.cs', fnClass('Old', [fnMethod('Legacy', I_FN_ERR + 31, 'L'), fnMethod('Small', 5, 'S')]));
  oRun = fnRun(sRepo, ['--base', sBase]);
  assert.equal(oRun.status, 0, oRun.stdout);
  assert.match(oRun.stdout, /предупреждение Old\.cs:5 \[UA-FN-LEN\] «Legacy» — 184 строк \(> 150; была 183, старый длинный метод тронут/);

  fnWrite(sRepo, 'New.cs', fnClass('New', [fnMethod('TooLong', I_FN_ERR + 5, 'N')]));
  oRun = fnRun(sRepo, ['--base', sBase]);
  assert.equal(oRun.status, 1, oRun.stdout);
  assert.match(oRun.stdout, /ОШИБКА New\.cs:5 \[UA-FN-LEN\] «TooLong» — 158 строк \(> 150, новая\)/);
});

test('diff: метод вырос за порог — красно; перенос старого длинного в другой файл — предупреждение', () => {
  const { sRepo, fnGit } = fnRepo();
  fnWrite(sRepo, 'A.cs', fnClass('A', [fnMethod('Grow', 140, 'G'), fnMethod('Legacy', 200, 'L')]));
  fnGit('add', '.');
  fnGit('commit', '-q', '-m', 'база');
  const sBase = fnGit('rev-parse', 'HEAD');
  fnWrite(sRepo, 'A.cs', fnClass('A', [fnMethod('Grow', 160, 'G')]));
  fnWrite(sRepo, 'B.cs', fnClass('B', [fnMethod('Legacy', 200, 'L')]));
  const oRun = fnRun(sRepo, ['--base', sBase]);
  assert.equal(oRun.status, 1, oRun.stdout);
  assert.match(oRun.stdout, /ОШИБКА A\.cs:5 \[UA-FN-LEN\] «Grow» — 163 строк \(> 150, была 143 — выросла за порог\)/);
  assert.match(oRun.stdout, /предупреждение B\.cs:5 \[UA-FN-LEN\] «Legacy» — 203 строк \(> 150; перенос старого метода/);
});

test('diff: скопированный блок из 15+ значимых строк — красно; новый файл > 800 строк — красно', () => {
  const { sRepo, fnGit } = fnRepo();
  fnWrite(sRepo, 'A.cs', fnClass('A', [fnMethod('Source', 20, 'D')]));
  fnGit('add', '.');
  fnGit('commit', '-q', '-m', 'база');
  const sBase = fnGit('rev-parse', 'HEAD');
  fnWrite(sRepo, 'B.cs', fnClass('B', [fnMethod('Copy', 20, 'D')]));
  let oRun = fnRun(sRepo, ['--base', sBase]);
  assert.equal(oRun.status, 1, oRun.stdout);
  assert.match(oRun.stdout, /ОШИБКА B\.cs:\d+ \[UA-DUP\] блок от 15 значимых строк повторяет A\.cs:\d+/);

  fs.rmSync(path.join(sRepo, 'B.cs'));
  const lMethods = [];
  for (let k = 0; k < 12; k++) lMethods.push(fnMethod(`M${k}`, 70, `F${k}`));
  fnWrite(sRepo, 'Big.cs', fnClass('Big', lMethods));
  oRun = fnRun(sRepo, ['--base', sBase]);
  assert.equal(oRun.status, 1, oRun.stdout);
  assert.match(oRun.stdout, /ОШИБКА Big\.cs:1 \[UA-FILE-LEN\] файл \d+ строк \(> 800, новый\)/);
});

test('pre-push: коммит с длинным методом — push блокируется; мусор рабочего дерева не в счёт', () => {
  const { sRepo, fnGit } = fnRepo();
  fnWrite(sRepo, 'A.cs', fnClass('A', [fnMethod('Small', 5, 'S')]));
  fnGit('add', '.');
  fnGit('commit', '-q', '-m', 'база');
  const sBase = fnGit('rev-parse', 'HEAD');

  fnWrite(sRepo, 'Long.cs', fnClass('Long', [fnMethod('TooLong', 170, 'P')]));
  fnGit('add', '.');
  fnGit('commit', '-q', '-m', 'длинный');
  const sHead = fnGit('rev-parse', 'HEAD');
  fnWrite(sRepo, 'junk.cs', 'class J { void M() { var x = 1; } }\n');   // не закоммичено — хук не смотрит
  const fnHook = (sTo) => spawnSync(process.execPath, [S_HOOK], { cwd: sRepo, encoding: 'utf8',
    input: `refs/heads/master ${sTo} refs/heads/master ${sBase}\n` });

  let oRun = fnHook(sHead);
  assert.equal(oRun.status, 1, oRun.stdout + oRun.stderr);
  assert.match(oRun.stdout, /ОШИБКА Long\.cs:5 \[UA-FN-LEN\]/);
  assert.doesNotMatch(oRun.stdout, /junk\.cs/);
  assert.match(oRun.stderr, /push остановлен/);

  fnGit('reset', '-q', '--hard', sBase);
  fnWrite(sRepo, 'A.cs', fnClass('A', [fnMethod('Small', 6, 'S')]));
  fnGit('commit', '-q', '-am', 'мелкое');
  oRun = fnHook(fnGit('rev-parse', 'HEAD'));
  assert.equal(oRun.status, 0, oRun.stdout + oRun.stderr);
});

test('старый файл > 800 строк: +14 за push — предупреждение, +15 — ошибка; drakon/viewer.js не проверяется (#3846)', () => {
  const { sRepo, fnGit } = fnRepo();
  const lMethods = [];
  for (let k = 0; k < 12; k++) lMethods.push(fnMethod(`M${k}`, 70, `F${k}`));
  fnWrite(sRepo, 'Big.cs', fnClass('Big', lMethods));
  fnGit('add', '.');
  fnGit('commit', '-q', '-m', 'база');
  const sBase = fnGit('rev-parse', 'HEAD');
  const iBase = fs.readFileSync(path.join(sRepo, 'Big.cs'), 'utf8').replace(/\n$/, '').split('\n').length;

  fnWrite(sRepo, 'Big.cs', fnClass('Big', [...lMethods, fnMethod('Add14', 10, 'A')]));   // метод: 3 + 10 строк + пустая = 14
  let oRun = fnRun(sRepo, ['--base', sBase]);
  assert.equal(oRun.status, 0, oRun.stdout);
  assert.match(oRun.stdout, new RegExp(`предупреждение Big\\.cs:1 \\[UA-FILE-LEN\\] старый файл растёт: ${iBase} → ${iBase + 14} строк \\(\\+14`));

  fnWrite(sRepo, 'Big.cs', fnClass('Big', [...lMethods, fnMethod('Add15', 11, 'A')]));
  oRun = fnRun(sRepo, ['--base', sBase]);
  assert.equal(oRun.status, 1, oRun.stdout);
  assert.match(oRun.stdout, new RegExp(`ОШИБКА Big\\.cs:1 \\[UA-FILE-LEN\\] старый файл вырос: ${iBase} → ${iBase + 15} строк \\(\\+15`));

  fnGit('checkout', '-q', '--', 'Big.cs');
  const lLines = ['function fnHuge() {'];
  for (let k = 0; k < 900; k++) lLines.push(`  const iV${k} = ${k};`);
  lLines.push('}');
  fnWrite(sRepo, 'drakon/viewer.js', lLines.join('\n') + '\n');
  oRun = fnRun(sRepo, ['--base', sBase]);
  assert.equal(oRun.status, 0, oRun.stdout);
  assert.doesNotMatch(oRun.stdout, /UA-FN-LEN|UA-FILE-LEN/);
});
