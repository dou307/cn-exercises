"""Generate crisp, self-contained SVG answer diagrams and data/answer-diagrams.json."""
from __future__ import annotations

import html
import json
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "app" / "assets" / "diagrams"
MANIFEST_PATH = ROOT / "data" / "answer-diagrams.json"

FONT_SANS = "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', 'Segoe UI', Roboto, sans-serif"
FONT_MONO = "'JetBrains Mono', 'Cascadia Code', Consolas, monospace"

C = {
    "bg": "#ffffff",
    "panel": "#f8fafc",
    "border": "#cbd5e1",
    "grid": "#e2e8f0",
    "ink": "#0f172a",
    "muted": "#475569",
    "sub": "#64748b",
    "blue": "#2563eb",
    "blue_fill": "#dbeafe",
    "blue_dark": "#1e40af",
    "teal": "#0d9488",
    "teal_fill": "#ccfbf1",
    "teal_dark": "#115e59",
    "amber": "#d97706",
    "amber_fill": "#fef3c7",
    "amber_dark": "#92400e",
    "red": "#dc2626",
    "red_fill": "#fee2e2",
    "red_dark": "#991b1b",
    "purple": "#7c3aed",
    "purple_fill": "#ede9fe",
    "purple_dark": "#5b21b6",
    "green": "#16a34a",
    "green_fill": "#dcfce7",
    "green_dark": "#166534",
}


def esc(s: str) -> str:
    return html.escape(str(s), quote=True)


def svg_wrap(w: int, h: int, title: str, body: str, defs: str = "") -> str:
    default_defs = f"""
    <marker id="arr-blue" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
      <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="{C['blue']}"/>
    </marker>
    <marker id="arr-teal" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
      <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="{C['teal']}"/>
    </marker>
    <marker id="arr-red" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
      <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="{C['red']}"/>
    </marker>
    <marker id="arr-amber" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
      <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="{C['amber']}"/>
    </marker>
    <marker id="arr-ink" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
      <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="{C['ink']}"/>
    </marker>
    <marker id="arr-purple" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
      <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="{C['purple']}"/>
    </marker>
    """
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}" role="img" aria-label="{esc(title)}">\n'
        f"  <title>{esc(title)}</title>\n"
        f"  <defs>{default_defs}{defs}</defs>\n"
        f'  <rect x="0" y="0" width="{w}" height="{h}" rx="10" fill="{C["bg"]}"/>\n'
        f'  <g font-family="{FONT_SANS}" fill="{C["ink"]}">\n'
        f"{body}\n"
        f"  </g>\n"
        f"</svg>\n"
    )


def header_block(w: int, title: str, subtitle: str = "") -> str:
    out = [f'    <text x="24" y="30" font-size="16" font-weight="700" fill="{C["ink"]}">{esc(title)}</text>']
    if subtitle:
        out.append(f'    <text x="24" y="50" font-size="12" fill="{C["muted"]}">{esc(subtitle)}</text>')
    out.append(f'    <line x1="24" y1="{60 if subtitle else 42}" x2="{w - 24}" y2="{60 if subtitle else 42}" stroke="{C["grid"]}" stroke-width="1"/>')
    return "\n".join(out)


def box(x: float, y: float, w: float, h: float, fill: str, stroke: str, rx: int = 6, sw: float = 1.4, dash: str = "") -> str:
    da = f' stroke-dasharray="{dash}"' if dash else ""
    return f'    <rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" rx="{rx}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"{da}/>'


def txt(x: float, y: float, s: str, size: int = 12, weight: str = "400", fill: str = C["ink"], anchor: str = "start", mono: bool = False) -> str:
    ff = f' font-family="{FONT_MONO}"' if mono else ""
    return f'    <text x="{x:.1f}" y="{y:.1f}" font-size="{size}" font-weight="{weight}" fill="{fill}" text-anchor="{anchor}"{ff}>{esc(s)}</text>'


def line(x1: float, y1: float, x2: float, y2: float, stroke: str = C["border"], sw: float = 1.4, dash: str = "", marker: str = "") -> str:
    da = f' stroke-dasharray="{dash}"' if dash else ""
    mk = f' marker-end="url(#{marker})"' if marker else ""
    return f'    <line x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}" stroke="{stroke}" stroke-width="{sw}"{da}{mk}/>'


# ==============================================================================
# 1. cn-2-050: Packet Switching 5-Stage Pipeline Gantt Chart
# ==============================================================================
def make_gantt_cn_2_050() -> str:
    w, h = 840, 445
    parts = [header_block(w, "分组交换流水线甘特图（时空图）", "链路速率 10 Mb/s · 链路传播时延 20 μs · 交换机 S 存储转发等待 35 μs")]

    # Case (1): Single 10000-bit packet (0 -> 2075 us)
    x0, x1 = 132, 804
    scale = (x1 - x0) / 2150.0
    def tx(t: float) -> float:
        return x0 + t * scale

    parts.append(txt(24, 84, "(1) 单个 10000 bit 分组（总耗时 2075 μs）", 13, "700", C["blue_dark"]))
    # Axis line & ticks for case 1
    y_bar1 = 94
    bh1 = 30
    # Draw sequential bar segments (scale exaggerated only minimally? No, keep true linear scale + callout tags for short 20/35 us!)
    segs1 = [
        (0, 1000, C["blue_fill"], C["blue"], "A 发送 1000 μs"),
        (1000, 1020, C["teal_fill"], C["teal"], ""),
        (1020, 1055, C["amber_fill"], C["amber"], ""),
        (1055, 2055, C["purple_fill"], C["purple"], "S 发送 1000 μs"),
        (2055, 2075, C["teal_fill"], C["teal"], ""),
    ]
    parts.append(txt(24, y_bar1 + 20, "单分组 P", 12, "600", C["muted"]))
    for s, e, fill, stroke, label in segs1:
        parts.append(box(tx(s), y_bar1, max(3.5, tx(e) - tx(s)), bh1, fill, stroke, rx=3, sw=1.3))
        if label:
            parts.append(txt((tx(s) + tx(e)) / 2, y_bar1 + 19, label, 11.5, "600", stroke, "middle"))
    # Callouts for 20 / 35 / 20 us
    parts.append(txt(tx(1010), y_bar1 - 5, "A→S 20", 10, "600", C["teal_dark"], "middle"))
    parts.append(txt(tx(1055) + 46, y_bar1 + bh1 + 14, "S 等待 35", 10, "600", C["amber_dark"], "start"))
    parts.append(line(tx(1038), y_bar1 + bh1, tx(1055) + 42, y_bar1 + bh1 + 10, C["amber"], 1))
    parts.append(txt(tx(2065), y_bar1 - 5, "20", 10, "600", C["teal_dark"], "middle"))
    for t_val, y_off, anchor in [(0, 14, "middle"), (1000, 14, "end"), (1055, 28, "middle"), (2075, 14, "middle")]:
        parts.append(line(tx(t_val), y_bar1 + bh1, tx(t_val), y_bar1 + bh1 + 5, C["sub"], 1))
        parts.append(txt(tx(t_val), y_bar1 + bh1 + y_off + 2, f"{t_val}", 10, "600" if t_val == 2075 else "400", C["red_dark"] if t_val == 2075 else C["muted"], anchor, True))
    parts.append(txt(tx(2075) + 2, y_bar1 + 19, "2075 μs", 11, "700", C["red_dark"], "start", True))

    # Divider
    parts.append(line(24, 162, w - 24, 162, C["grid"], 1, "4 4"))

    # Case (2): Two 5000-bit packets in 5 pipeline stages (0 -> 1575 us)
    parts.append(txt(24, 186, "(2) 两个 5000 bit 分组流水线甘特图（5 个流水段，总耗时 1575 μs）", 13, "700", C["teal_dark"]))
    scale2 = (x1 - x0) / 1650.0
    def tx2(t: float) -> float:
        return x0 + t * scale2

    stages = [
        ("① A 发送 (500μs)", 202),
        ("② A→S 传播 (20μs)", 242),
        ("③ S 等待 (35μs)", 282),
        ("④ S 发送 (500μs)", 322),
        ("⑤ S→B 传播 (20μs)", 362),
    ]
    # Vertical reference gridlines at key timestamps
    key_ts = [0, 500, 520, 555, 1000, 1020, 1055, 1555, 1575]
    for t_val in key_ts:
        is_end = t_val == 1575
        parts.append(line(tx2(t_val), 198, tx2(t_val), 394, C["red"] if is_end else C["grid"], 1.4 if is_end else 1, "" if is_end else "3 3"))

    # Lane backgrounds & labels
    for name, ly in stages:
        parts.append(box(x0, ly, x1 - x0, 28, C["panel"], C["grid"], rx=4, sw=0.8))
        parts.append(txt(24, ly + 18, name, 11.5, "600", C["ink"]))

    # P1 blocks (blue) & P2 blocks (teal)
    p1_blocks = [
        (0, 0, 500, "分组 1 (0–500)"),
        (1, 500, 520, "P1"),
        (2, 520, 555, "P1"),
        (3, 555, 1055, "分组 1 (555–1055)"),
        (4, 1055, 1075, "P1"),
    ]
    p2_blocks = [
        (0, 500, 1000, "分组 2 (500–1000)"),
        (1, 1000, 1020, "P2"),
        (2, 1020, 1055, "P2"),
        (3, 1055, 1555, "分组 2 (1055–1555)"),
        (4, 1555, 1575, "P2"),
    ]
    for lane_idx, s, e, lbl in p1_blocks:
        ly = stages[lane_idx][1] + 2
        bw = max(14, tx2(e) - tx2(s))
        parts.append(box(tx2(s), ly, bw, 24, C["blue_fill"], C["blue"], rx=4, sw=1.4))
        parts.append(txt(tx2(s) + bw / 2, ly + 16, lbl, 10.5 if len(lbl) > 4 else 10, "700", C["blue_dark"], "middle"))
    for lane_idx, s, e, lbl in p2_blocks:
        ly = stages[lane_idx][1] + 2
        bw = max(14, tx2(e) - tx2(s))
        parts.append(box(tx2(s), ly, bw, 24, C["teal_fill"], C["teal"], rx=4, sw=1.4))
        parts.append(txt(tx2(s) + bw / 2, ly + 16, lbl, 10.5 if len(lbl) > 4 else 10, "700", C["teal_dark"], "middle"))

    # Bottom time axis
    parts.append(line(x0, 396, x1, 396, C["ink"], 1.4, "", "arr-ink"))
    tick_offsets = [
        (0, 412, "middle"),
        (500, 412, "end"),
        (520, 427, "middle"),
        (555, 412, "start"),
        (1000, 412, "end"),
        (1020, 427, "middle"),
        (1055, 412, "start"),
        (1555, 427, "end"),
        (1575, 412, "start"),
    ]
    for t_val, ty, anchor in tick_offsets:
        parts.append(line(tx2(t_val), 393, tx2(t_val), 399, C["ink"], 1.2))
        col = C["red_dark"] if t_val == 1575 else C["muted"]
        wt = "700" if t_val == 1575 else "500"
        parts.append(txt(tx2(t_val), ty, str(t_val), 10.5, wt, col, anchor, True))
    parts.append(txt(x1 + 4, 400, "μs", 11, "600", C["muted"]))

    # Legend
    parts.append(box(510, 174, 14, 12, C["blue_fill"], C["blue"], rx=2, sw=1.2))
    parts.append(txt(530, 184, "分组 1（末比特 1075 μs 到 B）", 11, "500", C["muted"]))
    parts.append(box(690, 174, 14, 12, C["teal_fill"], C["teal"], rx=2, sw=1.2))
    parts.append(txt(710, 184, "分组 2（1575 μs 完）", 11, "500", C["muted"]))

    return svg_wrap(w, h, "cn-2-050 分组交换流水线甘特图", "\n".join(parts))


# ==============================================================================
# 2. cn-1-014: Message Switching vs Packet Switching Gantt Chart
# ==============================================================================
def make_gantt_cn_1_014() -> str:
    w, h = 820, 330
    parts = [header_block(w, "报文交换 vs 分组交换甘特对比图", "路径：甲 → 路由器 R → 乙（两段 10 Mb/s 链路，总数据 8 Mb，忽略传播时延与首部）")]
    x0, x1 = 150, 770
    scale = (x1 - x0) / 1700.0
    def tx(t: float) -> float:
        return x0 + t * scale

    # Grid
    for t_val in [0, 400, 800, 1200, 1600]:
        parts.append(line(tx(t_val), 80, tx(t_val), 282, C["grid"], 1, "3 3"))

    # Section A: Message switching
    parts.append(txt(24, 92, "一、报文交换（总耗时 1600 ms）", 12.5, "700", C["amber_dark"]))
    parts.append(txt(24, 121, "链路1: 甲 → R", 11.5, "600", C["muted"]))
    parts.append(txt(24, 157, "链路2: R → 乙", 11.5, "600", C["muted"]))
    parts.append(box(tx(0), 102, tx(800) - tx(0), 26, C["amber_fill"], C["amber"], rx=4))
    parts.append(txt(tx(400), 119, "整报文 8 Mb（发送时延 800 ms）", 11.5, "700", C["amber_dark"], "middle"))
    parts.append(box(tx(800), 138, tx(1600) - tx(800), 26, C["amber_fill"], C["amber"], rx=4))
    parts.append(txt(tx(1200), 155, "R 收齐后转发 8 Mb（800 ms）", 11.5, "700", C["amber_dark"], "middle"))
    parts.append(line(tx(800), 128, tx(800), 138, C["amber"], 1.5, "", "arr-amber"))
    parts.append(txt(tx(1600) + 6, 155, "1600 ms", 11.5, "700", C["red_dark"], "start", True))

    parts.append(line(24, 178, w - 24, 178, C["grid"], 1, "4 4"))

    # Section B: Packet switching (800 packets, r = 1 ms each)
    parts.append(txt(24, 200, "二、分组交换（800 个 10 kb 分组，单段 r = 1 ms，总耗时 801 ms）", 12.5, "700", C["blue_dark"]))
    parts.append(txt(24, 229, "链路1: 甲 → R", 11.5, "600", C["muted"]))
    parts.append(txt(24, 265, "链路2: R → 乙", 11.5, "600", C["muted"]))
    parts.append(box(tx(0), 210, tx(800) - tx(0), 26, C["blue_fill"], C["blue"], rx=4))
    parts.append(txt(tx(400), 227, "P1, P2, …, P800 连续发送（0 → 800 ms）", 11.5, "700", C["blue_dark"], "middle"))
    # Slight visual shift for r=1ms so pipeline stagger is clearly visible
    shift_px = 14
    parts.append(box(tx(0) + shift_px, 246, tx(800) - tx(0), 26, C["teal_fill"], C["teal"], rx=4))
    parts.append(txt(tx(400) + shift_px, 263, "P1, P2, …, P800 流水线转发（1 → 801 ms）", 11.5, "700", C["teal_dark"], "middle"))
    parts.append(txt(tx(800) + shift_px + 8, 263, "801 ms（错位 +1 ms）", 11.5, "700", C["teal_dark"], "start"))

    # Time axis
    parts.append(line(x0, 286, x1 + 12, 286, C["ink"], 1.4, "", "arr-ink"))
    for t_val in [0, 400, 800, 1200, 1600]:
        parts.append(line(tx(t_val), 282, tx(t_val), 290, C["ink"], 1.2))
        parts.append(txt(tx(t_val), 306, f"{t_val} ms", 11, "600", C["muted"], "middle", True))
    return svg_wrap(w, h, "cn-1-014 报文交换与分组交换甘特对比图", "\n".join(parts))


# ==============================================================================
# 3. cn-1-013: 3-Hop Packet Switching Pipeline Gantt Chart
# ==============================================================================
def make_gantt_cn_1_013() -> str:
    w, h = 820, 300
    parts = [header_block(w, "三跳存储转发分组交换流水线甘特图", "1000 个分组（每组 1000 B = 20 B 头 + 980 B 数据），100 Mb/s 链路，单段 r = 0.08 ms")]
    x0, x1 = 152, 760
    bar_w = 480
    step = 34  # visual stagger representing r = 0.08 ms
    lanes = [
        ("链路 1: H1 → S1", 92, C["blue_fill"], C["blue"], C["blue_dark"], "0 → 80.00 ms"),
        ("链路 2: S1 → S2", 142, C["teal_fill"], C["teal"], C["teal_dark"], "0.08 → 80.08 ms"),
        ("链路 3: S2 → H2", 192, C["purple_fill"], C["purple"], C["purple_dark"], "0.16 → 80.16 ms"),
    ]
    for i, (label, ly, fill, stroke, dark, span) in enumerate(lanes):
        sx = x0 + i * step
        parts.append(txt(24, ly + 20, label, 12, "600", C["ink"]))
        parts.append(box(sx, ly, bar_w, 30, fill, stroke, rx=5))
        # Draw first 2 and last packet slices to show discrete packets
        parts.append(line(sx + 34, ly, sx + 34, ly + 30, stroke, 1, "2 2"))
        parts.append(line(sx + 68, ly, sx + 68, ly + 30, stroke, 1, "2 2"))
        parts.append(line(sx + bar_w - 42, ly, sx + bar_w - 42, ly + 30, stroke, 1, "2 2"))
        parts.append(txt(sx + 17, ly + 19, "P1", 10.5, "700", dark, "middle"))
        parts.append(txt(sx + 51, ly + 19, "P2", 10.5, "700", dark, "middle"))
        parts.append(txt(sx + bar_w / 2 + 12, ly + 19, f"… 共 1000 个分组（{span}）…", 11.5, "600", dark, "middle"))
        parts.append(txt(sx + bar_w - 21, ly + 19, "P1000", 10, "700", dark, "middle"))
        if i < 2:
            parts.append(line(sx + 34, ly + 30, sx + 34, ly + 50, stroke, 1.3, "", "arr-ink"))

    # End marker & formula callout
    end_x = x0 + 2 * step + bar_w
    parts.append(line(end_x, 84, end_x, 246, C["red"], 1.5, "4 3"))
    parts.append(txt(end_x, 264, "总耗时 = 80 + 2 × 0.08 = 80.16 ms", 12, "700", C["red_dark"], "end"))
    parts.append(txt(x0, 264, "流水线公式：T = 3r + (1000 − 1)r = 1002 × 0.08 ms", 12, "600", C["muted"], "start"))
    return svg_wrap(w, h, "cn-1-013 三跳分组交换流水线甘特图", "\n".join(parts))


# ==============================================================================
# 4. zju-hjs-hw4-02: Manchester Encoding Waveform for 0001110101
# ==============================================================================
def make_waveform_manchester() -> str:
    w, h = 840, 290
    bits = "0001110101"
    parts = [header_block(w, "Manchester 编码波形图（比特流：0001110101）", "采用题解约定：0 = 低→高（上升跳变），1 = 高→低（下降跳变）；每比特中点必有一次跳变")]

    x0 = 96
    bw = 68  # width per bit
    y_hi, y_mid, y_lo = 114, 152, 190
    x_end = x0 + len(bits) * bw

    # Level labels
    parts.append(txt(x0 - 12, y_hi + 4, "+V (高)", 11.5, "600", C["muted"], "end"))
    parts.append(txt(x0 - 12, y_mid + 4, "0", 11.5, "600", C["sub"], "end"))
    parts.append(txt(x0 - 12, y_lo + 4, "−V (低)", 11.5, "600", C["muted"], "end"))
    parts.append(line(x0, y_mid, x_end + 10, y_mid, C["border"], 1, "4 3"))

    # Bit grid & bit labels
    for i, b in enumerate(bits):
        bx = x0 + i * bw
        parts.append(box(bx, 76, bw, 24, C["blue_fill"] if b == "1" else C["teal_fill"], C["blue"] if b == "1" else C["teal"], rx=4, sw=1))
        parts.append(txt(bx + bw / 2, 93, b, 13.5, "700", C["blue_dark"] if b == "1" else C["teal_dark"], "middle", True))
        parts.append(line(bx, 102, bx, 210, C["border"], 1.1, "4 3"))
        parts.append(line(bx + bw / 2, 106, bx + bw / 2, 206, C["grid"], 1, "2 2"))
        parts.append(txt(bx + bw / 2, 224, f"b{i+1}", 10.5, "500", C["sub"], "middle", True))
    parts.append(line(x_end, 102, x_end, 210, C["border"], 1.1, "4 3"))

    # Build waveform polyline: 0 => (lo -> hi), 1 => (hi -> lo)
    pts: list[tuple[float, float]] = []
    for i, b in enumerate(bits):
        bx = x0 + i * bw
        mid = bx + bw / 2
        y1, y2 = (y_lo, y_hi) if b == "0" else (y_hi, y_lo)
        if pts and pts[-1][1] != y1:
            pts.append((bx, y1))  # vertical boundary transition
        elif not pts:
            pts.append((bx, y1))
        pts.append((mid, y1))
        pts.append((mid, y2))
        pts.append((bx + bw, y2))

    d = "M " + " L ".join(f"{px:.1f} {py:.1f}" for px, py in pts)
    parts.append(f'    <path d="{d}" fill="none" stroke="{C["blue"]}" stroke-width="3" stroke-linejoin="miter" stroke-linecap="square"/>')

    # Mid-bit transition arrowheads to emphasize 0(↑) vs 1(↓)
    for i, b in enumerate(bits):
        mid = x0 + i * bw + bw / 2
        if b == "0":
            parts.append(f'    <polygon points="{mid:.1f},{y_mid - 7} {mid - 5:.1f},{y_mid + 4} {mid + 5:.1f},{y_mid + 4}" fill="{C["teal"]}"/>')
        else:
            parts.append(f'    <polygon points="{mid:.1f},{y_mid + 7} {mid - 5:.1f},{y_mid - 4} {mid + 5:.1f},{y_mid - 4}" fill="{C["blue_dark"]}"/>')

    # Legend / convention note
    parts.append(box(24, 240, w - 48, 36, C["panel"], C["grid"], rx=6, sw=1))
    parts.append(txt(38, 262, "读图提示：绿三角 ↑（低→高）= 0，蓝三角 ↓（高→低）= 1；连续相同比特（如 000、111）在比特边界处自动复位跳变。", 11.5, "500", C["muted"]))
    return svg_wrap(w, h, "zju-hjs-hw4-02 Manchester 编码波形图", "\n".join(parts))


# ==============================================================================
# 5. cn-3-050: Selective Repeat Window Overlap Diagram (W_T=6, W_R=3, 3-bit)
# ==============================================================================
def make_sr_overlap_cn_3_050() -> str:
    w, h = 820, 355
    parts = [header_block(w, "选择重传（SR）新旧窗口重叠示意（3 bit 序号，W_T = 6，W_R = 3）", "条件 W_T + W_R = 9 > 2³ = 8 违反安全约束，导致接收方无法区分重传旧帧 0 与新帧 0")]

    seqs = [0, 1, 2, 3, 4, 5, 6, 7, 0, 1, 2, 3]
    x0 = 152
    cw = 52

    # Sender window row
    parts.append(txt(24, 114, "发送方窗口", 12.5, "700", C["blue_dark"]))
    parts.append(txt(24, 132, "(W_T = 6，未收 ACK)", 11, "500", C["muted"]))
    parts.append(box(x0 - 4, 88, 6 * cw + 8, 56, C["blue_fill"], C["blue"], rx=8, sw=1.8))
    parts.append(txt(x0 + 3 * cw, 82, "旧发送窗口 [0, 1, 2, 3, 4, 5]（全发后等待确认）", 11, "700", C["blue_dark"], "middle"))

    # Receiver window row
    parts.append(txt(24, 206, "接收方窗口", 12.5, "700", C["teal_dark"]))
    parts.append(txt(24, 224, "(W_R = 3，已收 0–5)", 11, "500", C["muted"]))
    parts.append(box(x0 + 6 * cw - 4, 180, 3 * cw + 8, 56, C["teal_fill"], C["teal"], rx=8, sw=1.8))
    parts.append(txt(x0 + 7.5 * cw, 254, "新接收窗口向前滑动至 [6, 7, 0]", 11, "700", C["teal_dark"], "middle"))

    # Draw sequence cells on both rows
    for idx, num in enumerate(seqs):
        cx = x0 + idx * cw
        # Sender cell
        s_in = idx < 6
        s_fill = "#ffffff" if s_in else C["panel"]
        s_stroke = C["red"] if idx == 0 else (C["blue"] if s_in else C["border"])
        parts.append(box(cx + 4, 98, cw - 8, 36, C["red_fill"] if idx == 0 else s_fill, s_stroke, rx=5, sw=1.8 if idx == 0 else 1.2))
        parts.append(txt(cx + cw / 2, 121, str(num), 14, "700" if s_in else "500", C["red_dark"] if idx == 0 else (C["blue_dark"] if s_in else C["sub"]), "middle", True))
        # Receiver cell
        r_in = 6 <= idx <= 8
        r_fill = C["red_fill"] if idx == 8 else ("#ffffff" if r_in else C["panel"])
        r_stroke = C["red"] if idx == 8 else (C["teal"] if r_in else C["border"])
        parts.append(box(cx + 4, 190, cw - 8, 36, r_fill, r_stroke, rx=5, sw=1.8 if idx == 8 else 1.2))
        parts.append(txt(cx + cw / 2, 213, str(num), 14, "700" if r_in else "500", C["red_dark"] if idx == 8 else (C["teal_dark"] if r_in else C["sub"]), "middle", True))

    # Ambiguity arc from Sender old 0 (idx 0) to Receiver new 0 (idx 8)
    sx0 = x0 + cw / 2
    rx8 = x0 + 8 * cw + cw / 2
    parts.append(f'    <path d="M {sx0:.1f} 136 C {sx0:.1f} 170, {rx8:.1f} 152, {rx8:.1f} 186" fill="none" stroke="{C["red"]}" stroke-width="2" stroke-dasharray="5 3" marker-end="url(#arr-red)"/>')
    parts.append(box(254, 148, 312, 24, C["red_fill"], C["red"], rx=12, sw=1.2))
    parts.append(txt(410, 164, "ACK 0–5 全丢 → 超时重传旧帧 0 被误收为新帧 0！", 11, "700", C["red_dark"], "middle"))

    # Bottom summary panel
    parts.append(box(24, 272, w - 48, 66, C["panel"], C["grid"], rx=8, sw=1))
    parts.append(txt(40, 294, "冲突原因拆解：", 12, "700", C["ink"]))
    parts.append(txt(40, 314, "① 发送方发出 0~5 号帧后窗口满；接收方全部正确收到并回复 ACK 0~5，接收窗口推进至 [6, 7, 0]。", 11.5, "500", C["muted"]))
    parts.append(txt(40, 331, "② 若 ACK 0~5 全部丢失，发送方超时重传旧帧 0；因 0 恰好落在新接收窗口 [6, 7, 0] 内，接收方将其误当作新数据帧！", 11.5, "500", C["red_dark"]))
    return svg_wrap(w, h, "cn-3-050 选择重传窗口重叠示意图", "\n".join(parts))


# ==============================================================================
# 6. cn-3-164 & zju-past-2324-05: CSMA/CD Collision Detection + Stop-and-Wait
# ==============================================================================
def make_csma_cd_cn_3_164() -> str:
    w, h = 840, 420
    parts = [header_block(w, "CSMA/CD 冲突检测时空图与停等传输周期", "速率 10 Mb/s · 距离 2 km · 传播速度 2×10⁸ m/s ⇒ 单程传播时延 t₀ = 0.01 ms")]

    # Left panel: (a) Shortest detection time = t0 = 0.01 ms
    parts.append(box(24, 74, 384, 198, C["panel"], C["grid"], rx=8, sw=1))
    parts.append(txt(40, 96, "(a) 双方均检测到冲突的最短时间：t₀ = 0.01 ms", 12.5, "700", C["blue_dark"]))
    lxA, lxB = 82, 350
    parts.append(txt(lxA, 118, "主机甲", 12, "700", C["blue_dark"], "middle"))
    parts.append(txt(lxB, 118, "主机乙", 12, "700", C["teal_dark"], "middle"))
    parts.append(line(lxA, 126, lxA, 252, C["ink"], 1.5))
    parts.append(line(lxB, 126, lxB, 252, C["ink"], 1.5))
    # Simultaneous send at t=0, collide at midpoint t=0.5*t0, reach opposite ends at t=t0
    y0, ym, y1 = 136, 186, 236
    parts.append(line(lxA, y0, lxB, y1, C["blue"], 2, "", "arr-blue"))
    parts.append(line(lxB, y0, lxA, y1, C["teal"], 2, "", "arr-teal"))
    cx_m = (lxA + lxB) / 2
    parts.append(f'    <circle cx="{cx_m:.1f}" cy="{ym:.1f}" r="7" fill="{C["red_fill"]}" stroke="{C["red"]}" stroke-width="2"/>')
    parts.append(txt(cx_m, ym - 12, "中点冲突 (0.5 t₀)", 10.5, "700", C["red_dark"], "middle"))
    parts.append(txt(lxA - 6, y0 + 4, "t=0", 10, "600", C["muted"], "end", True))
    parts.append(txt(lxB + 6, y0 + 4, "t=0", 10, "600", C["muted"], "start", True))
    parts.append(txt(lxA - 6, y1 + 4, "t=t₀", 10, "700", C["red_dark"], "end", True))
    parts.append(txt(lxB + 6, y1 + 4, "t=t₀", 10, "700", C["red_dark"], "start", True))
    parts.append(txt(cx_m, 258, "甲乙同时发 → 经 t₀ = 0.01 ms 双方同时检测到冲突", 11, "600", C["muted"], "middle"))

    # Right panel: (b) Longest detection time = 2t0 = 0.02 ms
    parts.append(box(432, 74, 384, 198, C["panel"], C["grid"], rx=8, sw=1))
    parts.append(txt(448, 96, "(b) 双方均检测到冲突的最长时间：2t₀ = 0.02 ms", 12.5, "700", C["red_dark"]))
    rxA, rxB = 490, 758
    parts.append(txt(rxA, 118, "主机甲", 12, "700", C["blue_dark"], "middle"))
    parts.append(txt(rxB, 118, "主机乙", 12, "700", C["teal_dark"], "middle"))
    parts.append(line(rxA, 126, rxA, 252, C["ink"], 1.5))
    parts.append(line(rxB, 126, rxB, 252, C["ink"], 1.5))
    ry0, ry1, ry2 = 136, 186, 236
    parts.append(line(rxA, ry0, rxB, ry1, C["blue"], 2, "", "arr-blue"))
    parts.append(line(rxB, ry1, rxA, ry2, C["red"], 2, "", "arr-red"))
    parts.append(f'    <circle cx="{rxB - 4:.1f}" cy="{ry1:.1f}" r="6" fill="{C["red_fill"]}" stroke="{C["red"]}" stroke-width="2"/>')
    parts.append(txt(rxA - 6, ry0 + 4, "t=0", 10, "600", C["muted"], "end", True))
    parts.append(txt(rxB + 6, ry1 + 4, "t→t₀", 10, "700", C["amber_dark"], "start", True))
    parts.append(txt(rxB - 14, ry1 - 12, "乙刚发即冲突", 10.5, "700", C["red_dark"], "end"))
    parts.append(txt(rxA - 6, ry2 + 4, "2t₀", 10, "700", C["red_dark"], "end", True))
    parts.append(txt((rxA + rxB) / 2, 258, "甲发将至乙时乙才发 → 甲需等到 2t₀ = 0.02 ms 才检测", 11, "600", C["muted"], "middle"))

    # Bottom panel: (c) Stop-and-Wait transmission cycle Gantt bar
    parts.append(box(24, 286, w - 48, 118, C["panel"], C["grid"], rx=8, sw=1))
    parts.append(txt(40, 308, "(2) 停等周期时间轴：T = t₁ + t₀ + t₂ + t₀ = 1.2856 ms，有效数据 1500 B ⇒ 有效速率 ≈ 9.33 Mb/s", 12.5, "700", C["ink"]))
    # Visual proportions (slightly expanded for tiny t0/t2 so labels fit cleanly, clearly marked non-linear)
    bx = 44
    segs = [
        (430, C["blue_fill"], C["blue"], C["blue_dark"], "数据帧发送 t₁ = 1.2144 ms", "1518 B (含18 B头尾)"),
        (82, C["teal_fill"], C["teal"], C["teal_dark"], "t₀", "0.01 ms"),
        (140, C["amber_fill"], C["amber"], C["amber_dark"], "ACK 发送 t₂", "64 B → 0.0512 ms"),
        (82, C["teal_fill"], C["teal"], C["teal_dark"], "t₀", "0.01 ms"),
    ]
    cur = bx
    for sw_px, fill, stroke, dark, l1, l2 in segs:
        parts.append(box(cur, 324, sw_px, 46, fill, stroke, rx=5, sw=1.4))
        parts.append(txt(cur + sw_px / 2, 344, l1, 11.5, "700", dark, "middle"))
        parts.append(txt(cur + sw_px / 2, 362, l2, 10, "500", C["muted"], "middle"))
        cur += sw_px + 4
    parts.append(txt(44, 392, "有效吞吐率 = 1500 × 8 bit ÷ 1.2856 ms ≈ 9.33 Mb/s（注：图示长度仅示意各段顺序，非严格等比例）", 11, "600", C["muted"]))

    return svg_wrap(w, h, "cn-3-164 CSMA/CD 冲突检测时空图与停等周期", "\n".join(parts))


# ==============================================================================
# 7. zju-lkj22-hw2-07: GBN Half-Duplex Frame Exchange Timeline (Case A & Case B)
# ==============================================================================
def make_gbn_halfduplex() -> str:
    w, h = 840, 415
    parts = [header_block(w, "GBN 半双工双向帧交换时序图（3 bit 序号模 8，ack = 最后正确收到帧号）", "发送顺序固定为 A1, A2, B1, A3, A4, A5, B2（每帧发完再发下一帧）")]

    def draw_case(ox: float, title: str, title_col: str, frames: list[tuple[str, str, str, bool]]):
        parts.append(box(ox, 74, 386, 322, C["panel"], C["grid"], rx=8, sw=1))
        parts.append(txt(ox + 16, 98, title, 12.5, "700", title_col))
        xA, xB = ox + 66, ox + 320
        parts.append(box(xA - 36, 108, 72, 24, C["blue_fill"], C["blue"], rx=5))
        parts.append(txt(xA, 124, "Node A", 11.5, "700", C["blue_dark"], "middle"))
        parts.append(box(xB - 36, 108, 72, 24, C["teal_fill"], C["teal"], rx=5))
        parts.append(txt(xB, 124, "Node B", 11.5, "700", C["teal_dark"], "middle"))
        parts.append(line(xA, 134, xA, 384, C["ink"], 1.5))
        parts.append(line(xB, 134, xB, 384, C["ink"], 1.5))
        for idx, (direction, label, note, lost) in enumerate(frames):
            y = 154 + idx * 33
            if direction == "A->B":
                if lost:
                    xm = (xA + xB) / 2 + 12
                    parts.append(line(xA, y, xm, y + 10, C["red"], 2, "5 3"))
                    parts.append(txt(xm + 10, y + 14, "✕ 丢失", 10.5, "700", C["red_dark"]))
                else:
                    parts.append(line(xA, y, xB, y + 14, C["blue"], 1.8, "", "arr-blue"))
                parts.append(txt((xA + xB) / 2, y - 3, label, 11, "700", C["red_dark"] if lost else C["blue_dark"], "middle", True))
            else:
                parts.append(line(xB, y, xA, y + 14, C["teal"], 1.8, "", "arr-teal"))
                parts.append(txt((xA + xB) / 2, y - 3, label, 11, "700", C["teal_dark"], "middle", True))
            if note:
                parts.append(txt(xB + 8 if direction == "A->B" else xA - 8, y + 15, note, 9.5, "500", C["muted"], "start" if direction == "A->B" else "end"))

    case_a = [
        ("A->B", "A1: seq=5, ack=3", "", False),
        ("A->B", "A2: seq=6, ack=3", "", False),
        ("B->A", "B1: seq=4, ack=6", "", False),
        ("A->B", "A3: seq=7, ack=4", "", False),
        ("A->B", "A4: seq=0, ack=4", "", False),
        ("A->B", "A5: seq=1, ack=4", "", False),
        ("B->A", "B2: seq=5, ack=1", "", False),
    ]
    case_b = [
        ("A->B", "A1: seq=5, ack=3", "", False),
        ("A->B", "A2: seq=6, ack=3", "", True),
        ("B->A", "B1: seq=4, ack=5", "", False),
        ("A->B", "重传 A2: seq=6, ack=4", "", False),
        ("A->B", "A3: seq=7, ack=4", "", False),
        ("A->B", "A4(0,4) → A5(1,4)", "", False),
        ("B->A", "B2: seq=5, ack=1", "", False),
    ]
    draw_case(24, "Case A（无丢失 / 无超时）", C["blue_dark"], case_a)
    draw_case(430, "Case B（A2 丢失 → 超时重传 A2）", C["red_dark"], case_b)
    return svg_wrap(w, h, "zju-lkj22-hw2-07 GBN 半双工帧交换时序图", "\n".join(parts))


# ==============================================================================
# 8. cn-4-086: 3-Subnet Binary Prefix Tree
# ==============================================================================
def make_subnet_tree_cn_4_086() -> str:
    w, h = 840, 395
    parts = [header_block(w, "子网划分二叉树（3 个子网，已知 192.168.9.128/26 = 10/26）", "满二叉树中叶子互不重叠且恰好覆盖整个父网；每个内部节点裂变增加 1 个叶子")]

    # Tree coordinates
    nodes = {
        "root": (420, 94, "/24 (192.168.9.0/24)", C["panel"], C["ink"], C["ink"]),
        "0": (220, 162, "0/25 (选项 A: .0/25)", C["green_fill"], C["green"], C["green_dark"]),
        "1": (620, 162, "1/25 (.128/25)", C["panel"], C["border"], C["muted"]),
        "00": (125, 236, "00/26 (选项 B ✗)", C["red_fill"], C["red"], C["red_dark"]),
        "01": (315, 236, "01/26 (.64/26)", C["panel"], C["border"], C["sub"]),
        "10": (515, 236, "10/26 (已知 .128/26)", C["blue_fill"], C["blue"], C["blue_dark"]),
        "11": (715, 236, "11/26 (选项 C: .192/26)", C["green_fill"], C["green"], C["green_dark"]),
        "110": (640, 306, "110/27 (选项 D)", C["teal_fill"], C["teal"], C["teal_dark"]),
        "111": (770, 306, "111/27 (.224/27)", C["teal_fill"], C["teal"], C["teal_dark"]),
    }
    edges = [
        ("root", "0", "0"), ("root", "1", "1"),
        ("0", "00", "0"), ("0", "01", "1"),
        ("1", "10", "0"), ("1", "11", "1"),
        ("11", "110", "0"), ("11", "111", "1"),
    ]
    for u, v, bit in edges:
        x1, y1 = nodes[u][0], nodes[u][1] + 15
        x2, y2 = nodes[v][0], nodes[v][1] - 15
        parts.append(line(x1, y1, x2, y2, C["sub"], 1.5))
        parts.append(txt((x1 + x2) / 2 + (-10 if bit == "0" else 10), (y1 + y2) / 2, bit, 11, "700", C["muted"], "middle", True))

    for key, (nx, ny, label, fill, stroke, dark) in nodes.items():
        bw = 148 if key != "110" and key != "111" else 118
        if key == "root":
            bw = 178
        parts.append(box(nx - bw / 2, ny - 15, bw, 30, fill, stroke, rx=6, sw=1.7 if key in ("10", "00") else 1.3))
        parts.append(txt(nx, ny + 4, label, 11, "700" if key in ("10", "00", "0", "11", "110") else "500", dark, "middle"))

    # Bottom verification summary
    parts.append(box(24, 336, w - 48, 46, C["panel"], C["grid"], rx=8, sw=1))
    parts.append(txt(38, 355, "✓ 合法 3 子网方案：① A(0/25) + 已知(10/26) + C(11/26) 覆盖 /24；② 已知(10/26) + D(110/27) + 111/27 覆盖 1/25。", 11.5, "600", C["teal_dark"]))
    parts.append(txt(38, 374, "✗ 选项 B (00/26) 与 10/26 位于 /24 的左右两棵子树，覆盖 /24 至少需 00/26、01/26、10/26、11/26 共 4 个子网（> 3）！", 11.5, "700", C["red_dark"]))
    return svg_wrap(w, h, "cn-4-086 子网划分二叉树示意图", "\n".join(parts))


# ==============================================================================
# 9. cn-4-061: 4-Subnet Binary Prefix Tree
# ==============================================================================
def make_subnet_tree_cn_4_061() -> str:
    w, h = 840, 405
    parts = [header_block(w, "4 子网聚合二叉树（已知 192.168.1.130/26 ⇒ 所在子网 10/26）", "找出 3 个子网与 10/26 恰好聚合成一个完整父网络，且总叶子数 = 4")]

    nodes = {
        "root": (420, 92, "/24 (192.168.1.0/24)", C["panel"], C["ink"], C["ink"]),
        "0": (220, 156, "0/25 (选项 A: .0/25)", C["green_fill"], C["green"], C["green_dark"]),
        "1": (620, 156, "1/25 (.128/25)", C["panel"], C["border"], C["muted"]),
        "00": (110, 224, "00/26 (.0/26)", C["panel"], C["border"], C["sub"]),
        "01": (315, 224, "01/26 (选项 B: .64/26)", C["teal_fill"], C["teal"], C["teal_dark"]),
        "10": (515, 224, "10/26 (已知 .128/26)", C["blue_fill"], C["blue"], C["blue_dark"]),
        "11": (715, 224, "11/26 (.192/26)", C["panel"], C["border"], C["muted"]),
        "010": (245, 294, "010/27 (.64/27)", C["panel"], C["border"], C["sub"]),
        "011": (385, 294, "011/27 (选项 C ✗)", C["red_fill"], C["red"], C["red_dark"]),
        "110": (645, 294, "110/27 (.192/27)", C["green_fill"], C["green"], C["green_dark"]),
        "111": (772, 294, "111/27 (选项 D)", C["green_fill"], C["green"], C["green_dark"]),
    }
    edges = [
        ("root", "0", "0"), ("root", "1", "1"),
        ("0", "00", "0"), ("0", "01", "1"),
        ("1", "10", "0"), ("1", "11", "1"),
        ("01", "010", "0"), ("01", "011", "1"),
        ("11", "110", "0"), ("11", "111", "1"),
    ]
    for u, v, bit in edges:
        x1, y1 = nodes[u][0], nodes[u][1] + 14
        x2, y2 = nodes[v][0], nodes[v][1] - 14
        parts.append(line(x1, y1, x2, y2, C["sub"], 1.5))
        parts.append(txt((x1 + x2) / 2 + (-10 if bit == "0" else 10), (y1 + y2) / 2, bit, 11, "700", C["muted"], "middle", True))

    for key, (nx, ny, label, fill, stroke, dark) in nodes.items():
        bw = 118 if len(key) == 3 else (176 if key == "root" else 148)
        if key == "00":
            bw = 118
        parts.append(box(nx - bw / 2, ny - 14, bw, 28, fill, stroke, rx=6, sw=1.7 if key in ("10", "011") else 1.3))
        parts.append(txt(nx, ny + 4, label, 10.5, "700" if key in ("10", "011", "0", "01", "111") else "500", dark, "middle"))

    parts.append(box(24, 330, w - 48, 60, C["panel"], C["grid"], rx=8, sw=1))
    parts.append(txt(38, 350, "✓ 选项 A & D：{A(0/25), 已知(10/26), 110/27, D(111/27)} 恰 4 个叶子聚合成 /24。", 11.5, "600", C["green_dark"]))
    parts.append(txt(38, 368, "✓ 选项 B：{00/26, B(01/26), 已知(10/26), 11/26} 恰 4 个叶子聚合成 /24。", 11.5, "600", C["teal_dark"]))
    parts.append(txt(38, 385, "✗ 选项 C (011/27) 与 10/26 聚合成 /24 至少还需 00/26、010/27、11/26，总计 5 个子网（> 4）！", 11.5, "700", C["red_dark"]))
    return svg_wrap(w, h, "cn-4-061 4 子网聚合二叉树示意图", "\n".join(parts))


# ==============================================================================
# 10. cn-4-094: IPv4 Single-Level Fragmentation (4000B -> MTU 1500B)
# ==============================================================================
def make_ip_frag_cn_4_094() -> str:
    w, h = 820, 310
    parts = [header_block(w, "IPv4 分片字节区间与首部字段示意图", "原数据报总长 4000 B（首部 20 B + 数据 3980 B）· MTU = 1500 B ⇒ 单片最大载荷 1480 B")]

    # Original datagram bar
    parts.append(txt(24, 96, "原始 IP 数据报", 12, "700", C["ink"]))
    parts.append(box(140, 76, 56, 36, C["amber_fill"], C["amber"], rx=4))
    parts.append(txt(168, 98, "头 20B", 10.5, "700", C["amber_dark"], "middle"))
    parts.append(box(196, 76, 594, 36, C["blue_fill"], C["blue"], rx=4))
    parts.append(txt(493, 98, "原始有效载荷：3980 B（字节编号 0 ~ 3979）", 12, "700", C["blue_dark"], "middle"))

    # Cut markers on original bar
    c1 = 196 + 594 * (1480 / 3980)
    c2 = 196 + 594 * (2960 / 3980)
    parts.append(line(c1, 74, c1, 128, C["red"], 1.4, "3 2"))
    parts.append(line(c2, 74, c2, 128, C["red"], 1.4, "3 2"))
    parts.append(txt(196, 126, "0", 10, "600", C["muted"], "middle", True))
    parts.append(txt(c1, 126, "1480", 10, "700", C["red_dark"], "middle", True))
    parts.append(txt(c2, 126, "2960", 10, "700", C["red_dark"], "middle", True))
    parts.append(txt(790, 126, "3979", 10, "600", C["muted"], "middle", True))

    # 3 fragments
    frags = [
        ("分片 1", "1480 B (0–1479)", "Total=1500 · MF=1 · Offset=0/8=0", 140, 220, C["blue_fill"], C["blue"], C["blue_dark"]),
        ("分片 2", "1480 B (1480–2959)", "Total=1500 · MF=1 · Offset=1480/8=185", 140, 220, C["teal_fill"], C["teal"], C["teal_dark"]),
        ("分片 3", "1020 B (2960–3979)", "Total=1040 · MF=0 · Offset=2960/8=370", 140, 160, C["purple_fill"], C["purple"], C["purple_dark"]),
    ]
    for i, (name, payload, meta, x_start, pw, fill, stroke, dark) in enumerate(frags):
        y = 148 + i * 50
        parts.append(txt(24, y + 22, name, 12, "700", dark))
        parts.append(box(x_start, y, 52, 34, C["amber_fill"], C["amber"], rx=4))
        parts.append(txt(x_start + 26, y + 21, "20 B", 10.5, "700", C["amber_dark"], "middle"))
        parts.append(box(x_start + 54, y, pw, 34, fill, stroke, rx=4))
        parts.append(txt(x_start + 54 + pw / 2, y + 21, payload, 11, "700", dark, "middle"))
        parts.append(txt(x_start + 54 + pw + 16, y + 21, meta, 11.5, "600", C["ink"], "start", True))

    return svg_wrap(w, h, "cn-4-094 IPv4 分片字节区间示意图", "\n".join(parts))


# ==============================================================================
# 11. cn-4-095: IPv4 Two-Stage Fragmentation (MTU 1500B -> MTU 576B)
# ==============================================================================
def make_ip_frag_cn_4_095() -> str:
    w, h = 840, 355
    parts = [header_block(w, "IPv4 两级分片示意图（MTU 1500 B → MTU 576 B）", "原载荷 2000 B；网1最大载荷 1480 B；网2最大载荷 ⌊(576−20)/8⌋×8 = 552 B（8 B 对齐）")]

    # Row 0: Original 2000 B
    parts.append(txt(24, 102, "初始数据报", 12, "700", C["ink"]))
    parts.append(box(130, 80, 670, 34, C["blue_fill"], C["blue"], rx=5))
    parts.append(txt(465, 101, "载荷 2000 B（字节 0 ~ 1999，+ 20 B 首部）", 12, "700", C["blue_dark"], "middle"))

    # Arrow down to Stage 1
    parts.append(line(465, 116, 465, 144, C["blue"], 1.8, "", "arr-blue"))
    parts.append(txt(478, 134, "经网络 1（MTU = 1500 B，单段载荷 ≤ 1480 B）", 11, "700", C["blue_dark"]))

    # Row 1: Stage 1 (1480 B + 520 B)
    parts.append(txt(24, 174, "第 1 级分片", 12, "700", C["blue_dark"]))
    w1_a = 490
    w1_b = 170
    parts.append(box(130, 152, w1_a, 36, C["teal_fill"], C["teal"], rx=5))
    parts.append(txt(130 + w1_a / 2, 174, "片 1：载荷 1480 B（0–1479，MF=1，Off=0）", 11.5, "700", C["teal_dark"], "middle"))
    parts.append(box(130 + w1_a + 10, 152, w1_b, 36, C["purple_fill"], C["purple"], rx=5))
    parts.append(txt(130 + w1_a + 10 + w1_b / 2, 174, "片 2：520 B（MF=0）", 11, "700", C["purple_dark"], "middle"))

    # Arrows down to Stage 2
    parts.append(line(375, 190, 375, 224, C["amber"], 1.8, "", "arr-amber"))
    parts.append(txt(386, 211, "1480 > 552 → 继续分片（每片 ≤ 552 B）", 11, "700", C["amber_dark"]))
    parts.append(line(715, 190, 715, 224, C["purple"], 1.8, "", "arr-purple"))
    parts.append(txt(724, 211, "520 ≤ 556", 10.5, "700", C["purple_dark"]))

    # Row 2: Stage 2 (552 + 552 + 376 + 520 = 4 fragments)
    parts.append(txt(24, 260, "第 2 级结果", 12, "700", C["amber_dark"]))
    parts.append(txt(24, 278, "（共 4 片）", 11, "600", C["red_dark"]))
    s2 = [
        (130, 170, "552 B", "0–551 · Off=0 · MF=1", C["amber_fill"], C["amber"], C["amber_dark"]),
        (308, 170, "552 B", "552–1103 · Off=69 · MF=1", C["amber_fill"], C["amber"], C["amber_dark"]),
        (486, 134, "376 B", "1104–1479 · Off=138 · MF=1", C["amber_fill"], C["amber"], C["amber_dark"]),
        (630, 170, "520 B（不分片）", "1480–1999 · Off=185 · MF=0", C["purple_fill"], C["purple"], C["purple_dark"]),
    ]
    for sx, sw_px, t1, t2, fill, stroke, dark in s2:
        parts.append(box(sx, 232, sw_px, 50, fill, stroke, rx=5))
        parts.append(txt(sx + sw_px / 2, 253, t1, 12, "700", dark, "middle"))
        parts.append(txt(sx + sw_px / 2, 271, t2, 9.5, "600", C["muted"], "middle", True))

    parts.append(box(24, 298, w - 48, 42, C["panel"], C["grid"], rx=8, sw=1))
    parts.append(txt(40, 324, "结论：到达目的主机时共分成 4 个 IP 分片，数据部分长度依次为 552 B、552 B、376 B、520 B（总计 2000 B）。", 12, "700", C["ink"]))
    return svg_wrap(w, h, "cn-4-095 IPv4 两级分片示意图", "\n".join(parts))


# ==============================================================================
# 12. zju-lkj22-hw2-03 & zju-hjs-hw5-05: 3-Link IP Fragmentation (920B payload)
# ==============================================================================
def make_ip_frag_zju_920b() -> str:
    w, h = 840, 315
    parts = [header_block(w, "三链路 IPv4 分片过程示意图（载荷 920 B，总长 940 B）", "逐跳扣除帧头得 IP MTU：A–R1 (1010 B) → R1–R2 (504 B) → R2–B (500 B)")]

    # Topology bar at top
    nodes = [(90, "Host A"), (310, "Router R1"), (540, "Router R2"), (750, "Host B")]
    for i in range(3):
        parts.append(line(nodes[i][0] + 44, 98, nodes[i + 1][0] - 44, 98, C["ink"], 2, "", "arr-ink"))
    link_labels = [
        (200, "MTU = 1024 − 14 = 1010 B"),
        (425, "MTU = 512 − 8 = 504 B"),
        (645, "MTU = 512 − 12 = 500 B"),
    ]
    for lx, lbl in link_labels:
        parts.append(txt(lx, 88, lbl, 10.5, "700", C["blue_dark"], "middle"))
    for nx, name in nodes:
        parts.append(box(nx - 42, 82, 84, 32, C["panel"], C["blue"], rx=6, sw=1.5))
        parts.append(txt(nx, 102, name, 11.5, "700", C["ink"], "middle"))

    # Link columns showing packets
    # Col 1: Link A-R1
    parts.append(box(112, 134, 178, 136, C["panel"], C["grid"], rx=8, sw=1))
    parts.append(txt(201, 155, "Link A–R1（不分片）", 11.5, "700", C["teal_dark"], "middle"))
    parts.append(box(126, 172, 150, 74, C["teal_fill"], C["teal"], rx=6))
    parts.append(txt(201, 194, "Total = 940 B", 11.5, "700", C["teal_dark"], "middle", True))
    parts.append(txt(201, 212, "载荷 920 B (0–919)", 10.5, "500", C["muted"], "middle"))
    parts.append(txt(201, 232, "DF=0, MF=0, Off=0", 10.5, "600", C["ink"], "middle", True))

    # Col 2: Link R1-R2
    parts.append(box(318, 134, 216, 156, C["panel"], C["grid"], rx=8, sw=1))
    parts.append(txt(426, 155, "Link R1–R2（分为 2 片）", 11.5, "700", C["amber_dark"], "middle"))
    parts.append(box(332, 166, 188, 52, C["amber_fill"], C["amber"], rx=6))
    parts.append(txt(426, 186, "片1: Total=500 (载荷 480 B)", 10.5, "700", C["amber_dark"], "middle", True))
    parts.append(txt(426, 206, "DF=0, MF=1, Offset=0", 10.5, "600", C["ink"], "middle", True))
    parts.append(box(332, 226, 188, 52, C["blue_fill"], C["blue"], rx=6))
    parts.append(txt(426, 246, "片2: Total=460 (载荷 440 B)", 10.5, "700", C["blue_dark"], "middle", True))
    parts.append(txt(426, 266, "DF=0, MF=0, Offset=60", 10.5, "600", C["ink"], "middle", True))

    # Col 3: Link R2-B
    parts.append(box(560, 134, 248, 156, C["panel"], C["grid"], rx=8, sw=1))
    parts.append(txt(684, 155, "Link R2–B（≤500 B，不再分片）", 11.5, "700", C["purple_dark"], "middle"))
    parts.append(box(576, 166, 216, 52, C["purple_fill"], C["purple"], rx=6))
    parts.append(txt(684, 186, "片1: Total=500 ≤ 500 B ✓", 10.5, "700", C["purple_dark"], "middle", True))
    parts.append(txt(684, 206, "DF=0, MF=1, Offset=0", 10.5, "600", C["ink"], "middle", True))
    parts.append(box(576, 226, 216, 52, C["purple_fill"], C["purple"], rx=6))
    parts.append(txt(684, 246, "片2: Total=460 ≤ 500 B ✓", 10.5, "700", C["purple_dark"], "middle", True))
    parts.append(txt(684, 266, "DF=0, MF=0, Offset=60", 10.5, "600", C["ink"], "middle", True))

    return svg_wrap(w, h, "IPv4 三链路分片示意图", "\n".join(parts))


# ==============================================================================
# 13. zju-xht-hw5-15 & zju-hjs-hw5-06: CIDR Power-of-2 Aligned Allocation
# ==============================================================================
def make_cidr_align_198_16() -> str:
    w, h = 840, 290
    parts = [header_block(w, "CIDR 地址块 2 的幂次对齐分配图（起始地址 198.16.0.0）", "CIDR 块起始地址必须能被块大小整除：/20 按 16 对齐、/21 按 8 对齐、/19 按 32 对齐")]

    x0, x1 = 42, 802
    # Range: third octet 0 .. 96 (96 * 256 addresses)
    scale = (x1 - x0) / 96.0
    def tx(v: float) -> float:
        return x0 + v * scale

    blocks = [
        (0, 16, "组织 A", "/20 (4096)", ".0.0–.15.255", C["blue_fill"], C["blue"], C["blue_dark"], False),
        (16, 24, "B", "/21 (2048)", ".16–.23", C["teal_fill"], C["teal"], C["teal_dark"], False),
        (24, 32, "空洞", "未对齐", ".24–.31", C["panel"], C["red"], C["red_dark"], True),
        (32, 48, "组织 C", "/20 (4096)", ".32.0–.47.255", C["purple_fill"], C["purple"], C["purple_dark"], False),
        (48, 64, "空洞", "未对齐", ".48–.63", C["panel"], C["red"], C["red_dark"], True),
        (64, 96, "组织 D", "/19 (8192)", ".64.0–.95.255", C["amber_fill"], C["amber"], C["amber_dark"], False),
    ]
    y_bar = 104
    bh = 76
    for s, e, t1, t2, t3, fill, stroke, dark, is_hole in blocks:
        bw = tx(e) - tx(s) - 3
        parts.append(box(tx(s) + 1.5, y_bar, bw, bh, fill, stroke, rx=6, sw=1.5, dash="5 3" if is_hole else ""))
        cx = tx(s) + bw / 2 + 1.5
        parts.append(txt(cx, y_bar + 24, t1, 12, "700", dark, "middle"))
        parts.append(txt(cx, y_bar + 44, t2, 10.5, "600", dark, "middle", True))
        parts.append(txt(cx, y_bar + 64, t3, 9.5, "500", C["muted"], "middle", True))

    # Axis ticks
    parts.append(line(x0, 198, x1, 198, C["ink"], 1.3))
    for v in [0, 16, 24, 32, 48, 64, 96]:
        parts.append(line(tx(v), 194, tx(v), 202, C["ink"], 1.2))
        parts.append(txt(tx(v), 218, f".{v}.0" if v < 96 else ".96.0", 10.5, "600", C["muted"], "middle", True))

    parts.append(box(24, 232, w - 48, 44, C["panel"], C["grid"], rx=8, sw=1))
    parts.append(txt(40, 251, "关键易错点：B 结束于 .23.255，但 C 需 /20（16 的倍数），故跳过 .24–.31 对齐到 .32.0；", 11.5, "600", C["red_dark"]))
    parts.append(txt(40, 268, "同理 C 结束于 .47.255，D 需 /19（32 的倍数），跳过 .48–.63 对齐到 .64.0。", 11.5, "600", C["red_dark"]))
    return svg_wrap(w, h, "CIDR 2的幂次对齐分配示意图", "\n".join(parts))


# ==============================================================================
# Helper: Reusable Crisp TCP cwnd Chart Builder
# ==============================================================================
def make_cwnd_chart(
    title: str,
    subtitle: str,
    x_label: str,
    y_label: str,
    series: list[tuple[float, float]],
    x_ticks: list[tuple[float, str]],
    y_max: float,
    y_ticks: list[float],
    thresholds: list[tuple[float, float, float, str]],  # (x_start, x_end, y_val, label)
    highlights: list[tuple[float, float, str, str]],   # (x, y, label, color_key)
    timeout_x: float | None = None,
    timeout_drop_from: float | None = None,
    footnote: str = "",
) -> str:
    w, h = 820, 350 if footnote else 325
    parts = [header_block(w, title, subtitle)]

    x0, x1 = 76, 774
    y_top, y_bot = 82, 266
    x_min = min(t[0] for t in x_ticks)
    x_max = max(t[0] for t in x_ticks)

    def px(xv: float) -> float:
        return x0 + (xv - x_min) / max(1e-9, (x_max - x_min)) * (x1 - x0)

    def py(yv: float) -> float:
        return y_bot - (yv / y_max) * (y_bot - y_top)

    # Grid lines
    for yv in y_ticks:
        parts.append(line(x0, py(yv), x1, py(yv), C["grid"], 1))
        parts.append(txt(x0 - 10, py(yv) + 4, f"{int(yv) if yv == int(yv) else yv}", 10.5, "600", C["muted"], "end", True))
    for xv, xlbl in x_ticks:
        parts.append(line(px(xv), y_top, px(xv), y_bot, C["grid"], 1, "2 3"))
        parts.append(txt(px(xv), y_bot + 18, xlbl, 10.5, "600", C["muted"], "middle", True))

    # Axes
    parts.append(line(x0, y_bot, x1 + 14, y_bot, C["ink"], 1.5, "", "arr-ink"))
    parts.append(line(x0, y_bot, x0, y_top - 12, C["ink"], 1.5, "", "arr-ink"))
    parts.append(txt(x1 + 10, y_bot + 32, x_label, 11, "600", C["muted"], "end"))
    parts.append(txt(x0 - 8, y_top - 16, y_label, 11, "600", C["muted"], "start"))

    # Threshold dashed lines
    for xs, xe, ty, tlbl in thresholds:
        parts.append(line(px(xs), py(ty), px(xe), py(ty), C["amber"], 1.7, "6 4"))
        parts.append(txt(px(xe) - 4, py(ty) - 6, tlbl, 10.5, "700", C["amber_dark"], "end"))

    # Optional vertical timeout drop indicator
    if timeout_x is not None and timeout_drop_from is not None:
        parts.append(line(px(timeout_x), py(timeout_drop_from), px(timeout_x), py(1), C["red"], 2, "4 3", "arr-red"))
        parts.append(txt(px(timeout_x) + 6, (py(timeout_drop_from) + py(1)) / 2, "超时重置", 10.5, "700", C["red_dark"], "start"))

    # Plot polyline (break segment at vertical timeout drop so red dashed arrow stands out cleanly)
    path_segs: list[str] = []
    for i, (xv, yv) in enumerate(series):
        is_drop = i > 0 and xv == series[i - 1][0] and yv < series[i - 1][1]
        cmd = "M" if (i == 0 or is_drop) else "L"
        path_segs.append(f"{cmd} {px(xv):.1f} {py(yv):.1f}")
    parts.append(f'    <path d="{" ".join(path_segs)}" fill="none" stroke="{C["blue"]}" stroke-width="2.6" stroke-linejoin="round"/>')

    # Points & value labels
    hl_coords = {(hx, hy) for hx, hy, _, _ in highlights}
    for xv, yv in series:
        is_hl = (xv, yv) in hl_coords
        parts.append(f'    <circle cx="{px(xv):.1f}" cy="{py(yv):.1f}" r="{5.5 if is_hl else 3.6}" fill="{C["red"] if is_hl else "#ffffff"}" stroke="{C["red"] if is_hl else C["blue"]}" stroke-width="2.2"/>')
        if not is_hl:
            parts.append(txt(px(xv), py(yv) - 8, str(int(yv) if yv == int(yv) else yv), 9.5, "600", C["blue_dark"], "middle", True))

    # Highlight callout pills (CJK-aware width calculation)
    for hx, hy, hlbl, ckey in highlights:
        cx, cy = px(hx), py(hy)
        fill = C.get(f"{ckey}_fill", C["red_fill"])
        stroke = C.get(ckey, C["red"])
        dark = C.get(f"{ckey}_dark", C["red_dark"])
        est_w = sum(11.5 if ord(ch) > 127 else 6.6 for ch in hlbl) + 22
        pw = max(92, est_w)
        bx = min(x1 - pw, max(x0 + 4, cx - pw / 2))
        by = max(y_top - 4, cy - 34)
        parts.append(box(bx, by, pw, 22, fill, stroke, rx=11, sw=1.3))
        parts.append(txt(bx + pw / 2, by + 15, hlbl, 10.5, "700", dark, "middle"))

    if footnote:
        parts.append(box(24, 304, w - 48, 32, C["panel"], C["grid"], rx=6, sw=1))
        parts.append(txt(38, 324, footnote, 11.5, "600", C["muted"]))

    return svg_wrap(w, h, title, "\n".join(parts))


# ==============================================================================
# 21. cn-5-107: TCP rwnd Exhaustion + 1.5 RTT Fast Release
# ==============================================================================
def make_tcp_rwnd_cn_5_107() -> str:
    w, h = 840, 385
    parts = [header_block(w, "TCP 接收缓存耗尽（5 RTT）与最短连接释放（1.5 RTT）双联图", "接收缓存 20 KB 只存不取 · MSS = 1 KB · RTT = 200 ms · ISN = 100 · 初始 ssthresh = 32 KB")]

    # Left panel: 5 RTT sending table + stacked bars
    parts.append(box(24, 74, 462, 294, C["panel"], C["grid"], rx=8, sw=1))
    parts.append(txt(40, 98, "(1)–(3) 慢开始发送 20 KB 过程（共 5 RTT = 1000 ms）", 12.5, "700", C["blue_dark"]))
    rounds = [
        ("RTT 1", 1, 1, 19, "101–1124"),
        ("RTT 2", 2, 3, 17, "累计 3 KB"),
        ("RTT 3", 4, 7, 13, "累计 7 KB"),
        ("RTT 4", 8, 15, 5, "第8个ACK: rwnd=12, cwnd=9"),
        ("RTT 5", 5, 20, 0, "受 rwnd=5 限, 满 20 KB"),
    ]
    bx0 = 96
    max_w = 220
    for i, (r_lbl, sent, cum, rem, note) in enumerate(rounds):
        ry = 114 + i * 42
        parts.append(txt(40, ry + 20, r_lbl, 11.5, "700", C["ink"]))
        # Background total 20 KB bar
        parts.append(box(bx0, ry + 4, max_w, 24, "#ffffff", C["border"], rx=4, sw=1))
        prev_w = max_w * ((cum - sent) / 20.0)
        cur_w = max_w * (sent / 20.0)
        if prev_w > 0:
            parts.append(box(bx0, ry + 4, prev_w, 24, C["grid"], C["border"], rx=3, sw=0.8))
        parts.append(box(bx0 + prev_w, ry + 4, cur_w, 24, C["blue_fill"] if i < 4 else C["red_fill"], C["blue"] if i < 4 else C["red"], rx=3, sw=1.4))
        parts.append(txt(bx0 + prev_w + cur_w / 2, ry + 20, f"+{sent}K", 10, "700", C["blue_dark"] if i < 4 else C["red_dark"], "middle", True))
        parts.append(txt(bx0 + max_w + 10, ry + 20, f"剩 {rem}K · {note}", 10, "600" if i in (3, 4) else "500", C["red_dark"] if i == 4 else C["muted"]))

    parts.append(txt(40, 342, "下个待发序号 = 101 + 20×1024 = 20581", 11.5, "700", C["blue_dark"]))
    parts.append(txt(40, 360, "平均速率 = 20 KB ÷ (5×200 ms) = 163.84 kb/s", 11.5, "600", C["muted"]))

    # Right panel: (4) 1.5 RTT shortest release sequence
    parts.append(box(502, 74, 314, 294, C["panel"], C["grid"], rx=8, sw=1))
    parts.append(txt(518, 98, "(4) S 释放连接的最短时间：1.5 RTT", 12.5, "700", C["teal_dark"]))
    xH, xS = 556, 754
    parts.append(box(xH - 28, 112, 56, 24, C["blue_fill"], C["blue"], rx=5))
    parts.append(txt(xH, 128, "H3", 11.5, "700", C["blue_dark"], "middle"))
    parts.append(box(xS - 28, 112, 56, 24, C["teal_fill"], C["teal"], rx=5))
    parts.append(txt(xS, 128, "Server S", 11.5, "700", C["teal_dark"], "middle"))
    parts.append(line(xH, 138, xH, 332, C["ink"], 1.5))
    parts.append(line(xS, 138, xS, 332, C["ink"], 1.5))

    # 3 half-RTT arrows
    parts.append(line(xH, 158, xS, 204, C["blue"], 2, "", "arr-blue"))
    parts.append(txt((xH + xS) / 2, 173, "FIN (t 时刻)", 11, "700", C["blue_dark"], "middle"))
    parts.append(txt(xH - 6, 162, "t", 10.5, "700", C["muted"], "end", True))

    parts.append(line(xS, 208, xH, 254, C["teal"], 2, "", "arr-teal"))
    parts.append(txt((xH + xS) / 2, 223, "FIN + ACK (合并)", 11, "700", C["teal_dark"], "middle"))
    parts.append(txt(xS + 8, 210, "+0.5 RTT", 10, "600", C["muted"], "start", True))

    parts.append(line(xH, 258, xS, 304, C["purple"], 2, "", "arr-purple"))
    parts.append(txt((xH + xS) / 2, 273, "ACK", 11, "700", C["purple_dark"], "middle"))
    parts.append(txt(xS + 8, 308, "CLOSED", 10.5, "700", C["red_dark"], "start", True))
    parts.append(txt(659, 344, "总计 3 × 0.5 RTT = 1.5 RTT = 300 ms", 11.5, "700", C["red_dark"], "middle"))

    return svg_wrap(w, h, "cn-5-107 TCP 缓存耗尽与连接释放图", "\n".join(parts))


# ==============================================================================
# 22. cn-6-064: HTTP/1.1 Persistent + TCP Slow Start 4-RTT Sequence Diagram
# ==============================================================================
def make_http_slowstart_cn_6_064() -> str:
    w, h = 820, 410
    parts = [header_block(w, "HTTP/1.1 持续连接 + TCP 慢开始 4-RTT 时序图", "news408.html (1 MSS) + 引用图像 (3 MSS) · RTT = 10 ms · 忽略发送时延")]

    xH, xS = 200, 620
    parts.append(box(xH - 64, 72, 128, 28, C["blue_fill"], C["blue"], rx=6))
    parts.append(txt(xH, 90, "主机 H（客户端）", 12, "700", C["blue_dark"], "middle"))
    parts.append(box(xS - 64, 72, 128, 28, C["teal_fill"], C["teal"], rx=6))
    parts.append(txt(xS, 90, "Web 服务器 S", 12, "700", C["teal_dark"], "middle"))
    parts.append(line(xH, 102, xH, 386, C["ink"], 1.8))
    parts.append(line(xS, 102, xS, 386, C["ink"], 1.8))

    rtts = [
        ("第 1 RTT (0→10 ms)", "SYN（第1次握手）", "SYN + ACK（第2次握手）", "建立连接前两步", C["blue"]),
        ("第 2 RTT (10→20 ms)", "ACK + GET news408.html", "返回 html（1 MSS）", "cwnd = 1 MSS", C["teal"]),
        ("第 3 RTT (20→30 ms)", "ACK html + GET 图像", "返回图像前 2 MSS", "cwnd → 2 MSS", C["purple"]),
        ("第 4 RTT (30→40 ms)", "ACK（前 2 MSS 图像）", "返回剩余 1 MSS 图像 ✓", "cwnd → 4 MSS", C["amber"]),
    ]
    for i, (r_lbl, req, resp, cw_note, col) in enumerate(rtts):
        y_top = 114 + i * 66
        y_mid = y_top + 28
        y_bot = y_top + 56
        # Left RTT bracket
        parts.append(box(24, y_top + 6, 146, 44, C["panel"], C["grid"], rx=6, sw=1))
        parts.append(txt(97, y_top + 24, r_lbl, 11, "700", C["ink"], "middle"))
        parts.append(txt(97, y_top + 42, cw_note, 10.5, "600", col, "middle"))
        # Down-right request arrow
        parts.append(line(xH, y_top + 4, xS, y_mid, C["blue"], 1.9, "", "arr-blue"))
        parts.append(txt((xH + xS) / 2, y_top + 13, req, 11, "700", C["blue_dark"], "middle"))
        # Down-left response arrow
        parts.append(line(xS, y_mid + 2, xH, y_bot, C["teal"], 1.9, "", "arr-teal"))
        parts.append(txt((xH + xS) / 2, y_mid + 26, resp, 11, "700", C["teal_dark"], "middle"))
        # Server state note on right
        parts.append(txt(xS + 16, y_mid + 4, cw_note, 11, "600", C["muted"], "start"))

    parts.append(box(642, 344, 154, 34, C["red_fill"], C["red"], rx=8, sw=1.4))
    parts.append(txt(719, 366, "总耗时 = 4 RTT = 40 ms", 11.5, "700", C["red_dark"], "middle"))
    return svg_wrap(w, h, "cn-6-064 HTTP/1.1 持续连接与慢开始 4-RTT 时序图", "\n".join(parts))


# ==============================================================================
# 23. cn-6-071: FTP Data Connection 6-RTT + cwnd Evolution
# ==============================================================================
def make_ftp_cwnd_cn_6_071() -> str:
    w, h = 840, 390
    parts = [header_block(w, "FTP 数据连接上传 18000 B（18 MSS）时序与拥塞窗口图", "ISN = 100 · MSS = 1000 B · 初始 ssthresh = 4 MSS · RTT = 10 ms ⇒ 总计 1 + 5 = 6 RTT (60 ms)")]

    # Left: RTT timeline bars for 6 RTTs
    parts.append(txt(24, 84, "各 RTT 传输轮次与累计已确认字节", 12.5, "700", C["blue_dark"]))
    rows = [
        ("RTT 1 (0–10ms)", 0, "三次握手前两步（SYN seq=100 耗 1 号 → 首字节 101）", C["panel"], C["sub"]),
        ("RTT 2 · 第1轮", 1, "发 1 段 (101–1100) · 收 ACK 1101 → cwnd: 1→2", C["blue_fill"], C["blue"]),
        ("RTT 3 · 第2轮", 2, "发 2 段 (1101–3100) · 收 ACK 2101 → cwnd=3 ★；ACK 3101 → 4", C["blue_fill"], C["blue"]),
        ("RTT 4 · 第3轮", 4, "发 4 段 (3101–7100) · 达阈值转拥塞避免 · ACK 7101 → cwnd=5 ★", C["teal_fill"], C["teal"]),
        ("RTT 5 · 第4轮", 5, "发 5 段 (7101–12100) · 拥塞避免 → cwnd=6", C["teal_fill"], C["teal"]),
        ("RTT 6 · 第5轮", 6, "发 6 段 (12101–18100) · 1+2+4+5+6 = 18 段全收 ✓", C["purple_fill"], C["purple"]),
    ]
    for i, (r_lbl, segs, desc, fill, stroke) in enumerate(rows):
        ry = 98 + i * 42
        parts.append(txt(24, ry + 20, r_lbl, 11, "700", C["ink"]))
        # Mini segment bar
        if segs > 0:
            for k in range(segs):
                parts.append(box(134 + k * 24, ry + 4, 21, 24, fill, stroke, rx=3, sw=1.3))
                parts.append(txt(134 + k * 24 + 10.5, ry + 20, "1K", 9, "700", C["ink"], "middle", True))
        else:
            parts.append(box(134, ry + 4, 141, 24, C["amber_fill"], C["amber"], rx=4, sw=1.2))
            parts.append(txt(204, ry + 20, "SYN / SYN+ACK", 10.5, "700", C["amber_dark"], "middle"))
        parts.append(txt(292, ry + 20, desc, 11, "700" if "★" in desc else "500", C["red_dark"] if "★" in desc else C["muted"]))

    # Bottom summary box
    parts.append(box(24, 352, w - 48, 28, C["panel"], C["grid"], rx=6, sw=1))
    parts.append(txt(38, 370, "挥手序号：文件末字节 18100 → 客户 FIN seq=18101 → 服务器 ACK ack=18102；平均速率 = 18000×8 ÷ 60 ms = 2.4 Mb/s", 11, "700", C["blue_dark"]))
    return svg_wrap(w, h, "cn-6-071 FTP 数据连接 6-RTT 与拥塞窗口图", "\n".join(parts))


# ==============================================================================
# 24. cn-6-076: HTTP Non-Persistent vs Persistent Timeline (Gantt Comparison)
# ==============================================================================
def make_http_persist_cn_6_076() -> str:
    w, h = 840, 330
    parts = [header_block(w, "HTTP 非持续连接 vs 持续连接时间轴对比（甘特图）", "1 个 HTML（发送时延忽略）+ 10 幅 GIF（每幅发送 35 ms）· RTT = 150 ms · 非流水线")]

    # Non-persistent
    parts.append(txt(24, 92, "一、非持续连接（每个对象都需重建 TCP 连接，总耗时 3650 ms）", 12.5, "700", C["red_dark"]))
    y1 = 104
    # HTML (300ms): TCP 150 + REQ 150
    parts.append(box(24, y1, 74, 34, C["amber_fill"], C["amber"], rx=4))
    parts.append(txt(61, y1 + 21, "TCP 150", 10, "700", C["amber_dark"], "middle"))
    parts.append(box(100, y1, 74, 34, C["blue_fill"], C["blue"], rx=4))
    parts.append(txt(137, y1 + 21, "HTML 150", 10, "700", C["blue_dark"], "middle"))
    # GIF 1 (335ms)
    parts.append(box(180, y1, 66, 34, C["amber_fill"], C["amber"], rx=4))
    parts.append(txt(213, y1 + 21, "TCP 150", 10, "700", C["amber_dark"], "middle"))
    parts.append(box(248, y1, 86, 34, C["teal_fill"], C["teal"], rx=4))
    parts.append(txt(291, y1 + 21, "GIF1 150+35", 10, "700", C["teal_dark"], "middle"))
    # GIF 2..10 compressed block
    parts.append(box(340, y1, 310, 34, C["red_fill"], C["red"], rx=4, sw=1.4, dash="4 2"))
    parts.append(txt(495, y1 + 21, "GIF 2 ~ GIF 10：每幅均需 150(TCP)+150(RTT)+35 = 335 ms", 11, "700", C["red_dark"], "middle"))
    parts.append(txt(660, y1 + 22, "300 + 335×10 = 3650 ms", 11.5, "700", C["red_dark"], "start", True))

    parts.append(line(24, 158, w - 24, 158, C["grid"], 1, "4 4"))

    # Persistent
    parts.append(txt(24, 184, "二、持续连接（复用唯一 TCP 连接，省去 10 次握手 1500 ms，总耗时 2150 ms）", 12.5, "700", C["teal_dark"]))
    y2 = 196
    parts.append(box(24, y2, 74, 34, C["amber_fill"], C["amber"], rx=4))
    parts.append(txt(61, y2 + 21, "TCP 150", 10, "700", C["amber_dark"], "middle"))
    parts.append(box(100, y2, 74, 34, C["blue_fill"], C["blue"], rx=4))
    parts.append(txt(137, y2 + 21, "HTML 150", 10, "700", C["blue_dark"], "middle"))
    parts.append(box(180, y2, 86, 34, C["teal_fill"], C["teal"], rx=4))
    parts.append(txt(223, y2 + 21, "GIF1 150+35", 10, "700", C["teal_dark"], "middle"))
    parts.append(box(272, y2, 236, 34, C["green_fill"], C["green"], rx=4, sw=1.4, dash="4 2"))
    parts.append(txt(390, y2 + 21, "GIF 2 ~ GIF 10：每幅仅 185 ms", 11, "700", C["green_dark"], "middle"))
    parts.append(txt(520, y2 + 22, "300 + 185×10 = 2150 ms", 11.5, "700", C["teal_dark"], "start", True))

    # Savings callout
    parts.append(box(24, 254, w - 48, 56, C["panel"], C["grid"], rx=8, sw=1))
    parts.append(txt(40, 276, "核心差异：持续连接只需 1 次 TCP 握手（150 ms），节省 10 × 150 = 1500 ms；", 11.5, "700", C["ink"]))
    parts.append(txt(40, 296, "非流水线方式下每个对象仍需串行等待 1 RTT + 发送时延（35 ms），故每幅 GIF 耗时 185 ms。", 11.5, "500", C["muted"]))
    return svg_wrap(w, h, "cn-6-076 HTTP 非持续与持续连接时间轴对比图", "\n".join(parts))


# ==============================================================================
# 25. cn-6-067: DNS Recursive + Iterative Query Flow Diagram
# ==============================================================================
def make_dns_query_cn_6_067() -> str:
    w, h = 840, 340
    parts = [header_block(w, "DNS 域名解析流程示意图（查询 www.abc.com）", "主机→本地 DNS 采用递归查询；本地 DNS 依次向根、顶级域、权限服务器采用迭代查询")]

    # Nodes
    parts.append(box(32, 162, 112, 52, C["blue_fill"], C["blue"], rx=8, sw=1.6))
    parts.append(txt(88, 184, "请求主机", 12.5, "700", C["blue_dark"], "middle"))
    parts.append(txt(88, 202, "www.abc.com?", 10.5, "500", C["muted"], "middle", True))

    parts.append(box(260, 162, 146, 52, C["teal_fill"], C["teal"], rx=8, sw=1.6))
    parts.append(txt(333, 184, "本地域名服务器", 12.5, "700", C["teal_dark"], "middle"))
    parts.append(txt(333, 202, "（含高速缓存）", 10.5, "600", C["teal_dark"], "middle"))

    targets = [
        (610, 82, "根域名服务器 ( . )", "返回 .com TLD 地址", C["amber_fill"], C["amber"], C["amber_dark"]),
        (610, 162, "顶级域服务器 (.com)", "返回 abc.com 权限地址", C["purple_fill"], C["purple"], C["purple_dark"]),
        (610, 242, "权限域名服务器 (abc.com)", "返回 www.abc.com 的 IP", C["green_fill"], C["green"], C["green_dark"]),
    ]
    for tx_b, ty_b, t1, t2, fill, stroke, dark in targets:
        parts.append(box(tx_b, ty_b, 200, 50, fill, stroke, rx=8, sw=1.5))
        parts.append(txt(tx_b + 100, ty_b + 21, t1, 11.5, "700", dark, "middle"))
        parts.append(txt(tx_b + 100, ty_b + 39, t2, 10, "500", C["muted"], "middle"))

    # Recursive arrows (1 & 8)
    parts.append(line(146, 176, 256, 176, C["blue"], 2, "", "arr-blue"))
    parts.append(txt(201, 168, "① 递归查询", 11, "700", C["blue_dark"], "middle"))
    parts.append(line(256, 200, 146, 200, C["green"], 2, "", "arr-green" if False else "arr-teal"))
    parts.append(txt(201, 218, "⑧ 返回最终 IP", 11, "700", C["teal_dark"], "middle"))

    # Iterative arrows (2/3, 4/5, 6/7)
    pairs = [
        (408, 172, 606, 98, "② 迭代查根", "③ .com 地址", C["amber"]),
        (408, 188, 606, 188, "④ 迭代查 .com", "⑤ abc.com 地址", C["purple"]),
        (408, 204, 606, 266, "⑥ 迭代查权限", "⑦ 目标 IP", C["teal"]),
    ]
    for x1, y1, x2, y2, l_go, l_ret, col in pairs:
        parts.append(line(x1, y1 - 5, x2, y2 - 5, col, 1.7, "", "arr-ink"))
        parts.append(line(x2, y2 + 7, x1, y1 + 7, col, 1.5, "4 3", "arr-ink"))
        parts.append(txt((x1 + x2) / 2, (y1 + y2) / 2 - 12, l_go, 10.5, "700", C["ink"], "middle"))
        parts.append(txt((x1 + x2) / 2, (y1 + y2) / 2 + 18, l_ret, 10, "500", C["muted"], "middle"))

    parts.append(box(24, 302, w - 48, 26, C["panel"], C["grid"], rx=6, sw=1))
    parts.append(txt(38, 319, "高速缓存：本地 DNS 将映射缓存后，下次查询直接由本地应答，跳过 ②~⑦ 步，显著降低延迟并减轻根服务器负载。", 11, "600", C["muted"]))
    return svg_wrap(w, h, "cn-6-067 DNS 递归与迭代查询流程图", "\n".join(parts))


# ==============================================================================
# 26. cn-7-021: Challenge-Response Authentication Sequence Diagram
# ==============================================================================
def make_auth_challenge_cn_7_021() -> str:
    w, h = 820, 340
    parts = [header_block(w, "最小挑战-响应（Challenge-Response）身份鉴别时序图", "通过一次性随机挑战 r 与共享密钥 K 计算 MAC，并绑定身份、角色与会话以防重放和反射攻击")]

    xA, xB = 180, 620
    parts.append(box(xA - 86, 74, 172, 30, C["blue_fill"], C["blue"], rx=6))
    parts.append(txt(xA, 93, "声称方 A（持密钥 K）", 12, "700", C["blue_dark"], "middle"))
    parts.append(box(xB - 86, 74, 172, 30, C["teal_fill"], C["teal"], rx=6))
    parts.append(txt(xB, 93, "验证方 B（持密钥 K）", 12, "700", C["teal_dark"], "middle"))
    parts.append(line(xA, 106, xA, 316, C["ink"], 1.8))
    parts.append(line(xB, 106, xB, 316, C["ink"], 1.8))

    # Step 1: B generates fresh nonce r
    parts.append(box(xB + 14, 118, 174, 34, C["amber_fill"], C["amber"], rx=6))
    parts.append(txt(xB + 101, 139, "生成一次性随机挑战 r", 11, "700", C["amber_dark"], "middle"))

    # Arrow 1: B -> A
    parts.append(line(xB, 152, xA, 174, C["teal"], 2.1, "", "arr-teal"))
    parts.append(txt((xA + xB) / 2, 156, "① Challenge: r（新随机数 + 会话标识 sid）", 11.5, "700", C["teal_dark"], "middle"))

    # Step 2: A computes MAC
    parts.append(box(20, 184, 152, 42, C["blue_fill"], C["blue"], rx=6))
    parts.append(txt(96, 202, "计算认证标签 tag =", 10.5, "700", C["blue_dark"], "middle"))
    parts.append(txt(96, 218, "MAC_K(r, role, A, B, sid)", 9.5, "600", C["ink"], "middle", True))

    # Arrow 2: A -> B
    parts.append(line(xA, 224, xB, 246, C["blue"], 2.1, "", "arr-blue"))
    parts.append(txt((xA + xB) / 2, 228, "② Response: tag = MAC_K(r || role || ID_A || ID_B || sid)", 11.5, "700", C["blue_dark"], "middle", True))

    # Step 3: B verifies & invalidates r
    parts.append(box(xB - 140, 260, 326, 48, C["green_fill"], C["green"], rx=6))
    parts.append(txt(xB + 23, 280, "③ B 核验 tag 合法、r 属于当前未完成会话", 11, "700", C["green_dark"], "middle"))
    parts.append(txt(xB + 23, 298, "随即标记 r 为已用/失效 → 拒绝任何旧响应重放", 11, "600", C["red_dark"], "middle"))
    return svg_wrap(w, h, "cn-7-021 挑战-响应鉴别时序图", "\n".join(parts))


# ==============================================================================
# 27. cn-7-024: IPsec ESP Transport Mode vs Tunnel Mode Encapsulation
# ==============================================================================
def make_ipsec_esp_cn_7_024() -> str:
    w, h = 840, 355
    parts = [header_block(w, "IPsec ESP 运输模式 vs 隧道模式封装与加密范围对比图", "关键区分：隧道模式下“内层 IP 首部被加密”，仅新增的“外层 IP 首部”明文可见供路由转发")]

    # Original IP packet
    parts.append(txt(24, 96, "原始 IP 分组", 12, "700", C["ink"]))
    parts.append(box(144, 76, 130, 34, C["amber_fill"], C["amber"], rx=4))
    parts.append(txt(209, 97, "原 IP 首部", 11.5, "700", C["amber_dark"], "middle"))
    parts.append(box(276, 76, 260, 34, C["blue_fill"], C["blue"], rx=4))
    parts.append(txt(406, 97, "TCP/UDP 首部 + 应用层数据", 11.5, "700", C["blue_dark"], "middle"))

    # Transport mode
    parts.append(txt(24, 162, "运输模式", 12.5, "700", C["teal_dark"]))
    parts.append(txt(24, 179, "(主机间保护)", 10.5, "500", C["muted"]))
    y_tr = 142
    parts.append(box(144, y_tr, 120, 36, C["amber_fill"], C["amber"], rx=4))
    parts.append(txt(204, y_tr + 22, "原 IP 首部", 11, "700", C["amber_dark"], "middle"))
    parts.append(box(266, y_tr, 80, 36, C["purple_fill"], C["purple"], rx=4))
    parts.append(txt(306, y_tr + 22, "ESP 头", 11, "700", C["purple_dark"], "middle"))
    parts.append(box(348, y_tr, 230, 36, C["blue_fill"], C["blue"], rx=4))
    parts.append(txt(463, y_tr + 22, "上层载荷（加密）", 11, "700", C["blue_dark"], "middle"))
    parts.append(box(580, y_tr, 80, 36, C["purple_fill"], C["purple"], rx=4))
    parts.append(txt(620, y_tr + 22, "ESP 尾", 11, "700", C["purple_dark"], "middle"))
    parts.append(box(662, y_tr, 96, 36, C["teal_fill"], C["teal"], rx=4))
    parts.append(txt(710, y_tr + 22, "ESP 认证", 11, "700", C["teal_dark"], "middle"))
    # Encryption bracket (348..660) & Auth bracket (266..660)
    parts.append(line(348, y_tr + 44, 660, y_tr + 44, C["red"], 2))
    parts.append(txt(504, y_tr + 58, "ESP 加密范围（不含原 IP 首部）", 10.5, "700", C["red_dark"], "middle"))

    # Tunnel mode
    parts.append(txt(24, 256, "隧道模式", 12.5, "700", C["blue_dark"]))
    parts.append(txt(24, 273, "(VPN 网关间)", 10.5, "500", C["muted"]))
    y_tu = 236
    parts.append(box(144, y_tu, 108, 36, C["green_fill"], C["green"], rx=4))
    parts.append(txt(198, y_tu + 22, "外层 IP 首部", 11, "700", C["green_dark"], "middle"))
    parts.append(box(254, y_tu, 72, 36, C["purple_fill"], C["purple"], rx=4))
    parts.append(txt(290, y_tu + 22, "ESP 头", 11, "700", C["purple_dark"], "middle"))
    parts.append(box(328, y_tu, 106, 36, C["red_fill"], C["red"], rx=4, sw=1.7))
    parts.append(txt(381, y_tu + 22, "内层 IP 首部", 11, "700", C["red_dark"], "middle"))
    parts.append(box(436, y_tu, 166, 36, C["blue_fill"], C["blue"], rx=4))
    parts.append(txt(519, y_tu + 22, "上层载荷", 11, "700", C["blue_dark"], "middle"))
    parts.append(box(604, y_tu, 72, 36, C["purple_fill"], C["purple"], rx=4))
    parts.append(txt(640, y_tu + 22, "ESP 尾", 11, "700", C["purple_dark"], "middle"))
    parts.append(box(678, y_tu, 94, 36, C["teal_fill"], C["teal"], rx=4))
    parts.append(txt(725, y_tu + 22, "ESP 认证", 11, "700", C["teal_dark"], "middle"))

    parts.append(line(328, y_tu + 44, 676, y_tu + 44, C["red"], 2.2))
    parts.append(txt(502, y_tu + 58, "ESP 加密范围（完整包含内层 IP 首部 + 载荷 + ESP 尾）", 10.5, "700", C["red_dark"], "middle"))
    parts.append(line(254, y_tu + 68, 676, y_tu + 68, C["teal"], 1.8, "5 3"))
    parts.append(txt(465, y_tu + 82, "ESP 完整性认证范围（ESP 头 ~ ESP 尾）", 10.5, "600", C["teal_dark"], "middle"))
    parts.append(txt(198, y_tu - 8, "明文路由", 10, "700", C["green_dark"], "middle"))

    return svg_wrap(w, h, "cn-7-024 IPsec ESP 运输模式与隧道模式封装对比图", "\n".join(parts))


# ==============================================================================
# 28. zju-extra-sdn-010: SDN OpenFlow Table-Miss Flow Installation
# ==============================================================================
def make_sdn_tablemiss() -> str:
    w, h = 840, 345
    parts = [header_block(w, "SDN OpenFlow Table-Miss 处理与流表安装流程图", "首包未命中触发 Packet-In 上报控制平面，控制器通过 Flow-Mod 下发可复用流表项")]

    # Control Plane box
    parts.append(box(24, 74, 792, 92, C["purple_fill"], C["purple"], rx=10, sw=1.4, dash="5 3"))
    parts.append(txt(40, 96, "控制平面（Control Plane）", 12, "700", C["purple_dark"]))
    parts.append(box(270, 94, 300, 56, "#ffffff", C["purple"], rx=8, sw=1.7))
    parts.append(txt(420, 118, "SDN 控制器（逻辑集中）", 13, "700", C["purple_dark"], "middle"))
    parts.append(txt(420, 138, "根据全网视图计算路由与安全策略", 11, "500", C["muted"], "middle"))

    # Data Plane box
    parts.append(box(24, 214, 792, 114, C["panel"], C["blue"], rx=10, sw=1.4))
    parts.append(txt(40, 236, "数据平面（Data Plane · OpenFlow 交换机）", 12, "700", C["blue_dark"]))

    # Step boxes in data plane
    parts.append(box(44, 250, 152, 60, C["amber_fill"], C["amber"], rx=8, sw=1.4))
    parts.append(txt(120, 275, "① 新流首包到达", 11.5, "700", C["amber_dark"], "middle"))
    parts.append(txt(120, 295, "查流表 → Table-Miss", 10.5, "600", C["red_dark"], "middle"))

    parts.append(box(244, 246, 352, 68, "#ffffff", C["blue"], rx=8, sw=1.6))
    parts.append(txt(420, 266, "OpenFlow 流表项（Flow Entry 三要素）", 11.5, "700", C["blue_dark"], "middle"))
    # Three columns inside flow entry
    cols = [
        (254, 108, "Match", "匹配首部字段", C["blue_fill"], C["blue"]),
        (366, 108, "Action", "转发/改写/丢弃", C["teal_fill"], C["teal"]),
        (478, 108, "Counters", "包/字节命中统计", C["amber_fill"], C["amber"]),
    ]
    for cx, cw, c1, c2, fill, stroke in cols:
        parts.append(box(cx, 274, cw, 34, fill, stroke, rx=4, sw=1.1))
        parts.append(txt(cx + cw / 2, 289, c1, 10.5, "700", C["ink"], "middle", True))
        parts.append(txt(cx + cw / 2, 303, c2, 9, "500", C["muted"], "middle"))

    parts.append(box(644, 250, 152, 60, C["green_fill"], C["green"], rx=8, sw=1.4))
    parts.append(txt(720, 275, "④ 后续同流报文", 11.5, "700", C["green_dark"], "middle"))
    parts.append(txt(720, 295, "直接命中线速转发 ✓", 10.5, "600", C["green_dark"], "middle"))

    # Connecting arrows
    parts.append(line(196, 280, 240, 280, C["ink"], 1.6, "", "arr-ink"))
    parts.append(line(596, 280, 640, 280, C["teal"], 1.8, "", "arr-teal"))

    # Packet-In (up) and Flow-Mod (down)
    parts.append(line(340, 244, 340, 154, C["red"], 2, "", "arr-red"))
    parts.append(txt(330, 194, "② Packet-In", 11.5, "700", C["red_dark"], "end", True))
    parts.append(txt(330, 209, "(上报报文或摘要)", 10, "500", C["muted"], "end"))

    parts.append(line(500, 154, 500, 244, C["purple"], 2, "", "arr-purple"))
    parts.append(txt(510, 194, "③ Flow-Mod", 11.5, "700", C["purple_dark"], "start", True))
    parts.append(txt(510, 209, "(下发安装流规则)", 10, "500", C["muted"], "start"))

    return svg_wrap(w, h, "zju-extra-sdn-010 SDN Table-Miss 流程图", "\n".join(parts))


# ==============================================================================
# Build All 28 SVGs & Manifest
# ==============================================================================
def build_all() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    svgs: dict[str, str] = {
        "gantt-cn-2-050.svg": make_gantt_cn_2_050(),
        "gantt-cn-1-014.svg": make_gantt_cn_1_014(),
        "gantt-cn-1-013.svg": make_gantt_cn_1_013(),
        "waveform-zju-hjs-hw4-02.svg": make_waveform_manchester(),
        "sr-overlap-cn-3-050.svg": make_sr_overlap_cn_3_050(),
        "csma-cd-cn-3-164.svg": make_csma_cd_cn_3_164(),
        "gbn-halfduplex-lkj22-hw2-07.svg": make_gbn_halfduplex(),
        "subnet-tree-cn-4-086.svg": make_subnet_tree_cn_4_086(),
        "subnet-tree-cn-4-061.svg": make_subnet_tree_cn_4_061(),
        "ip-frag-cn-4-094.svg": make_ip_frag_cn_4_094(),
        "ip-frag-cn-4-095.svg": make_ip_frag_cn_4_095(),
        "ip-frag-zju-920b.svg": make_ip_frag_zju_920b(),
        "cidr-align-zju-198-16.svg": make_cidr_align_198_16(),
        "cwnd-cn-5-060.svg": make_cwnd_chart(
            title="TCP 拥塞窗口演化曲线（初始 ssthresh = 8，cwnd = 12 超时）",
            subtitle="第 1–8 次传输：1, 2, 4, 8, 9, 10, 11, 12（超时）→ 重置 ssthresh = 6, cwnd = 1 → 第 13 次传输为 7 MSS",
            x_label="传输次数",
            y_label="cwnd (MSS)",
            series=[
                (1, 1), (2, 2), (3, 4), (4, 8), (5, 9), (6, 10), (7, 11), (8, 12),
                (9, 1), (10, 2), (11, 4), (12, 6), (13, 7), (14, 8), (15, 9),
            ],
            x_ticks=[(i, str(i)) for i in range(1, 16)],
            y_max=14,
            y_ticks=[0, 2, 4, 6, 8, 10, 12],
            thresholds=[(1, 8, 8, "初始 ssthresh = 8"), (9, 15, 6, "新 ssthresh = 12/2 = 6")],
            highlights=[(8, 12, "第8次=12(超时)", "amber"), (13, 7, "第13次 = 7 MSS ★", "red")],
            footnote="规律：慢开始指数翻倍（不超过 ssthresh），达到 ssthresh 后转拥塞避免每轮 +1。",
        ),
        "cwnd-cn-5-084.svg": make_cwnd_chart(
            title="TCP 超时恢复拥塞窗口曲线（16 KB 超时 → 恢复至 16 KB）",
            subtitle="时刻 0 超时：ssthresh = 16/2 = 8 KB，cwnd = 1 KB · 3 RTT 慢开始 + 8 RTT 拥塞避免 = 11 RTT",
            x_label="经过 RTT 数",
            y_label="cwnd (KB)",
            series=[(0, 1), (1, 2), (2, 4), (3, 8), (4, 9), (5, 10), (6, 11), (7, 12), (8, 13), (9, 14), (10, 15), (11, 16)],
            x_ticks=[(i, str(i)) for i in range(0, 12)],
            y_max=18,
            y_ticks=[0, 4, 8, 12, 16],
            thresholds=[(0, 11, 8, "ssthresh = 8 KB")],
            highlights=[(3, 8, "3 RTT 达门限 8KB", "teal"), (11, 16, "11 RTT 恢复 16KB ★", "red")],
            footnote="慢开始（0→3 RTT）：1→2→4→8 KB；拥塞避免（3→11 RTT）：每 RTT +1 KB，共 3 + 8 = 11 RTT。",
        ),
        "cwnd-cn-5-101.svg": make_cwnd_chart(
            title="TCP 慢开始与拥塞避免全过程（初始 ssthresh = 12，达 16 超时）",
            subtitle="超时瞬间 cwnd 由 16 立即重置为 1（不额外占 RTT），新 ssthresh = 8 → 经 11 个 RTT 恢复至 16",
            x_label="传输轮次 (RTT)",
            y_label="cwnd (MSS)",
            series=[
                (0, 1), (1, 2), (2, 4), (3, 8), (4, 12), (5, 13), (6, 14), (7, 15), (8, 16),
                (8, 1), (9, 2), (10, 4), (11, 8), (12, 9), (13, 10), (14, 11), (15, 12), (16, 13), (17, 14), (18, 15), (19, 16),
            ],
            x_ticks=[(i, str(i)) for i in range(0, 20)],
            y_max=18,
            y_ticks=[0, 4, 8, 12, 16],
            thresholds=[(0, 8, 12, "初始 ssthresh = 12"), (8, 19, 8, "新 ssthresh = 8")],
            highlights=[(8, 16, "轮次8: 16 超时", "amber"), (19, 16, "轮次19: 恢复16 (共11 RTT) ★", "red")],
            timeout_x=8,
            timeout_drop_from=16,
            footnote="注意：轮次 8 发生超时后立即从 16 跌至 1（轮次差 19 − 8 = 11 RTT：3 RTT 慢开始 + 8 RTT 拥塞避免）。",
        ),
        "cwnd-cn-5-104.svg": make_cwnd_chart(
            title="TCP 超时后 4 轮成功传输拥塞窗口曲线（18 KB 超时，MSS = 1 KB）",
            subtitle="超时后 ssthresh = 18/2 = 9 KB，cwnd 重置为 1 KB；第 4 轮成功后触及门限 9 KB",
            x_label="成功传输轮次",
            y_label="cwnd (KB)",
            series=[(0, 1), (1, 2), (2, 4), (3, 8), (4, 9)],
            x_ticks=[(0, "超时后(0)"), (1, "第1轮后"), (2, "第2轮后"), (3, "第3轮后"), (4, "第4轮后")],
            y_max=12,
            y_ticks=[0, 2, 4, 6, 8, 9, 10],
            thresholds=[(0, 4, 9, "ssthresh = 18/2 = 9 KB")],
            highlights=[(4, 9, "第4轮后 = 9 KB ★", "red")],
            footnote="第 3 轮后 cwnd = 8 KB，第 4 轮慢开始上限受限于 ssthresh = 9 KB，故增至 9 KB（而非 16 KB）。",
        ),
        "cwnd-zju-lkj-052.svg": make_cwnd_chart(
            title="TCP 超时后 6 轮拥塞窗口演化曲线（18 KB 超时，MSS = 1 KB）",
            subtitle="按课堂轮次模型：ssthresh = 9 KB，各轮次窗口依次为 1 → 2 → 4 → 8 → 9 → 10 KB",
            x_label="传输轮次",
            y_label="cwnd (KB)",
            series=[(1, 1), (2, 2), (3, 4), (4, 8), (5, 9), (6, 10)],
            x_ticks=[(1, "第1轮"), (2, "第2轮"), (3, "第3轮"), (4, "第4轮"), (5, "第5轮"), (6, "第6轮")],
            y_max=12,
            y_ticks=[0, 2, 4, 6, 8, 9, 10],
            thresholds=[(1, 6, 9, "ssthresh = 18/2 = 9 KB")],
            highlights=[(5, 9, "第5轮触顶 9KB", "amber"), (6, 10, "第6轮 = 10 KB ★", "red")],
            footnote="第 5 轮触顶 ssthresh = 9 KB 后转入拥塞避免（线性 +1），故第 6 轮为 10 KB。",
        ),
        "cwnd-zju-hjs-hw6-03.svg": make_cwnd_chart(
            title="TCP Tahoe 超时后 10 轮拥塞窗口曲线（128 KB 超时，MSS = 1 KB）",
            subtitle="超时后 ssthresh = 64 KB，cwnd = 1 KB · 6 轮慢开始达 64 KB + 4 轮拥塞避免达 68 KB",
            x_label="成功传输轮次",
            y_label="cwnd (KB)",
            series=[(0, 1), (1, 2), (2, 4), (3, 8), (4, 16), (5, 32), (6, 64), (7, 65), (8, 66), (9, 67), (10, 68)],
            x_ticks=[(i, str(i)) for i in range(0, 11)],
            y_max=80,
            y_ticks=[0, 16, 32, 48, 64, 80],
            thresholds=[(0, 10, 64, "ssthresh = 128/2 = 64 KB")],
            highlights=[(6, 64, "第6轮后达 64KB", "teal"), (10, 68, "第10轮后 = 68 KB ★", "red")],
            footnote="慢开始：1→2→4→8→16→32→64 KB（6 轮）；拥塞避免：64→65→66→67→68 KB（4 轮）。",
        ),
        "cwnd-zju-xht-hw6-08.svg": make_cwnd_chart(
            title="TCP 超时后 5 轮慢开始窗口曲线（64 KB 超时，MSS = 1 KB）",
            subtitle="超时后 ssthresh = 64/2 = 32 KB，cwnd = 1 KB · 连续 5 轮慢开始：1 → 2 → 4 → 8 → 16 → 32 KB",
            x_label="成功传输轮次",
            y_label="cwnd (KB)",
            series=[(0, 1), (1, 2), (2, 4), (3, 8), (4, 16), (5, 32)],
            x_ticks=[(i, f"第{i}轮后" if i else "超时后(0)") for i in range(0, 6)],
            y_max=38,
            y_ticks=[0, 8, 16, 24, 32],
            thresholds=[(0, 5, 32, "ssthresh = 64/2 = 32 KB")],
            highlights=[(5, 32, "第5轮后 = 32 KB ★", "red")],
            footnote="5 轮均处于慢开始阶段，第 5 轮成功后恰好达到 ssthresh = 32 KB。",
        ),
        "tcp-rwnd-cn-5-107.svg": make_tcp_rwnd_cn_5_107(),
        "http-slowstart-cn-6-064.svg": make_http_slowstart_cn_6_064(),
        "ftp-cwnd-cn-6-071.svg": make_ftp_cwnd_cn_6_071(),
        "http-persist-cn-6-076.svg": make_http_persist_cn_6_076(),
        "dns-query-cn-6-067.svg": make_dns_query_cn_6_067(),
        "auth-challenge-cn-7-021.svg": make_auth_challenge_cn_7_021(),
        "ipsec-esp-cn-7-024.svg": make_ipsec_esp_cn_7_024(),
        "sdn-tablemiss-zju-sdn-010.svg": make_sdn_tablemiss(),
    }

    for fname, content in svgs.items():
        # Strict XML well-formedness validation
        ET.fromstring(content.encode("utf-8"))
        (OUT_DIR / fname).write_text(content, encoding="utf-8")

    # Map question IDs -> diagram entries (relative to app/)
    entries = {
        "cn-1-013": [{"src": "assets/diagrams/gantt-cn-1-013.svg", "alt": "三跳分组交换流水线甘特图", "caption": "图示：1000 个分组经 3 段链路的流水线甘特图（总耗时 80.16 ms）"}],
        "cn-1-014": [{"src": "assets/diagrams/gantt-cn-1-014.svg", "alt": "报文交换与分组交换甘特对比图", "caption": "图示：报文交换（1600 ms）与分组交换流水线（801 ms）甘特对比"}],
        "cn-2-050": [{"src": "assets/diagrams/gantt-cn-2-050.svg", "alt": "分组交换流水线甘特图（时空图）", "caption": "图示：单分组（2075 μs）与双分组 5 段流水线甘特图（1575 μs）"}],
        "cn-3-050": [{"src": "assets/diagrams/sr-overlap-cn-3-050.svg", "alt": "选择重传新旧窗口重叠示意图", "caption": "图示：W_T=6、W_R=3 时新旧窗口在序号 0 处重叠引发歧义"}],
        "cn-3-164": [{"src": "assets/diagrams/csma-cd-cn-3-164.svg", "alt": "CSMA/CD 冲突检测时空图与停等周期", "caption": "图示：CSMA/CD 最短/最长冲突检测时空图（t₀ / 2t₀）及停等发送周期"}],
        "zju-past-2324-05": [{"src": "assets/diagrams/csma-cd-cn-3-164.svg", "alt": "CSMA/CD 冲突检测时空图与停等周期", "caption": "图示：CSMA/CD 最短/最长冲突检测时空图（0.01 ms / 0.02 ms）与停等周期"}],
        "zju-hjs-hw4-02": [{"src": "assets/diagrams/waveform-zju-hjs-hw4-02.svg", "alt": "0001110101 的 Manchester 编码波形图", "caption": "图示：比特流 0001110101 的 Manchester 编码波形（0: 低→高，1: 高→低）"}],
        "zju-lkj22-hw2-07": [{"src": "assets/diagrams/gbn-halfduplex-lkj22-hw2-07.svg", "alt": "GBN 半双工双向帧交换时序图", "caption": "图示：Case A（无超时）与 Case B（A2 丢失重传）帧交换时序"}],
        "cn-4-061": [{"src": "assets/diagrams/subnet-tree-cn-4-061.svg", "alt": "4 子网聚合二叉树示意图", "caption": "图示：/24 地址空间二叉树（选项 C 011/27 至少需要 5 个子网）"}],
        "cn-4-086": [{"src": "assets/diagrams/subnet-tree-cn-4-086.svg", "alt": "3 子网划分二叉树示意图", "caption": "图示：/24 地址空间二叉树（选项 B 00/26 至少需要 4 个子网）"}],
        "cn-4-094": [{"src": "assets/diagrams/ip-frag-cn-4-094.svg", "alt": "IPv4 单级分片字节区间示意图", "caption": "图示：4000 B IP 数据报在 MTU=1500 B 下的 3 个分片与偏移量"}],
        "cn-4-095": [{"src": "assets/diagrams/ip-frag-cn-4-095.svg", "alt": "IPv4 两级分片示意图", "caption": "图示：2000 B 载荷经 MTU 1500 B 与 MTU 576 B 的两级分片结果"}],
        "zju-lkj22-hw2-03": [{"src": "assets/diagrams/ip-frag-zju-920b.svg", "alt": "三链路 IPv4 分片过程示意图", "caption": "图示：920 B 载荷经三段链路（MTU 1010 / 504 / 500 B）的分片字段"}],
        "zju-hjs-hw5-05": [{"src": "assets/diagrams/ip-frag-zju-920b.svg", "alt": "三链路 IPv4 分片过程示意图", "caption": "图示：920 B 载荷经三段链路（MTU 1010 / 504 / 500 B）的分片字段"}],
        "zju-xht-hw5-15": [{"src": "assets/diagrams/cidr-align-zju-198-16.svg", "alt": "CIDR 地址块对齐分配示意图", "caption": "图示：198.16.0.0 起按 2 的幂次对齐分配 A/B/C/D 及对齐空洞"}],
        "zju-hjs-hw5-06": [{"src": "assets/diagrams/cidr-align-zju-198-16.svg", "alt": "CIDR 地址块对齐分配示意图", "caption": "图示：198.16.0.0 起按 2 的幂次对齐分配 A/B/C/D 及对齐空洞"}],
        "cn-5-060": [{"src": "assets/diagrams/cwnd-cn-5-060.svg", "alt": "TCP 拥塞窗口演化曲线", "caption": "图示：初始 ssthresh=8、cwnd=12 超时后至第 15 次传输的 cwnd 折线"}],
        "cn-5-084": [{"src": "assets/diagrams/cwnd-cn-5-084.svg", "alt": "TCP 超时恢复 cwnd 折线图", "caption": "图示：16 KB 超时重置后经 11 RTT 恢复至 16 KB 的 cwnd 曲线"}],
        "cn-5-101": [{"src": "assets/diagrams/cwnd-cn-5-101.svg", "alt": "TCP 慢开始与拥塞避免全过程曲线", "caption": "图示：ssthresh=12 升至 16 超时瞬间跌至 1，再经 11 RTT 恢复至 16"}],
        "cn-5-104": [{"src": "assets/diagrams/cwnd-cn-5-104.svg", "alt": "TCP 18 KB 超时后 4 轮演化曲线", "caption": "图示：18 KB 超时后（ssthresh=9 KB）4 轮成功传输的 cwnd 变化"}],
        "zju-hjs-hw6-04": [{"src": "assets/diagrams/cwnd-cn-5-104.svg", "alt": "TCP 18 KB 超时后 4 轮演化曲线", "caption": "图示：18 KB 超时后（ssthresh=9 KB）4 轮成功传输的 cwnd 变化"}],
        "zju-lkj-052": [{"src": "assets/diagrams/cwnd-zju-lkj-052.svg", "alt": "TCP 18 KB 超时后 6 轮演化曲线", "caption": "图示：18 KB 超时后（ssthresh=9 KB）第 1–6 轮 cwnd 变化至 10 KB"}],
        "zju-hjs-hw6-03": [{"src": "assets/diagrams/cwnd-zju-hjs-hw6-03.svg", "alt": "TCP Tahoe 128 KB 超时后 10 轮演化曲线", "caption": "图示：128 KB 超时后（ssthresh=64 KB）10 轮演化至 68 KB"}],
        "zju-xht-hw6-08": [{"src": "assets/diagrams/cwnd-zju-xht-hw6-08.svg", "alt": "TCP 64 KB 超时后 5 轮演化曲线", "caption": "图示：64 KB 超时后（ssthresh=32 KB）5 轮慢开始升至 32 KB"}],
        "cn-5-107": [{"src": "assets/diagrams/tcp-rwnd-cn-5-107.svg", "alt": "TCP 接收缓存耗尽与连接释放图", "caption": "图示：5 RTT 填满 20 KB 接收缓存与 1.5 RTT 最短连接释放时序"}],
        "cn-6-064": [{"src": "assets/diagrams/http-slowstart-cn-6-064.svg", "alt": "HTTP/1.1 持续连接与慢开始 4-RTT 时序图", "caption": "图示：HTTP/1.1 持续连接结合 TCP 慢开始的 4 RTT（40 ms）时序"}],
        "cn-6-067": [{"src": "assets/diagrams/dns-query-cn-6-067.svg", "alt": "DNS 递归与迭代查询流程图", "caption": "图示：www.abc.com 域名解析的递归 + 迭代查询流程与缓存机制"}],
        "cn-6-071": [{"src": "assets/diagrams/ftp-cwnd-cn-6-071.svg", "alt": "FTP 数据连接 6-RTT 与拥塞窗口图", "caption": "图示：FTP 上传 18 MSS 的 6 RTT 传输轮次与关键 ACK 对应 cwnd"}],
        "cn-6-076": [{"src": "assets/diagrams/http-persist-cn-6-076.svg", "alt": "HTTP 非持续与持续连接时间轴对比图", "caption": "图示：非持续连接（3650 ms）与持续连接（2150 ms）时间轴对比"}],
        "cn-7-021": [{"src": "assets/diagrams/auth-challenge-cn-7-021.svg", "alt": "挑战-响应身份鉴别时序图", "caption": "图示：基于一次性挑战 r 与 MAC 的防重放身份鉴别流程"}],
        "cn-7-024": [{"src": "assets/diagrams/ipsec-esp-cn-7-024.svg", "alt": "IPsec ESP 运输模式与隧道模式封装对比图", "caption": "图示：ESP 运输模式与隧道模式封装结构及加密/认证覆盖范围"}],
        "zju-extra-sdn-010": [{"src": "assets/diagrams/sdn-tablemiss-zju-sdn-010.svg", "alt": "SDN OpenFlow Table-Miss 处理流程图", "caption": "图示：Table-Miss 触发 Packet-In、Flow-Mod 下发及流表项三要素"}],
    }

    manifest = {
        "version": 1,
        "generatedBy": "scripts/generate_answer_diagrams.py",
        "entries": entries,
    }
    MANIFEST_PATH.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"generated {len(svgs)} SVG diagrams in {OUT_DIR.relative_to(ROOT)} covering {len(entries)} questions")


if __name__ == "__main__":
    build_all()
