// Resolve against the complete instruction trace before any lane is hidden.
// A projection through two pipeline completion markers is always a candidate.
'use strict';
const InstructionDependencies = (() => {
  // For any prefix sorted by start, only the two latest end times matter:
  // if both reach the query there is no unique owner. This also handles long
  // overlapping instructions without scanning back through the entire lane.
  function prepare(row) {
    const {items} = row;
    items.sort((a, b) => a.start - b.start);
    row.owner = new Uint32Array(items.length);
    row.second = new Float64Array(items.length);
    let iMax = 0, max = -Infinity, second = -Infinity;
    for (let i = 0; i < items.length; i++) {
      const end = items[i].start + items[i].dur;
      if (end > max) {
        second = max;
        max = end;
        iMax = i;
      } else if (end > second) second = end;
      row.owner[i] = iMax;
      row.second[i] = second;
    }
  }

  // Trace flow points include both endpoints. Candidate intervals must share
  // positive time. Two adjacent owners at the same flow point are ambiguous.
  function unique(row, start, end = start) {
    if (!row?.items.length) return null;
    if (!row.owner) prepare(row);
    const point = start === end;
    let lo = 0, hi = row.items.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1, at = row.items[mid].start;
      if (at < end || (point && at === end)) lo = mid + 1;
      else hi = mid;
    }
    if (!lo) return null;
    const item = row.items[row.owner[lo - 1]];
    const last = item.start + item.dur, second = row.second[lo - 1];
    return (point ? second < start && start <= last : second <= start && start < last) ? item : null;
  }

  function recorded(items, flows, add) {
    const lanes = new Map();
    for (const item of items) {
      if (!(item.dur > 0)) continue;
      if (!lanes.has(item.lane)) lanes.set(item.lane, {items: []});
      lanes.get(item.lane).items.push(item);
    }
    for (const flow of flows) {
      // pypto.overlap connects busy slices with fragments, not instructions.
      // Preserve other categories verbatim so unknowns can be labeled as flows.
      if ([flow.cat, flow.name, flow.args?.kind].some(v =>
        typeof v === 'string' && /^(?:pypto\.)?(?:overlap|attribution|mapping)$/i.test(v))) continue;
      if (!(flow.fromStart <= flow.toStart)) continue;
      const from = unique(lanes.get(flow.fromLane), flow.fromStart);
      const to = unique(lanes.get(flow.toLane), flow.toStart);
      if (from && to && from !== to) add({from, to, flow, candidate: false});
    }
  }

  // A v9 flow names its endpoints. Its displayed timestamp can be clamped
  // outside the destination fragment, and a short fragment can round to 0 μs.
  // Never fall back to interval ownership when a named endpoint is missing.
  function fragmentEdges(items, flows) {
    const lanes = new Map();
    const valid = id => Number.isSafeInteger(id) && id >= 0;
    for (const item of items) {
      if (item.cat !== 'pypto.instruction' || !item.lane) continue;
      const id = item.rawArgs?.fragment_id;
      if (!valid(id)) continue;
      if (!lanes.has(item.lane)) lanes.set(item.lane, new Map());
      const row = lanes.get(item.lane);
      row.set(id, row.has(id) ? null : item);
    }
    function endpoint(lane, fragment, instruction) {
      const item = lanes.get(lane)?.get(fragment);
      return item && valid(instruction) && item.rawArgs.instruction_id === instruction ? item : null;
    }
    const edges = [];
    for (const flow of flows) {
      const a = flow.args;
      if (flow.cat !== 'pypto.dependency' || !a) continue;
      const from = endpoint(flow.fromLane, a.source_fragment_id, a.source_instruction_id);
      const to = endpoint(flow.toLane, a.destination_fragment_id, a.destination_instruction_id);
      if (from && to && from !== to) edges.push({from, to, flow, candidate:false});
    }
    return edges;
  }

  // For large combined traces keep two links per edge, not an expandable
  // JS array per instruction. Only materialize the selected item's list.
  function adjacency(edges) {
    const heads = new Map(), next = new Uint32Array(2 * edges.length);
    for (let i = edges.length - 1; i >= 0; --i) {
      const {from, to} = edges[i];
      next[2*i] = heads.get(from) || 0;
      next[2*i+1] = heads.get(to) || 0;
      heads.set(from, i + 1);
      heads.set(to, i + 1);
    }
    return {
      size:heads.size,
      has:item => heads.has(item),
      get(item) {
        let head = heads.get(item);
        if (!head) return undefined;
        const list = [];
        while (head) {
          const i = head - 1, edge = edges[i];
          list.push(edge);
          head = next[2*i + Number(edge.to === item)];
        }
        return list;
      },
    };
  }

  // code_index counts source snippets. A single Python statement can span
  // several lines in the flattened stack, so use its first line as the key.
  function siteKey(task, site, checksums, limits) {
    if (!Number.isInteger(site?.code_index) || !Number.isInteger(site.line) || site.line <= 0) return null;
    const code = task.rawArgs.code[site.code_index];
    if (typeof code !== 'string') return null;
    const header = code.split('\n', 1)[0].trim();
    const frame = task.callstack.find(f => f.isPython && f.raw === header);
    if (!frame || site.line !== frame.line || !Object.hasOwn(checksums, frame.fullPath)) return null;
    if (site.line > (limits.get(frame.shortFile) ?? Infinity)) return null;
    return frame.sourceKey;
  }

  function pipelineMarkers(data, items) {
    const lanes = new Map(), limits = new Map();
    for (const [name, file] of data.sourceFiles || []) {
      if (file.verified === false) limits.set(name, 0);
      else if (typeof file.text === 'string') limits.set(name, file.text ? file.text.replace(/\r?\n$/, '').split('\n').length : 0);
    }
    for (const task of data.masterTasks) {
      const args = task.rawArgs;
      if (!Array.isArray(args?.operations)) continue;
      if (!lanes.has(task.lane)) lanes.set(task.lane, {markers: new Map(), lines: new Map()});
      const {markers, lines} = lanes.get(task.lane);
      for (const op of args.operations) {
        const at = op?.completed_at_us;
        if (!Number.isFinite(at)) continue;
        // A shared timestamp stays ambiguous even if only one site has code.
        if (markers.has(at)) {
          markers.set(at, null);
          continue;
        }
        const key = Array.isArray(args.code) && op.site_id != null &&
          siteKey(task, args.source_locations?.[op.site_id], data.master.checksums, limits);
        if (!key || !(task.dur > 0 && task.rawTs <= at && at <= task.rawTs + task.dur)) {
          markers.set(at, null);
          continue;
        }
        if (!lines.has(key)) lines.set(key, {items: []});
        markers.set(at, {task, op, key, row: lines.get(key)});
      }
    }
    for (const item of items) {
      const lines = lanes.get(item.lane)?.lines;
      if (!lines || !(item.dur > 0)) continue;
      for (const frame of item.callstack) {
        const row = lines.get(frame.sourceKey);
        if (row && row.items.at(-1) !== item) row.items.push(item);
      }
    }
    return lanes;
  }

  function project(data, items, add) {
    const lanes = pipelineMarkers(data, items);
    function resolve(marker) {
      const {task, row} = marker;
      if (marker.item === undefined) marker.item = unique(row, task.start, task.start + task.dur);
      return marker.item;
    }
    for (const flow of data.flows) {
      if (!(flow.fromTs <= flow.toTs) || (flow.cat && flow.cat !== 'pypto.dependency')) continue;
      const a = lanes.get(flow.fromLane)?.markers.get(flow.fromTs);
      const b = lanes.get(flow.toLane)?.markers.get(flow.toTs);
      if (!a || !b) continue;
      const args = flow.args;
      if (args?.resource_id == null || args.resource_id === 'none') continue;
      if (args.kind === 'buffer_order') {
        if (args.certainty !== 'observed order' ||
            a.op.mutex_id !== args.resource_id || b.op.mutex_id !== args.resource_id) continue;
      } else if (args.kind === 'intra_block') {
        if (args.certainty !== 'matched generation' || args.generation == null ||
            a.op.site_id !== args.source_site || b.op.site_id !== args.destination_site) continue;
      } else continue;
      const from = resolve(a);
      if (!from) continue;
      const to = resolve(b);
      if (!to || from === to || from.start + from.dur > to.start) continue;
      add({from, to, flow, candidate: true, fromTask: a.task, toTask: b.task,
        fromKey:a.key, toKey:b.key, fromLine:a.task.rawArgs.source_locations[a.op.site_id].line,
        toLine:b.task.rawArgs.source_locations[b.op.site_id].line});
    }
  }

  function build(data) {
    const items = data.instructionData.__ALL__ || [];
    const flows = data.instructionFlows || [];
    if (data.combined) {
      const edges = flows.length ? fragmentEdges(items, flows) : [];
      return {edges, byItem:adjacency(edges), rejected:flows.length - edges.length};
    }
    const edges = [], byItem = new Map();
    function add(edge) {
      edges.push(edge);
      for (const item of [edge.from, edge.to]) {
        if (!byItem.has(item)) byItem.set(item, []);
        byItem.get(item).push(edge);
      }
    }
    if (flows.length) recorded(items, flows, add);
    // Only the legacy Case 1 demonstration opts into inferred pairs.
    // A pipeline flow alone does not establish an instruction dependency.
    else if (data.preset === 'case1' && data.separateTraces && !data.unaligned && data.flows.length) {
      project(data, items, add);
    }
    return {edges, byItem, rejected: flows.length ? flows.length - edges.length : 0};
  }

  return {build};
})();
if (typeof module !== 'undefined') module.exports = InstructionDependencies;
