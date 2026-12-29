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
  return walkFlowNeighborhood((id, forward) => (forward ? outgoing : incoming).get(id) || [], id => id);
}

// Read only the requested slices, reusing the instruction graph. Adjacent
// slices may have many different dependency IDs, each individually browsable.
function buildSliceNeighborhood(byItem, project) {
  const cache = new WeakMap();
  function adjacent(task, forward) {
    const result = [];
    for (const ins of task.instructions || []) {
      for (const edge of byItem.get(ins) || []) {
        if ((forward ? edge.from : edge.to) !== ins) continue;
        if (!cache.has(edge)) cache.set(edge, project(edge));
        const flow = cache.get(edge);
        if (!flow || (forward ? flow.fromTask : flow.toTask) !== task) continue;
        result.push({flow, next:forward ? flow.toTask : flow.fromTask});
      }
    }
    return result;
  }
  return walkFlowNeighborhood(adjacent, task => task.id);
}

function walkFlowNeighborhood(adjacent, key) {
  let last;
  return function neighborhood(root, depth) {
    const id = key(root);
    if (last?.id === id && last.depth === depth) return last;
    const tasks = new Set([id]), links = new Set();
    const before = adjacent(root, false), after = adjacent(root, true);
    // Match the profiler's upstream and downstream walks. Do not turn around
    // at a parent and include unrelated siblings.
    for (const forward of [false, true]) {
      const seen = new Set([root]), queue = [[root, 0]];
      for (let i = 0; i < queue.length; i++) {
        const [current, level] = queue[i];
        if (depth >= 0 && level >= depth) continue;
        const edges = level ? adjacent(current, forward) : forward ? after : before;
        for (const {flow, next} of edges) {
          links.add(flow);
          if (next == null || seen.has(next)) continue;
          seen.add(next);
          tasks.add(key(next));
          queue.push([next, level + 1]);
        }
      }
    }
    const direct = [...new Set([...before, ...after].map(edge => edge.flow))];
    return last = {id, depth, tasks, links: [...links], direct, before, after};
  };
}
// Keep the timestamp on the x-axis. Attach a dot and an arrow to facing
// edges of the two bars, with a loop above the bar for a same-lane flow.
const flowGroups = new WeakMap();

// Count each visible record exactly once, including starts on the right edge.
// Rows in a time bin retain their original order and identity for drill-down.
function flowStartBins(all, start, end, direct, count = 16) {
  const directSet = new Set(direct);
  const step = (end - start) / count;
  const bins = Array.from({length:count}, (_, i) => ({
    start:start + i * step, end:i === count - 1 ? end : start + (i + 1) * step,
    flows:[], direct:0,
  }));
  for (const {flow} of all) {
    const i = step > 0 ? Math.floor((flow.fromStart - start) / step) : 0;
    const bin = bins[Math.max(0, Math.min(count - 1, i))];
    bin.flows.push(flow);
    if (directSet.has(flow)) bin.direct++;
  }
  return bins;
}

// A time bin has already been explicitly chosen. Fill its available space
// with real records, leaving a gap between paths in the same lane corridor.
function spreadPipelineFlows(all, direct, left, right) {
  const immediate = new Set(direct);
  const limit = Math.max(1, Math.min(12, Math.floor((right - left) / 38)));
  const chosen = [];
  const candidates = all.map(a => ({
    a, direct:immediate.has(a.flow),
    lo:Math.min(a.sx,a.tx), hi:Math.max(a.sx,a.tx),
    top:Math.min(a.sy,a.ty), bottom:Math.max(a.sy,a.ty),
  }));
  // Alternate directions where possible, then fill the largest remaining gaps.
  const directions = new Set();
  while (chosen.length < limit) {
    let best = null, score = -Infinity;
    for (const c of candidates) {
      let room = right - left;
      for (const b of chosen) {
        if (b.bottom < c.top || c.bottom < b.top) continue;
        room = Math.min(room, Math.max(c.lo - b.hi, b.lo - c.hi));
      }
      if (room < 16) continue;
      const direction = Math.sign(c.a.ty - c.a.sy);
      const priority = Number(!directions.has(direction)) * 2 + Number(c.direct);
      const value = priority * (right-left+1) + room - (c.hi - c.lo) * 0.1;
      if (value > score) { score = value; best = c; }
    }
    if (!best) break;
    directions.add(Math.sign(best.a.ty - best.a.sy));
    chosen.push(best);
  }
  return chosen.map(c => c.a);
}

function projectPipelineFlows(links, positions, x, {left, right, top, bottom, height, inset, selected, expanded}, fixed = null, direct = []) {
  const all = [];
  const slots = fixed && new Map(fixed.map(flow => [flow, null]));
  for (const flow of links) {
    const a = positions.get(flow.fromLane), b = positions.get(flow.toLane);
    if (a == null || b == null) continue;
    const sx = x(flow.fromStart), tx = x(flow.toStart);
    if (Math.min(sx, tx) < left || Math.max(sx, tx) > right) continue;
    const sy = a + (a < b ? height - inset : inset);
    const ty = b + (a > b ? height - inset : inset);
    if (Math.min(sy, ty) < top || Math.max(sy, ty) > bottom) continue;
    const arrow = {flow, sx, sy, tx, ty};
    all.push(arrow);
    if (slots?.has(flow)) slots.set(flow, arrow);
  }
  all.sort((a,b) => a.flow.fromStart - b.flow.fromStart || a.flow.toStart - b.flow.toStart);

  // Only a new selection, depth change or explicit refresh elects new
  // representatives. Even a completely empty viewport keeps the group.
  if (slots) return {all, fixed, summary:[...slots.values()].filter(Boolean)};
  if (expanded) {
    const summary = spreadPipelineFlows(all, direct, left, right);
    return {all, summary, fixed:summary.map(a => a.flow)};
  }
  const summary = [], groups = new Map(), directSet = new Set(direct);
  for (const arrow of all) {
    const {flow} = arrow;
    if (!flowGroups.has(flow)) {
      flowGroups.set(flow, JSON.stringify([flow.fromLane, flow.toLane, flow.args?.kind]));
    }
    const key = flowGroups.get(flow);
    if (!groups.has(key)) groups.set(key, {items:[], direct:[]});
    const group = groups.get(key);
    group.items.push(arrow);
    if (directSet.has(flow)) group.direct.push(arrow);
  }
  const insert = a => {
    if (summary.length >= 6 || summary.some(b =>
        Math.abs(a.sy - b.sy) < 16 && Math.abs(a.sx - b.sx) < 14 ||
        Math.abs(a.ty - b.ty) < 16 && Math.abs(a.tx - b.tx) < 14)) return false;
    summary.push(a);
    return true;
  };

  // Anchor even a fresh projection to the selected slice, never to a
  // fraction of the visible records. Both hops use actual event times.
  const ordered = [...groups.values()].sort((a,b) =>
    b.direct.length - a.direct.length || b.items.length - a.items.length);
  for (const group of ordered) {
    if (summary.length >= 6) break;
    if (all.length <= 6) {
      for (const a of group.items) insert(a);
    } else {
      const pool = group.direct.length ? group.direct : group.items;
      const fraction = pool[0].sy > pool[0].ty ? 1/3 : 2/3;
      const anchor = selected && selected.start + selected.dur * fraction;
      const target = anchor != null && x(anchor) >= left && x(anchor) <= right
        ? x(anchor) : left + (right - left) * fraction;
      let mid = 0;
      for (let i = 1; i < pool.length; i++) {
        if (Math.abs(pool[i].sx - target) < Math.abs(pool[mid].sx - target)) mid = i;
      }
      for (let i = 0; i < pool.length; i++) {
        if (insert(pool[(mid + i) % pool.length])) break;
      }
    }
  }
  return {all, summary, fixed:summary.map(a => a.flow)};
}

// The timestamp stays at the tip. The last tangent hits the centre of
// the horizontal base, even when both endpoints are in the same lane.
function pipelineArrowPaths(arrow) {
  if (arrow.paths) return arrow.paths;
  const {sx,sy,tx,ty} = arrow;
  const same = sy === ty, dir = ty < sy ? -1 : 1;
  const base = ty - dir * 5;
  const neck = base - dir * 3;
  const mid = (sy + base) / 2;
  const shaft = new Path2D(), ends = new Path2D();
  shaft.moveTo(sx, sy);
  if (same) {
    const top = sy - Math.min(22, 14 + Math.abs(tx - sx) / 6);
    const spread = Math.abs(tx - sx) < 12 ? (tx >= sx ? -16 : 16) : 0;
    shaft.bezierCurveTo(sx + spread, top, tx, top, tx, neck);
  } else if (Math.abs(tx - sx) > 8) {
    const radius = Math.min(3, Math.abs(base - sy) / 4);
    shaft.arcTo(sx, mid, tx, mid, radius);
    shaft.arcTo(tx, mid, tx, base, radius);
  } else {
    shaft.bezierCurveTo(sx, mid, tx, mid, tx, neck);
  }
  shaft.lineTo(tx, base);
  ends.arc(sx, sy, arrow.adjusted || arrow.flow?.adjusted ? 3.3 : 2.2, 0, Math.PI * 2);
  ends.moveTo(tx, ty);
  ends.lineTo(tx - 3.5, base);
  ends.lineTo(tx + 3.5, base);
  ends.closePath();
  return arrow.paths = {shaft, ends};
}

function drawPipelineArrow(ctx, arrow, color, backdrop, focus = false) {
  const {shaft, ends} = pipelineArrowPaths(arrow);
  ctx.lineJoin = 'round';
  if (arrow.candidate) ctx.setLineDash([6, 5]);
  ctx.lineWidth = focus ? 4.5 : 3.5;
  ctx.strokeStyle = backdrop;
  ctx.stroke(shaft);
  ctx.lineWidth = focus ? 2.5 : 1.5;
  ctx.strokeStyle = color;
  ctx.stroke(shaft);
  if (arrow.candidate) ctx.setLineDash([]);
  ctx.lineWidth = 2;
  ctx.strokeStyle = backdrop;
  ctx.stroke(ends);
  ctx.fillStyle = color;
  ctx.fill(ends);
  if (arrow.adjusted || arrow.flow?.adjusted) {
    ctx.fillStyle = backdrop;
    ctx.beginPath();
    ctx.arc(arrow.sx, arrow.sy, 1.8, 0, Math.PI * 2);
    ctx.fill();
  }
}

// Reuse the painted paths in CSS coordinates, independent of canvas DPR.
function hitPipelineArrow(ctx, arrows, x, y) {
  ctx.save();
  ctx.resetTransform();
  ctx.lineCap = 'round';
  let hit = null;
  for (let i = arrows.length - 1; i >= 0; i--) {
    const a = arrows[i];
    const {shaft, ends} = pipelineArrowPaths(a);
    ctx.lineWidth = 4;
    if (ctx.isPointInPath(ends, x, y) || ctx.isPointInStroke(ends, x, y)) {
      hit = a;
      break;
    }
    ctx.lineWidth = 9;
    if (!hit && ctx.isPointInStroke(shaft, x, y)) hit = a;
  }
  ctx.restore();
  return hit;
}

if (typeof module !== 'undefined') {
  module.exports = buildFlowNeighborhood;
  module.exports.buildSliceNeighborhood = buildSliceNeighborhood;
  module.exports.projectPipelineFlows = projectPipelineFlows;
  module.exports.flowStartBins = flowStartBins;
  module.exports.pipelineArrowPaths = pipelineArrowPaths;
}
