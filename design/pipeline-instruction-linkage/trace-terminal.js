// The IDE owns dock visibility. This view only queries the loaded trace.
function bindTraceTerminal(frame, read) {
  const toggle = frame.querySelector('[data-ide-toggle="terminal"]');
  const rail = frame.querySelector('#rail-btn-terminal');
  const input = frame.querySelector('#terminal-input');
  const log = frame.querySelector('#terminal-log');
  const history = [];
  let index = 0, draft = '';

  rail.addEventListener('click', () => toggle.click());
  frame.addEventListener('pto-ide-bottom-panel-change', ({detail}) => {
    const open = detail.mode === 'terminal';
    rail.classList.toggle('is-selected', open);
    rail.setAttribute('aria-expanded', String(open));
    rail.setAttribute('aria-pressed', String(open));
    if (open) input.focus({preventScroll:true});
  });
  frame.querySelector('[data-ide-close="terminal"]').addEventListener('click', () => toggle.focus());

  function query(command) {
    const {dataset, shownLanes, shownPipes} = read();
    switch (command) {
      case 'help':
        return 'ls     列出已加载的时间轴文件\nstats  显示任务总数和筛选后保留的泳道数\nclear  清空终端';
      case 'ls':
        if (dataset.combined) return dataset.masterFileName;
        return [!dataset.master.empty && dataset.masterFileName, dataset.detailFileName]
          .filter(Boolean).join('\n') || '尚未加载时间轴文件';
      case 'stats':
        return [
          '流水任务 ' + dataset.masterTasks.length.toLocaleString('en-US') +
            '   泳道 ' + shownLanes.length + '/' + dataset.masterLanes.length,
          '指令任务 ' + (dataset.instructionData.__ALL__?.length ?? 0).toLocaleString('en-US') +
            '   泳道 ' + shownPipes.length + '/' + (dataset.detail?.lanes.length || 0),
          ...(dataset.combined ? [
            '函数切片 ' + dataset.functionTasks.length.toLocaleString('en-US') +
              '   函数泳道总数 ' + dataset.functionLanes.length,
            '指令依赖 ' + dataset.instructionFlows.length.toLocaleString('en-US') +
              '   未匹配区间 ' + dataset.gaps.length.toLocaleString('en-US'),
          ] : []),
        ].join('\n');
      default:
        return '此终端仅支持当前运行的只读查询。输入 help 查看命令。';
    }
  }

  input.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      if (index === history.length) draft = input.value;
      index = Math.max(0, Math.min(history.length, index + (event.key === 'ArrowUp' ? -1 : 1)));
      input.value = history[index] ?? draft;
      input.setSelectionRange(input.value.length, input.value.length);
      return;
    }
    if (event.key !== 'Enter') return;
    const command = input.value.trim();
    if (!command) return;
    input.value = draft = '';
    history.push(command);
    index = history.length;
    if (command === 'clear') log.replaceChildren();
    else {
      const result = document.createElement('div');
      result.textContent = 'pypto > ' + command + '\n' + query(command);
      log.append(result);
    }
    log.parentElement.scrollTop = log.parentElement.scrollHeight;
  });
}
