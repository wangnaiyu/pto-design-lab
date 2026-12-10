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
  "data_level": "L1",
  "data_summary": "两次 FlashAttention 运行的流水图、核内指令和代码位置。Case 2 附 Python 源码与生成的 CCE 文件。",
  "generation_summary": "保留各次运行的时间块、泳道、流水连线、指令地址和代码映射。采集路径缩减为文件名，重复字段合并存储。浏览器按时间区间计算忙碌占比、同窗指令和间隙候选。",
  "generation": {
    "tool": "Python",
    "version": "pipeline-traces-2",
    "command": "python3 build_cases.py <capture-directory>"
  },
  "license": {
    "own": "页面适配与交互设计按本站 LICENSE 供浏览展示。",
    "third_party": "Python 源码及相关片段保留 Huawei 原声明，适用随附的 CANN Open Software License Agreement Version 2.0。第三方数据、生成代码和界面组件保留各自权利。"
  },
  "redistribution": {
    "decision": "approved",
    "basis": "提供者已确认这两组内置记录、代码和封面可在本条目公开展示。相关源码使用受随附的 CANN 协议约束。"
  },
  "review": {
    "decision": "approved",
    "reviewer": "wangnaiyu",
    "reviewed_at": "2026-12-10",
    "payload_digest": "92338c8f0b4e71137a5f289bb3c5c25ffc089731683823d861e9996434ba923f"
  }
}
---

# 流水图与指令图联动

本页用于学习面向华为 AI 处理器的算子开发和性能分析。在「性能统计」中点击通道，可定位耗时最长的流水任务。下方指令图对照同一子核、通道和时间窗口。进入「溯源」可查看 Python 源码、CCE 和位置索引。

## 两次运行

| 运行 | 流水任务数 | 流水连线数 | 指令任务数 | 代码范围 |
| --- | ---: | ---: | ---: | --- |
| Case 1 | 69,550 | 76,117 | 161,915 | 采集记录中的片段和位置 |
| Case 2 | 107,771 | 110,576 | 225,240 | 完整 Python 和 CCE 文件，含无映射行 |

每组分别读取 `pipeline.perfetto.json` 和 `trace.json`。内置包省去采集机路径及重复参数，保留两次运行各自的时序。Case 2 的 Python 文件摘要与采集记录一致。`call_kernel.cpp` 按文件名关联，采集未提供版本摘要。访客也可打开本地运行目录，文件在浏览器内解析。

执行域模式中，棕橙色实心块表示 MTE 或 FIXP 通道上的流水任务。虚线框标出较长的任务间隙。指令图用玫紫色标出按指令名称识别的同步等待。时间重叠和相同源码位置可用于查找相关事件，判断阻塞原因还需核对依赖关系和时钟。

## 来源与使用范围

- 两组运行记录由内容提供者授权在本条目中展示。此授权限于随页提供的数据和代码。
- Python 算子来自 [PyPTO](https://gitcode.com/cann/pypto)。源码及相关片段保留原有声明，使用和再分发须遵守 [CANN Open Software License Agreement Version 2.0 全文](CANN-LICENSE.txt)，包括第 2、3 节规定的用途限制。
- 界面复用 [PTO 设计系统](https://github.com/yinyucheng0601/pto-design-system)。本站原创内容的使用范围见 [LICENSE](../../LICENSE)。
