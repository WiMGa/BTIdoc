// var sSkip = 1;
/* var sSkip2 = 2; */
const S_LABEL = 'var x';
const sText = "var y";
const eRegex = /var\s+z/g;
const sTemplate = `var t ${S_LABEL.length > 0 ? 'var' : ''} var`;
let iCount = 0;
function fnRun(sName, iLimit = 3) {
  return [sName].map((eItem) => eItem + sText + sTemplate + iLimit + iCount + eRegex.source);
}
fetch(S_LABEL).then((eResp) => eResp.json()).catch(function () { return null; });
try { fnRun('a'); } catch (eErr) { iCount = 0; }
