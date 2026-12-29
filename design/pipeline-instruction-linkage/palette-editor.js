// Edit a draft so cancel and Escape leave both timelines untouched.
function openPaletteEditor({mode, sections, choices, onApply}) {
  const draft = structuredClone(sections);
  const panel = document.createElement('dialog');
  panel.id = 'palette-editor';
  panel.className = 'graph-menu';
  panel.setAttribute('aria-labelledby', 'palette-title');
  panel.innerHTML = `
    <div class="lane-filter-titlebar">
      <h2 id="palette-title">管理配色</h2>
      <button type="button" class="btn btn-sm btn-ghost btn-icon" data-cancel aria-label="关闭配色管理">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>
      </button>
    </div>
    <div class="palette-body">
      <div class="segmented-control" role="group" aria-label="配色对象"></div>
      <div class="palette-grid"></div>
      <p class="palette-hint" aria-live="polite"></p>
    </div>
    <div class="lane-filter-actions">
      <button type="button" class="btn btn-sm btn-ghost" id="palette-reset">恢复本组默认</button>
      <button type="button" class="btn btn-sm" data-cancel>取消</button>
      <button type="button" class="btn btn-sm btn-solid" id="palette-apply">应用</button>
    </div>`;
  document.body.append(panel);
  const grid = panel.querySelector('.palette-grid');
  const hint = panel.querySelector('.palette-hint');
  const tabs = panel.querySelector('.segmented-control');
  const guide = '选中本组已用颜色时，两项会交换配色。黄色保留给 WAIT。';
  let section;
  function renderSection(id) {
    section = draft.find(s => s.id === id);
    for (const btn of tabs.children) {
      const active = btn.dataset.section === id;
      btn.setAttribute('aria-pressed', String(active));
      btn.classList.toggle('is-selected', active);
    }
    grid.replaceChildren();
    hint.textContent = guide;
    for (const row of section.rows) {
      const line = document.createElement('div');
      line.className = 'palette-row';
      const heading = document.createElement('span');
      heading.title = heading.textContent = row.label;
      line.append(heading);
      const cells = document.createElement('div');
      cells.className = 'palette-cells';
      cells.setAttribute('role', 'group');
      cells.setAttribute('aria-label', row.label);
      for (const {label, color} of choices) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-sm btn-icon btn-ghost';
        button.setAttribute('aria-label', row.label + ' · ' + label);
        button.dataset.color = color;
        button.title = label + ' · ' + color;
        const dot = document.createElement('span');
        dot.style.background = color;
        dot.style.color = window.PtoSwimlaneTaskPattern.readableTextColor(color);
        button.append(dot);
        button.onclick = () => {
          if (row.color === color) return;
          const other = section.rows.find(r => r.color === color);
          if (other) other.color = row.color;
          row.color = color;
          refresh();
          hint.textContent = other ? '已交换 ' + row.label + ' 和 ' + other.label + ' 的颜色。点击应用后生效。' : guide;
        };
        cells.append(button);
      }
      line.append(cells);
      grid.append(line);
    }
    refresh();
  }
  function refresh() {
    section.rows.forEach((row, i) => {
      for (const button of grid.children[i].querySelectorAll('button')) {
        const chosen = button.dataset.color === row.color;
        button.setAttribute('aria-pressed', String(chosen));
        button.firstChild.textContent = chosen ? '✓' : '';
      }
    });
  }
  for (const {id,label,rows} of draft) {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'btn btn-sm';
    tab.dataset.section = id;
    tab.textContent = label;
    tab.disabled = !rows.length;
    tab.onclick = () => renderSection(id);
    tabs.append(tab);
  }
  panel.querySelector('#palette-reset').onclick = () => {
    for (const row of section.rows) row.color = row.defaultColor;
    refresh();
    hint.textContent = section.label + '已恢复默认配色。点击应用后生效。';
  };
  for (const btn of panel.querySelectorAll('[data-cancel]')) btn.onclick = () => panel.close();
  panel.querySelector('#palette-apply').onclick = () => panel.close('apply');
  panel.onclose = () => {
    panel.remove();
    if (panel.returnValue === 'apply') onApply(draft);
  };
  renderSection(mode);
  panel.showModal();
  tabs.querySelector('[aria-pressed="true"]').focus();
}
