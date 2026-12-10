// #3834: проверка структуры по diff (узел 4.5 FORUMS_3760, пороги — разбор GL 131797 ч.3) — часть прогона UAnotation.
// Проверяется только новое и изменённое; старый нетронутый код не валит.
//
// Ошибка (красный прогон, push блокируется):
//   UA-FN-LEN   — функция или метод длиннее I_FN_ERR строк (своих, без вложенных функций): новая, или была не длиннее
//                 порога и выросла за него;
//   UA-FILE-LEN — файл длиннее I_FILE_ERR строк: новый, или был не длиннее порога и вырос за него, или старый длинный файл
//                 вырос за один push на I_FILE_GROW_ERR строк и больше (#3846);
//   UA-DUP      — добавлен блок из I_DUP_LINES и больше значимых строк, который уже есть в репозитории (копипаст).
// Предупреждение: изменённая функция длиннее I_FN_WARN; изменённая старая функция, уже длиннее I_FN_ERR, или перенесённая
// без роста; новый файл длиннее I_FILE_WARN; рост старого файла, уже длиннее I_FILE_ERR, меньше чем на I_FILE_GROW_ERR строк.
// Сторонний код вне проверки структуры — L_STRUCT_IGNORE (по концу пути), кроме общего .uanotation-ignore.
// Языки: C#, JS, TS — функции по фигурным скобкам; Python — по отступам. Строки и комментарии замаскированы до разбора.

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';

export const I_FN_WARN = 80;
export const I_FN_ERR = 150;
export const I_FILE_WARN = 500;
export const I_FILE_ERR = 800;
export const I_DUP_LINES = 15;
export const I_FILE_GROW_ERR = 15;   // #3846: рост старого файла > I_FILE_ERR за один push — ошибка с 15 строк

// #3846: сторонние движки — не наш код (DrakonWidget, 23 тыс. строк)
const L_STRUCT_IGNORE = ['drakon/viewer.js'];

export function fnIsStructIgnored(sRel) {
  const sPosix = sRel.replace(/\\/g, '/').toLowerCase();
  return L_STRUCT_IGNORE.some((sTail) => sPosix === sTail || sPosix.endsWith('/' + sTail));
}

export const HS_STRUCT_LANGS = new Set(['cs', 'js', 'ts', 'py']);

const HS_NOT_FN = new Set(['if', 'for', 'foreach', 'while', 'switch', 'catch', 'using', 'lock', 'fixed', 'return', 'new',
  'typeof', 'nameof', 'sizeof', 'await', 'when', 'checked', 'unchecked', 'default', 'with', 'base', 'this']);
const HS_SKIP_WORDS = new Set(['function', 'async', 'static', 'public', 'private', 'protected', 'internal', 'override',
  'virtual', 'abstract', 'sealed', 'extern', 'unsafe', 'partial', 'export', 'get', 'set']);
const E_FN_TAIL = /\)\s*(?::[^{};]*|where\s[^{};]*)?$/;
const E_ARROW_TAIL = /=>\s*$/;
const E_CALL = /([A-Za-z_$][\w$]*)\s*(?:<[^<>()]*>)?\s*\(/g;

// ---------- функции ----------

function fnLineAt(aiStarts, iPos) {
  let iLo = 0;
  let iHi = aiStarts.length - 1;
  while (iLo < iHi) {
    const iMid = (iLo + iHi + 1) >> 1;
    if (aiStarts[iMid] <= iPos) iLo = iMid; else iHi = iMid - 1;
  }
  return iLo + 1;
}

// Имя функции по заголовку перед «{»; null — не функция (if, класс, свойство, инициализатор объекта).
function fnHeaderName(sHeader) {
  const sHead = sHeader.replace(/\[[^\]]*\]/g, ' ').trim();
  if (E_ARROW_TAIL.test(sHead)) {
    const oAssign = /([A-Za-z_$][\w$]*)\s*[:=]\s*(?:async\s*)?(?:\([^]*\)|[\w$]+)\s*=>\s*$/.exec(sHead);
    return oAssign ? oAssign[1] : '<лямбда>';
  }
  if (!E_FN_TAIL.test(sHead)) return null;
  for (const eMatch of sHead.matchAll(E_CALL)) {
    const sName = eMatch[1];
    if (HS_SKIP_WORDS.has(sName)) continue;
    if (HS_NOT_FN.has(sName)) return null;
    if (/\bnew\s+$/.test(sHead.slice(0, eMatch.index))) return null;
    return sName;
  }
  return /\bfunction\s*\($/.test(sHead.replace(/\([^]*$/, '(')) ? '<анонимная>' : null;
}

function fnFunctionsBraces(sMasked) {
  const aiStarts = [0];
  for (let k = 0; k < sMasked.length; k++) if (sMasked[k] === '\n') aiStarts.push(k + 1);
  const lStack = [];   // все открытые скобки: функция { sName, iStart, oParent } или null
  const lFnStack = [];   // только открытые функции — родитель вложенной
  const lFound = [];
  let iBoundary = 0;
  for (let k = 0; k < sMasked.length; k++) {
    const sCh = sMasked[k];
    if (sCh === '{') {
      const sHeader = sMasked.slice(iBoundary, k);
      const sName = fnHeaderName(sHeader);
      const iFirst = sHeader.search(/\S/);
      const oFn = sName === null ? null
        : { sName, iStart: fnLineAt(aiStarts, iFirst < 0 ? k : iBoundary + iFirst), oParent: lFnStack[lFnStack.length - 1] || null };
      lStack.push(oFn);
      if (oFn) lFnStack.push(oFn);
      iBoundary = k + 1;
    } else if (sCh === '}') {
      const oTop = lStack.pop();
      if (oTop) {
        lFnStack.pop();
        oTop.iEnd = fnLineAt(aiStarts, k);
        lFound.push(oTop);
      }
      iBoundary = k + 1;
    } else if (sCh === ';') iBoundary = k + 1;
  }
  return lFound;
}

function fnFunctionsPy(sMasked) {
  const lLines = sMasked.split('\n');
  const lFound = [];
  for (let k = 0; k < lLines.length; k++) {
    const oDef = /^(\s*)(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/.exec(lLines[k]);
    if (!oDef) continue;
    const iIndent = oDef[1].length;
    let iEnd = k;
    for (let j = k + 1; j < lLines.length; j++) {
      if (!lLines[j].trim()) continue;
      if (lLines[j].length - lLines[j].trimStart().length <= iIndent) break;
      iEnd = j;
    }
    // родитель — ближайшая объемлющая def (начата раньше и ещё не закончилась)
    const oParent = lFound.filter((eOuter) => eOuter.iEnd >= iEnd + 1).pop() || null;
    lFound.push({ sName: oDef[2], iStart: k + 1, iEnd: iEnd + 1, oParent });
  }
  return lFound;
}

// Функции файла: имя, строки, своя длина (без вложенных функций), ключ «имя#порядковый» для сверки с базой.
export function fnFunctions(sMasked, sLang) {
  const lFound = (sLang === 'py' ? fnFunctionsPy(sMasked) : fnFunctionsBraces(sMasked)).sort((eA, eB) => eA.iStart - eB.iStart);
  const dcOrdinal = new Map();
  for (const eFn of lFound) eFn.iOwn = eFn.iEnd - eFn.iStart + 1;
  for (const eFn of lFound) if (eFn.oParent) eFn.oParent.iOwn -= eFn.iEnd - eFn.iStart + 1;
  for (const eFn of lFound) {
    const iOrd = dcOrdinal.get(eFn.sName) || 0;
    dcOrdinal.set(eFn.sName, iOrd + 1);
    eFn.sKey = `${eFn.sName}#${iOrd}`;
  }
  return lFound;
}

// ---------- длина функций и файла ----------

// oFile: { sText, sMasked, sLang, hsLines (null — весь файл новый), sBaseText (null — файла в базе не было), sBaseMasked }
// dcMovedOwn: имя функции → своя длина в базе среди всех файлов diff (перенос старого метода в другой файл).
export function fnCheckLengths(oFile, dcMovedOwn) {
  const lErrors = [];
  const lWarnings = [];
  const fnTouched = (iFrom, iTo) => {
    if (oFile.hsLines === null) return true;
    for (let k = iFrom; k <= iTo; k++) if (oFile.hsLines.has(k)) return true;
    return false;
  };
  const dcBase = new Map();
  if (oFile.sBaseMasked !== null) for (const eFn of fnFunctions(oFile.sBaseMasked, oFile.sLang)) dcBase.set(eFn.sKey, eFn);
  for (const eFn of fnFunctions(oFile.sMasked, oFile.sLang)) {
    if (eFn.iOwn <= I_FN_WARN || !fnTouched(eFn.iStart, eFn.iEnd)) continue;
    const sLen = `«${eFn.sName}» — ${eFn.iOwn} строк`;
    if (eFn.iOwn <= I_FN_ERR) {
      lWarnings.push({ iLine: eFn.iStart, sCode: 'UA-FN-LEN', sMsg: `${sLen} (> ${I_FN_WARN}; ошибка с > ${I_FN_ERR})` });
      continue;
    }
    const oBase = dcBase.get(eFn.sKey);
    const iBaseOwn = oBase ? oBase.iOwn : (dcMovedOwn.get(eFn.sName) || 0);
    if (iBaseOwn > I_FN_ERR) {
      const sWhy = oBase ? `была ${iBaseOwn}, старый длинный метод тронут` : `перенос старого метода (${iBaseOwn} строк)`;
      lWarnings.push({ iLine: eFn.iStart, sCode: 'UA-FN-LEN', sMsg: `${sLen} (> ${I_FN_ERR}; ${sWhy} — разбить при плановой правке)` });
    } else {
      const sWhy = oBase ? `была ${iBaseOwn} — выросла за порог` : 'новая';
      lErrors.push({ iLine: eFn.iStart, sCode: 'UA-FN-LEN', sMsg: `${sLen} (> ${I_FN_ERR}, ${sWhy}): разбить на части` });
    }
  }
  const iLines = oFile.sText.replace(/\n$/, '').split('\n').length;
  const iBaseLines = oFile.sBaseText === null ? 0 : oFile.sBaseText.replace(/\n$/, '').split('\n').length;
  const bNewFile = oFile.sBaseText === null;
  if (iLines > I_FILE_ERR && (bNewFile || iBaseLines <= I_FILE_ERR)) {
    lErrors.push({ iLine: 1, sCode: 'UA-FILE-LEN', sMsg: `файл ${iLines} строк (> ${I_FILE_ERR}, ${bNewFile ? 'новый' : `был ${iBaseLines}`}): вынести части в отдельные файлы` });
  } else if (iLines > I_FILE_ERR && iLines - iBaseLines >= I_FILE_GROW_ERR) {
    lErrors.push({ iLine: 1, sCode: 'UA-FILE-LEN', sMsg: `старый файл вырос: ${iBaseLines} → ${iLines} строк (+${iLines - iBaseLines}, > ${I_FILE_ERR}; ошибка с +${I_FILE_GROW_ERR}): новое — в отдельный файл` });
  } else if (iLines > I_FILE_ERR && iLines > iBaseLines) {
    lWarnings.push({ iLine: 1, sCode: 'UA-FILE-LEN', sMsg: `старый файл растёт: ${iBaseLines} → ${iLines} строк (+${iLines - iBaseLines}, > ${I_FILE_ERR}; ошибка с +${I_FILE_GROW_ERR})` });
  } else if (bNewFile && iLines > I_FILE_WARN) {
    lWarnings.push({ iLine: 1, sCode: 'UA-FILE-LEN', sMsg: `новый файл ${iLines} строк (> ${I_FILE_WARN}; ошибка с > ${I_FILE_ERR})` });
  }
  return { lErrors, lWarnings };
}

// ---------- дубли ----------

// Значимые строки: без пустых и строк из одних скобок и знаков; пробелы схлопнуты. Строковые литералы — как есть.
function fnSignificant(sText) {
  const lOut = [];
  const lLines = sText.split('\n');
  for (let k = 0; k < lLines.length; k++) {
    const sNorm = lLines[k].trim().replace(/\s+/g, ' ');
    if (!sNorm.replace(/[{}()[\];,]/g, '').trim()) continue;
    lOut.push({ iLine: k + 1, sNorm });
  }
  return lOut;
}

function fnWindowHash(lSig, iFrom) {
  const eHash = crypto.createHash('sha1');
  for (let k = iFrom; k < iFrom + I_DUP_LINES; k++) eHash.update(lSig[k].sNorm).update('\n');
  return eHash.digest('base64');
}

// Индекс окон из I_DUP_LINES значимых строк по всем файлам репозитория: хеш → [{ sRel, iIdx }].
export function fnBuildDupIndex(lFiles) {
  const dcIndex = new Map();
  const dcSig = new Map();
  for (const oFile of lFiles) {
    const lSig = fnSignificant(oFile.sText);
    dcSig.set(oFile.sRel, lSig);
    for (let k = 0; k + I_DUP_LINES <= lSig.length; k++) {
      const sHash = fnWindowHash(lSig, k);
      if (!dcIndex.has(sHash)) dcIndex.set(sHash, []);
      dcIndex.get(sHash).push({ sRel: oFile.sRel, iIdx: k });
    }
  }
  return { dcIndex, dcSig };
}

// Дубли в добавленных строках файла: окно целиком из добавленных строк, которое есть в другом месте репозитория.
export function fnFindDups(oIndex, sRel, hsLines) {
  const lSig = oIndex.dcSig.get(sRel) || [];
  const lFound = [];
  let iSkipTo = -1;
  for (let k = 0; k + I_DUP_LINES <= lSig.length; k++) {
    if (k < iSkipTo) continue;
    let bAdded = true;
    for (let j = k; j < k + I_DUP_LINES && bAdded; j++) if (hsLines !== null && !hsLines.has(lSig[j].iLine)) bAdded = false;
    if (!bAdded) continue;
    const lSame = (oIndex.dcIndex.get(fnWindowHash(lSig, k)) || [])
      .filter((eHit) => eHit.sRel !== sRel || Math.abs(eHit.iIdx - k) >= I_DUP_LINES);
    if (lSame.length === 0) continue;
    const eOther = lSame[0];
    const iOtherLine = oIndex.dcSig.get(eOther.sRel)[eOther.iIdx].iLine;
    lFound.push({ iLine: lSig[k].iLine, sCode: 'UA-DUP',
      sMsg: `блок от ${I_DUP_LINES} значимых строк повторяет ${eOther.sRel}:${iOtherLine} — вынести общее` });
    iSkipTo = k + I_DUP_LINES;
  }
  return lFound;
}

// ---------- git: файлы коммита одним процессом ----------

// Тексты файлов из ревизии: Map путь → текст (нет файла или бинарный — отсутствует в Map).
export function fnReadBlobs(sRepo, sRef, lPaths) {
  const dcText = new Map();
  if (lPaths.length === 0) return dcText;
  const aOut = execFileSync('git', ['-C', sRepo, 'cat-file', '--batch'],
    { input: lPaths.map((sRel) => `${sRef}:${sRel}`).join('\n') + '\n', maxBuffer: 1024 * 1024 * 1024 });
  let iPos = 0;
  for (const sRel of lPaths) {
    const iEol = aOut.indexOf(10, iPos);
    const sHeader = aOut.subarray(iPos, iEol).toString('utf8');
    iPos = iEol + 1;
    const oHead = /^\S+ blob (\d+)$/.exec(sHeader);
    if (!oHead) continue;   // «… missing» — файла в ревизии нет
    const iSize = Number(oHead[1]);
    const aBlob = aOut.subarray(iPos, iPos + iSize);
    iPos += iSize + 1;
    if (!aBlob.includes(0)) dcText.set(sRel, aBlob.toString('utf8').replace(/^﻿/, ''));
  }
  return dcText;
}

// ---------- прогон по diff ----------

// oCtx: { sRepo, sBaseSha, sToSha ('' — рабочее дерево), dcLines (путь → Set строк | null), fnIsIgnoredRel, fnLangOf, fnMask,
//         fnReadWork (путь → текст | null), dcToText (тексты ревизии sToSha для изменённых файлов) }
export function fnStructureDiff(oCtx) {
  const fnGitOut = (lArgs) => execFileSync('git', ['-C', oCtx.sRepo, '-c', 'core.quotePath=false', ...lArgs],
    { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
  const fnStructLang = (sRel) => {
    const sLang = oCtx.fnLangOf(sRel);
    return sLang && HS_STRUCT_LANGS.has(sLang) && !oCtx.fnIsIgnoredRel(sRel) && !fnIsStructIgnored(sRel) ? sLang : null;
  };
  const lRange = oCtx.sToSha ? [oCtx.sBaseSha, oCtx.sToSha] : [oCtx.sBaseSha];
  // старые пути удалённых и переименованных файлов — откуда мог прийти перенесённый метод
  const lGone = [];
  for (const sLine of fnGitOut(['diff', '--name-status', '-M', ...lRange, '--']).split('\n')) {
    const lParts = sLine.split('\t');
    if (/^[DR]/.test(lParts[0] || '') && lParts[1]) lGone.push(lParts[1]);
  }
  const lChanged = [...oCtx.dcLines.keys()].filter((sRel) => fnStructLang(sRel));
  const dcBaseText = fnReadBlobs(oCtx.sRepo, oCtx.sBaseSha, [...new Set([...lChanged, ...lGone.filter((sRel) => fnStructLang(sRel))])]);
  const dcMovedOwn = new Map();
  for (const [sRel, sText] of dcBaseText) {
    for (const eFn of fnFunctions(oCtx.fnMask(sText, fnStructLang(sRel)), fnStructLang(sRel))) {
      dcMovedOwn.set(eFn.sName, Math.max(dcMovedOwn.get(eFn.sName) || 0, eFn.iOwn));
    }
  }
  // все файлы репозитория (для дублей): ревизия sToSha или рабочее дерево с неотслеживаемыми
  const sList = oCtx.sToSha ? fnGitOut(['ls-tree', '-r', '--name-only', '-z', oCtx.sToSha])
    : fnGitOut(['ls-files', '-z']) + fnGitOut(['ls-files', '--others', '--exclude-standard', '-z']);
  const lAll = [...new Set(sList.split('\0').filter((sRel) => sRel && fnStructLang(sRel)))];
  const dcAllText = oCtx.sToSha ? fnReadBlobs(oCtx.sRepo, oCtx.sToSha, lAll)
    : new Map(lAll.map((sRel) => [sRel, oCtx.fnReadWork(sRel)]).filter((lPair) => lPair[1] !== null));
  const oIndex = fnBuildDupIndex([...dcAllText].map(([sRel, sText]) => ({ sRel, sText })));
  const lErrors = [];
  const lWarnings = [];
  for (const sRel of lChanged) {
    const sText = dcAllText.get(sRel);
    if (sText === undefined) continue;
    const sLang = fnStructLang(sRel);
    const sBaseText = dcBaseText.has(sRel) ? dcBaseText.get(sRel) : null;
    const hsLines = oCtx.dcLines.get(sRel);
    const oLen = fnCheckLengths({ sText, sMasked: oCtx.fnMask(sText, sLang), sLang, hsLines, sBaseText,
      sBaseMasked: sBaseText === null ? null : oCtx.fnMask(sBaseText, sLang) }, dcMovedOwn);
    const aSource = sText.split('\n');
    const fnPlace = (eItem) => ({ sFile: sRel, ...eItem, sSource: (aSource[eItem.iLine - 1] || '').trim().slice(0, 140) });
    lErrors.push(...oLen.lErrors.map(fnPlace), ...fnFindDups(oIndex, sRel, hsLines).map(fnPlace));
    lWarnings.push(...oLen.lWarnings.map(fnPlace));
  }
  return { lErrors, lWarnings };
}
