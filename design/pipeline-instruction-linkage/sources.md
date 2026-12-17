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
  "data_summary": "两组 FlashAttention 记录和随附代码沿用 L1 投影。函数范围、活动区间、指令匹配和依赖候选按 L2 推导。",
  "generation_summary": "从校验一致的 Python 源码提取函数行范围，按文件和行号映射切片。按子核合并同函数的活动区间，用流水连线两端的操作、同通道时间交集和共同源码行匹配指令。两端都能唯一定位且时序成立时才画候选虚线。",
  "generation": {
    "tool": "Python",
    "version": "pipeline-traces-3",
    "command": "python3 build_cases.py <capture-directory>"
  },
  "license": {
    "own": "页面适配与交互设计按本站 LICENSE 供浏览展示。",
    "third_party": "Python 源码及相关片段保留 Huawei 原声明，适用随附的 CANN Open Software License Agreement Version 2.0。第三方数据、生成代码和界面组件保留各自权利。"
  },
  "redistribution": {
    "decision": "approved",
    "basis": "沿用获准展示的两组记录、Python、CCE 与 CANN 协议。新增内容包括浏览器推导的依赖候选、联动操作与 Case 2 界面截图。"
  },
  "review": {
    "decision": "approved",
    "reviewer": "wangnaiyu",
    "reviewed_at": "2026-12-17",
    "payload_digest": "e4a48502b64d321427c97d4ca8ec65a7946af43c7c88257a305e5bc162e1e65f"
  }
}
---

# 流水图与指令图联动

本页用于学习面向华为 AI 处理器的算子开发和性能分析。从子核标题旁打开「泳道管理」，选择要对照的子核与硬件通道。点流水任务可在下图查看对应指令。两图默认同步平移和缩放，切换到「独立探索」后可保留上图的视野，单独放大下图。

## 两次运行

| 运行 | 流水任务数 | 流水连线数 | 指令任务数 | 代码范围 |
| --- | ---: | ---: | ---: | --- |
| Case 1 | 69,550 | 76,117 | 161,915 | 采集记录中的片段和位置 |
| Case 2 | 107,771 | 110,576 | 225,240 | 完整 Python 和 CCE 文件，含无映射行 |

每组分别读取 `pipeline.perfetto.json` 和 `trace.json`。内置包省去采集机路径及重复参数，保留两次运行各自的时序。Case 2 的 Python 文件摘要与采集记录一致。`call_kernel.cpp` 按文件名关联，采集未提供版本摘要。访客也可打开本地运行目录，文件在浏览器内解析。

## 如何读这三层

- 函数色带覆盖同一子核上引用该函数源码的流水切片。两组记录中的 Python 校验和一致，Case 1 只复用函数行范围。色带宽度按关联切片的时间并集绘制，无法由此推断一次函数调用的耗时。一个切片可以关联多个函数。
- 执行域模式用草绿、玫红和石板灰区分不同类型的流水任务。虚线框标出较长的任务间隙。黄色标出按指令名识别的 WAIT。
- 同一通道内时间重叠的指令分层排列。层数只反映排版所需的行数。指令与流水任务在同一子核、同一通道有正时长交集，且引用共同的 Python 源码行时，列入同源码行列表。采集没有提供逐条配对标识，判断阻塞原因还需核对时钟和依赖关系。

## 核对指令依赖

点「指令依赖」可逐对检查候选，右侧显示流水连线和源码位置。两组内置记录的指令图都没有直接连线。虚线来自流水连线两端的操作记录，匹配时要求同通道、时间有交集、Python 位置一致。先在全部记录中判断，再按所选泳道显示。隐藏一条泳道不会让有歧义的端点变成唯一匹配。

Case 1 和 Case 2 分别有 987 和 1,353 条流水连线满足条件，按有向指令对去重后分别为 973 和 1,339 对。虚线只能提示哪些指令值得一起核对，不能证明因果关系。两端的时间差也不能直接用作等待时长。时间轴锁定只同步视野，无法校准采集时钟。

## 来源与使用范围

- 两组运行记录由内容提供者授权在本条目中展示。此授权限于随页提供的数据和代码。
- Python 算子来自 [PyPTO](https://gitcode.com/cann/pypto)。源码及相关片段保留原有声明，使用和再分发须遵守 [CANN Open Software License Agreement Version 2.0 全文](CANN-LICENSE.txt)，包括第 2、3 节规定的用途限制。
- 界面复用 [PTO 设计系统](https://github.com/yinyucheng0601/pto-design-system)。本站原创内容的使用范围见 [LICENSE](../../LICENSE)。
