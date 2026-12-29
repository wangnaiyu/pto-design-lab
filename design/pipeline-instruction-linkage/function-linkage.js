// Two-file captures provide lexical scopes. Combined captures provide
// independent function tracks and explicit instruction-to-slice membership.
const FunctionLinkage = (() => {
  function recorded(dataset) {
    const groups = [], names = new Map(), byTask = new Map(), byKey = new Map(), tracks = new Map();
    for (const l of dataset.masterLanes) tracks.set(l.coreGroup, []);
    const bands = new Map();
    for (const l of dataset.functionLanes) {
      if (!tracks.has(l.coreGroup)) continue;
      const name = l.pipeName;
      if (!names.has(name)) {
        // A stable numeric selector for the existing controls, independent
        // of source availability and the subset of cores currently shown.
        const start = dataset.functionLanes.findIndex(row => row.pipeName === name) + 1;
        const group = {name, start, tasks:[], shared:0, lanes:new Set(), calls:0, refs:new Map()};
        names.set(name, group);
        groups.push(group);
      }
      const band = {group:names.get(name), items:[]};
      tracks.get(l.coreGroup).push(band);
      bands.set(l.id, band);
    }
    for (const fn of dataset.functionTasks) {
      const band = bands.get(fn.lane);
      if (!band) continue;
      band.items.push(fn);
      band.group.calls++;
      band.group.source ??= fn.rawArgs.source?.split(/[\\/]/).pop();
    }
    for (const band of bands.values()) {
      band.items.sort((a,b) => a.start - b.start);
      let right = -Infinity;
      band.ends = Float64Array.from(band.items, t => right = Math.max(right,t.end));
      band.starts = Float64Array.from(band.items, t => t.start);
    }
    function reference(ins) {
      const group = names.get(ins.rawArgs.dsl_function);
      if (!group) return;
      const key = ins.sourceKey;
      if (!group.refs.has(key)) {
        const ref = {group, key, line:ins.sourceLine};
        group.refs.set(key,ref);
        if (key) byKey.set(key,ref);
      }
      return group.refs.get(key);
    }
    let shared = 0;
    for (const t of dataset.masterTasks) {
      if (!t.instructions) continue;
      const refs = [];
      for (const ins of t.instructions) {
        const ref = reference(ins);
        if (ref && !refs.includes(ref)) refs.push(ref);
      }
      if (!refs.length) continue;
      byTask.set(t,refs);
      const owners = new Set(refs.map(r => r.group));
      if (owners.size > 1) shared++;
      for (const g of owners) {
        g.tasks.push(t);
        g.lanes.add(t.lane);
        if (!g.longest || g.longest.dur < t.dur) g.longest = t;
        if (owners.size > 1) {
          g.shared++;
          if (!g.firstShared || t.start < g.firstShared.start) g.firstShared = t;
        }
      }
    }
    return {groups,byTask,byKey,tracks,reference,shared,covered:byTask.size,total:dataset.masterTasks.length};
  }

  function index(dataset, ranges) {
    if (dataset.combined) return recorded(dataset);
    const {master, masterTasks, sourceFiles} = dataset;
    const groups = [], byTask = new Map(), byKey = new Map();
    const result = {groups, byTask, byKey, covered: 0, total: 0, shared: 0};
    const paths = Object.keys(master.checksums).filter(path => path.split(/[\\/]/).pop() === ranges.name);
    if (!master.isPipeline || paths.length !== 1 ||
        String(master.checksums[paths[0]]).toLowerCase() !== ranges.sha256 ||
        sourceFiles?.get(ranges.name)?.verified === false) return result;
    const path = paths[0];
    const scopes = ranges.functions.map(fn => ({...fn, tasks: [], shared: 0, lanes: new Set()}));
    const positions = new Map();
    function position(key, file, line) {
      if (file !== path || !Number.isInteger(line) || line <= 0) return null;
      if (!positions.has(key)) {
        // The narrowest enclosing AST node owns a nested definition.
        const group = scopes.filter(g => g.start <= line && g.end >= line)
          .sort((a, b) => (a.end - a.start) - (b.end - b.start))[0];
        positions.set(key, group ? {group, key, line} : null);
      }
      return positions.get(key);
    }
    for (const task of masterTasks) {
      if (!(task.dur > 0)) continue;
      result.total++;
      const refs = new Set();
      for (const frame of task.callstack) {
        const ref = position(frame.sourceKey, frame.fullPath, frame.line);
        if (ref) refs.add(ref);
      }
      const primary = position(task.sourceKey, task.fullSourceFile, task.sourceLine);
      if (primary) refs.add(primary);
      if (!refs.size) continue;
      const owners = new Set();
      for (const ref of refs) {
        byKey.set(ref.key, ref);
        owners.add(ref.group);
      }
      byTask.set(task, [...refs]);
      result.covered++;
      if (owners.size > 1) result.shared++;
      for (const g of owners) {
        g.tasks.push(task);
        g.lanes.add(task.lane);
        if (!g.longest || g.longest.dur < task.dur) g.longest = task;
        if (owners.size > 1) {
          g.shared++;
          if (!g.firstShared || task.start < g.firstShared.start) g.firstShared = task;
        }
      }
    }
    groups.push(...scopes.filter(g => g.tasks.length));
    // An instruction can name a different line in a verified pipeline function.
    // This lookup is for color only. It must not add candidates to byKey.
    result.scopeAt = (key, file, line) => {
      const group = position(key, file, line)?.group;
      return group?.tasks.length ? group : null;
    };
    return result;
  }

  // A bin counts distinct slices intersecting it, including ones already
  // active at the left edge. Difference arrays keep long slices cheap.
  function bins(tasks, start, end, count) {
    const scale = count / (end - start), values = new Int32Array(count + 1);
    for (const t of tasks) {
      if (!(t.dur > 0) || t.start >= end || t.start + t.dur <= start) continue;
      const lo = Math.max(0, Math.floor((t.start - start) * scale));
      const hi = Math.min(count, Math.ceil((t.start + t.dur - start) * scale));
      values[lo]++;
      values[hi]--;
    }
    for (let i = 1; i < count; i++) values[i] += values[i - 1];
    return values.subarray(0, count);
  }

  function intersection(a, b) {
    return Math.min(a.start + a.dur, b.start + b.dur) - Math.max(a.start, b.start);
  }

  // Resolve source lines in the context of this slice, never across the
  // union of all lines in a function. One instruction can have several frames.
  function common(index, task, instruction) {
    return (index.byTask.get(task) || []).filter(ref => instruction.sourceKey === ref.key ||
      instruction.callstack.some(frame => frame.sourceKey === ref.key));
  }

  function candidates(index, item, overlaps, reverse = false) {
    const matches = new Map();
    for (const peer of overlaps) {
      const [task, ins] = reverse ? [peer, item] : [item, peer];
      if (task.pid !== ins.pid || task.tid !== ins.tid || task.coreGroup !== ins.coreGroup ||
          task.pipe !== ins.pipe || intersection(task, ins) <= 0) continue;
      const refs = common(index, task, ins);
      if (refs.length) matches.set(peer, refs);
    }
    return matches;
  }

  return {index, bins, intersection, candidates};
})();
if (typeof module !== 'undefined') module.exports = FunctionLinkage;
