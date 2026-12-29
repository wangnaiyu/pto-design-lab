// Subcore names are display aliases only. Hardware ids and timing stay intact.
function subcoreName(id) {
  const match = /^core(\d+)\.(cubecore|veccore(\d+))$/i.exec(id);
  return match ? {physical:'core' + match[1], unit:match[3] == null ? 'AIC' : 'AIV' + match[3]} :
    {physical:String(id), unit:''};
}

// The same physical core boundaries apply to both views, including filtered subsets.
function subcoreGap(previous, current) {
  if (previous == null) return 0;
  return subcoreName(previous).physical === subcoreName(current).physical ? 2 : 4;
}

function laneDisclosure(text, action) {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = 'btn btn-ghost btn-sm lane-disclosure';
  node.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>';
  const name = document.createElement('span');
  name.textContent = text;
  node.append(name);
  node.onclick = action;
  return node;
}

function subcoreDisclosure(id, action) {
  const {physical, unit} = subcoreName(id);
  const button = laneDisclosure(physical, action);
  if (unit) {
    const tag = document.createElement('span');
    tag.className = 'subcore-unit';
    tag.textContent = unit;
    button.append(tag);
  }
  return button;
}

function createCoreView({state, rowHeight, axis, labelWidth, visit, selectGroup, redraw, filter}) {
  const byId = id => document.getElementById(id);
  const buttons = byId('master-lane-controls');
  const toggle = byId('toggle-cores');
  const missingMapping = '暂无映射到此子核的函数';
  let cores = [], lanes = [], model;
  let rows = [], height = 0, revision = 0;
  const bandHeight = 18, step = bandHeight + 2;
  const laneRows = new Map();
  const expanded = new Map();
  let fullLanes;
  const legend = createFunctionLegend(selectGroup);

  // Combine abutting intervals only within one function. Preserve every gap
  // and keep simultaneous functions at fixed vertical offsets in a subcore.
  function makeBands(activity, groups, id) {
    const bands = [];
    for (const group of groups) {
      const items = [];
      activity.items.forEach((t, i) => {
        if (!t.groups.includes(group)) return;
        const last = items.at(-1);
        if (last?.end === t.start) {
          last.end = activity.ends[i];
          last.dur = last.end - last.start;
        } else items.push({start:t.start, end:activity.ends[i], dur:t.dur});
      });
      if (items.length) {
        const starts = group.tasks.filter(t => t.coreGroup === id && t.dur > 0).map(t => t.start);
        bands.push({group, items, ends:Float64Array.from(items, t => t.end), starts});
      }
    }
    return bands;
  }

  function compose() {
    rows = [];
    height = 0;
    revision++;
    laneRows.clear();
    let previous;
    for (const core of cores) {
      height += subcoreGap(previous?.id, core.id);
      previous = core;
      core.top = height;
      core.bandTop = model.tracks ? rowHeight : 4;
      core.height = Math.max(34, core.bandTop + 4 + core.bands.length * step);
      rows.push(core);
      height += core.height;
      core.button.setAttribute('aria-expanded', String(core.open));
      core.button.title = core.id + ' · 全程映射 ' + core.bands.length + ' 个函数 · ' + (core.open ? '收起' : '展开') + ' ' + core.lanes.length + ' 条流水通道';
      if (core.open) for (const lane of core.lanes) {
        const entry = {top:height, height:rowHeight, lane, core};
        laneRows.set(lane.id, entry);
        rows.push(entry);
        height += rowHeight;
      }
    }
    const allOpen = cores.length > 0 && cores.every(g => g.open);
    toggle.textContent = allOpen ? '全部收起' : '全部展开';
    toggle.setAttribute('aria-expanded', String(allOpen));
    toggle.setAttribute('aria-label', toggle.textContent + '流水图子核');
    toggle.title = toggle.textContent + ' · 已展开 ' + cores.filter(g => g.open).length + ' / ' + cores.length + ' 个子核';
  }

  toggle.onclick = () => {
    const open = !cores.every(g => g.open);
    const top = cores.filter(g => g.top <= state.masterScrollY).at(-1);
    for (const core of cores) core.open = open;
    compose();
    state.masterScrollY = top?.top || 0;
    redraw();
  };

  function mount(dataset, functions, expandScope = false) {
    const anchor = fullLanes === dataset.master.lanes && lanes.length && rowAt(axis);
    if (fullLanes === dataset.master.lanes) {
      for (const core of cores) expanded.set(core.id, core.open);
    } else expanded.clear();
    fullLanes = dataset.master.lanes;
    lanes = dataset.masterLanes;
    model = functions;
    // Subcores and channels come from the trace, even when no source bands are available.
    toggle.hidden = buttons.hidden = !lanes.length;
    legend.mount(functions, dataset.master.isPipeline && lanes.length > 0);
    buttons.replaceChildren();
    buttons.style.inset = axis + 'px auto 0 0';
    buttons.style.width = labelWidth + 'px';
    const activity = functions.tracks || CoreActivity.build(dataset, functions);
    cores = [...activity].map(([id, data]) => {
      const {physical, unit} = subcoreName(id);
      const core = {id, physical, unit, open: expandScope || (expanded.get(id) ?? false),
        lanes:lanes.filter(l => l.coreGroup === id),
        bands:functions.tracks ? data : makeBands(data, functions.groups, id)};
      const button = core.button = subcoreDisclosure(id, () => {
        core.open = !core.open;
        compose();
        redraw();
      });
      button.dataset.subcore = id;
      if (!core.bands.length) button.setAttribute('aria-description', missingMapping);
      button.setAttribute('aria-label', id + '，' + core.lanes.length + ' 条流水通道');
      const scope = core.scope = filter.scopeButton(id, 'master');
      buttons.append(button, scope);
      if (functions.tracks) for (const band of core.bands) {
        const label = band.label = document.createElement('button');
        label.type = 'button';
        label.className = 'btn btn-ghost btn-sm function-lane';
        label.dataset.functionLane = band.group.name;
        label.title = id + ' / ' + band.group.name + ' · 选择本子核的全部 ' + band.items.length.toLocaleString() + ' 次调用';
        label.style.height = bandHeight + 'px';
        const dot = document.createElement('span');
        dot.className = 'legend-swatch';
        const name = document.createElement('span');
        name.textContent = band.group.name;
        label.append(dot,name);
        label.onclick = () => selectGroup(band.group,id);
        label.onkeydown = e => {
          if (e.key === 'Escape') selectGroup(null);
        };
        buttons.append(label);
      }
      return core;
    });
    compose();
    // Keep the same track under the ruler when editing a hardware channel.
    if (anchor && !expandScope) {
      const entry = anchor.lane && lanes.includes(anchor.lane) ? position(anchor.lane.id) :
        anchor.core ? cores.find(g => g.id === anchor.core.id)?.top : null;
      if (entry != null) state.masterScrollY = entry + anchor.within;
    }
  }

  function position(id, reveal = false) {
    const core = cores.find(g => g.lanes.some(l => l.id === id));
    if (!core) return 0;
    if (reveal && !core.open) { core.open = true; compose(); }
    return laneRows.get(id)?.top ?? core.top;
  }
  // Reveal the group as a whole. On a short pane keep the header in view
  // instead of centering an arbitrary channel in the expanded group.
  function revealCore(id) {
    const core = cores.find(c => c.id === id);
    if (!core) return;
    if (!core.open) { core.open = true; compose(); }
    const room = byId('master-stage').clientHeight - axis - 14;
    const bottom = core.top + core.height + core.lanes.length * rowHeight;
    if (core.top < state.masterScrollY || bottom > state.masterScrollY + room) {
      state.masterScrollY = Math.min(core.top, Math.max(0, bottom - room));
    }
  }
  function layout(target, viewport) {
    // Reveal requests use the original trace order, even under a filter.
    if (target >= 0 && lanes !== fullLanes) target = lanes.indexOf(fullLanes[target]);
    const lane = lanes[target];
    const y = lane ? position(lane.id, true) : -1;
    const entry = laneRows.get(lane?.id);
    // A drill-down needs the summary and the target channel together.
    if (entry) {
      const extent = byId('master-stage').clientHeight - axis - 14;
      const top = entry.core.top;
      if (state.masterScrollY > top || y + rowHeight > state.masterScrollY + extent) {
        state.masterScrollY = Math.max(top, y + rowHeight - extent);
      }
    }
    return viewport.layoutRows('master', lanes.length, axis, target, {height, y});
  }

  function rowAt(y) {
    const offset = y - axis + state.masterScrollY;
    const row = rows.find(r => r.top <= offset && offset < r.top + r.height);
    return row && {lane:row.lane, core:row.core || row, within:offset - row.top};
  }

  function bandsFor(coreId) {
    return cores.find(core => core.id === coreId)?.bands || [];
  }

  // Use the same painted column as draw(). Gaps in a band are still blank.
  function hit(core, within, start, end) {
    const offset = within - core.bandTop;
    const band = core.bands[Math.floor(offset / step)];
    if (!band || offset % step >= bandHeight) return null;
    const calls = [];
    visit(band, start, end, t => {
      if (t.start < end && (t.end > start || (!t.dur && t.start >= start))) calls.push(t);
    });
    const count = calls.length;
    return count ? {type:'activity', group:band.group, core, count, calls, call:count === 1 && calls[0]} : null;
  }

  function draw(ctx, w, h, palette, active, selected, focusedCore, visitLane) {
    const {calls} = palette;
    legend.select(calls.scopeCore == null ? calls.scopeGroup : null, active);
    const start = state.masterStart, end = state.masterEnd;
    const k = (w - labelWidth - 12) / (end - start);
    const x = t => labelWidth + (t - start) * k;
    const target = selected?.coreGroup || focusedCore;
    // When calls share a column, preserve the strongest interaction there.
    // Zero is a real gap. Reuse one scan line for all visible function rows.
    const muted = 1, normal = 2, pointed = 3, picked = 4;
    const pixels = new Uint8Array(w);
    const opacity = [0, .48, .24, .56, .72];
    ctx.save();
    // The time guide sits above row backgrounds but below event colors.
    for (const core of cores) {
      const y = axis + core.top - state.masterScrollY;
      if (y + core.height <= axis || y >= h) continue;
      ctx.fillStyle = target === core.id ? palette.current : palette.background;
      ctx.fillRect(0, y, w, core.height);
    }
    palette.timeGuide();
    for (const core of cores) {
      const y = axis + core.top - state.masterScrollY;
      const visible = y + core.height > axis && y < h;
      core.button.hidden = core.scope.hidden = !visible;
      core.button.classList.toggle('is-current', target === core.id);
      if (model.tracks) core.bands.forEach((band,i) => {
        const top = y + core.bandTop + i*step;
        band.label.hidden = top + bandHeight <= axis || top >= h;
        const pressed = calls.scopeGroup === band.group && calls.scopeCore === core.id;
        if (band.label.getAttribute('aria-pressed') !== String(pressed)) {
          band.label.setAttribute('aria-pressed', String(pressed));
          band.label.classList.toggle('is-selected', pressed);
        }
        if (band.label.hidden) return;
        band.label.style.top = (top-axis) + 'px';
        band.label.firstElementChild.style.backgroundColor = palette.groupColor(band.group);
      });
      if (!visible) continue;
      const headerHeight = model.tracks ? rowHeight : core.height;
      core.button.style.top = (y-axis) + 'px';
      core.button.style.height = headerHeight + 'px';
      core.scope.style.top = (y - axis + headerHeight / 2) + 'px';
      if (!core.bands.length) {
        ctx.font = '12px ' + palette.sans;
        ctx.fillStyle = palette.muted;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(missingMapping,labelWidth+6,y+core.height/2);
      }
      core.bands.forEach((band,i) => {
        const top = y + core.bandTop + step*i, group = band.group;
        if (top + bandHeight <= axis || top >= h) return;
        const outside = calls.scopeGroup && (calls.scopeGroup !== group ||
          (calls.scopeCore != null && calls.scopeCore !== core.id));
        const base = palette.groupColor(group);
        const colors = [null, calls.feedback(false,false,true)(base), base,
          calls.feedback(false,true,false)(base), calls.feedback(true,false,false)(base)];
        const marks = [];
        let selection;
        pixels.fill(0);
        visit(band,start,end,t => {
          if (t.start >= end || t.end < start || (t.end === start && t.dur)) return;
          const a = Math.max(labelWidth, Math.floor(x(t.start)));
          const b = Math.min(w-12, Math.max(a + 1, Math.ceil(x(t.end))));
          if (a >= b) return;
          const level = t === calls.selected ? picked : t === calls.hovered ? pointed :
            outside || (calls.related && !calls.related.has(t)) ? muted : normal;
          for (let j = a; j < b; j++) if (level > pixels[j]) pixels[j] = level;
          if (level === picked) selection = {a,b};
          if (calls.marked?.has(t)) {
            const last = marks.at(-1);
            if (last && a <= last.b) last.b = Math.max(last.b,b);
            else marks.push({a,b});
          }
        });
        ctx.font = '600 12px ' + palette.mono;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const nameWidth = !model.tracks && ctx.measureText(group.name).width;
        // Batch equal states only. Keep the full-color baseline and start ticks.
        for (let left = labelWidth, right; left < w-12; left = right) {
          const level = pixels[left];
          right = left + 1;
          while (right < w-12 && pixels[right] === level) right++;
          if (!level) continue;
          const width = right-left;
          ctx.fillStyle = colors[level];
          ctx.globalAlpha = opacity[level];
          ctx.fillRect(left,top,width,bandHeight);
          ctx.globalAlpha = 1;
          ctx.fillRect(left,top+bandHeight-2,width,2);
          if (!model.tracks && width > nameWidth + 12) {
            ctx.fillStyle = palette.fg;
            ctx.fillText(group.name,left+5,top+7);
          }
        }
        // Show real slice starts without splitting a continuous mapped interval
        // into arbitrary call spans. Draw at most one tick per device column.
        if (band.start !== start || band.end !== end || band.width !== w) {
          const ticks = new Set();
          for (const t of band.starts) if (start <= t && t < end) ticks.add(Math.floor(x(t)));
          Object.assign(band, {start, end, width:w, ticks});
        }
        ctx.globalAlpha = .82;
        let previousLevel;
        for (const tick of band.ticks) {
          const level = pixels[tick];
          if (!level) continue;
          if (previousLevel !== level) ctx.fillStyle = colors[level];
          previousLevel = level;
          ctx.fillRect(tick, top+bandHeight-5, 1, 3);
        }
        ctx.globalAlpha = 1;
        ctx.fillStyle = palette.fg;
        for (const {a,b} of marks) ctx.fillRect(a,top+bandHeight,b-a,2);
        if (selection) {
          const {a,b} = selection;
          // Keep narrow selection ticks inside the two-pixel row gaps.
          const inset = b-a < 6 ? 1 : 0;
          calls.outline(ctx,a,top+inset,b-a,bandHeight-2*inset,palette.fg);
        }
      });
    }
    ctx.restore();
    for (const entry of laneRows.values()) visitLane(entry.lane, axis+entry.top-state.masterScrollY);
  }

  return {mount, draw, rowAt, hit, bandsFor, layout, position, revealCore, recolor:legend.recolor,
    get revision(){return revision;}};
}

// Keep a persistent button for each hardware channel. Its position follows
// the same visible row model as the canvas and hit testing.
function createPipeControls(axis, width, height, filter, toggle, toggleCore) {
  const host = document.getElementById('detail-lane-controls');
  host.style.inset = axis + 'px auto 0 0';
  host.style.width = width + 'px';
  const nodes = new Map(), scopes = new Map();
  let previous = new Set(), current = new Set();
  function heading(id, y, gap, expanded, focused) {
    if (!scopes.has(id)) {
      const button = subcoreDisclosure(id, () => toggleCore(id));
      button.dataset.detailSubcore = id;
      button.setAttribute('aria-label', id + '，指令通道');
      const scope = filter.scopeButton(id, 'detail');
      scopes.set(id, {button, scope});
      host.append(button, scope);
    }
    const {button, scope} = scopes.get(id);
    current.add(button);
    current.add(scope);
    button.hidden = scope.hidden = false;
    button.style.top = (y + gap - axis) + 'px';
    button.style.height = (height - gap) + 'px';
    button.classList.toggle('is-current', focused);
    button.setAttribute('aria-expanded', String(expanded));
    button.title = id + (expanded ? ' · 收起指令通道' : ' · 展开指令通道');
    scope.style.top = (y + (height + gap) / 2 - axis) + 'px';
  }
  function place(pipe, y, expanded, focused, suffix) {
    let node = nodes.get(pipe.id);
    if (!node) {
      node = laneDisclosure(pipe.label, () => toggle(pipe.id));
      node.dataset.pipeToggle = pipe.id;
      node.style.height = height + 'px';
      const tag = document.createElement('span');
      tag.className = 'pipe-meta';
      node.append(tag);
      host.append(node);
      nodes.set(pipe.id, node);
    }
    current.add(node);
    node.hidden = false;
    node.style.top = (y - axis) + 'px';
    node.classList.toggle('is-current', !!focused);
    node.setAttribute('aria-expanded', String(expanded));
    const name = pipe.coreGroup + ' / ' + pipe.label;
    node.setAttribute('aria-label', name + (suffix ? '，' + suffix : ''));
    node.title = name + (expanded ? ' · 同一通道的重叠指令分层显示，点击收起为一行' : ' · 点击展开重叠指令');
    if (node.lastElementChild.textContent !== suffix) node.lastElementChild.textContent = suffix;
  }
  function finish() {
    for (const node of previous) if (!current.has(node)) {
      node.hidden = true;
      node.classList.remove('is-current');
    }
    previous = current;
    current = new Set();
  }
  function clear() {
    host.replaceChildren();
    nodes.clear();
    scopes.clear();
    previous.clear();
    current.clear();
  }
  return {place, heading, finish, clear};
}
