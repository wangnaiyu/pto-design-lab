---
{
  "entry_id": "pipeline-instruction-linkage",
  "intent": "design",
  "source_kind": "derived",
  "sources": [
    "pipeline-traces",
    "https://gitcode.com/cann/pypto",
    "https://github.com/yinyucheng0601/pto-design-system"
  ],
  "data_level": "L2",
  "data_summary": "六组运行的脱敏投影及随附代码按 L1 登记。函数调用与指令的关联、流水切片内的函数分段、区间比较、端点显示调整及 Case 1 的虚线候选按 L2 推导。",
  "generation_summary": "核对合并记录的泳道、指令、片段和切片标识，保留原始时间与依赖方向。移除机器路径与地址，按文件摘要核对并摘录相关源码行。双文件记录按通道、时间和共同源码位置对照。",
  "generation": {
    "tool": "Python and Node.js",
    "version": "pipeline-traces-4",
    "command": "python3 build_cases.py <capture-directory>\nnode build_combined.cjs <combined-directory>"
  },
  "license": {
    "own": "页面适配与交互设计按本站 LICENSE 供浏览展示。",
    "third_party": "Python 源码及相关片段保留 Huawei 原声明，适用随附的 CANN Open Software License Agreement Version 2.0。第三方数据、生成代码和界面组件保留各自权利。"
  },
  "redistribution": {
    "decision": "approved",
    "basis": "内容提供者授权展示六组运行的脱敏投影及随附代码。此次更新函数分段着色和跨图联动，数据、代码摘录、封面及使用范围不变。"
  },
  "review": {
    "decision": "approved",
    "reviewer": "wangnaiyu",
    "reviewed_at": "2026-12-29",
    "payload_digest": "6f6c4c1843336fedb07772c3545fe2e7716688c06d5129a2d984581a9933e694"
  }
}
---

# 流水图与指令图联动

选择运行记录，点击子核名称展开流水通道，或点「全部展开」。选中一个流水切片，可以在右侧查看它包含的指令。点击下图的指令，两图会标出相同的时间范围。两图默认同步缩放，也可以切换到「独立探索」。

## 合并记录

四组运行使用 `pipeline.instructions.perfetto.json`。每次只加载选中的一组。表中的指令片段和依赖均按文件中的可见记录计数。

| 运行 | 流水切片 | 指令片段 | 指令依赖 |
| --- | ---: | ---: | ---: |
| Two Loop | 1,391 | 794 | 460 |
| Softmax | 364 | 213 | 79 |
| Large FA 4096 | 80,950 | 123,835 | 156,392 |
| Large FA 8192 | 261,043 | 415,749 | 374,881 |

函数条带来自文件里的调用记录。在 Two Loop 的 core0 AIV0 上，放大到 24.58 μs 附近，点击 `b_prep_lo` 的调用 #25，可查看 3 个流水切片和 4 条指令。点左侧函数名查看当前子核的全部调用，点底部图例跨子核查看同名函数。

按函数着色时，切片按成员指令的实际时段分段。选择一次调用后，共享流水切片保留各段原色，底线标出该调用对应的时段。调用按同一子核内的指令片段标识关联，指令可能在函数区间之外。多次调用重叠时可在右侧选择具体记录。

按子核、通道和切片 ID 对照两图。指令图按 `pypto.dependency` 记录的方向连线，流水图仅在两端能唯一归属到不同切片时显示对应关系。两图共用同一条依赖的编号。

以 Two Loop 为例，展开 core0 AIV0，放大到 23–34 μs，点击 VECTOR 上 24.58 μs 附近的指令。悬停在指向 MTE3 的连线上，可以看到 #24 的执行区间与方向。单击固定，点「只看两端」进入双通道视图。退出后回到之前的范围。

- 连线编号取自文件起止事件共用的 `id`。浏览位置会随筛选变化。
- 圆点表示前驱，箭头指向后继。文件时间标记超出指令区间时，空心圆标出调整过的端点，提示中保留文件时间。
- 间隔和重叠按两条指令的执行区间计算。部分指令来自工具重建，仅凭这些区间和标记无法确定硬件的等待时长或同步时刻。

## 双文件记录

Case 1 和 Case 2 各自使用 `pipeline.perfetto.json` 和 `trace.json`。这两组数据的函数色带表示相关流水切片覆盖的时段，无法确定单次调用。两次运行都没有记录直接的指令连线。用同一通道、重叠时间和共同源码位置对照流水与指令。

| 运行 | 流水任务数 | 流水连线数 | 指令任务数 | 代码范围 |
| --- | ---: | ---: | ---: | --- |
| Case 1 | 69,550 | 76,117 | 161,915 | 采集记录中的片段和位置 |
| Case 2 | 107,771 | 110,576 | 225,240 | 完整 Python 和 CCE 文件，含无映射行 |

仅 Case 1 保留虚线候选。按流水连线两端的操作、通道、时间交集和 Python 位置匹配，共 987 条候选，按有向指令对去重后为 973 对。候选只能用作排查线索。Case 2 可从流水切片查看关联指令和源码，不推断指令依赖。

## 来源与使用范围

- 内容提供者授权在本条目展示上述运行记录的脱敏投影和随页代码。四组合并记录仅保留有映射的源码行。也可选择本地运行目录，文件由浏览器在本机解析。
- Python 代码及摘录保留原权利声明。Copyright (c) 2026 Huawei Technologies Co., Ltd. 适用 [CANN Open Software License Agreement Version 2.0](CANN-LICENSE.txt)，包括第 2、3 节规定的用途限制。详见 [PyPTO](https://gitcode.com/cann/pypto)。
- 界面复用 [PTO 设计系统](https://github.com/yinyucheng0601/pto-design-system)。本站原创内容的使用范围见 [LICENSE](../../LICENSE)。
