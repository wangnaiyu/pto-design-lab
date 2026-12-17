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

function createCoreView({state, rowHeight, axis, labelWidth, visit, locate, selectGroup, redraw, filter}) {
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
      core.height = Math.max(34, 8 + core.bands.length * step);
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
    const activity = CoreActivity.build(dataset, functions);
    cores = [...activity].map(([id, data]) => {
      const {physical, unit} = subcoreName(id);
      const core = {id, physical, unit, open: expandScope || (expanded.get(id) ?? !functions.groups.length),
        lanes:lanes.filter(l => l.coreGroup === id),
        bands:makeBands(data, functions.groups, id)};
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

  // Resolve a hit against source slices, not the envelope of the whole row.
  function hit(core, within, time, start, end) {
    const band = core.bands[Math.floor((within - 4) / step)];
    if (!band || (within - 4) % step >= bandHeight) return null;
    const {group} = band;
    const task = locate(core.lanes, group, time, start, end);
    return task && {type:'activity', item:task, group, core};
  }

  function draw(ctx, w, h, palette, active, selected, focusedCore, visitLane) {
    legend.select(active);
    const start = state.masterStart, end = state.masterEnd;
    const k = (w - labelWidth - 12) / (end - start);
    const x = t => labelWidth + (t - start) * k;
    const target = selected?.coreGroup || focusedCore;
    ctx.save();
    for (const core of cores) {
      const y = axis + core.top - state.masterScrollY;
      const visible = y + core.height > axis && y < h;
      core.button.hidden = core.scope.hidden = !visible;
      core.button.classList.toggle('is-current', target === core.id);
      if (!visible) continue;
      core.button.style.top = (y-axis) + 'px';
      core.button.style.height = core.height + 'px';
      core.scope.style.top = (y - axis + core.height / 2) + 'px';
      ctx.fillStyle = target === core.id ? palette.current : palette.background;
      ctx.fillRect(0, y, w, core.height);
      if (!core.bands.length) {
        ctx.font = '12px ' + palette.sans;
        ctx.fillStyle = palette.muted;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(missingMapping,labelWidth+6,y+core.height/2);
      }
      core.bands.forEach((band,i) => {
        const top = y + 4 + step*i, group = band.group;
        const chosen = (!active || active === group) && (!target || target === core.id || target === '__ALL__');
        const opacity = chosen ? 1 : 0.34;
        ctx.font = '600 12px ' + palette.mono;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const nameWidth = ctx.measureText(group.name).width;
        // Combine touching device pixels at low zoom, never merge model times.
        let left = null, right;
        function flush() {
          if (left == null) return;
          const width = right-left;
          ctx.fillStyle = group.color;
          ctx.globalAlpha = opacity * (chosen && active ? 0.48 : 0.24);
          ctx.fillRect(left,top,width,bandHeight);
          ctx.globalAlpha = opacity;
          ctx.fillRect(left,top+bandHeight-2,width,2);
          if (width > nameWidth + 12) {
            ctx.fillStyle = palette.fg;
            ctx.fillText(group.name,left+5,top+7);
          }
        }
        visit(band,start,end,t => {
          if (t.start >= end || t.end <= start) return;
          const a = Math.max(labelWidth, Math.floor(x(t.start)));
          const b = Math.min(w-12, Math.ceil(x(t.end)));
          if (a >= b) return;
          if (left == null || a > right) { flush(); left = a; }
          right = b;
        });
        flush();
        // Show real slice starts without splitting a continuous mapped interval
        // into arbitrary call spans. Draw at most one tick per device column.
        if (band.start !== start || band.end !== end || band.width !== w) {
          const ticks = new Set();
          for (const t of band.starts) if (start <= t && t < end) ticks.add(Math.floor(x(t)));
          Object.assign(band, {start, end, width:w, ticks});
        }
        ctx.fillStyle = group.color;
        ctx.globalAlpha = opacity * 0.82;
        for (const tick of band.ticks) ctx.fillRect(tick, top+bandHeight-5, 1, 3);
        ctx.globalAlpha = 1;
        if (chosen && selected?.coreGroup === core.id && model.byTask.get(selected)?.some(r => r.group === group)) {
          const l = Math.max(labelWidth,x(selected.start)), r = Math.min(w-12,x(selected.start+selected.dur));
          ctx.strokeStyle = palette.fg;
          if (r > l) ctx.strokeRect(l+.5, top+.5, Math.max(1,r-l-1), bandHeight-1);
        }
      });
    }
    ctx.restore();
    for (const entry of laneRows.values()) visitLane(entry.lane, axis+entry.top-state.masterScrollY);
  }

  return {mount, draw, rowAt, hit, layout, position,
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
