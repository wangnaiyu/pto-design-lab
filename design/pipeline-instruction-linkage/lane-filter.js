// Filters use [pid, tid] from the trace, so channels with the same name on
// different subcores can be managed independently of expansion and zoom.
function createLaneFilter(onChange) {
  const lanes = new Map(), groups = new Map(), rows = new Map();
  const all = () => ({cores:new Set(groups.keys()), hidden:new Set()});
  let current = all(), draft, editing, trigger;
  const panel = document.createElement('dialog');
  panel.id = 'lane-filter-panel';
  panel.className = 'graph-menu';
  panel.setAttribute('aria-labelledby', 'lane-filter-title');
  panel.innerHTML = `
    <div class="lane-filter-titlebar">
      <h2 id="lane-filter-title">泳道管理</h2>
      <button type="button" class="btn btn-sm btn-ghost btn-icon" id="lane-filter-close" aria-label="关闭泳道管理" title="关闭">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>
      </button>
    </div>
    <div class="lane-filter-columns">
      <section aria-label="显示的子核">
        <div class="lane-filter-head">
          <h3>子核 <span id="lane-filter-count"></span></h3>
        </div>
        <div id="lane-core-list"></div>
      </section>
      <section aria-label="子核内的硬件泳道">
        <div class="lane-filter-head">
          <h3>硬件泳道</h3>
          <button type="button" class="btn btn-sm btn-ghost" id="lane-restore-pipes">恢复本核</button>
        </div>
        <div id="lane-pipe-list">
          <div id="lane-filter-scope"></div>
          <div id="lane-pipe-options"></div>
          <p id="lane-filter-hint"></p>
        </div>
      </section>
    </div>
    <div class="lane-filter-actions">
      <label><input type="checkbox" id="lane-select-all" aria-controls="lane-core-list">全选</label>
      <span id="lane-filter-summary" role="status"></span>
      <button type="button" class="btn btn-sm btn-ghost" id="lane-filter-cancel">取消</button>
      <button type="button" class="btn btn-sm" id="lane-filter-reset">全部重置</button>
      <button type="button" class="btn btn-sm btn-solid" id="lane-filter-apply">应用</button>
    </div>`;
  document.body.append(panel);
  const find = id => panel.querySelector('#' + id);
  const list = find('lane-core-list'), pipes = find('lane-pipe-options');
  const restore = find('lane-restore-pipes'), selectAll = find('lane-select-all');
  const apply = find('lane-filter-apply');

  function reset(dataset) {
    close();
    rows.clear();
    list.replaceChildren();
    pipes.replaceChildren();
    lanes.clear();
    groups.clear();
    editing = null;
    for (const [side, source] of [['master', dataset.masterLanes], ['detail', dataset.detail?.lanes || []]]) {
      for (const {id, coreGroup, pipeName, tid} of source) {
        if (!lanes.has(id)) {
          if (!groups.has(coreGroup)) groups.set(coreGroup, []);
          const lane = {id, coreGroup, name: pipeName || tid, tid};
          lanes.set(id, lane);
          groups.get(coreGroup).push(lane);
        }
        lanes.get(id)[side] = true;
      }
    }
    current = all();
  }

  function buildRows() {
    let previous;
    for (const [id, group] of groups) {
      const {physical, unit} = subcoreName(id);
      const name = [physical, unit].filter(Boolean).join(' ');
      const row = document.createElement('div');
      row.className = 'lane-filter-row';
      if (previous && previous !== physical) row.classList.add('lane-filter-next');
      previous = physical;
      row.innerHTML = `
        <input type="checkbox">
        <button type="button" class="lane-core-edit" aria-controls="lane-pipe-list">
          <span class="lane-core-name"></span>
          <span class="lane-core-count"></span>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>
        </button>
        <button type="button" class="btn btn-sm btn-ghost">只看</button>`;
      const input = row.querySelector('input');
      const [edit, only] = row.querySelectorAll('button');
      const count = edit.querySelector('.lane-core-count');
      input.dataset.filterCore = only.dataset.onlyCore = edit.dataset.editCore = id;
      input.setAttribute('aria-label', '显示 ' + name);
      edit.querySelector('.lane-core-name').textContent = name;
      only.setAttribute('aria-label', '只看 ' + name);
      edit.setAttribute('aria-label', '设置 ' + name + ' 的硬件泳道');
      input.onchange = () => {
        if (input.checked) draft.cores.add(id);
        else draft.cores.delete(id);
        update(id);
      };
      only.onclick = () => { draft.cores = new Set([id]); update(id); };
      edit.onclick = event => {
        update(id);
        if (event.detail === 0) pipes.querySelector('input:enabled')?.focus();
      };
      list.append(row);
      rows.set(id, {row, input, edit, count, name, group});
    }
  }

  function buildPipes({name, group}) {
    find('lane-filter-scope').textContent = name;
    find('lane-filter-scope').title = editing;
    pipes.replaceChildren();
    for (const lane of group) {
      const line = document.createElement('label');
      line.className = 'graph-menu-item';
      line.innerHTML = '<input type="checkbox"><span></span><small></small>';
      const input = line.querySelector('input');
      input.dataset.filterPipe = lane.name;
      input.dataset.core = editing;
      input.dataset.laneId = lane.id;
      const duplicate = group.some(other => other !== lane && other.name === lane.name && other.master === lane.master && other.detail === lane.detail);
      line.querySelector('span').textContent = lane.name + (duplicate ? ' · ' + lane.tid : '');
      line.querySelector('small').textContent = !lane.master ? '仅指令图' : !lane.detail ? '仅流水图' : '';
      input.onchange = () => {
        if (input.checked) draft.hidden.delete(lane.id);
        else draft.hidden.add(lane.id);
        update(editing);
      };
      pipes.append(line);
    }
    find('lane-pipe-list').scrollTop = 0;
  }

  function update(id) {
    const count = draft.cores.size;
    find('lane-filter-count').textContent = count + ' / ' + groups.size;
    selectAll.checked = count === groups.size;
    selectAll.indeterminate = count > 0 && count < groups.size;
    apply.disabled = !count;
    let displayed = 0;
    for (const [key, entry] of rows) {
      const {row, input, edit, group} = entry;
      input.checked = draft.cores.has(key);
      row.classList.toggle('is-selected', key === id);
      edit.setAttribute('aria-pressed', String(key === id));
      const n = input.checked ? group.filter(l => !draft.hidden.has(l.id)).length : 0;
      displayed += n;
      entry.count.textContent = '硬件 ' + n + '/' + group.length;
      edit.title = key + ' · 已显示 ' + n + ' / ' + group.length + ' 条硬件泳道';
    }
    find('lane-filter-summary').textContent = count ? '已隐藏 ' + (lanes.size - displayed) + ' 条硬件泳道' : '请至少选择一个子核';
    const scope = rows.get(id);
    if (editing !== id) {
      editing = id;
      buildPipes(scope);
    }
    // The parent gates visibility. Keep individual choices for re-selection.
    const enabled = draft.cores.has(id);
    const last = scope.group.filter(l => !draft.hidden.has(l.id)).length === 1;
    restore.disabled = !enabled;
    for (const input of pipes.querySelectorAll('input')) {
      const lane = lanes.get(input.dataset.laneId);
      input.checked = enabled && !draft.hidden.has(lane.id);
      input.disabled = !enabled || (last && input.checked);
      input.parentElement.title = !enabled ? '请先勾选本子核' :
        input.disabled ? '至少保留一条泳道，也可以取消选择整个子核' : id + ' / ' + lane.name;
    }
    find('lane-filter-hint').textContent = !enabled ? '勾选本子核后可设置硬件泳道。' :
      last ? '至少保留一条泳道，或取消选择整个子核。' : '仅对本子核生效。';
  }

  function open(coreGroup, anchor) {
    if (!groups.size || draft) return;
    trigger = anchor;
    draft = {cores:new Set(current.cores), hidden:new Set(current.hidden)};
    if (!rows.size) buildRows();
    const id = groups.has(coreGroup) ? coreGroup :
      draft.cores.has(editing) ? editing : draft.cores.values().next().value;
    update(id);
    trigger.setAttribute('aria-expanded', 'true');
    panel.showModal();
    const {row, edit} = rows.get(id);
    row.scrollIntoView({block:'nearest'});
    edit.focus({preventScroll:true});
  }

  function close() {
    if (!draft) return;
    draft = null;
    trigger.setAttribute('aria-expanded', 'false');
    panel.close();
    trigger.focus({preventScroll:true});
  }

  apply.onclick = () => {
    if (!draft.cores.size) return;
    const origin = trigger;
    current = draft;
    close();
    onChange();
    // Applying rebuilds the virtual rows. Hand focus to the replacement.
    const attr = origin.hasAttribute('data-detail-scope') ? 'detailScope' : 'scopeCore';
    const buttons = [...document.querySelectorAll('.lane-scope')].filter(b => b.getClientRects().length);
    const next = buttons.find(b => b.dataset[attr] === origin.dataset[attr] && b.dataset[attr] != null);
    if (!origin.isConnected || origin.hidden) (next || buttons[0])?.focus({preventScroll:true});
  };
  find('lane-filter-reset').onclick = () => { draft = all(); update(editing); };
  find('lane-filter-cancel').onclick = find('lane-filter-close').onclick = close;
  selectAll.onchange = () => {
    draft.cores = selectAll.checked ? new Set(groups.keys()) : new Set();
    update(editing);
  };
  restore.onclick = () => {
    for (const lane of groups.get(editing)) draft.hidden.delete(lane.id);
    update(editing);
  };
  panel.addEventListener('cancel', e => { e.preventDefault(); close(); });
  panel.addEventListener('click', e => {
    if (e.target !== panel) return;
    const {left, top, right, bottom} = panel.getBoundingClientRect();
    if (e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom) close();
  });
  panel.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.matches('input[type="checkbox"]')) {
      e.preventDefault();
      apply.click();
    }
  });

  function scopeButton(id, side) {
    const node = document.createElement('button');
    node.type = 'button';
    node.className = 'btn btn-sm btn-ghost lane-scope';
    if (id != null) node.dataset[side === 'detail' ? 'detailScope' : 'scopeCore'] = id;
    const hidden = groups.get(id)?.filter(l => current.hidden.has(l.id)).length || 0;
    node.title = '泳道管理' + (id != null ? ' · ' + id : '') + (hidden ? '，已隐藏 ' + hidden + ' 条' : '');
    node.setAttribute('aria-label', (side === 'detail' ? '指令图 ' : '流水图 ') + node.title);
    node.setAttribute('aria-haspopup', 'dialog');
    node.setAttribute('aria-controls', panel.id);
    node.setAttribute('aria-expanded', 'false');
    node.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M3 5h18M6 12h12M10 19h4"/></svg>';
    if (hidden) {
      node.classList.add('has-hidden');
      node.append(String(hidden));
    }
    node.onclick = () => open(id, node);
    return node;
  }

  return {
    reset, open, scopeButton,
    hasCore: id => current.cores.has(id),
    allows: id => current.cores.has(lanes.get(id)?.coreGroup) && !current.hidden.has(id),
    include(id) {
      const lane = lanes.get(id);
      if (!lane || current.cores.has(lane.coreGroup) && !current.hidden.has(id)) return false;
      current.cores.add(lane.coreGroup);
      current.hidden.delete(id);
      return true;
    },
    get active() { return current.cores.size !== groups.size || current.hidden.size > 0; },
    get cores() { return current.cores; },
    get hiddenCount() { return current.hidden.size; },
  };
}
