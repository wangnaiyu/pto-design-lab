// Partition one time-sorted hardware pipe. Keep source objects intact so
// selection, source references and hit testing all use the same instructions.
const InstructionLayout = (() => {
  function partition(row) {
    if (!row?.items.length) return [];
    const bars = [], markers = [];
    // Each leaf remembers a layer's end. Subtree minima let us pick the
    // lowest available layer even for imports with many concurrent slices.
    const first = 2 ** Math.ceil(Math.log2(row.items.length));
    const ends = new Float64Array(first * 2).fill(-Infinity);
    let markerTime, markerLayer;
    for (const item of row.items) {
      const {start, dur} = item;
      if (dur === 0) {
        // Diamonds have a pixel footprint even without duration. Keep them
        // off the bars and give coincident markers distinct hit targets.
        if (start !== markerTime) { markerTime = start; markerLayer = 0; }
        (markers[markerLayer++] ??= []).push(item);
        continue;
      }
      let node = 1;
      while (node < first) {
        node *= 2;
        if (ends[node] > start) node++;
      }
      (bars[node - first] ??= []).push(item);
      ends[node] = start + dur;
      while (node > 1) {
        node = Math.floor(node / 2);
        ends[node] = Math.min(ends[node * 2], ends[node * 2 + 1]);
      }
    }
    // Non-overlapping intervals already have nondecreasing end times.
    return bars.concat(markers).map(items => ({
      items, ends: Float64Array.from(items, item => item.start + item.dur),
    }));
  }

  return {partition};
})();
if (typeof module !== 'undefined') module.exports = InstructionLayout;
