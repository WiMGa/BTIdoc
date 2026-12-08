#!/usr/bin/env node
// #3766: проверка UAnotation (канон БЗ fe76644f v5) — одна реализация для всех репозиториев AIon.
// Проверяются только добавленные и изменённые строки: git diff от базы (по умолчанию merge-base с origin/master)
// до рабочего дерева, плюс неотслеживаемые файлы. Старый код вне diff прогон не валит (канон VII п.9).
//
// Запуск:
//   node uanotation-check.mjs [--repo <каталог>] [--base <ref>]   — проверка diff; код выхода 1 при ошибках
//   node uanotation-check.mjs --inventory [--repo <каталог>]       — опись нарушений во всех отслеживаемых файлах (markdown)
//   node uanotation-check.mjs --files <файл>...                    — файлы целиком как новые (фикстуры теста)
//   --json — вывод в JSON. База и путь могут прийти из окружения: UANOTATION_BASE.
//
// Ошибка (красный прогон): var в C#/JS/TS (и в <script> HTML); DateTime.Now / DateTime.Today / DateTimeOffset.Now в C#;
// TIMESTAMP без часового пояса и CREATE TABLE без префикса t_ (tmp_) в SQL.
// Предупреждение: новые переменные и параметры без префикса разделов II–IV (C#, JS/TS, Python).
// Строки и комментарии маскируются до проверки; сторонний и сгенерированный код исключён (список ниже и .uanotation-ignore).

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DC_LANG_BY_EXT = new Map([
  ['.cs', 'cs'],
  ['.js', 'js'], ['.mjs', 'js'], ['.cjs', 'js'], ['.jsx', 'js'],
  ['.ts', 'js'], ['.tsx', 'js'], ['.mts', 'js'], ['.cts', 'js'],
  ['.sql', 'sql'],
  ['.py', 'py'],
  ['.html', 'html'], ['.htm', 'html']
]);

// Сторонний и сгенерированный код — не проверяется ни в diff, ни в описи.
const L_DEFAULT_IGNORE = [
  '**/node_modules/**', '**/dist/**', '**/bin/**', '**/obj/**', '**/build/**',
  '**/vendor/**', '**/wwwroot/lib/**', '**/.git/**',
  '**/*.min.js', '**/*.Designer.cs', '**/*.g.cs', '**/*.g.i.cs', '**/*.AssemblyInfo.cs'
];

const HS_ALLOWED_NAMES = new Set(['i', 'j', 'k', '_', 'self', 'cls', 'this', 'sender', 'e', 'args']);
const E_PREFIXED = /^_*(?:atm|ltm|sdc|ai|ad|as|ab|li|ld|ls|lb|la|dc|sl|hs|tm|fn|i|d|s|b|a|l|e|p|o)(?:[A-Z0-9]|_[A-Za-z0-9])/;
const E_UPPER_CONST = /^_*[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/;

const HS_CS_NOT_TYPE = new Set([
  'return', 'throw', 'new', 'await', 'yield', 'goto', 'case', 'else', 'using', 'namespace', 'class', 'struct',
  'interface', 'enum', 'record', 'delegate', 'event', 'operator', 'implicit', 'explicit', 'override', 'virtual',
  'abstract', 'sealed', 'partial', 'async', 'extern', 'typeof', 'sizeof', 'nameof', 'default', 'is', 'as', 'in',
  'out', 'ref', 'params', 'this', 'base', 'null', 'true', 'false', 'get', 'set', 'init', 'add', 'remove', 'when',
  'where', 'select', 'from', 'let', 'orderby', 'group', 'into', 'join', 'on', 'equals', 'by', 'ascending',
  'descending', 'value', 'lock', 'checked', 'unchecked', 'fixed', 'stackalloc', 'not', 'and', 'or', 'with',
  'public', 'private', 'protected', 'internal', 'static', 'readonly', 'const', 'volatile', 'required', 'scoped', 'unsafe'
]);
const HS_JS_NOT_NAME = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'with', 'constructor', 'super']);
const HS_JS_REGEX_WORDS = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'yield', 'await', 'instanceof']);

// ---------- маскирование строк и комментариев (длина и переводы строк сохраняются) ----------

function fnBlank(aOut, iFrom, iTo) {
  for (let k = iFrom; k < iTo && k < aOut.length; k++) {
    if (aOut[k] !== '\n' && aOut[k] !== '\r') aOut[k] = ' ';
  }
}

function fnIsIdentChar(sCh) {
  return sCh !== undefined && /[\w$]/.test(sCh);
}

function fnMaskCs(sText) {
  const aOut = sText.split('');
  const iLen = sText.length;

  // Конец строкового литерала C#, начинающегося в iStart (на $ / @ / кавычке); возвращает индекс за литералом.
  function fnString(iStart) {
    let i = iStart;
    let iDollar = 0;
    let bVerbatim = false;
    while (sText[i] === '$' || sText[i] === '@') {
      if (sText[i] === '$') iDollar++; else bVerbatim = true;
      i++;
    }
    let iQuotes = 0;
    while (sText[i + iQuotes] === '"') iQuotes++;
    if (iQuotes >= 3) {
      const sClose = '"'.repeat(iQuotes);
      const iEnd = sText.indexOf(sClose, i + iQuotes);
      return iEnd < 0 ? iLen : iEnd + iQuotes;
    }
    if (iQuotes === 2) return i + 2;
    i++;
    while (i < iLen) {
      const sCh = sText[i];
      if (!bVerbatim && sCh === '\\') { i += 2; continue; }
      if (sCh === '"') {
        if (bVerbatim && sText[i + 1] === '"') { i += 2; continue; }
        return i + 1;
      }
      if (iDollar > 0 && sCh === '{') {
        if (sText[i + 1] === '{') { i += 2; continue; }
        i = fnCode(i + 1, true);
        continue;
      }
      if (!bVerbatim && sCh === '\n') return i;
      i++;
    }
    return iLen;
  }

  // Код; при bInHole — до закрывающей фигурной скобки дыры интерполяции, возвращает индекс за ней.
  function fnCode(iStart, bInHole) {
    let i = iStart;
    let iDepth = 0;
    while (i < iLen) {
      const sCh = sText[i];
      const sNext = sText[i + 1];
      if (sCh === '/' && sNext === '/') {
        let iEnd = sText.indexOf('\n', i);
        if (iEnd < 0) iEnd = iLen;
        fnBlank(aOut, i, iEnd);
        i = iEnd;
        continue;
      }
      if (sCh === '/' && sNext === '*') {
        let iEnd = sText.indexOf('*/', i + 2);
        iEnd = iEnd < 0 ? iLen : iEnd + 2;
        fnBlank(aOut, i, iEnd);
        i = iEnd;
        continue;
      }
      if (sCh === '"' || ((sCh === '$' || sCh === '@') && /^[$@]*"/.test(sText.slice(i, i + 6)))) {
        const iEnd = fnString(i);
        fnBlank(aOut, i, iEnd);
        i = iEnd;
        continue;
      }
      if (sCh === '\'') {
        let iEnd = i + 1;
        if (sText[iEnd] === '\\') iEnd += 2; else iEnd += 1;
        const iClose = sText.indexOf('\'', iEnd);
        iEnd = iClose >= 0 && iClose - i <= 10 ? iClose + 1 : i + 1;
        fnBlank(aOut, i, iEnd);
        i = iEnd;
        continue;
      }
      if (sCh === '{') iDepth++;
      if (sCh === '}') {
        if (bInHole && iDepth === 0) return i + 1;
        iDepth--;
      }
      i++;
    }
    return iLen;
  }

  fnCode(0, false);
  return aOut.join('');
}

function fnMaskJs(sText) {
  const aOut = sText.split('');
  const iLen = sText.length;

  function fnPrevSignificant(iPos) {
    let k = iPos - 1;
    while (k >= 0 && /\s/.test(aOut[k])) k--;
    if (k < 0) return { sCh: '', sWord: '' };
    let iWordStart = k;
    while (iWordStart >= 0 && fnIsIdentChar(aOut[iWordStart])) iWordStart--;
    return { sCh: aOut[k], sWord: aOut.slice(iWordStart + 1, k + 1).join('') };
  }

  function fnIsRegexStart(iPos) {
    const oPrev = fnPrevSignificant(iPos);
    if (oPrev.sCh === '') return true;
    if (fnIsIdentChar(oPrev.sCh)) return HS_JS_REGEX_WORDS.has(oPrev.sWord);
    return '(,=:[!&|?{};+-*%<>~^'.includes(oPrev.sCh);
  }

  function fnRegexEnd(iStart) {
    let i = iStart + 1;
    let bInClass = false;
    while (i < iLen) {
      const sCh = sText[i];
      if (sCh === '\n') return -1;
      if (sCh === '\\') { i += 2; continue; }
      if (sCh === '[') bInClass = true;
      else if (sCh === ']') bInClass = false;
      else if (sCh === '/' && !bInClass) {
        i++;
        while (i < iLen && /[a-z]/i.test(sText[i])) i++;
        return i;
      }
      i++;
    }
    return -1;
  }

  // Шаблонная строка: текст маскируется, код в ${…} остаётся кодом. Возвращает индекс за закрывающей `.
  function fnTemplate(iStart) {
    let i = iStart + 1;
    let iTextStart = iStart;
    while (i < iLen) {
      const sCh = sText[i];
      if (sCh === '\\') { i += 2; continue; }
      if (sCh === '`') {
        fnBlank(aOut, iTextStart, i + 1);
        return i + 1;
      }
      if (sCh === '$' && sText[i + 1] === '{') {
        fnBlank(aOut, iTextStart, i + 2);
        i = fnCode(i + 2, true);
        iTextStart = i - 1;
        continue;
      }
      i++;
    }
    fnBlank(aOut, iTextStart, iLen);
    return iLen;
  }

  function fnCode(iStart, bInHole) {
    let i = iStart;
    let iDepth = 0;
    while (i < iLen) {
      const sCh = sText[i];
      const sNext = sText[i + 1];
      if (sCh === '/' && sNext === '/') {
        let iEnd = sText.indexOf('\n', i);
        if (iEnd < 0) iEnd = iLen;
        fnBlank(aOut, i, iEnd);
        i = iEnd;
        continue;
      }
      if (sCh === '/' && sNext === '*') {
        let iEnd = sText.indexOf('*/', i + 2);
        iEnd = iEnd < 0 ? iLen : iEnd + 2;
        fnBlank(aOut, i, iEnd);
        i = iEnd;
        continue;
      }
      if (sCh === '/' && fnIsRegexStart(i)) {
        const iEnd = fnRegexEnd(i);
        if (iEnd > 0) {
          fnBlank(aOut, i, iEnd);
          i = iEnd;
          continue;
        }
      }
      if (sCh === '\'' || sCh === '"') {
        let iEnd = i + 1;
        while (iEnd < iLen && sText[iEnd] !== sCh && sText[iEnd] !== '\n') {
          iEnd += sText[iEnd] === '\\' ? 2 : 1;
        }
        iEnd = Math.min(iEnd + 1, iLen);
        fnBlank(aOut, i, iEnd);
        i = iEnd;
        continue;
      }
      if (sCh === '`') {
        i = fnTemplate(i);
        continue;
      }
      if (sCh === '{') iDepth++;
      if (sCh === '}') {
        if (bInHole && iDepth === 0) return i + 1;
        iDepth--;
      }
      i++;
    }
    return iLen;
  }

  if (sText.startsWith('#!')) {
    const iEnd = sText.indexOf('\n');
    fnBlank(aOut, 0, iEnd < 0 ? iLen : iEnd);
  }
  fnCode(0, false);
  return aOut.join('');
}

function fnMaskSql(sText) {
  const aOut = sText.split('');
  const iLen = sText.length;
  let i = 0;
  while (i < iLen) {
    const sCh = sText[i];
    const sNext = sText[i + 1];
    if (sCh === '-' && sNext === '-') {
      let iEnd = sText.indexOf('\n', i);
      if (iEnd < 0) iEnd = iLen;
      fnBlank(aOut, i, iEnd);
      i = iEnd;
      continue;
    }
    if (sCh === '/' && sNext === '*') {
      let iEnd = sText.indexOf('*/', i + 2);
      iEnd = iEnd < 0 ? iLen : iEnd + 2;
      fnBlank(aOut, i, iEnd);
      i = iEnd;
      continue;
    }
    if (sCh === '\'') {
      const bEscape = i > 0 && /[eE]/.test(sText[i - 1]) && !fnIsIdentChar(sText[i - 2]);
      let iEnd = i + 1;
      while (iEnd < iLen) {
        if (bEscape && sText[iEnd] === '\\') { iEnd += 2; continue; }
        if (sText[iEnd] === '\'') {
          if (sText[iEnd + 1] === '\'') { iEnd += 2; continue; }
          break;
        }
        iEnd++;
      }
      iEnd = Math.min(iEnd + 1, iLen);
      fnBlank(aOut, i, iEnd);
      i = iEnd;
      continue;
    }
    // Тело в долларовых кавычках ($$ … $$, $tag$ … $tag$) — это код plpgsql, проверяется как SQL: не маскируется.
    i++;
  }
  return aOut.join('');
}

function fnMaskPy(sText) {
  const aOut = sText.split('');
  const iLen = sText.length;
  let i = 0;
  while (i < iLen) {
    const sCh = sText[i];
    if (sCh === '#') {
      let iEnd = sText.indexOf('\n', i);
      if (iEnd < 0) iEnd = iLen;
      fnBlank(aOut, i, iEnd);
      i = iEnd;
      continue;
    }
    let iQuote = i;
    if (/[rRbBuUfF]/.test(sCh) && !fnIsIdentChar(sText[i - 1])) {
      const oPrefix = /^[rRbBuUfF]{1,2}(?=['"])/.exec(sText.slice(i, i + 3));
      if (oPrefix) iQuote = i + oPrefix[0].length;
    }
    const sQuote = sText[iQuote];
    if ((sQuote === '\'' || sQuote === '"') && (iQuote > i || sCh === sQuote)) {
      const bRaw = /[rR]/.test(sText.slice(i, iQuote));
      const bTriple = sText.slice(iQuote, iQuote + 3) === sQuote.repeat(3);
      let iEnd = iQuote + (bTriple ? 3 : 1);
      while (iEnd < iLen) {
        if (!bRaw && sText[iEnd] === '\\') { iEnd += 2; continue; }
        if (bTriple && sText.slice(iEnd, iEnd + 3) === sQuote.repeat(3)) { iEnd += 3; break; }
        if (!bTriple && sText[iEnd] === sQuote) { iEnd++; break; }
        if (!bTriple && sText[iEnd] === '\n') break;
        iEnd++;
      }
      fnBlank(aOut, i, iEnd);
      i = iEnd;
      continue;
    }
    if (fnIsIdentChar(sCh)) {
      while (i < iLen && fnIsIdentChar(sText[i])) i++;
      continue;
    }
    i++;
  }
  return aOut.join('');
}

// HTML: проверяется только JS во встроенных <script> (без src, тип JS или модуль); остальное маскируется.
function fnMaskHtml(sText) {
  const aOut = sText.split('');
  fnBlank(aOut, 0, sText.length);
  const eScript = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  for (const eMatch of sText.matchAll(eScript)) {
    const sAttrs = eMatch[1];
    const oType = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(sAttrs);
    if (oType && !/^(?:module|text\/javascript|application\/javascript)$/i.test(oType[1])) continue;
    const iInner = eMatch.index + eMatch[0].indexOf('>') + 1;
    const sMasked = fnMaskJs(eMatch[2]);
    for (let k = 0; k < sMasked.length; k++) aOut[iInner + k] = sMasked[k];
  }
  return aOut.join('');
}

function fnMask(sText, sLang) {
  if (sLang === 'cs') return fnMaskCs(sText);
  if (sLang === 'js') return fnMaskJs(sText);
  if (sLang === 'sql') return fnMaskSql(sText);
  if (sLang === 'py') return fnMaskPy(sText);
  if (sLang === 'html') return fnMaskHtml(sText);
  return sText;
}

// ---------- правила ----------

const L_ERROR_RULES = [
  { sCode: 'UA-VAR', hsLangs: new Set(['cs']), eRegex: /(?<![\w@.$])var\s+(?=[A-Za-z_@(])/g,
    sMsg: 'var запрещён (VII п.1) — явный тип' },
  { sCode: 'UA-VAR', hsLangs: new Set(['js', 'html']), eRegex: /(?<![\w$.])var\s+(?=[A-Za-z_$[{])/g,
    sMsg: 'var запрещён (III) — const или let с типом' },
  { sCode: 'UA-NOW', hsLangs: new Set(['cs']), eRegex: /\bDateTime(?:Offset)?\s*\.\s*(?:Now|Today)\b/g,
    sMsg: 'местное время запрещено (VI) — DateTime.UtcNow' },
  { sCode: 'UA-TIMESTAMP', hsLangs: new Set(['sql']), eRegex: /(?<![\w."])timestamp\b(?!\s*\.)(?!")(?!\s*(?:\(\s*\d+\s*\))?\s*with\s+time\s+zone)/gi,
    sMsg: 'TIMESTAMP без часового пояса (VI) — TIMESTAMPTZ' }
];

const E_CREATE_TABLE = /\bcreate\s+(?:or\s+replace\s+)?(?:(?:global|local)\s+)?(?:(?:temp|temporary|unlogged)\s+)?table\s+(?:if\s+not\s+exists\s+)?(?:(?:"[^"]+"|\w+)\s*\.\s*)?("[^"]+"|\w+)/gi;

function fnLineIndex(sText) {
  const aiStarts = [0];
  for (let k = 0; k < sText.length; k++) if (sText[k] === '\n') aiStarts.push(k + 1);
  return aiStarts;
}

function fnLineOf(aiStarts, iPos) {
  let iLo = 0;
  let iHi = aiStarts.length - 1;
  while (iLo < iHi) {
    const iMid = (iLo + iHi + 1) >> 1;
    if (aiStarts[iMid] <= iPos) iLo = iMid; else iHi = iMid - 1;
  }
  return iLo + 1;
}

function fnFindErrors(sMasked, sLang) {
  const lFound = [];
  for (const eRule of L_ERROR_RULES) {
    if (!eRule.hsLangs.has(sLang)) continue;
    for (const eMatch of sMasked.matchAll(eRule.eRegex)) {
      lFound.push({ iPos: eMatch.index, sCode: eRule.sCode, sMsg: eRule.sMsg });
    }
  }
  if (sLang === 'sql') {
    for (const eMatch of sMasked.matchAll(E_CREATE_TABLE)) {
      const sName = eMatch[1].replace(/"/g, '').toLowerCase();
      if (sName.startsWith('t_') || sName.startsWith('tmp_')) continue;
      lFound.push({ iPos: eMatch.index + eMatch[0].length - eMatch[1].length, sCode: 'UA-TABLE',
        sMsg: `таблица «${sName}» без префикса t_ (V)` });
    }
  }
  return lFound;
}

function fnIsNameOk(sName) {
  return HS_ALLOWED_NAMES.has(sName) || E_PREFIXED.test(sName) || E_UPPER_CONST.test(sName) || /^__\w+__$/.test(sName);
}

// Индекс парной закрывающей скобки для открывающей в iOpen (по маскированному тексту).
function fnMatchParen(sMasked, iOpen) {
  let iDepth = 0;
  for (let k = iOpen; k < sMasked.length; k++) {
    const sCh = sMasked[k];
    if (sCh === '(' || sCh === '[' || sCh === '{') iDepth++;
    else if (sCh === ')' || sCh === ']' || sCh === '}') {
      iDepth--;
      if (iDepth === 0) return k;
    }
  }
  return -1;
}

// Имена из списка параметров: sStyle 'first' — имя перед типом (JS/TS, Python), 'last' — после типа (C#).
function fnParamNames(sList, iBase, sStyle) {
  const lNames = [];
  let iDepth = 0;
  let iSegStart = 0;
  for (let k = 0; k <= sList.length; k++) {
    const sCh = sList[k];
    if (sCh === '(' || sCh === '[' || sCh === '{' || sCh === '<') iDepth++;
    else if (sCh === ')' || sCh === ']' || sCh === '}' || sCh === '>') iDepth--;
    if (k === sList.length || (sCh === ',' && iDepth === 0)) {
      const sSeg = sList.slice(iSegStart, k);
      let sHead = sSeg;
      const iEq = sSeg.search(/=(?![=>])/);
      if (iEq >= 0) sHead = sSeg.slice(0, iEq);
      if (sStyle === 'first') {
        const oName = /^\s*(?:\.\.\.|\*\*?)?\s*(?:(?:public|private|protected|readonly|override)\s+)*([A-Za-z_$][\w$]*)/.exec(sHead);
        if (oName) lNames.push({ iPos: iBase + iSegStart + oName.index + oName[0].length - oName[1].length, sName: oName[1] });
      } else {
        const oName = /([A-Za-z_@][\w]*)\s*$/.exec(sHead);
        if (oName) lNames.push({ iPos: iBase + iSegStart + oName.index, sName: oName[1].replace(/^@/, '') });
      }
      iSegStart = k + 1;
    }
  }
  return lNames;
}

function fnFindNamesCs(sMasked) {
  const lNames = [];
  const sType = '[A-Za-z_]\\w*(?:\\s*\\.\\s*[A-Za-z_]\\w*)*(?:\\s*<[\\w\\s,.<>?\\[\\]()]*>)?(?:\\s*\\[[\\s,]*\\])*\\??';
  const sMods = '(?:(?:const|readonly|static|ref|scoped|using|await|private|public|protected|internal|volatile|required|unsafe|fixed|out|event|new)\\s+)*';
  const eDecl = new RegExp(`(?<=(?:^|[;{}(,])\\s*${sMods})(${sType})\\s+([A-Za-z_]\\w*)\\s*(?==(?![=>])|;|,\\s*[A-Za-z_]\\w*\\s*[=;,])`, 'gm');
  for (const eMatch of sMasked.matchAll(eDecl)) {
    const sTypeName = eMatch[1].replace(/\s+/g, '');
    if (HS_CS_NOT_TYPE.has(sTypeName) || HS_CS_NOT_TYPE.has(eMatch[2])) continue;
    lNames.push({ iPos: eMatch.index + eMatch[0].length - eMatch[2].length, sName: eMatch[2] });
  }
  const eParam = new RegExp(`(?<=[(,]\\s*(?:\\[[^\\]]*\\]\\s*)?(?:(?:this|ref|out|in|params|scoped|readonly)\\s+)*)(${sType})\\s+([A-Za-z_]\\w*)(?=\\s*(?:[,)]|=(?![=>])))`, 'g');
  for (const eMatch of sMasked.matchAll(eParam)) {
    const sTypeName = eMatch[1].replace(/\s+/g, '');
    if (HS_CS_NOT_TYPE.has(sTypeName) || HS_CS_NOT_TYPE.has(eMatch[2])) continue;
    lNames.push({ iPos: eMatch.index + eMatch[0].length - eMatch[2].length, sName: eMatch[2] });
  }
  for (const eMatch of sMasked.matchAll(/\bforeach\s*\(\s*[\w.<>,[\]?\s]+?\s+([A-Za-z_]\w*)\s+in\b/g)) {
    lNames.push({ iPos: eMatch.index + eMatch[0].lastIndexOf(eMatch[1]), sName: eMatch[1] });
  }
  for (const eMatch of sMasked.matchAll(/(?<=[(,=]\s*|\breturn\s+)([A-Za-z_]\w*)\s*=>/g)) {
    lNames.push({ iPos: eMatch.index, sName: eMatch[1] });
  }
  for (const eMatch of sMasked.matchAll(/(?<=[(,=]\s*|\breturn\s+)\(([^()]*)\)\s*=>/g)) {
    lNames.push(...fnParamNames(eMatch[1], eMatch.index + 1, 'last'));
  }
  return lNames;
}

function fnFindNamesJs(sMasked) {
  const lNames = [];
  for (const eMatch of sMasked.matchAll(/(?<![\w$.])(?:let|const|var)\s+([A-Za-z_$][\w$]*)/g)) {
    lNames.push({ iPos: eMatch.index + eMatch[0].length - eMatch[1].length, sName: eMatch[1] });
  }
  for (const eMatch of sMasked.matchAll(/(?<![\w$.])(?:let|const|var)\s*([{[])/g)) {
    const iOpen = eMatch.index + eMatch[0].length - 1;
    const iClose = fnMatchParen(sMasked, iOpen);
    if (iClose < 0) continue;
    const sInner = sMasked.slice(iOpen + 1, iClose);
    for (const eItem of sInner.matchAll(/(?:^|,)\s*(?:\.\.\.)?\s*(?:[\w$]+\s*:\s*)?([A-Za-z_$][\w$]*)\s*(?==|,|$)/g)) {
      lNames.push({ iPos: iOpen + 1 + eItem.index + eItem[0].length - eItem[1].length, sName: eItem[1] });
    }
  }
  const lHeads = [
    /\bfunction\b\s*\*?\s*[\w$]*\s*(?:<[^>(]*>)?\s*\(/g,
    /(?<![\w$.])catch\s*\((?!\s*function\b)/g,
    /^\s*(?:(?:public|private|protected|static|async|get|set|readonly|override)\s+)*([A-Za-z_$][\w$]*)\s*(?:<[^>(]*>)?\s*\((?=[^)]*\)\s*(?::\s*[^{;=]+)?\{)/gm,
    /(?<=[(,=:?]\s*|\breturn\s+|=>\s*)(?:async\s*)?\((?=[^()]*\)\s*(?::\s*[^=;{]+?)?\s*=>)/g
  ];
  for (const eHead of lHeads) {
    for (const eMatch of sMasked.matchAll(eHead)) {
      if (eMatch[1] && HS_JS_NOT_NAME.has(eMatch[1])) continue;
      const iOpen = eMatch.index + eMatch[0].length - 1;
      const iClose = fnMatchParen(sMasked, iOpen);
      if (iClose < 0) continue;
      lNames.push(...fnParamNames(sMasked.slice(iOpen + 1, iClose), iOpen + 1, 'first'));
    }
  }
  for (const eMatch of sMasked.matchAll(/(?<=[(,=:?]\s*|\breturn\s+|=>\s*)(?:async\s+)?([A-Za-z_$][\w$]*)\s*=>/g)) {
    if (eMatch[1] === 'async') continue;
    // «(…): TReturn =>» — тип возврата TS, не параметр.
    if (/\)\s*:\s*$/.test(sMasked.slice(Math.max(0, eMatch.index - 200), eMatch.index))) continue;
    lNames.push({ iPos: eMatch.index + eMatch[0].indexOf(eMatch[1]), sName: eMatch[1] });
  }
  return lNames;
}

function fnFindNamesPy(sMasked) {
  const lNames = [];
  const aiDepth = new Int32Array(sMasked.length + 1);
  let iDepth = 0;
  for (let k = 0; k < sMasked.length; k++) {
    aiDepth[k] = iDepth;
    const sCh = sMasked[k];
    if (sCh === '(' || sCh === '[' || sCh === '{') iDepth++;
    else if (sCh === ')' || sCh === ']' || sCh === '}') iDepth = Math.max(0, iDepth - 1);
  }
  for (const eMatch of sMasked.matchAll(/\bdef\s+\w+\s*\(/g)) {
    const iOpen = eMatch.index + eMatch[0].length - 1;
    const iClose = fnMatchParen(sMasked, iOpen);
    if (iClose < 0) continue;
    lNames.push(...fnParamNames(sMasked.slice(iOpen + 1, iClose), iOpen + 1, 'first'));
  }
  for (const eMatch of sMasked.matchAll(/\blambda\b([^:\n]*):/g)) {
    lNames.push(...fnParamNames(eMatch[1], eMatch.index + 6, 'first'));
  }
  for (const eMatch of sMasked.matchAll(/^[ \t]*([A-Za-z_]\w*(?:[ \t]*,[ \t]*[A-Za-z_]\w*)*)[ \t]*(?::[^=\n]+)?=(?!=)/gm)) {
    const iStart = eMatch.index + eMatch[0].indexOf(eMatch[1]);
    if (aiDepth[iStart] !== 0) continue;
    for (const eItem of eMatch[1].matchAll(/[A-Za-z_]\w*/g)) lNames.push({ iPos: iStart + eItem.index, sName: eItem[0] });
  }
  for (const eMatch of sMasked.matchAll(/\bfor\s+([\w\s,()]+?)\s+in\b/g)) {
    const iStart = eMatch.index + eMatch[0].indexOf(eMatch[1]);
    for (const eItem of eMatch[1].matchAll(/[A-Za-z_]\w*/g)) lNames.push({ iPos: iStart + eItem.index, sName: eItem[0] });
  }
  for (const eMatch of sMasked.matchAll(/^[^\n]*?\bas\s+([A-Za-z_]\w*)/gm)) {
    if (/^\s*(?:import|from)\b/.test(eMatch[0])) continue;
    lNames.push({ iPos: eMatch.index + eMatch[0].length - eMatch[1].length, sName: eMatch[1] });
  }
  for (const eMatch of sMasked.matchAll(/([A-Za-z_]\w*)\s*:=/g)) lNames.push({ iPos: eMatch.index, sName: eMatch[1] });
  return lNames;
}

function fnFindWarnings(sMasked, sLang) {
  let lNames = [];
  if (sLang === 'cs') lNames = fnFindNamesCs(sMasked);
  else if (sLang === 'js' || sLang === 'html') lNames = fnFindNamesJs(sMasked);
  else if (sLang === 'py') lNames = fnFindNamesPy(sMasked);
  const hsSeen = new Set();
  const lFound = [];
  for (const eName of lNames) {
    if (hsSeen.has(eName.iPos) || fnIsNameOk(eName.sName)) continue;
    hsSeen.add(eName.iPos);
    lFound.push({ iPos: eName.iPos, sCode: 'UA-NAME', sMsg: `«${eName.sName}» без префикса (II–IV)` });
  }
  return lFound;
}

// Проверка одного файла. hsLines — номера изменённых строк (1-based) или null — весь файл.
export function fnCheckText(sText, sLang, hsLines) {
  const sClean = sText.replace(/^\uFEFF/, '');
  const sMasked = fnMask(sClean, sLang);
  const aiStarts = fnLineIndex(sClean);
  const aSourceLines = sClean.split('\n');
  const fnPlace = (lFound) => lFound
    .map((eItem) => ({ ...eItem, iLine: fnLineOf(aiStarts, eItem.iPos) }))
    .filter((eItem) => hsLines === null || hsLines.has(eItem.iLine))
    .map((eItem) => ({ iLine: eItem.iLine, sCode: eItem.sCode, sMsg: eItem.sMsg, sSource: (aSourceLines[eItem.iLine - 1] || '').trim().slice(0, 140) }))
    .sort((eA, eB) => eA.iLine - eB.iLine);
  return { lErrors: fnPlace(fnFindErrors(sMasked, sLang)), lWarnings: fnPlace(fnFindWarnings(sMasked, sLang)) };
}

// ---------- git, файлы, исключения ----------

function fnGit(sRepo, lArgs) {
  return execFileSync('git', ['-C', sRepo, '-c', 'core.quotePath=false', ...lArgs], { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
}

function fnGlobToRegex(sGlob) {
  let sOut = '';
  for (let k = 0; k < sGlob.length; k++) {
    const sCh = sGlob[k];
    if (sCh === '*' && sGlob[k + 1] === '*') {
      if (sGlob[k + 2] === '/') { sOut += '(?:.*/)?'; k += 2; } else { sOut += '.*'; k += 1; }
    } else if (sCh === '*') sOut += '[^/]*';
    else if (sCh === '?') sOut += '[^/]';
    else sOut += sCh.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${sOut}$`, 'i');
}

function fnLoadIgnore(sRepo) {
  const lGlobs = [...L_DEFAULT_IGNORE];
  const sFile = path.join(sRepo, '.uanotation-ignore');
  if (fs.existsSync(sFile)) {
    for (const sLine of fs.readFileSync(sFile, 'utf8').split(/\r?\n/)) {
      const sGlob = sLine.trim();
      if (sGlob && !sGlob.startsWith('#')) lGlobs.push(sGlob);
    }
  }
  return lGlobs.map((sGlob) => ({ bBase: !sGlob.includes('/'), eRegex: fnGlobToRegex(sGlob) }));
}

function fnIsIgnored(lIgnore, sRel) {
  const sPosix = sRel.replace(/\\/g, '/');
  const sBase = path.posix.basename(sPosix);
  return lIgnore.some((eIgnore) => eIgnore.eRegex.test(sPosix) || (eIgnore.bBase && eIgnore.eRegex.test(sBase)));
}

function fnLangOf(sRel) {
  return DC_LANG_BY_EXT.get(path.extname(sRel).toLowerCase()) || null;
}

function fnResolveBase(sRepo, sBaseArg) {
  if (sBaseArg) return { sRef: sBaseArg, sSha: fnGit(sRepo, ['rev-parse', '--verify', `${sBaseArg}^{commit}`]).trim() };
  for (const sRef of ['origin/master', 'origin/main', 'origin/HEAD']) {
    try {
      const sSha = fnGit(sRepo, ['merge-base', 'HEAD', sRef]).trim();
      if (sSha) return { sRef: `merge-base(HEAD, ${sRef})`, sSha };
    } catch { /* нет такой ветки на origin — следующая */ }
  }
  return { sRef: 'HEAD (нет origin — только незакоммиченное)', sSha: fnGit(sRepo, ['rev-parse', 'HEAD']).trim() };
}

function fnUnquote(sPath) {
  if (!sPath.startsWith('"')) return sPath;
  return sPath.slice(1, -1).replace(/\\(["\\])/g, '$1');
}

// Изменённые строки: Map путь → Set номеров (null — весь файл, для новых неотслеживаемых).
function fnChangedLines(sRepo, sBaseSha) {
  const dcLines = new Map();
  const sDiff = fnGit(sRepo, ['diff', '--no-color', '--no-ext-diff', '--unified=0', '--diff-filter=AMRC', '-M', sBaseSha, '--']);
  let sCurrent = null;
  for (const sLine of sDiff.split('\n')) {
    if (sLine.startsWith('+++ ')) {
      const sTarget = fnUnquote(sLine.slice(4).trim());
      sCurrent = sTarget === '/dev/null' ? null : sTarget.replace(/^b\//, '');
      if (sCurrent && !dcLines.has(sCurrent)) dcLines.set(sCurrent, new Set());
      continue;
    }
    const oHunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(sLine);
    if (oHunk && sCurrent) {
      const iStart = Number(oHunk[1]);
      const iCount = oHunk[2] === undefined ? 1 : Number(oHunk[2]);
      for (let k = 0; k < iCount; k++) dcLines.get(sCurrent).add(iStart + k);
    }
  }
  const sUntracked = fnGit(sRepo, ['ls-files', '--others', '--exclude-standard', '-z']);
  for (const sRel of sUntracked.split('\0')) if (sRel) dcLines.set(sRel, null);
  return dcLines;
}

function fnReadText(sFile) {
  const aBytes = fs.readFileSync(sFile);
  if (aBytes.includes(0)) return null;
  return aBytes.toString('utf8');
}

// ---------- режимы ----------

function fnRunDiff(sRepo, sBaseArg) {
  const oBase = fnResolveBase(sRepo, sBaseArg);
  const lIgnore = fnLoadIgnore(sRepo);
  const dcLines = fnChangedLines(sRepo, oBase.sSha);
  const lErrors = [];
  const lWarnings = [];
  let iFiles = 0;
  let iLines = 0;
  for (const [sRel, hsLines] of dcLines) {
    const sLang = fnLangOf(sRel);
    if (!sLang || fnIsIgnored(lIgnore, sRel)) continue;
    const sFull = path.join(sRepo, sRel);
    if (!fs.existsSync(sFull) || fs.statSync(sFull).isDirectory()) continue;
    const sText = fnReadText(sFull);
    if (sText === null) continue;
    iFiles++;
    iLines += hsLines === null ? sText.split('\n').length : hsLines.size;
    const oResult = fnCheckText(sText, sLang, hsLines);
    lErrors.push(...oResult.lErrors.map((eItem) => ({ sFile: sRel, ...eItem })));
    lWarnings.push(...oResult.lWarnings.map((eItem) => ({ sFile: sRel, ...eItem })));
  }
  return { sRepo, sBase: `${oBase.sRef} ${oBase.sSha.slice(0, 7)}`, iFiles, iLines, lErrors, lWarnings };
}

function fnRunFiles(lFiles) {
  const lErrors = [];
  const lWarnings = [];
  for (const sFile of lFiles) {
    const sLang = fnLangOf(sFile);
    if (!sLang) continue;
    const oResult = fnCheckText(fs.readFileSync(sFile, 'utf8'), sLang, null);
    lErrors.push(...oResult.lErrors.map((eItem) => ({ sFile, ...eItem })));
    lWarnings.push(...oResult.lWarnings.map((eItem) => ({ sFile, ...eItem })));
  }
  return { sRepo: '', sBase: 'файлы целиком', iFiles: lFiles.length, iLines: 0, lErrors, lWarnings };
}

function fnRunInventory(sRepo) {
  const lIgnore = fnLoadIgnore(sRepo);
  const lRows = [];
  for (const sRel of fnGit(sRepo, ['ls-files', '-z']).split('\0')) {
    const sLang = sRel ? fnLangOf(sRel) : null;
    if (!sLang || fnIsIgnored(lIgnore, sRel)) continue;
    const sFull = path.join(sRepo, sRel);
    if (!fs.existsSync(sFull)) continue;
    const sText = fnReadText(sFull);
    if (sText === null) continue;
    const oResult = fnCheckText(sText, sLang, null);
    const fnCount = (sCode) => oResult.lErrors.filter((eItem) => eItem.sCode === sCode).length;
    const eRow = { sFile: sRel, iVar: fnCount('UA-VAR'), iNow: fnCount('UA-NOW'), iTimestamp: fnCount('UA-TIMESTAMP'),
      iTable: fnCount('UA-TABLE'), iNames: oResult.lWarnings.length };
    if (eRow.iVar + eRow.iNow + eRow.iTimestamp + eRow.iTable + eRow.iNames > 0) lRows.push(eRow);
  }
  lRows.sort((eA, eB) => (eB.iVar + eB.iNow + eB.iTimestamp + eB.iTable) - (eA.iVar + eA.iNow + eA.iTimestamp + eA.iTable) || eB.iNames - eA.iNames);
  return lRows;
}

function fnPrintReport(oReport, bJson) {
  if (bJson) {
    process.stdout.write(JSON.stringify(oReport, null, 2) + '\n');
    return;
  }
  const lOut = [`UAnotation (fe76644f v5): ${oReport.sRepo || '.'} | база: ${oReport.sBase} | файлов: ${oReport.iFiles}, строк в diff: ${oReport.iLines}`];
  for (const eItem of oReport.lErrors) lOut.push(`ОШИБКА ${eItem.sFile}:${eItem.iLine} [${eItem.sCode}] ${eItem.sMsg} | ${eItem.sSource}`);
  for (const eItem of oReport.lWarnings) lOut.push(`предупреждение ${eItem.sFile}:${eItem.iLine} [${eItem.sCode}] ${eItem.sMsg} | ${eItem.sSource}`);
  const sVerdict = oReport.lErrors.length > 0 ? 'КРАСНЫЙ' : 'ЗЕЛЁНЫЙ';
  lOut.push(`Итог UAnotation: ошибок ${oReport.lErrors.length}, предупреждений ${oReport.lWarnings.length} — ${sVerdict}`);
  process.stdout.write(lOut.join('\n') + '\n');
}

function fnPrintInventory(sRepo, lRows, bJson) {
  if (bJson) {
    process.stdout.write(JSON.stringify(lRows, null, 2) + '\n');
    return;
  }
  const lOut = [`## ${path.basename(sRepo)}`, '', '| Файл | var | DateTime.Now | TIMESTAMP | CREATE TABLE без t_ | имён без префикса |', '|---|---|---|---|---|---|'];
  const oTotal = { iVar: 0, iNow: 0, iTimestamp: 0, iTable: 0, iNames: 0 };
  for (const eRow of lRows) {
    lOut.push(`| ${eRow.sFile} | ${eRow.iVar} | ${eRow.iNow} | ${eRow.iTimestamp} | ${eRow.iTable} | ${eRow.iNames} |`);
    for (const sKey of Object.keys(oTotal)) oTotal[sKey] += eRow[sKey];
  }
  lOut.push(`| **Итого (${lRows.length} файлов)** | ${oTotal.iVar} | ${oTotal.iNow} | ${oTotal.iTimestamp} | ${oTotal.iTable} | ${oTotal.iNames} |`);
  process.stdout.write(lOut.join('\n') + '\n');
}

function fnMain(aArgv) {
  let sRepo = process.cwd();
  let sBase = process.env.UANOTATION_BASE || '';
  let bInventory = false;
  let bJson = false;
  const lFiles = [];
  for (let k = 0; k < aArgv.length; k++) {
    const sArg = aArgv[k];
    if (sArg === '--repo') sRepo = path.resolve(aArgv[++k]);
    else if (sArg === '--base') sBase = aArgv[++k];
    else if (sArg === '--inventory') bInventory = true;
    else if (sArg === '--json') bJson = true;
    else if (sArg === '--files') { while (k + 1 < aArgv.length && !aArgv[k + 1].startsWith('--')) lFiles.push(aArgv[++k]); }
    else throw new Error(`неизвестный аргумент: ${sArg}`);
  }
  if (lFiles.length > 0) {
    const oReport = fnRunFiles(lFiles);
    fnPrintReport(oReport, bJson);
    return oReport.lErrors.length > 0 ? 1 : 0;
  }
  sRepo = fnGit(sRepo, ['rev-parse', '--show-toplevel']).trim();
  if (bInventory) {
    fnPrintInventory(sRepo, fnRunInventory(sRepo), bJson);
    return 0;
  }
  const oReport = fnRunDiff(sRepo, sBase);
  fnPrintReport(oReport, bJson);
  return oReport.lErrors.length > 0 ? 1 : 0;
}

const bIsMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
if (bIsMain) {
  try {
    process.exitCode = fnMain(process.argv.slice(2));
  } catch (eErr) {
    process.stderr.write(`UAnotation: сбой проверки — ${eErr.message}\n`);
    process.exitCode = 2;
  }
}
