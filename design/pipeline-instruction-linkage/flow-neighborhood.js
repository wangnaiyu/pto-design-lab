// Follow recorded flow directions only. A timestamp can hit several overlapping
// slices. Keep the direct evidence, but do not extend a path through that endpoint.
'use strict';
function buildFlowNeighborhood(flows, ownersAt) {
  const incoming = new Map(), outgoing = new Map();
  function add(map, ids, flow, opposite) {
    for (const id of ids) {
      if (!map.has(id)) map.set(id, []);
      map.get(id).push({flow, next: opposite.length === 1 ? opposite[0] : null});
    }
  }
  for (const f of flows) {
    const from = ownersAt(f.fromLane, f.fromStart);
    const to = ownersAt(f.toLane, f.toStart);
    add(outgoing, from, f, to);
    add(incoming, to, f, from);
  }
  let last;
  return function neighborhood(id, depth) {
    if (last?.id === id && last.depth === depth) return last;
    const tasks = new Set([id]), links = new Set();
    // Match the profiler's upstream and downstream walks. Do not turn around
    // at a parent and include unrelated siblings.
    for (const map of [incoming, outgoing]) {
      const seen = new Set([id]), queue = [[id, 0]];
      for (let i = 0; i < queue.length; i++) {
        const [current, level] = queue[i];
        if (depth >= 0 && level >= depth) continue;
        for (const {flow, next} of map.get(current) || []) {
          links.add(flow);
          if (next == null || seen.has(next)) continue;
          seen.add(next);
          tasks.add(next);
          queue.push([next, level + 1]);
        }
      }
    }
    const before = incoming.get(id) || [], after = outgoing.get(id) || [];
    const direct = [...new Set([...before, ...after].map(edge => edge.flow))];
    return last = {id, depth, tasks, links: [...links], direct, before, after};
  };
}
if (typeof module !== 'undefined') module.exports = buildFlowNeighborhood;
