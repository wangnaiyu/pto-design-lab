// Union of source-mapped pipeline activity on each subcore, not call spans.
const CoreActivity = (() => {
  function sweep(events, groups) {
    events.sort((a, b) => a.time - b.time);
    const counts = new Int32Array(groups.length);
    const items = [], ends = [];
    for (let i = 0; i < events.length;) {
      const start = events[i].time;
      // Apply all starts and ends at this boundary together. Two pipes
      // can reference the same function, so ending one needn't end both.
      do {
        const {index, delta} = events[i++];
        counts[index] += delta;
      } while (i < events.length && events[i].time === start);
      if (i === events.length) break;
      const end = events[i].time;
      const active = groups.filter((_, j) => counts[j] > 0);
      if (!active.length) continue;
      const last = items.at(-1);
      if (ends.at(-1) === start && last.groups.length === active.length &&
          active.every((g, j) => g === last.groups[j])) {
        last.dur = end - last.start;
        ends[ends.length - 1] = end;
      } else {
        items.push({start, dur: end - start, groups: active});
        ends.push(end);
      }
    }
    return {items, ends: Float64Array.from(ends)};
  }

  function build(dataset, functions) {
    const events = new Map();
    for (const {coreGroup} of dataset.masterLanes) {
      if (!events.has(coreGroup)) events.set(coreGroup, []);
    }
    // FunctionLinkage already deduplicates a slice within each source scope.
    const groups = [...functions.groups].sort((a, b) => a.start - b.start);
    groups.forEach((group, index) => {
      for (const {coreGroup, start, dur} of group.tasks) {
        const row = events.get(coreGroup);
        if (!row || !(dur > 0)) continue;
        row.push({time: start, index, delta: 1}, {time: start + dur, index, delta: -1});
      }
    });
    const rows = new Map();
    for (const [core, points] of events) rows.set(core, sweep(points, groups));
    return rows;
  }

  return {build};
})();
if (typeof module !== 'undefined') module.exports = CoreActivity;
