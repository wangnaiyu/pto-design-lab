// Navigation uses the full evidence index. A filter changes which pairs can
// be browsed, never the ownership of either endpoint.
function createInstructionLinks({filter, locate, exit, showToast, card, escapeHtml}) {
  const el = id => document.getElementById(id);
  const button = el('instruction-links'), bar = el('dependency-bar');
  let data, index, visible, focus = null, selected = null, links = [], peers = new Set();
  const both = edge => filter.allows(edge.from.lane) && filter.allows(edge.to.lane);
  const other = edge => edge.from === selected ? edge.to : edge.from;
  const hint = message => '<div class="dependency-hint">' + message + '</div>';
  const kind = edge => edge.candidate ? '虚线 · 依赖候选' : '实线 · 指令连线';

  function evidence() {
    if (!index) {
      index = InstructionDependencies.build(data);
      // A cross-subcore hand-off is particularly hard to spot by scrolling.
      const rank = e => Number(e.from.coreGroup === e.to.coreGroup);
      index.edges.sort((a,b) => rank(a) - rank(b) || a.from.start - b.from.start || a.to.start - b.to.start);
    }
    return index;
  }
  function browse() {
    return visible ??= evidence().edges.filter(both);
  }
  function emptyReason() {
    if (data.instructionFlows.length) return '指令图有连线记录，但没有可唯一定位到两条指令的有效连线。';
    if (data.unaligned && !data.master.empty) return '指令图没有连线记录。两图无法对齐，不能从流水推断。';
    return '指令图没有连线记录，现有流水也无法唯一映射到两端指令。';
  }
  function reset(dataset) {
    data = dataset;
    index = visible = null;
    button.disabled = !data.detail;
    select(null);
  }
  function select(item, edge = null) {
    selected = item;
    focus = edge;
    links = item ? evidence().byItem.get(item) || [] : [];
    peers = new Set((focus ? [focus] : links).map(other));
    sync();
  }
  function sync() {
    bar.hidden = !focus;
    button.classList.toggle('is-selected', !!focus);
    button.setAttribute('aria-pressed', String(!!focus));
    button.title = focus ? '退出指令依赖定位' : !data?.detail ? '请先加载指令图' :
      '定位筛选范围内的指令关系，优先显示跨子核连线';
    if (!focus) return;
    const list = browse(), position = list.indexOf(focus);
    el('dependency-kind').textContent = kind(focus);
    const label = item => item.label + ' · ' + item.pipe;
    el('dependency-path').title = el('dependency-path').textContent = label(focus.from) + ' → ' + label(focus.to);
    el('dependency-position').textContent = position < 0 ? '对端已隐藏' :
      (position + 1).toLocaleString() + ' / ' + list.length.toLocaleString();
    for (const step of bar.querySelectorAll('[data-step]')) step.disabled = list.length < 2 && position >= 0 || !list.length;
  }
  button.onclick = () => {
    if (focus) return exit();
    const direct = links.find(both);
    if (direct) return locate(direct, selected);
    if (links.length) return showToast('当前指令的对端已隐藏，可在右侧点「显示并定位」。');
    const edge = browse()[0];
    if (!edge) return showToast(evidence().edges.length ? '筛选范围内没有完整的指令关系。可调整子核或硬件泳道。' : emptyReason());
    if (selected) showToast('原指令没有直接连线，已定位筛选范围内的首条关系。');
    locate(edge, edge.from);
  };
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
      const message = !evidence().edges.length ? emptyReason() : data.instructionFlows.length ?
        '这条指令没有可唯一定位的直接连线。' : '这条指令没有可唯一映射的依赖候选。';
      return card('指令依赖', hint(message));
    }
    const incoming = new Set(links.filter(e => e.to === selected).map(other)).size;
    const candidate = links[0].candidate;
    const outgoing = new Set(links.filter(e => e.from === selected).map(other)).size;
    const title = (candidate ? '指令依赖候选' : '指令连线') + ' · 前驱 ' + incoming + ' · 后继 ' + outgoing;
    const description = candidate ? '指令图未记录连线。虚线依据流水连线、同源码行和时间交集推断，不能确认因果。' :
      '实线按指令图记录的 s → f 方向连接。连线含义以采集方定义为准。';
    const ordered = [...links.keys()];
    if (focus) ordered.unshift(...ordered.splice(links.indexOf(focus), 1));
    const rows = ordered.map(i => {
      const edge = links[i], peer = other(edge);
      const direction = peer === edge.from ? '前驱' : '后继';
      const {flow} = edge, args = flow.args || {};
      const source = edge.candidate ? (args.kind === 'intra_block' ? '核间同步 · 代次 ' + args.generation : '缓冲区持有顺序') :
        flow.cat || flow.name || args.kind || 'flow';
      const resource = args.resource_id != null ? ' · 资源 ' + args.resource_id : '';
      const lines = edge.candidate ? ' · L' + edge.fromLine + ' → L' + edge.toLine : '';
      const evidence = (edge.candidate ? '流水' : '指令') + ' #' + flow.id + ' · ' + source + resource + lines;
      const action = !both(edge) ? '显示并定位' : '定位两端';
      return '<div class="dependency-entry"><div class="relation-controls">' +
        '<button class="btn btn-ghost btn-sm" type="button" data-follow-edge data-edge-index="' + i +
        '" title="转到' + direction + '">' + direction + ' · ' + escapeHtml(peer.label) + '</button>' +
        '<button type="button" class="btn btn-sm" data-edge-index="' + i + '">' + action + '</button></div>' +
        '<div>' + escapeHtml(peer.laneLabel) + ' · ' + (+peer.start.toFixed(6)) + ' μs' +
        (both(edge) ? '' : ' · 已隐藏') + '</div><div>' + escapeHtml(evidence) + '</div></div>';
    });
    return card(title, '<div id="dependency-details">' + hint(description) + rows.join('') + '</div>');
  }

  return {reset, select, summary,
    filterChanged() { visible = null; sync(); },
    get focus() { return focus; },
    get edges() { return focus ? [focus] : links; },
    get peers() { return peers; },
  };
}

// Anchor the arrow to the actual painted layers. A missing endpoint must
// never be projected onto the remaining row or the time-window boundary.
function drawInstructionLinks(ctx, edges, positions, foreground, background, timeX) {
  let count = 0;
  ctx.save();
  ctx.lineCap = 'round';
  for (const {from, to, candidate, flow} of edges) {
    const a = positions.get(from), b = positions.get(to);
    if (!a || !b) continue;
    // Overlapping recorded instructions need their actual flow anchors.
    const overlaps = !candidate && a.right > b.left;
    const x = overlaps ? timeX(flow.fromStart) : a.right, y = a.y;
    const u = overlaps ? timeX(flow.toStart) : b.left, v = b.y;
    const bend = Math.min(48, Math.max(12, Math.abs(u - x) / 3));
    const lift = y === v ? 18 : 0;
    const angle = Math.atan2(lift, bend);
    for (const halo of [true, false]) {
      ctx.strokeStyle = ctx.fillStyle = halo ? background : foreground;
      ctx.lineWidth = halo ? 4 : 2;
      ctx.setLineDash(candidate ? [6, 5] : []);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.bezierCurveTo(x + bend, y - lift, u - bend, v - lift, u, v);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(x, y, halo ? 4.5 : 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(u, v);
      for (const theta of [angle - .52, angle + .52]) ctx.lineTo(u - 9 * Math.cos(theta), v - 9 * Math.sin(theta));
      ctx.closePath();
      if (halo) ctx.stroke();
      ctx.fill();
    }
    count++;
  }
  ctx.restore();
  return count;
}
