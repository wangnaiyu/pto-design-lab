// Single-file Function → Pipeline → Instr. Preserve [pid,tid] and source
// times. Only the display/peer name drops the instruction track suffix.
'use strict';
const CombinedTrace = (() => {
  const id = (pid, tid) => JSON.stringify([pid, tid]);
  const natural = new Intl.Collator('en', {numeric:true});
  const order = (a,b) => a.procSort - b.procSort || natural.compare(a.pid,b.pid) ||
    a.threadSort - b.threadSort || natural.compare(a.tid,b.tid);

  function create(extractSourceMeta, inferLaneKind) {
    const lanes = new Map(), processes = new Map(), pending = new Map(), stacks = new Map();
    const items = [], instructions = [], functions = [], gaps = [], flows = [];
    let min = Infinity, max = -Infinity;
    function track(pid, tid) {
      pid = String(pid);
      tid = String(tid);
      const key = id(pid,tid);
      if (!lanes.has(key)) {
        const kind = tid.startsWith('fn:') ? 'function' : tid.endsWith('.instr') ? 'instruction' : 'busy';
        const pipe = tid.replace(/\.instr$/, '').replace(/^fn:/, '');
        lanes.set(key, {id:key, pid, tid, coreGroup:pid, pipeName:pipe, track:kind, label:pid + '/' + tid,
          kind:inferLaneKind(pipe), procSort:999, threadSort:999});
      }
      return lanes.get(key);
    }
    function metadata(e) {
      if (e.tid == null) {
        if (e.name === 'process_sort_index') processes.set(String(e.pid), e.args.sort_index);
        return;
      }
      const lane = track(e.pid, e.tid);
      if (e.name === 'thread_sort_index') lane.threadSort = e.args.sort_index;
      if (e.name === 'thread_name') lane.threadName = e.args.name;
    }
    function interval(l, ts, dur, cat, name, cname, a) {
      if (!Number.isFinite(ts) || !Number.isFinite(dur) || dur < 0) throw Error('事件时间无效。');
      min = Math.min(min, ts);
      max = Math.max(max, ts + dur);
      if (cat === 'pypto.function' || cat === 'pypto.gap') {
        const list = cat === 'pypto.function' ? functions : gaps;
        list.push({lane:l.id, coreGroup:l.coreGroup, pid:l.pid, tid:l.tid, label:name, cat,
          rawTs:ts, rawDur:dur, start:ts, dur, end:ts+dur, rawArgs:a});
        return;
      }
      const ins = cat === 'pypto.instruction';
      if (!ins && cat !== 'pypto.busy') throw Error('未识别的合并事件类型。');
      const list = ins ? instructions : items;
      const meta = ins ? extractSourceMeta({args:a}, stacks) : null;
      list.push({
        id:(ins ? 'INS_' : 'EV_') + list.length, lane:l.id, laneLabel:l.label, coreGroup:l.coreGroup,
        pid:l.pid, tid:l.tid, pipe:l.pipeName, laneKind:l.kind, peerLane:l.peerLane ??=
          id(l.pid, ins ? l.pipeName : l.tid + '.instr'),
        start:ts, rawTs:ts, rawDur:dur, dur, label:name, cat, cname:cname || null, rawArgs:a,
        isMarker:false, severity:'normal', isSyncWait:false, isSyncEvent:false,
        sourceFile:meta?.sourceFile, fullSourceFile:meta?.fullSourceFile, sourceLine:meta?.sourceLine,
        sourceKey:meta?.sourceKey, pcAddr:meta?.pcAddr, callstack:meta?.callstack || [],
        instructions:null,
      });
    }
    function dependency(key, from, fromTs, to, toTs, name, args) {
      if (!Number.isFinite(fromTs) || !Number.isFinite(toTs)) throw Error('依赖端点时间无效。');
      flows.push({id:String(key), cat:'pypto.dependency', name, args, fromLane:from.id, toLane:to.id,
        fromTs, toTs, fromStart:fromTs, toStart:toTs});
    }
    function event(e) {
      if (e.ph === 'M') return metadata(e);
      if (e.ph !== 'X' && e.cat !== 'pypto.dependency') return;
      const l = track(e.pid, e.tid);
      const a = e.args || {};
      if (e.ph === 'X') {
        // Keep IDs and provenance. Drop repeated per-event copies of the flow
        // graph and busy-slice names, which can dwarf the actual timeline.
        const args = e.cat === 'pypto.busy' ? {
          slice_id:a.slice_id, start_cycle:a.start_cycle, end_cycle:a.end_cycle, instruction_count:a.instruction_count,
        } : e.cat === 'pypto.instruction' ? {
          instruction_id:a.instruction_id, fragment_id:a.fragment_id, slice_ids:a.slice_ids,
          start_cycle:a.start_cycle, end_cycle:a.end_cycle, site_id:a.site_id, operation:a.operation,
          dsl_function:a.dsl_function, code:a.code, attribution:a.attribution, pc_addr:a.pc_addr,
          loop_indices:a.loop_indices, stage:a.stage,
        } : a;
        interval(l, e.ts, e.dur, e.cat, e.name, e.cname, args);
      } else if (e.cat === 'pypto.dependency' && e.id != null) {
        if (e.ph === 's' && !pending.has(e.id)) pending.set(e.id, {l,e});
        else if (e.ph === 'f' && pending.has(e.id)) {
          const start = pending.get(e.id);
          pending.delete(e.id);
          const args = start.e.args || a;
          for (const k of ['source_fragment_id','destination_fragment_id','source_instruction_id','destination_instruction_id',
            'kind','resource_id','sync_role','certainty','direction','generation']) {
            if (a[k] != null && args[k] !== a[k]) throw Error('依赖端点标识冲突。');
          }
          dependency(e.id, start.l, start.e.ts, l, e.ts, start.e.name, args);
        } else throw Error('依赖起止记录不匹配。');
      }
    }
    function finish(header) {
      if (!items.length || !Number.isFinite(max-min)) throw Error('合并文件缺少流水切片。');
      if (pending.size) throw Error('合并文件含未闭合的指令依赖。');
      const all = [...lanes.values()];
      for (const l of all) l.procSort = processes.get(l.pid) ?? 999;
      all.sort(order);
      for (const list of [items, instructions, functions, gaps]) for (const item of list) {
        item.start = item.rawTs - min;
        if (item.end != null) item.end = item.start + item.dur;
      }
      for (const flow of flows) {
        flow.fromStart -= min;
        flow.toStart -= min;
      }
      const slices = linkSlices(items, instructions);
      const shared = {minTsRaw:min, maxTsRaw:max, totalDuration:Math.max(.5,max-min),
        timeUnit:'μs', displayTimeUnit:header.displayTimeUnit, scale:1,
        checksums:header.pypto_source_checksums || {}, view:header.pypto_view,
        report:header.pypto_code_map_report, schemaVersion:header.pypto_instruction_map_version};
      function part(track, rows, links) {
        const subset = all.filter(l => l.track === track);
        const cores = new Map();
        for (const l of subset) {
          if (!cores.has(l.coreGroup)) cores.set(l.coreGroup, {id:l.coreGroup, pipes:[]});
          cores.get(l.coreGroup).pipes.push({id:l.id, label:l.pipeName, kind:l.kind});
        }
        return {...shared, lanes:subset, coreGroups:[...cores.values()], items:rows, flows:links,
          isPipeline:track === 'busy', isInstructionProfile:track === 'instruction'};
      }
      const counts = {visible_tracks:all.length, visible_slices:items.length, visible_functions:functions.length,
        visible_instruction_fragments:instructions.length, visible_instructions:new Set(instructions.map(t => t.rawArgs.instruction_id)).size,
        visible_instruction_gaps:gaps.length, visible_flows:flows.length};
      return {...part('busy', items, []), combined:true, detail:part('instruction', instructions, flows),
        counts, slices, gaps, functionTasks:functions, functionLanes:all.filter(l => l.track === 'function')};
    }
    return {event, finish, track, interval, dependency};
  }

  function linkSlices(tasks, instructions) {
    const slices = new Map();
    for (const t of tasks) {
      if (!slices.has(t.lane)) slices.set(t.lane, new Map());
      const index = slices.get(t.lane), key = t.rawArgs.slice_id;
      if (key != null) index.set(key, index.has(key) ? null : t);
    }
    // Source information for a busy interval is the union of positions on
    // its explicitly attached instructions. It may cover several functions.
    for (const ins of instructions) {
      const index = slices.get(ins.peerLane);
      for (const key of ins.rawArgs.slice_ids || []) {
        const task = index?.get(key);
        if (!task) continue;
        (task.instructions ??= []).push(ins);
        for (const frame of ins.callstack) {
          if (task.callstack.includes(frame)) continue;
          task.callstack.push(frame);
          if (!task.sourceKey && frame.sourceKey) {
            task.sourceKey = frame.sourceKey;
            task.sourceFile = frame.shortFile;
            task.fullSourceFile = frame.fullPath;
            task.sourceLine = frame.line;
          }
        }
      }
    }
    return slices;
  }

  function peers(master, item, reverse) {
    if (!reverse) return item.instructions || [];
    const lane = master.slices.get(item.peerLane);
    return (item.rawArgs.slice_ids || []).map(k => lane?.get(k)).filter(Boolean);
  }

  // s/f are exported flow markers, not hardware completion/start events.
  // Both charts share the same display coordinates. Keep edge.flow intact.
  function linkAnchors({from, to, flow, candidate}) {
    if (candidate) return {fromStart:from.start + from.dur, toStart:to.start, adjusted:false};
    const clamp = (t, x) => Math.max(t.start, Math.min(t.start + t.dur, x));
    let fromStart = clamp(from, flow.fromStart);
    let toStart = clamp(to, flow.toStart);
    // In some overlapping fragments both markers use the same time past
    // the destination's end. Moving just the tip would reverse the path.
    if (fromStart > toStart) {
      const left = Math.max(from.start, to.start);
      const right = Math.min(from.start + from.dur, to.start + to.dur);
      if (left <= right) fromStart = toStart = Math.min(right, Math.max(left, flow.fromStart));
    }
    const adjusted = Math.abs(fromStart - flow.fromStart) > 1e-8 || Math.abs(toStart - flow.toStart) > 1e-8;
    return {fromStart, toStart, adjusted};
  }

  // The s/f events belong to .instr lanes. Resolve the owning busy slices
  // by ID, even when the exporter moved a flow timestamp outside its slice.
  function sliceFlow(master, edge) {
    function owner(ins) {
      const keys = ins.rawArgs.slice_ids;
      if (!Array.isArray(keys) || keys.length !== 1) return null;
      return master.slices.get(ins.peerLane)?.get(keys[0]);
    }
    const fromTask = owner(edge.from), toTask = owner(edge.to);
    if (!fromTask || !toTask || fromTask === toTask) return null;
    const {flow} = edge;
    const anchor = linkAnchors(edge);
    const fromStart = Math.max(fromTask.start, Math.min(fromTask.start + fromTask.dur, anchor.fromStart));
    const toStart = Math.max(toTask.start, Math.min(toTask.start + toTask.dur, anchor.toStart));
    return {
      id:flow.id, args:flow.args, edge, fromTask, toTask,
      fromLane:fromTask.lane, toLane:toTask.lane, fromStart, toStart,
      adjusted:anchor.adjusted || Math.abs(fromStart-anchor.fromStart)>1e-8 || Math.abs(toStart-anchor.toStart)>1e-8,
    };
  }

  // Decode directly to normalized objects, never reconstitute a second full
  // traceEvents array. Let the browser handle other input between batches.
  async function expand(pack, collector, progress) {
    const {defs, columns, rows, flows} = pack;
    pack.metadata.forEach(collector.event);
    const lanes = pack.lanes.map(([pid,tid]) => collector.track(pid,tid));
    const total = rows.length + flows.length;
    const tick = async n => {
      progress?.(n / total);
      await new Promise(resolve => setTimeout(resolve,0));
    };
    for (let i=0; i<rows.length; i++) {
      const row = rows[i], [lane,ts,dur,d,name] = row;
      const [cat,cname,fields] = defs[d], keys = columns[cat];
      const args = Object.assign({}, fields);
      for (let j=0; j<keys.length; j++) if (row[j+5] != null) args[keys[j]] = row[j+5];
      collector.interval(lanes[lane], ts, dur, cat, name, cname, args);
      rows[i] = null;
      if (i && !(i % 32768)) await tick(i);
    }
    for (let i=0; i<flows.length; i++) {
      const [key,from,t1,to,t2,d,sf,df,si,di] = flows[i], [,name,fields] = defs[d];
      collector.dependency(key,lanes[from],t1,lanes[to],t2,name,Object.assign({},fields,{
        source_fragment_id:sf, destination_fragment_id:df, source_instruction_id:si, destination_instruction_id:di}));
      flows[i] = null;
      if (i && !(i % 32768)) await tick(rows.length+i);
    }
    return collector.finish(pack.header);
  }
  return {create, expand, peers, sliceFlow, linkAnchors};
})();
if (typeof module !== 'undefined') module.exports = CombinedTrace;
