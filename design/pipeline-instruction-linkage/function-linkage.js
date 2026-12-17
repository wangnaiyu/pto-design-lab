// A function is a source scope. Each slice may reference several scopes.
// No invocation span or parent task ID is inferred from either trace.
const FunctionLinkage = (() => {
  function index(dataset, ranges) {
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
