// These reports cover the full capture, independent of the two visible windows.
'use strict';
const PipelineStats = (() => {
  const cache = new WeakMap();
  const order = ['SCALAR', 'MTE2', 'MTE1', 'CUBE', 'VECTOR', 'MTE3', 'FIXP'];
  const counts = new Intl.NumberFormat('en-US');
  const times = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 });
  const time = value => (value > 0 && value < 0.001 ? '<0.001' : times.format(value)) + ' μs';
  const escape = value => String(value ?? '').replace(/[&<>"]/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  function unionDuration(items) {
    // Sort a per-lane copy, leaving trace order and selection IDs intact.
    items.sort((a, b) => a.start - b.start);
    let end = -Infinity, busy = 0;
    for (const item of items) {
      const next = item.start + item.dur;
      busy += Math.max(0, next - Math.max(end, item.start));
      end = Math.max(end, next);
    }
    return busy;
  }

  function summarize(dataset) {
    const lanes = new Map(dataset.masterLanes.map(lane => [lane.id, {lane, items: []}]));
    let start = Infinity, end = -Infinity, slices = 0, zeroDuration = 0;
    const longest = [];
    for (const task of dataset.masterTasks) {
      // A one-cycle pypto.busy X event can have dur=0 at the trace's
      // precision. Count the slice without inventing a positive duration.
      if (!dataset.combined && (task.isMarker || !(task.dur > 0))) continue;
      if (task.dur === 0) zeroDuration++;
      lanes.get(task.lane).items.push(task);
      start = Math.min(start, task.start);
      end = Math.max(end, task.start + task.dur);
      slices++;
      if (longest.length < 5 || task.dur > longest.at(-1).dur) {
        longest.push(task);
        longest.sort((a, b) => b.dur - a.dur);
        if (longest.length > 5) longest.pop();
      }
    }
    const duration = slices ? end - start : 0;
    const groups = new Map(), cores = new Map();
    const durations = [];
    for (const {lane, items} of lanes.values()) {
      if (!items.length) continue;
      const name = lane.pipeName || lane.label;
      const id = lane.pid ?? lane.coreGroup;
      if (!cores.has(id)) cores.set(id, {name: lane.coreGroup || String(id), items: [], longest: items[0], lanes: 0});
      const core = cores.get(id);
      core.lanes++;
      if (!groups.has(name)) groups.set(name, {name, laneCount: 0, busy: 0, longest: items[0]});
      const group = groups.get(name);
      group.laneCount++;
      group.busy += unionDuration(items);
      for (const task of items) {
        if (task.dur > group.longest.dur) group.longest = task;
        if (task.dur > core.longest.dur) core.longest = task;
        core.items.push(task);
        durations.push(task.dur);
      }
      group.ratio = duration ? group.busy / (duration * group.laneCount) : 0;
    }
    const rank = name => order.includes(name) ? order.indexOf(name) : order.length;
    const channels = [...groups.values()].sort((a, b) => rank(a.name) - rank(b.name));
    // A sub-core is covered whenever at least one of its recorded pipes is busy.
    // Merge across pipes here. Channel means above merge only within each lane.
    const subcores = [...cores.values()].map(({name, lanes, items, longest}) => {
      const busy = unionDuration(items);
      return {name, lanes, longest, count: items.length, busy, ratio: duration ? busy / duration : 0};
    });
    durations.sort((a, b) => a - b);
    const mid = Math.floor(slices / 2);
    const median = slices ? (durations[mid] + durations[Math.floor((slices - 1) / 2)]) / 2 : 0;
    const detail = dataset.detail;
    const instructions = dataset.instructionData?.__ALL__ ?? detail?.items;
    let combined = null;
    if (dataset.combined) {
      // Use the loaded events, not the producer's expected counts. A gap
      // occupies an instruction track but is not an instruction.
      let reconstructed = 0;
      for (const ins of instructions) {
        if (ins.rawArgs?.attribution === 'reconstructed') reconstructed++;
      }
      combined = {
        functionLanes: dataset.functionLanes.length, functions: dataset.functionTasks.length,
        instructionFlows: dataset.instructionFlows.length, gaps: dataset.gaps.length,
        zeroDuration, reconstructed,
      };
    }
    return {
      subcores, median, p95: durations[Math.ceil(0.95 * slices) - 1] || 0,
      mean: slices ? durations.reduce((sum, d) => sum + d, 0) / slices : 0,
      duration, lanes: lanes.size, slices, markers: dataset.masterTasks.length - slices,
      flows: dataset.flows?.length || 0, channels, longest,
      detailLanes: detail?.lanes.length ?? null,
      instructions: instructions?.length ?? null, combined,
      detailDuration: detail ? detail.maxTsRaw - detail.minTsRaw : null,
    };
  }

  const pct = ratio => ratio > 0 && ratio < 0.001 ? '<0.1%' : (100 * ratio).toFixed(1) + '%';
  const hint = text => text ? `<div class="sl-insp-hint">${escape(text)}</div>` : '';
  const empty = text => `<div class="sl-empty-state">${escape(text)}</div>`;
  const card = (title, body, help = '') => `<section class="sl-report-card">
    <div class="sl-report-card__title">${escape(title)}${help}</div>${body}</section>`;
  const kv = (key, value) => `<div class="sl-kv"><span class="sl-kv-key">${escape(key)}</span>
    <span class="sl-kv-val">${escape(value)}</span></div>`;

  function metrics(rows) {
    return '<div class="sl-metric-grid">' + rows.map(([key, value]) =>
      `<div class="sl-metric-card"><div class="sl-metric-card__label" title="${escape(key)}">${escape(key)}</div>
      <div class="sl-metric-card__value" title="${escape(value)}">${escape(value)}</div></div>`).join('') + '</div>';
  }

  const channelHelp = `<button type="button" class="btn btn-icon btn-ghost pipeline-stats__help"
    aria-label="通道忙碌占比说明" aria-describedby="channel-busy-help"><span class="pipeline-stats__question-icon" aria-hidden="true">?</span></button>
    <span id="channel-busy-help" role="tooltip" popover="manual" class="pto-swimlane-task-tooltip pipeline-stats__tip">各泳道合并重叠切片后，用忙碌时长除以流水总时长，再按通道取平均。仅计有切片的泳道。点击通道定位最长切片。</span>`;

  // Overview HTML is replaced on navigation. Delegate events and use the
  // browser's top layer so the inspector's scroll container cannot clip the tip.
  function bindChannelHelp() {
    let trigger, tip;
    function close() {
      if (tip?.matches(':popover-open')) tip.hidePopover();
      tip = trigger = null;
    }
    function place() {
      if (!tip) return;
      const rect = trigger.getBoundingClientRect();
      const pane = trigger.closest('#inspBody')?.getBoundingClientRect();
      if (!rect.width || (pane && (rect.bottom <= pane.top || rect.top >= pane.bottom))) return close();
      const {width, height} = tip.getBoundingClientRect();
      const x = rect.left + (rect.width - width) / 2;
      const y = rect.bottom + height + 14 <= innerHeight ? rect.bottom + 6 : rect.top - height - 6;
      tip.style.left = Math.max(8, Math.min(x, innerWidth - width - 8)) + 'px';
      tip.style.top = Math.max(8, y) + 'px';
    }
    function open(event) {
      const button = event.target.closest?.('.pipeline-stats__help');
      if (!button || (event.type === 'focusin' && !button.matches(':focus-visible'))) return;
      trigger = button;
      tip = document.getElementById(button.getAttribute('aria-describedby'));
      if (!tip.matches(':popover-open')) tip.showPopover();
      place();
    }
    document.addEventListener('pointerover', open);
    document.addEventListener('focusin', open);
    document.addEventListener('pointerout', event => {
      if (trigger?.contains(event.target) && !trigger.contains(event.relatedTarget) && !trigger.matches(':focus-visible')) close();
    });
    document.addEventListener('focusout', event => {
      if (event.target === trigger && !trigger.matches(':hover')) close();
    });
    document.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
    document.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
  }
  if (typeof document !== 'undefined') bindChannelHelp();

  function channelRow({name, laneCount, busy, ratio, longest}) {
    const title = name + ' · 忙碌占比 ' + pct(ratio) + ' · ' + laneCount + ' 条泳道合计忙碌 ' + time(busy) +
      '。定位该通道最长切片 ' + longest.laneLabel + '，耗时 ' + time(longest.dur);
    return `<button class="sl-attribution-row pipeline-stats__channel" type="button"
      data-focus-task="${escape(longest.id)}" title="${escape(title)}" aria-label="${escape(title)}">
      <span>${escape(name)} · ${laneCount} 道</span>
      <span class="sl-attribution-track"><span class="sl-attribution-fill" style="width:${100 * ratio}%"></span></span>
      <span class="sl-attribution-value">${escape(pct(ratio))}</span>
    </button>`;
  }

  function topTasks(stats) {
    const rows = stats.longest.map((task, i) => {
      const lane = task.laneLabel || task.lane;
      const name = task.label && task.label !== task.pipe ? task.label + ' · ' + lane : lane;
      const title = '定位 ' + name + ' · 起点 ' + time(task.start) + ' · 耗时 ' + time(task.dur);
      return `<button class="sl-top-task pipeline-stats__task" type="button"
        data-focus-task="${escape(task.id)}" title="${escape(title)}">
        <span class="sl-top-task__top"><span class="sl-top-task__id">${i + 1}. ${escape(name)}</span>
          ${task.sourceLine > 0 ? '<span class="sl-pill">第 ' + Number(task.sourceLine) + ' 行</span>' : ''}</span>
        <span class="sl-top-task__row"><span>起点 / 耗时</span>
          <span class="v">${escape(time(task.start))} / ${escape(time(task.dur))}</span></span>
        <span class="sl-meter"><span class="sl-meter-fill" style="width:${stats.longest[0].dur ? 100 * task.dur / stats.longest[0].dur : 0}%"></span></span>
      </button>`;
    }).join('');
    return card('耗时 Top 流水切片', rows);
  }

  function overview(stats, unaligned) {
    const notes = [];
    const run = stats.combined;
    if (run) {
      notes.push('共 ' + counts.format(run.functionLanes + stats.lanes + stats.detailLanes) + ' 条泳道。');
      if (run.gaps) notes.push(counts.format(run.gaps) + ' 段未归属区间不计入指令任务。');
      if (run.reconstructed) notes.push(counts.format(run.reconstructed) + ' 条指令的归属由采集工具重建。');
      if (run.zeroDuration) notes.push('流水任务含 ' + counts.format(run.zeroDuration) + ' 个时长记为 0 的切片。');
    }
    if (stats.markers) notes.push('另有 ' + counts.format(stats.markers) + ' 个瞬时标记，未计入切片和时长。');
    if (stats.instructions == null) notes.push('尚未加载指令图。');
    else if (!stats.slices || unaligned) notes.push('指令图独立统计，时间跨度为 ' + time(stats.detailDuration) + '。');
    const summary = card('运行聚合指标', metrics([
      ['流水总时长', stats.slices ? time(stats.duration) : '—'],
      run ? ['指令依赖数', counts.format(run.instructionFlows)] : ['流水连线数', counts.format(stats.flows)],
      ...(run ? [['函数泳道', counts.format(run.functionLanes)], ['函数切片数', counts.format(run.functions)]] : []),
      ['流水泳道', counts.format(stats.lanes)],
      ['流水任务数', counts.format(stats.slices)],
      ['指令泳道', stats.detailLanes == null ? '—' : counts.format(stats.detailLanes)],
      ['指令任务数', stats.instructions == null ? '—' : counts.format(stats.instructions)],
    ]) + (run ? '<div class="sl-insp-hint function-explanation">' + escape(notes.join('')) + '</div>' :
      hint(notes.join(''))));
    if (!stats.slices) return summary + card('通道忙碌占比', empty('请加载包含持续时间的流水切片。'));
    return summary + card('通道忙碌占比',
      '<div class="sl-section-stack">' + stats.channels.map(channelRow).join('') + '</div>', channelHelp) +
      topTasks(stats);
  }

  function latency(stats) {
    if (!stats.slices) return card('耗时分布', empty('请加载包含持续时间的流水切片。'));
    return card('耗时分布', metrics([
      ['流水总时长', time(stats.duration)], ['流水任务数', counts.format(stats.slices)],
      ['平均耗时', time(stats.mean)], ['耗时中位数', time(stats.median)],
      ['P95 耗时', time(stats.p95)], ['最长耗时', time(stats.longest[0].dur)],
    ]) + hint('每个流水切片计一次。按耗时升序排列后，P95 取累计数量首次达到 95% 的切片耗时。')) +
      topTasks(stats);
  }

  const coreSortLabels = {busy: '忙碌占比', duration: '最长切片', count: '切片数'};

  function coreReport(stats, sort) {
    if (!stats.subcores.length) return card('采集范围', empty('请加载流水图查看各子核的通道和切片。'));
    const types = new Map();
    const physical = new Set();
    for (const core of stats.subcores) {
      const match = core.name.match(/^core(\d+)\.(cubecore|veccore\d+)$/i);
      if (match) physical.add(match[1]);
      const type = !match ? '其他分组' : /^cube/i.test(match[2]) ? 'Cube' : 'Vector';
      if (!types.has(type)) types.set(type, []);
      types.get(type).push(core);
    }
    const scope = card('采集范围',
      (physical.size ? kv('记录到的物理核', physical.size) : '') +
      (stats.combined ? kv('函数泳道', stats.combined.functionLanes) : '') +
      kv('流水分组', stats.subcores.length) + kv('流水泳道', stats.lanes) +
      kv('指令泳道', stats.detailLanes ?? '—'));
    const summary = card('核心类型统计', metrics([...types].map(([type, group]) => [
      type + ' · ' + group.length + ' 组',
      pct(group.reduce((sum, core) => sum + core.ratio, 0) / group.length),
    ])) + hint('同一子核只要有一个通道忙碌，就计入该子核的忙碌时长。占比以流水总时长为分母，按类型取各子核的平均值。'));
    const controls = Object.entries(coreSortLabels).map(([id, label]) =>
      `<button class="btn btn-sm btn-ghost ${sort === id ? 'is-selected' : ''}" type="button"
        data-core-sort="${id}" aria-pressed="${sort === id}">${label}</button>`).join('');
    const value = core => sort === 'duration' ? core.longest.dur : sort === 'count' ? core.count : core.busy;
    const rows = [...stats.subcores].sort((a, b) => value(b) - value(a)).map((core, i) =>
      `<button type="button" class="sl-core-row sl-core-task-row" data-focus-task="${escape(core.longest.id)}"
          title="定位 ${escape(core.name)} 的最长切片">
        <strong>${i + 1}. ${escape(core.name)} · ${escape(pct(core.ratio))}</strong>
        <span>${core.lanes} 道 · ${counts.format(core.count)} 切片</span>
        <span>最长 ${escape(time(core.longest.dur))}</span>
      </button>`).join('');
    return scope + summary + card('子核排序',
      `<div class="sl-core-sort" role="group" aria-label="子核排序指标">${controls}</div>
       <div class="sl-core-list">${rows}</div>` + hint('点击子核定位该子核耗时最长的流水切片。'));
  }

  function render(dataset, tab = 'overview', coreSort = 'busy') {
    // Each import creates a dataset. Reuse results while navigating or panning.
    if (!cache.has(dataset)) cache.set(dataset, {stats: summarize(dataset), pages: new Map()});
    const {stats, pages} = cache.get(dataset);
    const sort = Object.hasOwn(coreSortLabels, coreSort) ? coreSort : 'busy';
    const key = tab === 'core' ? 'core-' + sort : tab;
    if (!pages.has(key)) {
      const html = tab === 'core' ? coreReport(stats, sort) :
        tab === 'latency' ? latency(stats) : overview(stats, dataset.unaligned);
      pages.set(key, '<div class="pipeline-stats">' + html + '</div>');
    }
    return pages.get(key);
  }
  return {render, summarize};
})();
if (typeof window !== 'undefined') window.PipelineStats = PipelineStats;
if (typeof module !== 'undefined') module.exports = PipelineStats;
