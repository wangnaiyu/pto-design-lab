// The canvas keeps exact time coordinates even when a deep zoom exceeds the
// browser's maximum scrollable width or the Profiler slider's 1600% range.
function createTimelineViewport({labelWidth, read, change, guide, clearHover, clearSelection}) {
  const byId = id => document.getElementById(id);
  const slider = byId('zoomSlider');
  const detailSlider = byId('detailZoomSlider');
  const ruler = byId('globalRulerScale');
  const brush = byId('globalRulerBrush');
  const clamp = (x, min, max) => Math.max(min, Math.min(max, x));
  const plotWidth = stage => Math.max(1, stage.clientWidth - labelWidth - 12);
  const views = new Map();
  let tickKey = '';
  let scrub = null;

  const minSpan = duration => Math.min(0.001, duration);
  function move(mode, start, span, scroll = read(mode).scroll) {
    const duration = read(mode).duration;
    span = clamp(span, minSpan(duration), duration);
    // Inverse zoom factors can leave a sub-pixel remainder at full extent.
    if (duration - span <= 4 * Number.EPSILON * duration) span = duration;
    start = clamp(start, 0, duration - span);
    clearHover();
    change(mode, start, start + span, scroll);
  }

  function setPercent(pct) {
    const {start, end, duration} = read('master');
    const span = duration / (clamp(Math.round(pct / 5) * 5, 100, 1600) / 100);
    move('master', (start + end - span) / 2, span);
  }
  slider.oninput = () => setPercent(Number(slider.value));
  byId('zoomIn').onclick = () => setPercent(Number(slider.value) + 50);
  byId('zoomOut').onclick = () => {
    const {start, end, duration} = read('master');
    setPercent(duration * 100 / (end - start) - 50);
  };
  ruler.ondblclick = () => setPercent(100);

  // Instructions can be thousands of times shorter than the recording.
  // Logarithmic steps keep the thumb useful after drilling into a single task.
  function zoomDetail(scale) {
    const {start, end, duration} = read('detail');
    const span = clamp((end - start) / scale, minSpan(duration), duration);
    move('detail', (start + end - span) / 2, span);
  }
  byId('detailZoomIn').onclick = () => zoomDetail(1.5);
  byId('detailZoomOut').onclick = () => zoomDetail(1 / 1.5);
  detailSlider.oninput = () => {
    const {start, end, duration} = read('detail');
    const span = duration * (minSpan(duration) / duration) ** (detailSlider.value / detailSlider.max);
    move('detail', (start + end - span) / 2, span);
  };

  function updateDetailZoom({start, end, duration}) {
    const span = end - start, min = minSpan(duration);
    const fraction = min < duration ? Math.log(duration / span) / Math.log(duration / min) : 0;
    const value = String(Math.round(fraction * detailSlider.max));
    if (detailSlider.value !== value) detailSlider.value = value;
    detailSlider.setAttribute('aria-valuetext', '可见时长 ' + Number(span.toPrecision(6)) + ' μs');
    byId('detailZoomOut').disabled = span >= duration - 1e-9;
    byId('detailZoomIn').disabled = span <= min + 1e-9;
  }

  function updateRuler({start, end, duration}) {
    const pct = 100 * duration / (end - start);
    const label = Math.round(pct) + '%';
    slider.setAttribute('aria-valuetext', label);
    const value = String(clamp(Math.round(pct / 5) * 5, 100, 1600));
    if (slider.value !== value) slider.value = value;
    byId('zoomOut').disabled = pct <= 100;
    byId('zoomIn').disabled = pct >= 1600 - 1e-8;
    const width = ruler.clientWidth;
    const key = width + '/' + duration;
    if (key !== tickKey) {
      tickKey = key;
      const raw = duration / clamp(Math.floor(width / 60), 1, 64);
      const magnitude = 10 ** Math.floor(Math.log10(raw));
      const nice = [1, 2, 2.5, 5, 10].find(n => n * magnitude >= raw) || 10;
      const divisions = nice === 2.5 ? 5 : 2;
      const step = nice * magnitude / divisions;
      const ticks = document.createDocumentFragment();
      for (let i = 0; i * step < duration; i++) {
        const x = width * i * step / duration;
        const tick = document.createElement('span');
        tick.className = 'sl-global-ruler__tick';
        tick.style.left = x + 'px';
        if (i % divisions === 0 && x + 45 < width) {
          tick.classList.add('is-major');
          tick.textContent = Number((i * step).toPrecision(6)) + ' μs';
        }
        ticks.appendChild(tick);
      }
      byId('globalRulerTicks').replaceChildren(ticks);
    }
    // This band always represents the master viewport, including at full extent.
    const zoomed = end - start < duration;
    ruler.dataset.draggable = String(zoomed);
    if (!zoomed) {
      brush.style.width = brush.style.left = '';
      if (scrub && ruler.hasPointerCapture(scrub.pointerId)) ruler.releasePointerCapture(scrub.pointerId);
      scrub = null;
      return;
    }
    const size = Math.max(3, width * (end - start) / duration);
    brush.style.width = size + 'px';
    brush.style.left = Math.min(width - size, width * start / duration) + 'px';
  }

  // A click centers the viewport as in Swimlane Profiler. Dragging inside
  // the brush preserves its grab point instead of jumping on pointer down.
  function rulerTime(e) {
    const rect = ruler.getBoundingClientRect();
    return clamp((e.clientX - rect.left) / rect.width, 0, 1) * read('master').duration;
  }
  function scrubAt(e, center) {
    const {start, end} = read('master');
    move('master', rulerTime(e) - (center ? (end - start) / 2 : scrub.offset), end - start);
  }
  ruler.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0 || ruler.dataset.draggable !== 'true') return;
    if (e.target !== brush) scrubAt(e, true);
    scrub = {pointerId: e.pointerId, offset: rulerTime(e) - read('master').start, x: e.clientX, moved: false};
    ruler.setPointerCapture(e.pointerId);
  };
  ruler.onpointermove = e => {
    if (!scrub) return guide(rulerTime(e));
    if (!ruler.hasPointerCapture(e.pointerId)) return;
    if (Math.abs(e.clientX - scrub.x) > 2) scrub.moved = true;
    if (scrub.moved) scrubAt(e, false);
  };
  ruler.onpointerup = e => {
    if (scrub && !scrub.moved) scrubAt(e, true);
    scrub = null;
  };
  ruler.onpointerleave = () => guide(null);
  ruler.onlostpointercapture = () => { scrub = null; };

  function bind(mode, rowHeight, clickable) {
    const stage = byId(mode + '-stage');
    const bar = document.createElement('div');
    bar.className = 'timeline-scroll';
    bar.hidden = true;
    bar.style.left = labelWidth + 'px';
    bar.setAttribute('aria-label', mode === 'master' ? '流水图横向滚动' : '指令图横向滚动');
    bar.appendChild(document.createElement('div'));
    stage.appendChild(bar);
    const view = {stage, bar, rowHeight, clickable, pointer: null, drag: null, moved: false, scrollLeft: 0};
    views.set(mode, view);
    const track = e => { view.pointer = {x: e.clientX, y: e.clientY}; };
    stage.addEventListener('pointerenter', e => { track(e); updateCursor(mode); });
    stage.addEventListener('pointerleave', () => {
      view.pointer = null;
      stage.style.cursor = 'default';
    });
    bar.onscroll = () => {
      if (bar.hidden || !bar.clientWidth || view.scrollLeft === bar.scrollLeft) return;
      const {start, end, duration} = read(mode);
      const extent = bar.scrollWidth - bar.clientWidth;
      if (extent > 0) move(mode, bar.scrollLeft / extent * (duration - (end - start)), end - start);
    };

    const wheel = e => {
      if (e.target.closest('.bubble-popover, .timeline-scroll')) return;
      const {start, end, duration, scroll} = read(mode);
      const span = end - start;
      const unit = e.deltaMode === 1 ? rowHeight : e.deltaMode === 2 ? stage.clientHeight : 1;
      if ((e.ctrlKey || e.metaKey) && e.deltaY) {
        e.preventDefault();
        const x = e.clientX - stage.getBoundingClientRect().left - labelWidth;
        const fraction = clamp(x / plotWidth(stage), 0, 1);
        const next = clamp(span * (e.deltaY > 0 ? 1.18 : 0.84), minSpan(duration), duration);
        move(mode, start + fraction * (span - next), next);
        return;
      }
      const dx = (e.deltaX + (e.shiftKey ? e.deltaY : 0)) * unit;
      const dy = (e.shiftKey ? 0 : e.deltaY) * unit;
      move(mode, start + dx * span / plotWidth(stage), span, scroll + dy);
      const next = read(mode);
      if (Math.abs(next.start - start) > 1e-9 || next.scroll !== scroll) e.preventDefault();
    };
    stage.addEventListener('wheel', wheel, {passive: false});
    stage.addEventListener('pointerdown', e => {
      if (!e.isPrimary || e.button !== 0 || e.target.closest('button, .bubble-popover, .timeline-scroll')) return;
      view.drag = {...read(mode), x: e.clientX, y: e.clientY};
      view.moved = false;
      stage.setPointerCapture(e.pointerId);
    });
    stage.addEventListener('pointermove', e => {
      track(e);
      const d = view.drag;
      if (!d || !stage.hasPointerCapture(e.pointerId)) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (!view.moved && Math.hypot(dx, dy) < 3) return;
      view.moved = true;
      const span = d.end - d.start;
      move(mode, d.start - dx * span / plotWidth(stage), span, d.scroll - dy);
    });
    stage.addEventListener('lostpointercapture', () => {
      view.drag = null;
      updateCursor(mode);
    });
    stage.addEventListener('keydown', e => {
      if (e.target !== stage) return;
      const {start, end, scroll} = read(mode);
      const span = end - start;
      if (e.key === 'Escape') clearSelection();
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') move(mode, start + (e.key === 'ArrowLeft' ? -0.1 : 0.1) * span, span);
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') move(mode, start, span, scroll + (e.key === 'ArrowUp' ? -1 : 1) * rowHeight);
      else return;
      e.preventDefault();
    });
  }

  // A scroll or opening the second chart can move a different item under a
  // stationary mouse. Resolve the cursor against the freshly painted rows.
  function updateCursor(mode) {
    const {stage, pointer, drag, moved, clickable} = views.get(mode);
    if (!pointer) return;
    const rect = stage.getBoundingClientRect();
    const x = pointer.x - rect.left, y = pointer.y - rect.top;
    const active = !(drag && moved) && x >= 0 && x < rect.width && y >= 0 && y < rect.height;
    stage.style.cursor = active && clickable(x, y, rect.width) ? 'pointer' : 'default';
  }

  // Reveal once, after both panels and their scrollbars have taken their
  // final sizes. Subsequent manual scrolling must remain independent.
  function layoutRows(mode, count, axisHeight, reveal = -1, layout = null) {
    const {stage, bar, rowHeight} = views.get(mode);
    const height = Math.max(0, stage.clientHeight - axisHeight - bar.offsetHeight);
    const maxScroll = Math.max(0, (layout?.height ?? count * rowHeight) - height);
    let {scroll} = read(mode);
    const top = layout?.y ?? reveal * rowHeight;
    if (reveal >= 0 && (top < scroll || top + rowHeight > scroll + height)) {
      scroll = top - Math.max(0, (height - rowHeight) / 2);
    }
    scroll = clamp(scroll, 0, maxScroll);
    stage.dataset.scrollY = scroll;
    return {scroll, maxScroll};
  }

  function update(mode) {
    const view = views.get(mode);
    const {stage, bar} = view;
    const bounds = read(mode);
    const {start, end, duration} = bounds;
    // Hover and vertical scrolling repaint the canvas without moving time.
    const key = [start, end, duration, stage.clientWidth].join('/');
    if (view.key === key && (bar.hidden || bar.scrollLeft === view.scrollLeft)) return;
    view.key = key;
    stage.dataset.start = start;
    stage.dataset.end = end;
    if (mode === 'master') updateRuler(bounds);
    else updateDetailZoom(bounds);
    const span = end - start;
    bar.hidden = span >= duration;
    if (bar.hidden) return;
    const width = Math.min(2000000, Math.ceil(plotWidth(stage) * duration / span)) + 'px';
    if (bar.firstChild.style.width !== width) bar.firstChild.style.width = width;
    const left = (bar.scrollWidth - bar.clientWidth) * start / (duration - span);
    if (Math.abs(bar.scrollLeft - left) >= 0.5) bar.scrollLeft = left;
    view.scrollLeft = bar.scrollLeft;
  }

  return {bind, update, layoutRows, updateCursor,
    dragging: mode => !!views.get(mode).drag, moved: mode => views.get(mode).moved};
}
