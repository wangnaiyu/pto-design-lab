// Resolve one recorded invocation at a time. Its instructions can finish
// outside the call interval, and two invocations can share a busy slice.
'use strict';
const FunctionCalls = (() => {
  const valid = id => Number.isSafeInteger(id) && id >= 0;
  function add(map, id, ins) {
    if (valid(id)) map.set(id, map.has(id) ? null : ins);
  }

  function index(dataset) {
    const pending = new Map(), forward = new WeakMap(), reverse = new WeakMap(), missing = new WeakMap();
    const names = new Map((dataset.functionLanes || []).map(l => [l.id, l.pipeName]));
    for (const call of dataset.functionTasks || []) {
      if (call.coreGroup == null) continue;
      if (!pending.has(call.coreGroup)) pending.set(call.coreGroup, []);
      pending.get(call.coreGroup).push(call);
    }

    // Build only touched cores, then release both temporary ID maps.
    function prepare(core) {
      const calls = pending.get(core);
      if (!calls) return;
      const fragments = new Map(), instructions = new Map();
      const fallback = calls.some(({rawArgs:a}) => a.fragment_ids == null && a.instruction_ids?.length);
      for (const ins of dataset.instructionData[core] || []) {
        if (ins.coreGroup !== core || ins.cat !== 'pypto.instruction') continue;
        add(fragments, ins.rawArgs.fragment_id, ins);
        if (fallback) add(instructions, ins.rawArgs.instruction_id, ins);
      }
      for (const call of calls) {
        const a = call.rawArgs, name = a.dsl_function || names.get(call.lane);
        const byFragment = a.fragment_ids != null;
        const ids = byFragment ? a.fragment_ids : a.instruction_ids;
        if (!Array.isArray(ids) || !ids.length) continue;
        const allowed = byFragment && Array.isArray(a.instruction_ids) ? new Set(a.instruction_ids) : null;
        const members = [];
        let lost = 0;
        for (const id of new Set(ids)) {
          const ins = (byFragment ? fragments : instructions).get(id);
          const args = ins?.rawArgs;
          if (!ins || (name && args.dsl_function && name !== args.dsl_function) ||
              (allowed && (!valid(args.instruction_id) || !allowed.has(args.instruction_id)))) {
            lost++;
            continue;
          }
          members.push(ins);
          // Most fragments have only one owner. Avoid an array per fragment.
          const prev = reverse.get(ins);
          if (Array.isArray(prev)) prev.push(call);
          else reverse.set(ins, prev ? [prev, call] : call);
        }
        forward.set(call, members);
        if (lost) missing.set(call, lost);
      }
      pending.delete(core);
    }
    function members(call) {
      prepare(call.coreGroup);
      return forward.get(call) || [];
    }
    function slices(call) {
      const result = new Set();
      for (const ins of members(call)) {
        const lane = dataset.master.slices.get(ins.peerLane);
        for (const id of ins.rawArgs.slice_ids || []) {
          const task = lane?.get(id);
          if (task?.coreGroup === call.coreGroup) result.add(task);
        }
      }
      return [...result];
    }
    function owners(ins) {
      prepare(ins.coreGroup);
      const owner = reverse.get(ins);
      return Array.isArray(owner) ? owner : owner ? [owner] : [];
    }
    return {members, slices, owners, missing(call) {
      prepare(call.coreGroup);
      return missing.get(call) || 0;
    }};
  }
  return {index};
})();
if (typeof module !== 'undefined') module.exports = FunctionCalls;
