// Both canvases, the function tracks, the inspector and the legend share this
// encoding. Raw trace cname stays in the record and never implies a wait.
function createTimelineColors(pattern) {
  const choices = [
    ['蓝', '#5b8def'], ['橙', '#f2a23a'], ['紫', '#a97ae6'], ['青', '#38b8b2'],
    ['玫红', '#e46b8a'], ['绿', '#76b85a'], ['天蓝', '#43a3d9'], ['棕', '#c58b5f'],
  ].map(([label, color]) => ({label, color}));
  // A full-file import can expose more than the four functions in the presets.
  const extended = [
    ['靛蓝', '#4d70ba'], ['松绿', '#4a9568'], ['深紫', '#735bb4'],
    ['墨青', '#45a2ad'], ['紫红', '#b46494'], ['品红', '#d86ad9'],
  ].map(([label, color]) => ({label, color}));
  const palette = [...choices, ...extended].map(c => c.color);
  // Keep FA functions stable across trace orders. The picker and hardware
  // channels still use the original palette order.
  const functionDefaults = new Map([
    ['compute_qk', palette[0]], ['compute_pv', palette[2]],
    ['compute_p', palette[1]], ['compute_gu', palette[3]],
  ]);
  const wait = {label:'WAIT 同步等待', color:'#f1d95e'};
  const unknown = {label:'未映射', color:'#737d8c'};
  const shared = {label:'跨函数', color:'#949ead'};
  // Resolve interaction after the data color, without changing the palette.
  // Returning the same mapper for every segment also covers custom colors,
  // WAITs and short bars that bypass the rounded task renderer.
  const normal = color => color;
  function feedbackFor(target, hoverAmount, selectedAmount, gray) {
    const hover = color => pattern.mixHexColors(color, target, hoverAmount);
    const selected = color => pattern.mixHexColors(color, target, selectedAmount);
    const muted = () => gray;
    return (picked, pointed, unrelated) =>
      picked ? selected : pointed ? hover : unrelated ? muted : normal;
  }
  const feedback = {
    dark:feedbackFor('#ffffff', .13, .21, '#40434a'),
    light:feedbackFor('#000000', .11, .18, '#d9dce1'),
  };
  const heat = {
    danger: {label:'优先排查', color:'#e45878'},
    warning: {label:'关注', color:'#d99338'},
    normal: {label:'其他', color:'#737d8c'},
  };
  const channels = [
    ['CUBE', 'CUBE', 5], ['VECTOR', 'VECTOR', 2], ['MTE', 'MTE', 0],
    ['FIXP', 'FIXP', 1], ['SCALAR', 'SCALAR', 3], ['CTRL', '控制 / 调度', 4],
  ];
  const hardware = channels.map(([id,label,i]) => ({id, label, defaultColor:palette[i]}));
  const other = {id:'other', label:'其他通道', color:unknown.color};
  const hardwareById = new Map(hardware.map(row => [row.id, row]));
  const storageKey = 'pypto.pipeline-instruction.colors.v1';
  let saved = {};
  try {
    const value = JSON.parse(localStorage.getItem(storageKey));
    if (value && typeof value === 'object' && !Array.isArray(value)) saved = value;
  } catch {}
  let model, aligned, sources = [], sourceByName, owners, laneMap;
  const none = [];
  const sections = () => [
    {id:'source',label:'源码函数',rows:sources},
    {id:'engine',label:'硬件通道',rows:hardware},
  ];

  function restore() {
    for (const {id, rows} of sections()) {
      // Reserve explicit choices first. A new source scope cannot take a
      // previously assigned color just because it was added earlier in the file.
      const used = new Set();
      for (const row of rows) {
        const value = saved[id]?.[row.id];
        row.color = palette.includes(value) && !used.has(value) ? value : null;
        if (row.color) used.add(value);
      }
      for (const row of rows) {
        if (row.color) continue;
        row.color = !used.has(row.defaultColor) ? row.defaultColor :
          palette.find(c => !used.has(c)) || row.defaultColor;
        used.add(row.color);
      }
    }
    const map = pattern.createTaskColormap({
      laneKindColors:Object.fromEntries(hardware.map(row => [row.id, row.color])),
    });
    for (const row of hardware) row.color = map.colorForLaneKind(row.id);
  }

  function apply(next) {
    for (const {id,rows} of next) {
      if (rows.length) saved[id] = Object.fromEntries(rows.map(row => [row.id, row.color]));
    }
    restore();
    try { localStorage.setItem(storageKey, JSON.stringify(saved)); return true; }
    catch { return false; }
  }

  function channel(lane) {
    const pipe = String(lane.pipeName).toUpperCase();
    const key = /^MTE[123]?$/.test(pipe) ? 'MTE' : /^FIX(P|_.*)?$/.test(pipe) ? 'FIXP' :
      pipe === 'VEC' ? 'VECTOR' : hardwareById.has(pipe) ? pipe :
      ({AICCtrl:'CTRL', AICSched:'CTRL', MTEIn:'MTE', MTEOut:'MTE', AIC:'CUBE', AIV:'VECTOR'})[lane.kind];
    return hardwareById.get(key) || other;
  }

  function bind(run, index) {
    model = index;
    aligned = !run.unaligned;
    owners = new WeakMap();
    const names = model.groups.map(g => g.name);
    const automatic = names.filter(name => !functionDefaults.has(name));
    const reserved = new Set(names.map(name => functionDefaults.get(name)));
    const available = palette.filter(color => !reserved.has(color));
    sources = names.map(id => ({
      id, label:id,
      defaultColor:functionDefaults.get(id) ?? pattern.colorFromColormap(id, available, automatic),
    }));
    sourceByName = new Map(sources.map(row => [row.id, row]));
    laneMap = new Map([...run.masterLanes, ...(run.detail?.lanes || [])].map(l => [l.id, channel(l)]));
    restore();
  }

  function memberships(item, instruction) {
    const cached = owners.get(item);
    if (cached) return cached;
    let groups = none;
    const add = group => {
      if (group && !groups.includes(group)) groups = groups.length ? [...groups, group] : [group];
    };
    if (!instruction) {
      const refs = model.byTask.get(item);
      if (refs) for (const ref of refs) add(ref.group);
    } else if (model.reference) {
      add(model.reference(item)?.group);
    } else if (aligned && model.scopeAt) {
      add(model.scopeAt(item.sourceKey, item.fullSourceFile, item.sourceLine));
      for (const frame of item.callstack) add(model.scopeAt(frame.sourceKey, frame.fullPath, frame.line));
    }
    if (groups.length > 1) groups.sort((a,b) => a.start - b.start);
    owners.set(item, groups);
    return groups;
  }

  const source = group => sourceByName.get(group.name) || unknown;
  function key(item, instruction, mode) {
    if (item.isSyncWait) return wait;
    if (mode === 'engine') return laneMap.get(item.lane) || other;
    if (mode === 'heat') return heat[item.severity] || heat.normal;
    const groups = memberships(item, instruction);
    return groups.length > 1 ? shared : groups.length ? source(groups[0]) : unknown;
  }
  function describe(item, instruction, mode) {
    const entry = key(item, instruction, mode);
    if (entry === wait) return wait.label;
    if (entry === shared) return shared.label + ' · ' + memberships(item, instruction).map(g => g.name).join(' / ');
    if (entry === unknown) return instruction && !aligned ? '未映射 · 两图未对齐' : '未映射到流水函数';
    return ({source:'函数', engine:'通道', heat:'排查线索'})[mode] + ' · ' + entry.label;
  }

  function hardwareLegend(lanes) {
    const active = new Set(lanes.map(lane => laneMap.get(lane.id)));
    return [...hardware,other].filter(entry => active.has(entry));
  }
  function availableChoices() {
    return sources.length > choices.length || sections().some(s => s.rows.some(row =>
      extended.some(c => c.color === row.color))) ? [...choices, ...extended] : choices;
  }
  return {bind, apply, sections, availableChoices, wait, unknown, shared, heat, key, source, memberships, describe, hardwareLegend, feedback};
}
if (typeof module !== 'undefined') module.exports = createTimelineColors;
