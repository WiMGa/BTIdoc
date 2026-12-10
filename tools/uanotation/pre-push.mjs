#!/usr/bin/env node
// #3834: хук git pre-push — UAnotation и структура (длина, дубли) по тому, что уходит в push; ошибки — push блокируется.
// Ставится install-pre-push.ps1 в .git/hooks/pre-push репозитория. Git подаёт на stdin строки
// «<локальный ref> <локальный sha> <удалённый ref> <удалённый sha>»; база — удалённый sha, для новой ветки — merge-base с origin.
// Обход (git push --no-verify) — только решением User.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const S_ZERO = /^0+$/;
const S_CHECK = path.join(path.dirname(fileURLToPath(import.meta.url)), 'uanotation-check.mjs');

function fnGitOk(lArgs) {
  try {
    return execFileSync('git', lArgs, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

function fnBaseFor(sLocalSha, sRemoteSha) {
  if (!S_ZERO.test(sRemoteSha) && fnGitOk(['cat-file', '-t', sRemoteSha]) === 'commit') return sRemoteSha;
  for (const sRef of ['origin/master', 'origin/main', 'origin/HEAD']) {
    const sBase = fnGitOk(['merge-base', sLocalSha, sRef]);
    if (sBase) return sBase;
  }
  return '';
}

function fnMain() {
  const sInput = fs.readFileSync(0, 'utf8');
  let iExit = 0;
  for (const sLine of sInput.split('\n')) {
    const lParts = sLine.trim().split(/\s+/);
    if (lParts.length < 4 || S_ZERO.test(lParts[1])) continue;   // удаление ветки — проверять нечего
    const sBase = fnBaseFor(lParts[1], lParts[3]);
    if (!sBase || sBase === lParts[1]) continue;
    const oRun = spawnSync(process.execPath, [S_CHECK, '--base', sBase, '--to', lParts[1]], { encoding: 'utf8' });
    process.stdout.write(oRun.stdout || '');
    process.stderr.write(oRun.stderr || '');
    if (oRun.status !== 0) iExit = 1;
  }
  if (iExit !== 0) process.stderr.write('pre-push: КРАСНЫЙ прогон UAnotation — push остановлен. Исправить ошибки выше и повторить push.\n');
  return iExit;
}

process.exitCode = fnMain();
