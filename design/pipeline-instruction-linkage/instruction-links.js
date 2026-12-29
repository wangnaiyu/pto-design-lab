// Navigation uses the full evidence index. A filter changes which pairs can
// be browsed, never the ownership of either endpoint.
function createInstructionLinks({filter, locate, exit, card, escapeHtml, renderMap}) {
  const el = id => document.getElementById(id);
  const bar = el('dependency-bar');
  let data, index, browseOrder, visible, focus = null, pinned = null, selected = null, links = [], peers = new Set();
  const both = edge => filter.allows(edge.from.lane) && filter.allows(edge.to.lane);
  const other = edge => edge.from === selected ? edge.to : edge.from;
  const hint = message => '<div class="dependency-hint">' + message + '</div>';
  function relationLabel(args) {
    const kind = args.kind === 'buffer_order' ? '缓冲区顺序' :
      args.kind === 'intra_block' ? '核间同步' : args.kind || '指令依赖';
    const role = args.sync_role === 'forward' ? '前向' : args.sync_role === 'release' ? '释放' : args.sync_role;
    return role ? kind + ' · ' + role : kind;
  }

  function evidence() {
    return index ??= InstructionDependencies.build(data);
  }
  function browse() {
    if (visible) return visible;
    // Sort only when stepping through pairs. The adjacency index refers to
    // original edge positions, so the browsing order must stay independent.
    if (!browseOrder) {
      const rank = e => Number(e.from.coreGroup === e.to.coreGroup);
      browseOrder = evidence().edges.slice().sort((a,b) =>
        rank(a) - rank(b) || a.from.start - b.from.start || a.to.start - b.to.start);
    }
    visible = filter.active === false ? browseOrder : browseOrder.filter(both);
    return visible;
  }
  function reset(dataset) {
    data = dataset;
    index = browseOrder = visible = null;
    select(null);
  }
  function select(item, edge = null) {
    selected = item;
    focus = edge;
    links = item ? evidence().byItem.get(item) || [] : [];
    pin(null);
  }
  // A pin changes the highlighted edge only. The two-lane layout and
  // its separate scroll position belong exclusively to explicit focus.
  function pin(edge) {
    pinned = !focus && edge && links.includes(edge) && both(edge) ? edge : null;
    const active = focus || pinned;
    peers = new Set((active ? [active] : links).map(other));
    sync();
  }
  function sync() {
    el('dependency-pin').hidden = !pinned;
    if (pinned) {
      el('pinned-edge-id').textContent = (pinned.candidate ? '流水 #' : '连线 #') + pinned.flow.id;
      el('pinned-route').textContent = pinned.from.pipe + ' → ' + pinned.to.pipe;
      el('pinned-route').title = pinned.from.laneLabel + ' → ' + pinned.to.laneLabel;
    }
    bar.hidden = !focus;
    if (!focus) return;
    const list = browse(), position = list.indexOf(focus);
    el('dependency-kind').textContent = data.combined ? '连线 #' + focus.flow.id + ' · 实线 · ' + relationLabel(focus.flow.args) :
      (focus.candidate ? '虚线 · 依赖候选 · 流水' : '实线 · 指令连线') + ' #' + focus.flow.id;
    const label = item => item.label + ' · ' + item.pipe;
    const path = el('dependency-path');
    path.title = label(focus.from) + ' → ' + label(focus.to);
    path.textContent = data.combined ? focus.from.pipe + ' → ' + focus.to.pipe : path.title;
    el('dependency-position').textContent = position < 0 ? '对端已隐藏' :
      (position + 1).toLocaleString() + ' / ' + list.length.toLocaleString();
    for (const step of bar.querySelectorAll('[data-step]')) step.disabled = list.length < 2 && position >= 0 || !list.length;
  }
  bar.onclick = e => {
    if (e.target.closest('#exit-dependency')) return exit();
    const step = Number(e.target.closest('[data-step]')?.dataset.step);
    const list = browse();
    if (!step || !list.length) return;
    let i = list.indexOf(focus);
    if (i < 0 && step < 0) i = 0;
    const edge = list[(i + step + list.length) % list.length];
    locate(edge, edge.from);
  };
  el('demo-inspector-pane').addEventListener('click', e => {
    const action = e.target.closest('[data-edge-index]');
    if (!action) return;
    const edge = links[Number(action.dataset.edgeIndex)];
    if (edge) locate(edge, action.hasAttribute('data-follow-edge') ? other(edge) : selected);
  });

  function summary() {
    if (!links.length) {
      if (!data.instructionFlows.length && !evidence().edges.length) return '';
      const message = !data.instructionFlows.length ? '这条指令没有可唯一映射的依赖候选。' :
        evidence().edges.length ? '这条指令没有可唯一定位的直接连线。' :
        '指令图有连线记录，但没有可唯一定位到两条指令的有效连线。';
      return card('指令依赖', hint(message));
    }
    const incoming = new Set(links.filter(e => e.to === selected).map(other)).size;
    const candidate = links[0].candidate;
    const outgoing = new Set(links.filter(e => e.from === selected).map(other)).size;
    const title = (candidate ? '指令依赖候选' : data.combined ? '指令依赖' : '指令连线') +
      ' · 前驱 ' + incoming + ' · 后继 ' + outgoing;
    const description = candidate ? '指令图未记录连线。虚线依据流水连线、同源码行和时间交集推断，不能确认因果。' :
      data.combined ? '圆点表示前驱，箭头指向后继。空心圆表示位置已调整。' :
      '实线按指令图记录的 s → f 方向连接。连线含义以采集方定义为准。';
    const ordered = [...links.keys()];
    const active = focus || pinned;
    if (active) ordered.unshift(...ordered.splice(links.indexOf(active), 1));
    const rows = ordered.map(i => {
      const edge = links[i], peer = other(edge);
      const anchor = PipelineTrace.linkAnchors(edge);
      const marker = active === edge ? renderMap(edge) : '';
      const adjustment = anchor.adjusted && active !== edge ? '<div class="dependency-adjusted">' + linkTiming(edge, anchor) + '</div>' : '';
      const direction = peer === edge.from ? '前驱' : '后继';
      const {flow} = edge, args = flow.args || {};
      const source = edge.candidate ? (args.kind === 'intra_block' ? '核间同步 · 代次 ' + args.generation : '缓冲区持有顺序') :
        flow.cat || flow.name || args.kind || 'flow';
      const resource = args.resource_id != null ? ' · 资源 ' + args.resource_id : '';
      const lines = edge.candidate ? ' · L' + edge.fromLine + ' → L' + edge.toLine : '';
      const evidence = data.combined ? [
        !marker && '连线 #' + flow.id, !marker && relationLabel(args) + resource, args.direction,
        args.generation != null ? '代次 ' + args.generation : '', args.certainty,
        '片段 ' + args.source_fragment_id + ' → ' + args.destination_fragment_id,
      ].filter(Boolean).join(' · ') :
        (edge.candidate ? '流水' : '指令') + ' #' + flow.id + ' · ' + source + resource + lines;
      const action = !both(edge) ? '显示并定位' : '定位两端';
      return '<div class="dependency-entry">' + marker + '<div class="relation-controls">' +
        '<button class="btn btn-ghost btn-sm" type="button" data-follow-edge data-edge-index="' + i +
        '" title="转到' + direction + '">' + direction + ' · ' + escapeHtml(peer.label) + '</button>' +
        (edge === active && both(edge) ? '' : '<button type="button" title="单独查看连线两端，退出后恢复原视图" class="btn btn-sm" data-edge-index="' + i + '">' +
          action + '</button>') + '</div>' +
        (marker && both(edge) ? '' : '<div>' + escapeHtml(peer.laneLabel) + ' · 开始 ' + (+peer.start.toFixed(6)) + ' μs' +
          (both(edge) ? '' : ' · 已隐藏') + '</div>') + '<div>' + escapeHtml(evidence) + '</div>' + adjustment + '</div>';
    });
    return card(title, '<div id="dependency-details">' + hint(description) + rows.join('') + '</div>');
  }

  return {reset, select, pin, summary, relationLabel,
    filterChanged() { visible = null; pin(pinned); },
    get byItem() { return evidence().byItem; },
    get focus() { return focus; },
    get pinned() { return pinned; },
    get active() { return focus || pinned; },
    get edges() { return this.active ? [this.active] : links; },
    get peers() { return peers; },
  };
}

// Compare execution intervals independently of s/f marker times. A gap
// in this view says nothing about what the hardware did in between.
function dependencyInterval({from, to}) {
  const a = from.start + from.dur, b = to.start + to.dur;
  const left = Math.max(from.start, to.start), right = Math.min(a, b);
  const delta = +(left - right).toFixed(9);
  const start = Math.min(from.start, to.start), end = Math.max(a, b);
  const label = delta > 0 ? '间隔' : delta < 0 ? '重叠' :
    Math.min(from.dur, to.dur) === 0 ? '同一时刻' : '相接';
  return {start, end, left:Math.min(left,right), right:Math.max(left,right), label, duration:Math.abs(delta)};
}

// Times here are relative to the same origin as the two rulers.
function linkTiming(edge, anchor) {
  const format = ({fromStart:a,toStart:b}) => {
    const x = +a.toFixed(6), y = +b.toFixed(6);
    return (x === y ? String(x) : x + ' → ' + y) + ' μs';
  };
  if (edge.candidate) return '虚线表示候选关系，端点取自指令区间。';
  const times = '文件标记 ' + format(edge.flow);
  return anchor.adjusted ? times + ' · 图示 ' + format(anchor) : times;
}

// Resolve x from trace time and y from the actual painted layer. Cropping
// should hide an endpoint, never move it to the edge of the viewport.
function instructionArrows(edges, positions, timeX, bounds, anchors) {
  const arrows = [];
  for (const edge of edges) {
    const a = positions.get(edge.from), b = positions.get(edge.to);
    if (!a || !b) continue;
    const anchor = anchors(edge);
    const sx = timeX(anchor.fromStart), tx = timeX(anchor.toStart);
    const sy = a.top < b.top ? a.bottom : a.top;
    const ty = a.top > b.top ? b.bottom : b.top;
    if (Math.min(sx,tx) < bounds.left || Math.max(sx,tx) > bounds.right ||
        Math.min(sy,ty) < bounds.top || Math.max(sy,ty) > bounds.bottom) continue;
    arrows.push({edge, sx, sy, tx, ty, candidate:edge.candidate, adjusted:anchor.adjusted});
  }
  return arrows;
}

if (typeof module !== 'undefined') module.exports = {instructionArrows, linkTiming, dependencyInterval};
