// All coordinates are CSS pixels. The host has already applied the device scale.
function drawAdaptiveTimeAxis(ctx, {
  width, height, left, right, axisHeight, start, end, relative, origin = start,
  unit, mono, text, border, grid, background,
}) {
  const plot = width - left - right;
  const span = end - start;
  const first = start - (relative ? origin : 0);
  if (!(plot > 0 && span > 0 && height >= axisHeight) ||
      !Number.isFinite(plot + span) || !Number.isFinite(first)) return;

  ctx.save();
  ctx.font = '500 11px ' + mono;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, axisHeight);
  ctx.fillStyle = border;
  ctx.fillRect(0, axisHeight - 1, width, 1);
  ctx.fillRect(left, 0, 1, height);

  // Estimate label width at the current precision, then round the spacing up
  // to 1, 2 or 5 times a power of ten. Only the display origin changes in
  // relative mode. In absolute mode ticks stay fixed to time while panning.
  const precision = value => Math.max(0, -Math.floor(Math.log10(value)));
  const extent = Math.max(Math.abs(first), Math.abs(first + span));
  const estimate = extent.toFixed(Math.min(15, precision(span * 56 / plot)));
  const sign = relative || first < 0 ? '+' : '';
  const spacing = Math.max(56, ctx.measureText(sign + estimate + ' ' + unit).width + 16);
  const raw = Math.max(Math.min(spacing / plot, 0.4) * span, 2 * Number.EPSILON * extent, Number.MIN_VALUE);
  const scale = 10 ** Math.floor(Math.log10(raw)) || Number.MIN_VALUE;
  const factor = [1, 2, 5, 10].find(n => n * scale >= raw * (1 - 1e-12));
  const step = factor * scale;
  const digits = precision(step);
  const interval = plot * (step / span);
  const divisions = interval < 24 ? 1 : factor === 2 ? 4 : 5;
  const base = Math.floor(first / step);
  const limit = Math.ceil(span / step) + 1;
  let nextLabel = left;

  for (let i = 0; i <= limit; i++) {
    // Generate each major tick from its index, never by repeated addition.
    const rawTime = (base + i) * step;
    const time = Number(digits > 100 ? rawTime.toPrecision(15) : rawTime.toFixed(digits));
    const position = left + (time - first) / span * plot;
    for (let j = 0; j < divisions; j++) {
      const x = Math.round(position + interval * j / divisions);
      if (x < left || x > width - right) continue;
      if (j) {
        ctx.fillStyle = border;
        ctx.fillRect(x, axisHeight - 5, 1, 4);
        continue;
      }
      ctx.fillStyle = grid;
      if (x > left) ctx.fillRect(x, axisHeight, 1, height - axisHeight);
      ctx.fillStyle = border;
      ctx.fillRect(x, axisHeight - 9, 1, 8);
      const value = time && Math.abs(time) < 1e-6 && digits <= 9 ? time.toFixed(digits) : time;
      const label = (relative && time > 0 ? '+' : '') + value + ' ' + unit;
      const length = ctx.measureText(label).width;
      // A narrow window can have just one usable tick, near the right edge.
      const at = Math.min(x + 4, width - right - length);
      if (at < nextLabel) continue;
      ctx.fillStyle = text;
      ctx.fillText(label, at, (axisHeight - 4) / 2);
      nextLabel = at + length + 10;
    }
  }
  ctx.restore();
}

// Use the same record time on both axes, even when the lower labels are
// relative. A selection's boundaries never come from the other viewport.
function mapTimelineRanges({masterStart, masterEnd, detailStart, detailEnd}, item, left, right) {
  const start = Math.max(masterStart, detailStart);
  const end = Math.min(masterEnd, detailEnd);
  const overlap = start < end;
  function project(lo, hi) {
    const x = t => left + (t - lo) / (hi - lo) * (right - left);
    const result = {common: overlap ? [x(start), x(end)] : null};
    if (!item || !(item.dur > 0)) return result;
    const from = item.start, to = from + item.dur;
    if (to <= lo || from >= hi) {
      result.outside = to <= lo ? 'left' : 'right';
    } else {
      result.box = [x(Math.max(lo, from)), x(Math.min(hi, to))];
      result.clipLeft = from < lo;
      result.clipRight = to > hi;
    }
    return result;
  }
  const master = project(masterStart, masterEnd);
  const detail = project(detailStart, detailEnd);
  return {master, detail, overlap, connect: overlap && !!master.box && !!detail.box};
}

// Recenter only on request. Preserve magnification unless it would crop the
// selected event, and keep both ends inside the recording at the boundaries.
function windowForSelection({start, dur}, span, duration) {
  const width = Math.min(duration, span >= dur ? span : dur * 1.3);
  const lo = Math.max(0, Math.min(duration - width, start + (dur - width) / 2));
  return [lo, lo + width];
}

if (typeof module !== 'undefined') {
  module.exports = Object.assign(drawAdaptiveTimeAxis, {mapTimelineRanges, windowForSelection});
}
