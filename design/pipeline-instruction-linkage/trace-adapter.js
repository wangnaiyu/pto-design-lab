// Chrome Trace timestamps are microseconds. Keep raw timestamps and durations intact.
'use strict';
const PipelineTrace = (() => {
const combined = typeof module !== 'undefined' ? require('./combined-trace') : CombinedTrace;
const streamReader = typeof module !== 'undefined' ? require('./trace-stream') : TraceStream;
const collector = () => combined.create(extractSourceMeta, inferLaneKind);

async function readTrace(file, progress) {
  // Recognize a renamed large capture before calling File.text(). Leave
  // legacy two-file traces on their original parser, regardless of size.
  const named = /^pipeline\.instructions\.perfetto\.json$/i.test(file.name);
  const largeCombined = !named && file.size > 64 * 1024 * 1024 &&
    /"pypto_instruction_map_version"\s*:|"visible_instruction_fragments"\s*:/.test(
      await file.slice(-65536).text());
  if (named || largeCombined) {
    const reader = collector();
    const header = await streamReader.read(file, reader.event, progress);
    return reader.finish(header);
  }
  return parseGoogleTraceFormat(JSON.parse(await file.text()), file.name);
}

function inferLaneKind(name) {
  const s = String(name || '').toLowerCase();
  if (s.includes('ctrl')) return 'AICCtrl';
  if (s.includes('sched') || s.includes('aicpu')) return 'AICSched';
  if (s.includes('mte2') || s.includes('mte1')) return 'MTEIn';
  if (s.includes('mte3') || s.includes('fixp') || s.includes('fix_')) return 'MTEOut';
  if (s.includes('cube') || s.includes('aic')) return 'AIC';
  if (s.includes('vec') || s.includes('aiv')) return 'AIV';
  return 'other';
}

function isHardwarePipeName(name) {
  const s = String(name || '').trim().toUpperCase();
  return /^(MTE1|MTE2|MTE3|CUBE|VECTOR|VEC|FIXP|FIX|SCALAR|SYNC|EVENT|FLAG)$/.test(s);
}

function fileRole(name) {
  if (/\.py$/i.test(name)) return '源码';
  if (/\.(cpp|cce)$/i.test(name)) return 'CCE';
  if (/\.h(pp)?$/i.test(name)) return '头文件';
  return '位置';
}

function parseMultilineCodeStack(codeStr) {
  if (Array.isArray(codeStr)) codeStr = codeStr.join('\n');
  if (!codeStr || typeof codeStr !== 'string') return [];
  const lines = codeStr
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const frames = [];
  for (const raw of lines) {
    // Match patterns like "/path/to/file.py:94", "file.h:118:12", "func at /path/file.py:94"
    const m = raw.match(/([^\s"'()<>]+?\.(?:py|cce|cu|cpp|cc|c|h|hpp|mlir)):(\d+)(?::\d+)?/i) ||
              raw.match(/([^\s"'()<>]+?):(\d+)(?::\d+)?/);
    if (m) {
      const fullPath = m[1];
      const shortFile = fullPath.split(/[\\/]/).pop();
      const lineNum = Number(m[2]);
      frames.push({
        raw,
        fullPath,
        shortFile,
        line: Number.isFinite(lineNum) ? lineNum : null,
        sourceKey: Number.isFinite(lineNum) ? `${shortFile}:${lineNum}` : shortFile,
        role: fileRole(shortFile),
        isPython: /\.py$/i.test(shortFile),
        isCce: /\.(?:cce|h|hpp|cpp|cc|c)$/i.test(shortFile),
      });
    } else {
      frames.push({
        raw,
        fullPath: null,
        shortFile: null,
        line: null,
        sourceKey: null,
        isPython: false,
        isCce: false,
      });
    }
  }
  return frames;
}

function extractSourceMeta(ev, stacks) {
  const args = ev && typeof ev.args === 'object' && ev.args !== null ? ev.args : {};
  const pcAddr = args.pc_addr || args.pcAddr || args.pc || null;

  // Repeated paths and stacks dominate the instruction trace. Share immutable frames.
  const code = args.code || args.callstack || args.stack || '';
  const key = Array.isArray(code) ? code.join('\n') : code;
  let callstack = stacks.get(key);
  if (!callstack) {
    callstack = parseMultilineCodeStack(code);
    for (const frame of callstack) {
      if (frame.fullPath) frame.sourceKey = frame.fullPath + ':' + frame.line;
    }
    stacks.set(key, callstack);
  }
  const primaryPyFrame = callstack.find((f) => f.isPython && f.line > 0 && f.sourceKey);
  const primaryCceFrame = callstack.find(f => f.role === 'CCE') || callstack.find(f => f.isCce && f.sourceKey);
  const primaryAnyFrame = primaryPyFrame || callstack.find((f) => f.sourceKey) || null;

  // 2) Fallback to explicit single-field source attributes
  let file =
    primaryAnyFrame?.fullPath ||
    args.source_file ||
    args.src_file ||
    args.file ||
    args.filepath ||
    args.python_file ||
    args.source ||
    args.src ||
    '';
  let line =
    primaryAnyFrame?.line ??
    args.source_line ??
    args.src_line ??
    args.line ??
    args.lineno ??
    args.python_line ??
    null;

  if (typeof file === 'string' && !primaryAnyFrame && file.includes(':')) {
    const m = file.match(/^(.+?):(\d+)$/);
    if (m) {
      file = m[1];
      if (line == null) line = Number(m[2]);
    }
  }

  if (!file && typeof args.location === 'string') {
    const loc = parseMultilineCodeStack(args.location)[0];
    file = loc?.fullPath || '';
    line = loc?.line ?? line;
  }
  if (!file && args.location && typeof args.location === 'object') {
    file = args.location.file || args.location.path || '';
    line = args.location.line ?? line;
  }

  let leafHash = args.leafHash || args.func_hash || '';
  let taskId = args.taskId ?? args.task_id ?? args.TaskId ?? null;
  if (typeof args['event-hint'] === 'string') {
    const h = args['event-hint'];
    const mLeaf = h.match(/leafHash[:=\s]+([A-Za-z0-9_]+)/i);
    if (mLeaf && !leafHash) leafHash = mLeaf[1];
    const mTid = h.match(/TaskId[:=\s]+([A-Za-z0-9_]+)/i);
    if (mTid && !taskId) taskId = mTid[1];
  }

  const shortFile = file ? String(file).split(/[\\/]/).pop() : '';
  const lineNum = line != null && Number.isFinite(Number(line)) ? Number(line) : null;
  // Distinct directories can contain files with the same basename.
  const sourceKey = file ? (lineNum != null ? `${file}:${lineNum}` : String(file)) : null;

  return {
    sourceFile: shortFile || null,
    fullSourceFile: file ? String(file) : null,
    sourceLine: lineNum,
    cceLine: primaryCceFrame?.line ?? null,
    sourceKey,
    callstack,
    pcAddr: pcAddr != null ? String(pcAddr) : null,
    subgraphKey: String(leafHash || args.subgraph || args.scope || sourceKey || ev.cat || ev.name || 'unknown'),
    taskId: taskId != null ? String(taskId) : null,
    rawArgs: args,
  };
}

function classifyInstructionBehavior(name, cname) {
  const n = String(name || '').toUpperCase();
  const isSyncWait =
    n.includes('WAIT_INTRA_BLOCK') ||
    n.includes('WAIT_FLAG') ||
    n.includes('WAIT_AICPU') ||
    n.includes('CROSSCOREWAIT') ||
    n.startsWith('WAIT_');
  const isSyncEvent =
    isSyncWait ||
    n.includes('SET_INTRA_BLOCK') ||
    n.includes('SET_FLAG') ||
    n.includes('GET_BUF') ||
    n.includes('RLS_BUF') ||
    n.includes('BARRIER') ||
    n.includes('STAMP');
  return { isSyncWait, isSyncEvent, cname: cname || null };
}

function parseGoogleTraceFormat(rawData, fileName = '') {
  const events = Array.isArray(rawData)
    ? rawData
    : Array.isArray(rawData?.traceEvents)
      ? rawData.traceEvents
      : null;
  if (!events) {
    throw new Error('JSON 不符合 Google Trace Format（需为数组或包含 traceEvents 数组）。');
  }

  if (rawData.pypto_instruction_map_version === 9 ||
      (events.some(e => e?.cat === 'pypto.busy') && events.some(e => e?.cat === 'pypto.instruction'))) {
    const reader = collector();
    events.forEach(reader.event);
    return reader.finish(rawData);
  }
  const profilingType = rawData?.profilingType || null;
  const schemaVersion = rawData?.schemaVersion ?? null;
  const displayTimeUnit = rawData?.displayTimeUnit || null;

  const procNames = new Map();
  const procSort = new Map();
  const threadNames = new Map();
  const threadSort = new Map();
  const rawItems = [];
  const beginStacks = new Map();
  const flowStarts = new Map();
  const flows = [];

  events.forEach((ev, idx) => {
    if (!ev || typeof ev !== 'object') return;
    const ph = String(ev.ph || 'X');
    const pid = String(ev.pid ?? '0');
    const tid = String(ev.tid ?? '0');
    const laneKey = JSON.stringify([pid, tid]);

    if (ph === 'M') {
      if (ev.name === 'process_name' && ev.args?.name != null) {
        procNames.set(pid, String(ev.args.name));
      } else if (ev.name === 'process_sort_index' && ev.args?.sort_index != null) {
        procSort.set(pid, Number(ev.args.sort_index));
      } else if (ev.name === 'thread_name' && ev.args?.name != null) {
        threadNames.set(laneKey, String(ev.args.name));
      } else if (ev.name === 'thread_sort_index' && ev.args?.sort_index != null) {
        threadSort.set(laneKey, Number(ev.args.sort_index));
      }
      return;
    }

    const ts = Number(ev.ts);
    if (!Number.isFinite(ts)) return;

    if (ph === 'X') {
      const dur = Math.max(0, Number(ev.dur) || 0);
      rawItems.push({ ev, idx, pid, tid, laneKey, ts, dur, isMarker: dur <= 0 });
    } else if (ph === 'B') {
      if (!beginStacks.has(laneKey)) beginStacks.set(laneKey, []);
      beginStacks.get(laneKey).push({ ev, idx, ts });
    } else if (ph === 'E') {
      const stack = beginStacks.get(laneKey);
      if (stack && stack.length) {
        const startRec = stack.pop();
        const dur = Math.max(0, ts - startRec.ts);
        rawItems.push({ ev: startRec.ev, idx: startRec.idx, pid, tid, laneKey, ts: startRec.ts, dur, isMarker: dur <= 0 });
      }
    } else if (ph === 'i' || ph === 'I') {
      rawItems.push({ ev, idx, pid, tid, laneKey, ts, dur: 0, isMarker: true });
    } else if (ph === 's' && ev.id != null) {
      const key = JSON.stringify([ev.cat, ev.id]);
      // A repeated start without an intervening finish is ambiguous.
      flowStarts.set(key, flowStarts.has(key) ? null : { laneKey, ts, args: ev.args, name: ev.name });
    } else if (ph === 'f' && ev.id != null) {
      const key = JSON.stringify([ev.cat, ev.id]);
      const st = flowStarts.get(key);
      flowStarts.delete(key);
      if (st) flows.push({ id: String(ev.id), cat: ev.cat, name: st.name ?? ev.name, args: st.args,
        fromLane: st.laneKey, fromTs: st.ts, toLane: laneKey, toTs: ts });
    }
  });

  if (rawItems.length === 0) {
    throw new Error('未在 JSON 中解析到任何包含 ts 的时序事件（X / B+E / i）。');
  }

  let minTs = Infinity;
  let maxTs = -Infinity;

  for (const item of rawItems) {
    if (item.ts < minTs) minTs = item.ts;
    if (item.ts + item.dur > maxTs) maxTs = item.ts + item.dur;
  }

  // GTF timestamps are in microseconds. displayTimeUnit only changes formatting.
  const scale = 1;
  const timeUnit = 'μs';
  const totalDuration = Math.max(0.5, maxTs - minTs);
  if (!Number.isFinite(totalDuration)) throw new Error('事件时间超出可显示范围。');

  // Build lanes with process_sort_index & thread_sort_index ordering
  const laneMap = new Map();
  const order = ['SCALAR', 'MTE2', 'MTE1', 'CUBE', 'VECTOR', 'MTE3', 'FIXP'];
  const natural = new Intl.Collator('en', { numeric: true });
  rawItems.forEach((item) => {
    const pName = procNames.get(item.pid) || item.pid;
    const tName = threadNames.get(item.laneKey) || item.tid;
    if (!laneMap.has(item.laneKey)) {
      let label = tName;
      if (pName && !tName.includes(pName)) {
        label = `${pName}/${tName}`;
      } else if (!threadNames.has(item.laneKey) && procNames.has(item.pid)) {
        label = `${pName} · ${item.tid}`;
      }
      laneMap.set(item.laneKey, {
        id: item.laneKey,
        label,
        coreGroup: pName,
        pipeName: tName,
        pid: item.pid,
        tid: item.tid,
        procSort: procSort.get(item.pid) ?? 999,
        threadSort: threadSort.get(item.laneKey) ?? (order.includes(tName) ? order.indexOf(tName) : 999),
        kind: inferLaneKind(`${pName} ${tName}`),
      });
    }
  });

  const lanes = Array.from(laneMap.values()).sort((a, b) => {
    if (a.procSort !== b.procSort) return a.procSort - b.procSort;
    return natural.compare(a.coreGroup, b.coreGroup) || natural.compare(a.pid, b.pid)
      || a.threadSort - b.threadSort || natural.compare(a.tid, b.tid);
  });
  const groups = new Map();
  for (const lane of lanes) {
    if (!groups.has(lane.coreGroup)) groups.set(lane.coreGroup, { id: lane.coreGroup, pipes: [] });
    groups.get(lane.coreGroup).pipes.push({ id: lane.id, label: lane.pipeName, kind: lane.kind });
  }
  const sortedCoreGroups = [...groups.values()];
  const pipeThreadRatio =
    lanes.filter((l) => isHardwarePipeName(l.pipeName)).length / Math.max(1, lanes.length);
  // Pipeline busy intervals also use hardware pipe names. Explicit pipeline evidence wins.
  const namedTrace = /^trace\.json$/i.test(fileName);
  const isPipeline = !namedTrace && (/^pipeline(?:\.perfetto)?\.json$/i.test(fileName) || Boolean(rawData.pypto_view || rawData.pypto_code_map_report ||
    rawItems.some(({ev}) => ev.args?.code_map_status || Array.isArray(ev.args?.operations))));
  const isInstructionProfile = !isPipeline && (namedTrace || profilingType === 'op' || pipeThreadRatio >= 0.5);

  const stacks = new Map();
  const normalized = rawItems.map((item, i) => {
    const meta = extractSourceMeta(item.ev, stacks);
    const laneObj = laneMap.get(item.laneKey);
    const behavior = classifyInstructionBehavior(item.ev.name, item.ev.cname);
    const start = (item.ts - minTs) * scale;
    const dur = item.dur * scale;
    return {
      id: `EV_${i}`,
      taskId: meta.taskId,
      lane: item.laneKey,
      laneLabel: laneObj.label,
      coreGroup: laneObj.coreGroup,
      pipe: laneObj.pipeName,
      laneKind: laneObj.kind,
      pid: item.pid,
      tid: item.tid,
      start,
      dur,
      rawTs: item.ts,
      rawDur: item.dur,
      label: String(item.ev.name || item.ev.cat || `event_${i}`),
      cat: String(item.ev.cat || ''),
      cname: behavior.cname,
      isSyncWait: behavior.isSyncWait,
      isSyncEvent: behavior.isSyncEvent,
      subgraphKey: meta.subgraphKey,
      sourceFile: meta.sourceFile,
      fullSourceFile: meta.fullSourceFile,
      sourceLine: meta.sourceLine,
      cceLine: meta.cceLine,
      sourceKey: meta.sourceKey,
      callstack: meta.callstack,
      pcAddr: meta.pcAddr,
      isMarker: item.isMarker,
      severity: behavior.isSyncWait && dur >= totalDuration * 0.03 ? 'danger' : 'normal',
      blocking: behavior.isSyncWait && dur >= totalDuration * 0.01,
      rawArgs: meta.rawArgs,
    };
  });

  const normFlows = flows.map((f) => ({
    ...f,
    fromStart: (f.fromTs - minTs) * scale,
    toStart: (f.toTs - minTs) * scale,
  }));

  return {
    lanes,
    coreGroups: sortedCoreGroups,
    items: normalized,
    flows: normFlows,
    minTsRaw: minTs,
    maxTsRaw: maxTs,
    scale,
    totalDuration,
    timeUnit,
    profilingType,
    schemaVersion,
    displayTimeUnit,
    isPipeline, isInstructionProfile,
    view: rawData.pypto_view, report: rawData.pypto_code_map_report,
    checksums: rawData.pypto_source_checksums || {},
  };
}

// The bundled cases keep every interval and flow, but omit repeated dependency
// payloads and capture paths. Expand into the same adapter used for local files.
function unpackTrace(pack) {
  const events = pack.metadata.slice();
  for (const [lane, ts, dur, index, operations] of pack.rows) {
    const [pid, tid] = pack.lanes[lane];
    const [name, cname, args] = pack.definitions[index];
    events.push({ ph: 'X', pid, tid, name, cname, ts, dur, args: operations ? {...args, operations} : args });
  }
  for (const [id, from, fromTs, args, to, toTs] of pack.flows) {
    const [pid, tid] = pack.lanes[from];
    events.push({ ph: 's', id, pid, tid, ts: fromTs, args },
      { ph: 'f', id, pid: pack.lanes[to][0], tid: pack.lanes[to][1], ts: toTs });
  }
  return parseGoogleTraceFormat({...pack.header, traceEvents: events});
}

// Ordered names support offline loading. Each script assigns its own key.
function presetParts(name) {
  return name === 'large_fa_8192' ? [1,2,3].map(i => name + '_part' + i) : [name];
}

async function unpackCase(encoded, progress) {
  const bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(encoded) : Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  const pack = await new Response(stream).json();
  if (pack.columns) {
    const master = await combined.expand(pack, collector(), progress);
    return {master, detail:master.detail, sourceFiles:new Map(Object.entries(pack.sources))};
  }
  return {
    master: unpackTrace(pack.master), detail: unpackTrace(pack.detail),
    sourceFiles: new Map(Object.entries(pack.sources)),
  };
}

async function readSources(files, master) {
  const result = new Map();
  for (const file of files) {
    if (result.has(file.name)) throw new Error('源码文件重名，请只选同一次运行的文件。');
    const bytes = await file.arrayBuffer();
    const hashes = Object.entries(master.checksums).filter(([path]) => path.split(/[\\/]/).pop() === file.name);
    let verified = null;
    if (hashes.length) {
      if (!globalThis.crypto?.subtle) throw new Error('校验源码需要安全上下文，请通过本地文件或 HTTPS 打开页面。');
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      const hex = [...digest].map(b => b.toString(16).padStart(2, '0')).join('');
      verified = hashes.length === 1 && hex === hashes[0][1].toLowerCase();
    }
    result.set(file.name, {text: new TextDecoder().decode(bytes), verified});
  }
  return result;
}

// Shared coordinates support visual comparison only. Neither timestamp proximity
// nor a source line establishes a one-to-one operation or a causal dependency.
function comparable(master, detail) {
  if (master === detail || (master.combined && master.detail === detail)) return true;
  if (!master.isPipeline || !detail.isInstructionProfile ||
      master.maxTsRaw <= detail.minTsRaw || detail.maxTsRaw <= master.minTsRaw) return false;
  const cores = new Set(master.coreGroups.map(g => g.id));
  const paths = new Set(Object.keys(master.checksums));
  return detail.coreGroups.every(g => cores.has(g.id)) &&
    detail.items.some(t => paths.has(t.fullSourceFile));
}

function makeTimeline(master, detail = master.detail) {
  if (master.combined && detail !== master.detail) throw Error('合并文件已包含指令图，请单独打开。');
  const unaligned = Boolean(detail && !comparable(master, detail));
  const origin = detail && !unaligned ? Math.min(master.minTsRaw, detail.minTsRaw) : master.minTsRaw;
  const duration = Math.max(0.5, (detail && !unaligned
    ? Math.max(master.maxTsRaw, detail.maxTsRaw) : master.maxTsRaw) - origin);
  // Always rebase from the raw values, including after replacing the detail file.
  function rebase(trace, zero) {
    if (master.combined) return trace.items;
    for (const item of trace.items) item.start = item.rawTs - zero;
    return trace.items.slice();
  }
  const masterTasks = rebase(master, origin);
  const flows = master.flows.map(f => ({...f, fromStart: f.fromTs - origin, toStart: f.toTs - origin}));
  const detailZero = unaligned ? detail.minTsRaw : origin;
  const instructionFlows = master.combined ? detail.flows : detail === master ? flows : (detail?.flows || []).map(f =>
    ({...f, fromStart: f.fromTs - detailZero, toStart: f.toTs - detailZero}));
  const detailCorePipes = Object.create(null);
  const instructionData = Object.create(null);
  if (detail) {
    for (const group of detail.coreGroups) {
      detailCorePipes[group.id] = group.pipes;
      instructionData[group.id] = [];
    }
    detailCorePipes.__ALL__ = detail.lanes;
    const all = master === detail ? masterTasks : rebase(detail, detailZero);
    instructionData.__ALL__ = all;
    for (const item of all) instructionData[item.coreGroup].push(item);
  }
  return {
    combined:!!master.combined, functionLanes:master.functionLanes, functionTasks:master.functionTasks, gaps:master.gaps,
    master, detail, unaligned, masterOriginRaw: origin, totalDuration: duration,
    detailDuration: unaligned ? detail.totalDuration : duration, timeUnit: master.timeUnit,
    masterLanes: master.lanes, masterTasks, flows, instructionFlows, instructionData, detailCorePipes,
    profilingType: master.profilingType, schemaVersion: master.schemaVersion,
    separateTraces: Boolean(detail && detail !== master),
  };
}

return { fileRole, comparable, parseMultilineCodeStack, classifyInstructionBehavior, parseGoogleTraceFormat,
  presetParts, unpackCase, makeTimeline, readSources, readTrace, peers:combined.peers,
  sliceFlow:combined.sliceFlow, linkAnchors:combined.linkAnchors };
})();
if (typeof module !== 'undefined') module.exports = PipelineTrace;
