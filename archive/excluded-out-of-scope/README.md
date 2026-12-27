# 超纲题独立归档

本目录保存从线上题库移出的明确超纲题原始记录。归档记录包含题目、审核、映射、注册表和英文覆盖层信息，可用恢复脚本无损恢复。

## 分类统计

| 类别 | 题数 |
| --- | ---: |
| IPv6 明确不考细节（`ipv6-excluded-details`） | 1 |
| 移动 IP（`mobile-ip`） | 3 |
| 多播路由选择协议（`mrp-multicast-routing`） | 2 |
| TCP 快恢复 +3 MSS（`tcp-plus3-mss`） | 1 |
| 408/早期遗留琐碎细节（`trivial-408-or-legacy`） | 2 |

## 逐题摘要

| ID | 类别 | 原章节 | 理由 |
| --- | --- | ---: | --- |
| `cn-2-049` | `trivial-408-or-legacy` | 2 | 10BASE5/5-4-3 中继器级联历史细节，属于考纲明确跳过的早期以太网琐碎知识。 |
| `cn-3-096` | `trivial-408-or-legacy` | 3 | 10BASE5/10BASE2 同轴电缆最大段长历史细节，属于考纲明确跳过的早期介质标准细节。 |
| `cn-4-117` | `ipv6-excluded-details` | 4 | IPv6 路由器分片与 ICMPv6 Packet Too Big 细节，属于考纲明确不考的 ICMPv6/扩展细节。 |
| `cn-4-146` | `mrp-multicast-routing` | 4 | 多播路由转发与单播仿真时延比较，属于 4.5 多播路由选择协议细节。 |
| `cn-4-147` | `mrp-multicast-routing` | 4 | 多播路由环路避免机制，涉及多播转发树，属于 4.5 多播路由选择协议细节。 |
| `cn-4-150` | `mobile-ip` | 4 | 移动 IP 的代理发现、注册、隧道与路由机制，属于 4.6 移动 IP。 |
| `cn-4-151` | `mobile-ip` | 4 | 移动 IP 归属地址与转交地址的行为细节，属于 4.6 移动 IP。 |
| `cn-4-152` | `mobile-ip` | 4 | 移动 IP 跨网后的直接收发与三角路由行为，属于 4.6 移动 IP。 |
| `cn-5-064` | `tcp-plus3-mss` | 5 | 显式要求按 RFC 5681 快恢复 +3 MSS 口径计算，26-27 浙大计院明确不考该临时膨胀。 |

## 恢复

在仓库根目录运行 `python scripts/restore_excluded.py --list` 查看归档，使用 `--id <qid>`、`--category <cat>` 或 `--all` 恢复。先用 `--dry-run` 预览。恢复后脚本会重建并运行校验。
