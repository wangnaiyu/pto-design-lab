// Extend the PTO Graphviz source viewer's per-line tokenizer and tk-* classes.
// Only lexical state crosses lines. Each result is independently safe to insert
// in a row, so line anchors, selection and CodeLens stay outside the markup.
'use strict';
const SourceSyntax = (() => {
  const python = new Set(('and as assert async await break class continue def del elif else except ' +
    'finally for from global if import in is lambda nonlocal not or pass raise return try while with yield').split(' '));
  const cpp = new Set(('alignas alignof asm auto break case catch class const constexpr consteval constinit ' +
    'continue decltype default delete do else enum explicit export extern for friend goto if inline mutable ' +
    'namespace new noexcept operator override private protected public register return sizeof static static_assert ' +
    'struct switch template this throw try typedef typename union using virtual volatile while __global__ ' +
    '__device__ __host__ __gm__ __aicore__ __ubuf__ __cbuf__ __mix__').split(' '));
  const cppTypes = /^(?:void|bool|char|unsigned|signed|short|int|long|float|double|half|size_t|u?int(?:8|16|32|64)_t)$/;
  const identifier = /[\p{L}_][\p{L}\p{N}\p{M}_]*/uy;
  const number = /(?:0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?[\d_]+)?)[uUlLfFjJ]*/y;
  const pyString = /(?:br|rb|fr|rf|[rbuf])?("""|'''|"|')/iy;
  const cString = /(?:u8|[LuU])?("|')/y;
  const rawString = /(?:u8|[LuU])?R"([^\s()\\]{0,16})\(/y;
  const decorator = /@[A-Za-z_]\w*(?:\.\w+)*/y;
  const directive = /#[ \t]*[A-Za-z_]\w*/y;
  const call = /\s*(?:\(|<<<|<[^<>;\n]*>\s*\()/y;
  const qualifier = /(?:\.|::)/y;
  const escape = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const token = (kind, text) => kind ? '<span class="tk-' + kind + '">' + escape(text) + '</span>' : escape(text);

  function highlight(name, lines) {
    const py = /\.pyi?$/i.test(name);
    if (!py && !/\.(?:cce|cpp|cc|cxx|c|cu|h|hh|hpp|hxx)$/i.test(name)) return lines.map(escape);
    const keywords = py ? python : cpp;
    let block = null;

    return lines.map(line => {
      let i = 0, html = '';
      const first = line.length - line.trimStart().length;
      function match(pattern) {
        pattern.lastIndex = i;
        return pattern.exec(line);
      }
      while (i < line.length) {
        const start = i;
        let m;
        if (!block) {
          if (py ? line[i] === '#' : line.startsWith('//', i)) {
            html += token('comment', line.slice(i));
            break;
          }
          if (!py && line.startsWith('/*', i)) {
            block = {end: '*/', kind: 'comment', multiline: true};
            i += 2;
          } else if (!py && (m = match(rawString))) {
            block = {end: ')' + m[1] + '"', kind: 'string', multiline: true};
            i += m[0].length;
          } else if ((m = match(py ? pyString : cString))) {
            const triple = m[1].length === 3;
            block = {end: m[1], kind: triple ? 'doc' : 'string', multiline: triple, escapes: true};
            i += m[0].length;
          } else if (i === first && (m = match(py ? decorator : directive))) {
            html += token('decorator', m[0]);
            i += m[0].length;
          } else if ((m = match(identifier))) {
            const word = m[0];
            i += word.length;
            const kind = keywords.has(word) ? 'keyword' :
              (py ? /^(?:True|False|None)$/.test(word) : /^(?:true|false|nullptr)$/.test(word)) ? 'number' :
              !py && cppTypes.test(word) ? 'type' :
              match(call) ? 'fn' :
              /^[A-Z][A-Z_0-9]+$/.test(word) || match(qualifier) ? 'type' : '';
            html += token(kind, word);
          } else if ((m = match(number))) {
            html += token('number', m[0]);
            i += m[0].length;
          } else {
            html += escape(line[i++]);
          }
        }
        if (block) {
          const {end, kind, multiline, escapes} = block;
          while (i < line.length && !line.startsWith(end, i)) {
            i += escapes && line[i] === '\\' ? 2 : 1;
          }
          if (i < line.length) {
            i += end.length;
            block = null;
          } else if (!multiline && i === line.length) {
            // Only an unescaped trailing backslash continues a single-quoted line.
            block = null;
          }
          html += token(kind, line.slice(start, i));
        }
      }
      if (!line.length && !block?.multiline) block = null;
      return html;
    });
  }

  return {highlight};
})();
if (typeof module !== 'undefined') module.exports = SourceSyntax;
