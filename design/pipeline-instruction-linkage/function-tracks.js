// The legend and per-subcore bands share the full run's color domain.
function createFunctionLegend(chooseGroup) {
  const byId = id => document.getElementById(id);
  const host = byId('core-legend');
  const chips = new Map();
  function mount(index, hasPipeline) {
    const empty = !index.groups.length;
    byId('core-hint').title = index.tracks ? '色带显示文件记录的函数区间，短线标记各次调用的起点。' :
      '色带宽度表示关联切片覆盖的时间，底部短线标记切片起点。函数可重叠，空白表示没有可映射的切片。';
    byId('function-section').hidden = !hasPipeline || (empty && !!index.domain?.length);
    byId('core-hint').hidden = host.hidden = empty;
    const coverage = byId('function-coverage');
    coverage.hidden = !empty;
    coverage.textContent = '缺少可核对的函数映射';
    coverage.title = '仅使用与函数索引的文件路径和源码摘要相符的流水记录。';
    host.title = '已映射 ' + index.covered.toLocaleString() + ' / ' + index.total.toLocaleString() + ' 个切片';
    chips.clear();
    host.replaceChildren();
    for (const group of index.groups) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'btn btn-sm btn-ghost';
      chip.dataset.function = group.name;
      chip.title = group.name + ' · 查看所有子核全程关联的 ' + group.tasks.length.toLocaleString() + ' 个切片';
      const swatch = document.createElement('span');
      swatch.className = 'legend-swatch';
      chip.append(swatch, group.name);
      chip.onclick = () => chooseGroup(group);
      chip.onkeydown = e => {
        if (e.key === 'Escape' && chip.getAttribute('aria-pressed') === 'true') chooseGroup(null);
      };
      chips.set(group, chip);
      host.append(chip);
    }
  }
  function recolor(colorForGroup, showColors) {
    byId('core-hint').textContent = showColors ? '函数' : '筛选函数';
    for (const [group, chip] of chips) {
      chip.firstElementChild.hidden = !showColors;
      chip.firstElementChild.style.backgroundColor = colorForGroup(group);
    }
  }
  function select(active, associated) {
    for (const [group, chip] of chips) {
      const on = active === group;
      // A local call or row can refer to a function without selecting it globally.
      const linked = !on && associated === group;
      if (linked !== chip.hasAttribute('data-associated')) {
        if (linked) chip.dataset.associated = 'true';
        else chip.removeAttribute('data-associated');
      }
      if (chip.getAttribute('aria-pressed') !== String(on)) {
        chip.setAttribute('aria-pressed', String(on));
        chip.classList.toggle('is-selected', on);
      }
    }
  }
  return {mount, select, recolor};
}
