// The legend and per-subcore bands share the full run's color domain.
function createFunctionLegend(chooseGroup) {
  const byId = id => document.getElementById(id);
  const host = byId('core-legend');
  const chips = new Map();
  function mount(index, hasPipeline) {
    const empty = !index.groups.length;
    byId('function-section').hidden = !hasPipeline || (empty && !!index.domain?.length);
    byId('core-hint').hidden = host.hidden = empty;
    const coverage = byId('function-coverage');
    coverage.hidden = !empty;
    coverage.textContent = '缺少可核对的函数映射';
    coverage.title = '仅使用与函数索引的文件路径和源码摘要相符的流水记录。';
    host.title = '已映射 ' + index.covered.toLocaleString() + ' / ' + index.total.toLocaleString() + ' 个切片';
    chips.clear();
    host.replaceChildren();
    const domain = index.domain || index.groups.map(g => g.name);
    for (const group of index.groups) {
      group.color = window.PtoSwimlaneTaskPattern.colorFromColormap(group.name, undefined, domain);
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'btn btn-sm btn-ghost';
      chip.dataset.function = group.name;
      chip.title = group.name + ' · 查看全程关联的 ' + group.tasks.length.toLocaleString() + ' 个切片';
      const swatch = document.createElement('span');
      swatch.className = 'legend-swatch';
      swatch.style.background = group.color;
      chip.append(swatch, group.name);
      chip.onclick = () => chooseGroup(group);
      chip.onkeydown = e => {
        if (e.key === 'Escape' && chip.getAttribute('aria-pressed') === 'true') chooseGroup(null);
      };
      chips.set(group, chip);
      host.append(chip);
    }
  }
  function select(active) {
    for (const [group, chip] of chips) {
      const on = active === group;
      if (chip.getAttribute('aria-pressed') !== String(on)) {
        chip.setAttribute('aria-pressed', String(on));
        chip.classList.toggle('is-selected', on);
      }
    }
  }
  return {mount, select};
}
