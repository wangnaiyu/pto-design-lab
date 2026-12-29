// Function colors follow the member instructions on this pipe. The independent
// function lanes and source-only candidates cannot supply these boundaries.
const FunctionSegments = (() => {
  // A displayed time is (ts - origin) + dur. Adjacent events can differ from
  // (ts + dur) - origin by a rounding error. Units here are microseconds.
  const epsilon = 1e-9;

  function contains(part, ins) {
    return Number.isFinite(ins.start) && Number.isFinite(ins.dur) &&
      Math.min(part.end, ins.start + ins.dur) - Math.max(part.start, ins.start) > epsilon;
  }

  function build(task, groupForInstruction) {
    const left = task.start, right = left + task.dur;
    if (!Number.isFinite(left) || !Number.isFinite(task.dur) || !(right > left)) return [];
    const events = [];
    const span = {start:left, end:right};
    for (const ins of task.instructions || []) {
      if (!contains(span, ins)) continue;
      const group = groupForInstruction(ins) ?? null;
      const start = ins.start, end = start + ins.dur;
      events.push({time:start <= left + epsilon ? left : start, group, delta:1},
        {time:end >= right - epsilon ? right : end, group, delta:-1});
    }
    if (!events.length) return [];
    // Include uncovered time at either end, without introducing a fake owner.
    events.push({time:left, delta:0}, {time:right, delta:0});
    events.sort((a,b) => a.time - b.time);
    const active = new Map(), changes = new Map(), parts = [];
    let count = 0;
    for (let i = 0; i < events.length;) {
      const start = events[i].time;
      let added = 0;
      changes.clear();
      // Apply simultaneous starts and ends together. A handoff within one
      // function keeps the same color but adds a member to the merged run.
      do {
        const {group, delta} = events[i++];
        if (!delta) continue;
        if (delta > 0) added++;
        changes.set(group, (changes.get(group) || 0) + delta);
      } while (i < events.length && events[i].time - start <= epsilon);
      if (i === events.length) break;
      let changed = false;
      for (const [group, delta] of changes) {
        const before = active.get(group) || 0, after = before + delta;
        count += delta;
        if ((before > 0) !== (after > 0)) changed = true;
        if (after) active.set(group, after);
        else active.delete(group);
      }
      const end = events[i].time, last = parts.at(-1);
      // A missing mapping prevents exclusive attribution, even alongside
      // known owners. Keep a true hole (count zero) distinct from this case.
      const unknown = active.has(null);
      if (last && (!changed || (unknown && !last.groups.length && last.count > 0))) {
        last.end = end;
        last.count += added;
      } else {
        const groups = unknown ? [] : [...active.keys()];
        parts.push({start, end, groups, count});
      }
    }
    return parts;
  }

  function lowerBound(parts, t) {
    let lo = 0, hi = parts.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (parts[mid].end > t) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  }

  function at(parts, t) {
    const part = parts[lowerBound(parts, t)];
    return part && part.start <= t ? part : null;
  }

  return {build, lowerBound, at, contains};
})();
if (typeof module !== 'undefined') module.exports = FunctionSegments;
