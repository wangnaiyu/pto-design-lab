// A capture may exceed the browser's maximum string length. Keep the header,
// parsing traceEvents and the redundant instruction dictionary in bounded batches.
'use strict';
const TraceStream = (() => {
  const chunkSize = 1024 * 1024;
  const batchSize = 256;

  async function read(blob, onEvent, onProgress) {
    const decoder = new TextDecoder('utf-8', {fatal:true});
    const seen = new Set();
    let header = '', carry = '', depth = 0, quoted = false, escape = false;
    let opening = '', closing = '', batchCount = 0, flushed = false;
    let lastYield = Date.now();

    function consume(text) {
      let start = 0;
      function take(end) {
        const value = carry + text.slice(start, end);
        carry = '';
        start = end + 1;
        return value;
      }
      for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (quoted) {
          if (escape) escape = false;
          else if (c === '\\') escape = true;
          else if (c === '"') quoted = false;
          continue;
        }
        if (opening) {
          if (c === ' ' || c === '\t' || c === '\r' || c === '\n') continue;
          if (c !== opening) throw new SyntaxError('traceEvents 应为数组，pypto_instructions 应为对象。');
          closing = opening === '[' ? ']' : '}';
          opening = '';
          start = i + 1;
          carry = '';
          batchCount = 0;
          flushed = false;
          depth++;
          continue;
        }
        if (c === '"') { quoted = true; continue; }
        if (depth === 0 && c === '{') {
          header += take(i) + c;
        } else if (depth === 1 && c === ':') {
          const key = take(i);
          const name = JSON.parse(key);
          header += key + ':';
          if (name === 'traceEvents' || name === 'pypto_instructions') {
            if (seen.has(name)) throw new SyntaxError('JSON 中重复出现 ' + name);
            seen.add(name);
            opening = name === 'traceEvents' ? '[' : '{';
            // Keep the surrounding syntax for JSON.parse to validate at EOF.
            header += 'null';
          }
        } else if (depth === 1 && c === ',') {
          header += take(i) + c;
        } else if (closing && depth === 2 && (c === ',' || c === closing)) {
          if (c === ',' && ++batchCount < batchSize) continue;
          const batch = take(i);
          if (flushed && !batch.trim()) throw new SyntaxError('JSON 中存在多余的逗号。');
          if (closing === ']') {
            for (const event of JSON.parse('[' + batch + ']')) {
              if (!event || typeof event !== 'object' || Array.isArray(event)) {
                throw new SyntaxError('traceEvents 数组中存在无效事件。');
              }
              onEvent(event);
            }
          } else {
            // Validate each group of dictionary entries and immediately discard it.
            JSON.parse('{' + batch + '}');
          }
          batchCount = 0;
          flushed = true;
          if (c === closing) closing = '';
        }
        if (c === '{' || c === '[') depth++;
        else if (c === '}' || c === ']') depth--;
      }
      carry += text.slice(start);
      // Fail early on a truncated quote or a malformed unbounded value.
      if (carry.length + header.length > 32 * chunkSize) throw new RangeError('JSON 文件头或单组记录过大。');
    }

    for (let offset = 0; offset < blob.size; offset += chunkSize) {
      const end = Math.min(blob.size, offset + chunkSize);
      const bytes = await blob.slice(offset, end).arrayBuffer();
      consume(decoder.decode(bytes, {stream:end < blob.size}));
      if (end < blob.size) onProgress?.(end / blob.size);
      if (typeof window !== 'undefined' && Date.now() - lastYield >= 40) {
        await new Promise(resolve => setTimeout(resolve, 0));
        lastYield = Date.now();
      }
    }
    if (depth || closing || opening || quoted) throw new SyntaxError('JSON 文件不完整。');
    const result = JSON.parse(header + carry);
    if (!seen.has('traceEvents')) throw new SyntaxError('JSON 文件缺少 traceEvents 数组。');
    delete result.traceEvents;
    delete result.pypto_instructions;
    onProgress?.(1);
    return result;
  }

  return {read};
})();
if (typeof module !== 'undefined') module.exports = TraceStream;
