#!/usr/bin/env python3
"""Generate crisp, brand-matched SVG illustrations for original Chinese OJ problems
and attach them to the local problem packs and web/public/images/.
"""
import json
import shutil
from pathlib import Path

IMG_DIR = Path('problem_packs/fps_chinese/images')
PUBLIC_IMG_DIR = Path('web/public/images')
PACKS = [
    Path('problem_packs/gzist_cn_curriculum.json'),
    Path('problem_packs/gzist_cn_hot_original.json'),
]

BLUE9 = '#0e3477'
BLUE7 = '#16467c'
BLUE5 = '#0f4b8e'
BLUE3 = '#5b82a8'
BLUE1 = '#e4e9ef'
BG = '#f8fafd'
WATER = '#93c5fd'
OK = '#1a7f4b'
OK_BG = '#e8f5ee'
WARN = '#d97706'
WARN_BG = '#fff8eb'


def wrap_svg(w: int, h: int, title: str, body: str) -> str:
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" '
        f'style="font-family:system-ui,-apple-system,PingFang SC,Microsoft YaHei,sans-serif;background:{BG}">\n'
        f'<rect x="1" y="1" width="{w-2}" height="{h-2}" rx="10" fill="{BG}" stroke="{BLUE1}" stroke-width="1.5"/>\n'
        f'<text x="16" y="24" font-size="13" font-weight="700" fill="{BLUE9}">{title}</text>\n'
        f'{body}\n</svg>\n'
    )


def svg_matrix_transpose() -> str:
    b = []
    # 2x3 matrix
    vals = [[1, 2, 3], [4, 5, 6]]
    colors = ['#edf3fc', OK_BG]
    for r in range(2):
        for c in range(3):
            x, y = 28 + c * 46, 48 + r * 42
            b.append(f'<rect x="{x}" y="{y}" width="40" height="36" rx="6" fill="{colors[r]}" stroke="{BLUE3}"/>')
            b.append(f'<text x="{x+20}" y="{y+23}" text-anchor="middle" font-size="14" font-weight="700" fill="{BLUE9}">{vals[r][c]}</text>')
    b.append(f'<text x="95" y="148" text-anchor="middle" font-size="12" fill="#5b6b7a">原矩阵 (2×3)</text>')
    b.append(f'<path d="M185 88 L235 88" stroke="{BLUE7}" stroke-width="2.5" marker-end="url(#arr)"/>')
    b.append(f'<defs><marker id="arr" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 Z" fill="{BLUE7}"/></marker></defs>')
    # 3x2 transposed
    for r in range(3):
        for c in range(2):
            x, y = 258 + c * 46, 36 + r * 38
            b.append(f'<rect x="{x}" y="{y}" width="40" height="32" rx="6" fill="{colors[c]}" stroke="{BLUE3}"/>')
            b.append(f'<text x="{x+20}" y="{y+21}" text-anchor="middle" font-size="14" font-weight="700" fill="{BLUE9}">{vals[c][r]}</text>')
    b.append(f'<text x="302" y="164" text-anchor="middle" font-size="12" fill="#5b6b7a">转置矩阵 (3×2)</text>')
    return wrap_svg(390, 180, '矩阵转置示例：行与列互换', '\n'.join(b))


def svg_binary_tree_depth() -> str:
    b = [
        f'<line x1="180" y1="62" x2="115" y2="122" stroke="{BLUE3}" stroke-width="2"/>',
        f'<line x1="180" y1="62" x2="245" y2="122" stroke="{BLUE3}" stroke-width="2"/>',
        f'<circle cx="180" cy="62" r="20" fill="#edf3fc" stroke="{BLUE7}" stroke-width="2"/>',
        f'<text x="180" y="67" text-anchor="middle" font-size="14" font-weight="700" fill="{BLUE9}">1</text>',
        f'<circle cx="115" cy="122" r="20" fill="{OK_BG}" stroke="{OK}" stroke-width="2"/>',
        f'<text x="115" y="127" text-anchor="middle" font-size="14" font-weight="700" fill="{OK}">2</text>',
        f'<circle cx="245" cy="122" r="20" fill="{OK_BG}" stroke="{OK}" stroke-width="2"/>',
        f'<text x="245" y="127" text-anchor="middle" font-size="14" font-weight="700" fill="{OK}">3</text>',
        f'<text x="300" y="66" font-size="12" fill="#5b6b7a">第 1 层（根）</text>',
        f'<text x="300" y="126" font-size="12" fill="{OK}" font-weight="600">第 2 层 → 最大深度 = 2</text>',
    ]
    return wrap_svg(440, 165, '二叉树最大深度示例', '\n'.join(b))


def svg_connected_components() -> str:
    b = [
        f'<ellipse cx="125" cy="95" rx="95" ry="52" fill="#edf3fc" stroke="{BLUE3}" stroke-dasharray="5,4"/>',
        f'<ellipse cx="325" cy="95" rx="72" ry="44" fill="{OK_BG}" stroke="{OK}" stroke-dasharray="5,4"/>',
        f'<line x1="68" y1="95" x2="125" y2="70" stroke="{BLUE7}" stroke-width="2.5"/>',
        f'<line x1="125" y1="70" x2="182" y2="105" stroke="{BLUE7}" stroke-width="2.5"/>',
        f'<line x1="288" y1="95" x2="362" y2="95" stroke="{OK}" stroke-width="2.5"/>',
    ]
    for label, cx, cy, col in [('1', 68, 95, BLUE7), ('2', 125, 70, BLUE7), ('3', 182, 105, BLUE7), ('4', 288, 95, OK), ('5', 362, 95, OK)]:
        b.append(f'<circle cx="{cx}" cy="{cy}" r="16" fill="#fff" stroke="{col}" stroke-width="2"/>')
        b.append(f'<text x="{cx}" y="{cy+5}" text-anchor="middle" font-size="13" font-weight="700" fill="{col}">{label}</text>')
    b.append(f'<text x="125" y="162" text-anchor="middle" font-size="12" fill="{BLUE7}">连通块 #1</text>')
    b.append(f'<text x="325" y="162" text-anchor="middle" font-size="12" fill="{OK}">连通块 #2（共 2 个）</text>')
    return wrap_svg(430, 178, '无向图连通块示例（n=5, m=3）', '\n'.join(b))


def svg_interval_scheduling() -> str:
    b = [f'<line x1="40" y1="142" x2="380" y2="142" stroke="{BLUE3}" stroke-width="1.5"/>']
    for i in range(1, 6):
        x = 40 + (i - 1) * 76
        b.append(f'<line x1="{x}" y1="137" x2="{x}" y2="147" stroke="{BLUE3}"/>')
        b.append(f'<text x="{x}" y="162" text-anchor="middle" font-size="11" fill="#5b6b7a">{i}</text>')
    bars = [
        (1, 3, 48, OK_BG, OK, '[1, 3] ✓ 选中'),
        (2, 4, 80, '#fdecec', '#b3261e', '[2, 4] × 重叠跳过'),
        (3, 5, 110, OK_BG, OK, '[3, 5] ✓ 端点相接可选'),
    ]
    for l, r, y, bg, bd, txt in bars:
        x1, x2 = 40 + (l - 1) * 76, 40 + (r - 1) * 76
        b.append(f'<rect x="{x1}" y="{y}" width="{x2-x1}" height="22" rx="5" fill="{bg}" stroke="{bd}" stroke-width="1.5"/>')
        b.append(f'<text x="{(x1+x2)/2}" y="{y+15}" text-anchor="middle" font-size="11" font-weight="600" fill="{bd}">{txt}</text>')
    return wrap_svg(420, 175, '最多不重叠活动数示例（答案 = 2）', '\n'.join(b))


def svg_container_water() -> str:
    h = [1, 8, 6, 2, 5, 4, 8, 3, 7]
    b = []
    # Water between idx 1 (h=8) and idx 8 (h=7) => height 7
    x1, x2 = 34 + 1 * 40, 34 + 8 * 40
    top_y = 170 - 7 * 15
    b.append(f'<rect x="{x1+10}" y="{top_y}" width="{x2-x1}" height="{7*15}" fill="{WATER}" fill-opacity="0.38"/>')
    for i, v in enumerate(h):
        x = 34 + i * 40
        bh = v * 15
        col = BLUE7 if i in (1, 8) else '#94a3b8'
        b.append(f'<rect x="{x+6}" y="{170-bh}" width="12" height="{bh}" rx="2" fill="{col}"/>')
        b.append(f'<text x="{x+12}" y="186" text-anchor="middle" font-size="11" fill="#5b6b7a">{v}</text>')
    b.append(f'<text x="200" y="122" text-anchor="middle" font-size="13" font-weight="700" fill="{BLUE9}">面积 = (8 - 1) × min(8, 7) = 49</text>')
    return wrap_svg(410, 200, '盛水最多的容器示例：[1,8,6,2,5,4,8,3,7]', '\n'.join(b))


def svg_trap_rain() -> str:
    h = [0, 1, 0, 2, 1, 0, 1, 3, 2, 1, 2, 1]
    n = len(h)
    lm, rm = [0]*n, [0]*n
    for i in range(n): lm[i] = max(h[i], lm[i-1] if i else 0)
    for i in range(n-1, -1, -1): rm[i] = max(h[i], rm[i+1] if i+1 < n else 0)
    b = []
    cell = 28
    for i, v in enumerate(h):
        x = 28 + i * cell
        w_top = min(lm[i], rm[i])
        for level in range(1, w_top + 1):
            y = 160 - level * cell
            fill = BLUE7 if level <= v else WATER
            b.append(f'<rect x="{x}" y="{y}" width="{cell-2}" height="{cell-2}" rx="3" fill="{fill}" stroke="#fff" stroke-width="1"/>')
        b.append(f'<text x="{x+13}" y="176" text-anchor="middle" font-size="11" fill="#5b6b7a">{v}</text>')
    b.append(f'<rect x="270" y="34" width="12" height="12" rx="2" fill="{BLUE7}"/><text x="287" y="44" font-size="11" fill="#5b6b7a">柱子</text>')
    b.append(f'<rect x="330" y="34" width="12" height="12" rx="2" fill="{WATER}"/><text x="347" y="44" font-size="11" fill="#5b6b7a">雨水 (共 6)</text>')
    return wrap_svg(420, 190, '柱状地形接雨水示例', '\n'.join(b))


def svg_merge_intervals() -> str:
    b = [
        f'<text x="24" y="54" font-size="12" fill="#5b6b7a">合并前：</text>',
        f'<rect x="88" y="40" width="52" height="20" rx="4" fill="#edf3fc" stroke="{BLUE5}"/><text x="114" y="54" text-anchor="middle" font-size="11" fill="{BLUE9}">[1, 3]</text>',
        f'<rect x="114" y="66" width="84" height="20" rx="4" fill="#edf3fc" stroke="{BLUE5}"/><text x="156" y="80" text-anchor="middle" font-size="11" fill="{BLUE9}">[2, 6]</text>',
        f'<rect x="220" y="40" width="52" height="20" rx="4" fill="#edf3fc" stroke="{BLUE5}"/><text x="246" y="54" text-anchor="middle" font-size="11" fill="{BLUE9}">[8, 10]</text>',
        f'<rect x="296" y="40" width="66" height="20" rx="4" fill="#edf3fc" stroke="{BLUE5}"/><text x="329" y="54" text-anchor="middle" font-size="11" fill="{BLUE9}">[15, 18]</text>',
        f'<text x="24" y="128" font-size="12" fill="{OK}" font-weight="600">合并后：</text>',
        f'<rect x="88" y="114" width="110" height="22" rx="4" fill="{OK_BG}" stroke="{OK}" stroke-width="1.5"/><text x="143" y="129" text-anchor="middle" font-size="11" font-weight="700" fill="{OK}">[1, 6]</text>',
        f'<rect x="220" y="114" width="52" height="22" rx="4" fill="{OK_BG}" stroke="{OK}" stroke-width="1.5"/><text x="246" y="129" text-anchor="middle" font-size="11" font-weight="700" fill="{OK}">[8, 10]</text>',
        f'<rect x="296" y="114" width="66" height="22" rx="4" fill="{OK_BG}" stroke="{OK}" stroke-width="1.5"/><text x="329" y="129" text-anchor="middle" font-size="11" font-weight="700" fill="{OK}">[15, 18]</text>',
    ]
    return wrap_svg(390, 155, '合并重叠区间示例', '\n'.join(b))


def svg_sliding_window() -> str:
    arr = [1, 3, -1, -3, 5, 3, 6, 7]
    b = []
    for i, v in enumerate(arr):
        x = 24 + i * 44
        b.append(f'<rect x="{x}" y="48" width="38" height="32" rx="5" fill="#fff" stroke="{BLUE3}"/>')
        b.append(f'<text x="{x+19}" y="69" text-anchor="middle" font-size="13" font-weight="700" fill="{BLUE9}">{v}</text>')
    # Highlight window 1: [1, 3, -1]
    b.append(f'<rect x="20" y="44" width="134" height="40" rx="7" fill="none" stroke="{OK}" stroke-width="2.5"/>')
    b.append(f'<text x="87" y="104" text-anchor="middle" font-size="11" font-weight="700" fill="{OK}">窗口 1 最大 = 3</text>')
    # Highlight window 5: [3, 6, 7]
    b.append(f'<rect x="240" y="44" width="134" height="40" rx="7" fill="none" stroke="{BLUE7}" stroke-width="2.5" stroke-dasharray="5,3"/>')
    b.append(f'<text x="307" y="104" text-anchor="middle" font-size="11" font-weight="700" fill="{BLUE7}">末窗口最大 = 7</text>')
    b.append(f'<text x="200" y="132" text-anchor="middle" font-size="12" fill="#5b6b7a">输出序列：3 3 5 5 6 7（窗口大小 k = 3）</text>')
    return wrap_svg(400, 150, '滑动窗口最大值示例', '\n'.join(b))


def svg_rotated_search() -> str:
    pts = [(0, 4), (1, 5), (2, 6), (3, 7), (4, 0), (5, 1), (6, 2)]
    b = []
    # Two monotonic segments
    p1 = ' '.join(f'{44 + i*48},{145 - v*14}' for i, v in pts[:4])
    p2 = ' '.join(f'{44 + i*48},{145 - v*14}' for i, v in pts[4:])
    b.append(f'<polyline points="{p1}" fill="none" stroke="{BLUE7}" stroke-width="2.5"/>')
    b.append(f'<polyline points="{p2}" fill="none" stroke="{OK}" stroke-width="2.5"/>')
    b.append(f'<line x1="212" y1="42" x2="212" y2="155" stroke="{WARN}" stroke-dasharray="4,3"/>')
    b.append(f'<text x="216" y="54" font-size="11" fill="{WARN}">旋转断点</text>')
    for i, v in pts:
        cx, cy = 44 + i*48, 145 - v*14
        col = BLUE7 if i < 4 else OK
        b.append(f'<circle cx="{cx}" cy="{cy}" r="5" fill="{col}"/>')
        b.append(f'<text x="{cx}" y="{cy-9}" text-anchor="middle" font-size="11" font-weight="700" fill="{col}">{v}</text>')
        b.append(f'<text x="{cx}" y="166" text-anchor="middle" font-size="10" fill="#5b6b7a">i={i}</text>')
    return wrap_svg(390, 180, '旋转有序数组结构：[4,5,6,7 | 0,1,2]', '\n'.join(b))


def svg_num_islands() -> str:
    grid = ['11000', '11000', '00100', '00011']
    island_colors = {(0,0):'#16467c',(0,1):'#16467c',(1,0):'#16467c',(1,1):'#16467c',
                     (2,2):OK,(3,3):WARN,(3,4):WARN}
    b = []
    for r in range(4):
        for c in range(5):
            x, y = 40 + c * 34, 42 + r * 30
            col = island_colors.get((r, c), '#e2e8f0')
            txt_col = '#fff' if grid[r][c] == '1' else '#94a3b8'
            b.append(f'<rect x="{x}" y="{y}" width="30" height="26" rx="4" fill="{col}"/>')
            b.append(f'<text x="{x+15}" y="{y+18}" text-anchor="middle" font-size="12" font-weight="700" fill="{txt_col}">{grid[r][c]}</text>')
    b.append(f'<text x="235" y="74" font-size="12" font-weight="600" fill="{BLUE7}">■ 岛屿 1（左上 4 格）</text>')
    b.append(f'<text x="235" y="102" font-size="12" font-weight="600" fill="{OK}">■ 岛屿 2（中间 1 格）</text>')
    b.append(f'<text x="235" y="130" font-size="12" font-weight="600" fill="{WARN}">■ 岛屿 3（右下 2 格）</text>')
    return wrap_svg(390, 175, '二维网格岛屿数量示例（答案 = 3）', '\n'.join(b))


def svg_dijkstra() -> str:
    pos = {1: (60, 100), 2: (165, 58), 3: (265, 100), 4: (365, 100)}
    edges = [(1, 2, 2, True), (2, 3, 1, True), (3, 4, 3, True), (1, 3, 5, False)]
    b = [f'<defs><marker id="a1" markerWidth="8" markerHeight="8" refX="7" refY="3" orient="auto"><path d="M0,0 L7,3 L0,6 Z" fill="{OK}"/></marker>'
         f'<marker id="a2" markerWidth="8" markerHeight="8" refX="7" refY="3" orient="auto"><path d="M0,0 L7,3 L0,6 Z" fill="{BLUE3}"/></marker></defs>']
    for u, v, w, hl in edges:
        x1, y1 = pos[u]; x2, y2 = pos[v]
        dx, dy = x2 - x1, y2 - y1
        dist = (dx*dx + dy*dy) ** 0.5
        sx, sy = x1 + dx*18/dist, y1 + dy*18/dist
        ex, ey = x2 - dx*22/dist, y2 - dy*22/dist
        col = OK if hl else BLUE3
        mk = 'url(#a1)' if hl else 'url(#a2)'
        b.append(f'<line x1="{sx:.1f}" y1="{sy:.1f}" x2="{ex:.1f}" y2="{ey:.1f}" stroke="{col}" stroke-width="{2.5 if hl else 1.5}" marker-end="{mk}"/>')
        b.append(f'<text x="{(x1+x2)/2:.1f}" y="{(y1+y2)/2 - (8 if u!=1 or v!=3 else -16):.1f}" text-anchor="middle" font-size="12" font-weight="700" fill="{col}">w={w}</text>')
    dists = {1: 0, 2: 2, 3: 3, 4: 6}
    for u, (cx, cy) in pos.items():
        b.append(f'<circle cx="{cx}" cy="{cy}" r="18" fill="#fff" stroke="{OK if u==1 else BLUE7}" stroke-width="2"/>')
        b.append(f'<text x="{cx}" y="{cy+5}" text-anchor="middle" font-size="13" font-weight="700" fill="{BLUE9}">{u}</text>')
        b.append(f'<text x="{cx}" y="{cy+32}" text-anchor="middle" font-size="11" fill="{OK}">d={dists[u]}</text>')
    return wrap_svg(420, 160, '有向正权图单源最短路（起点 1，绿色为最短路径树）', '\n'.join(b))


def svg_tree_level_order() -> str:
    b = [
        f'<rect x="28" y="42" width="330" height="44" rx="6" fill="#edf3fc" stroke="{BLUE1}"/>',
        f'<rect x="28" y="96" width="330" height="44" rx="6" fill="{OK_BG}" stroke="#bfe3cf"/>',
        f'<line x1="160" y1="64" x2="105" y2="118" stroke="{BLUE3}" stroke-width="2"/>',
        f'<line x1="160" y1="64" x2="215" y2="118" stroke="{BLUE3}" stroke-width="2"/>',
        f'<circle cx="160" cy="64" r="16" fill="#fff" stroke="{BLUE7}" stroke-width="2"/><text x="160" y="69" text-anchor="middle" font-size="12" font-weight="700" fill="{BLUE9}">10</text>',
        f'<circle cx="105" cy="118" r="16" fill="#fff" stroke="{OK}" stroke-width="2"/><text x="105" y="123" text-anchor="middle" font-size="12" font-weight="700" fill="{OK}">20</text>',
        f'<circle cx="215" cy="118" r="16" fill="#fff" stroke="{OK}" stroke-width="2"/><text x="215" y="123" text-anchor="middle" font-size="12" font-weight="700" fill="{OK}">30</text>',
        f'<text x="265" y="68" font-size="12" font-weight="600" fill="{BLUE7}">第 1 层：10</text>',
        f'<text x="265" y="122" font-size="12" font-weight="600" fill="{OK}">第 2 层：20 30</text>',
    ]
    return wrap_svg(390, 158, '二叉树层序遍历示例', '\n'.join(b))


def svg_tree_diameter() -> str:
    pos = {1: (180, 56), 2: (110, 108), 3: (250, 108), 4: (65, 158), 5: (155, 158)}
    edges = [(4, 2, True), (2, 1, True), (1, 3, True), (2, 5, False)]
    b = []
    for u, v, hl in edges:
        x1, y1 = pos[u]; x2, y2 = pos[v]
        b.append(f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{OK if hl else BLUE3}" stroke-width="{3 if hl else 1.5}"/>')
    for u, (cx, cy) in pos.items():
        b.append(f'<circle cx="{cx}" cy="{cy}" r="15" fill="#fff" stroke="{OK if u in (4,2,1,3) else BLUE3}" stroke-width="2"/>')
        b.append(f'<text x="{cx}" y="{cy+5}" text-anchor="middle" font-size="12" font-weight="700" fill="{BLUE9}">{u}</text>')
    b.append(f'<text x="320" y="102" text-anchor="middle" font-size="12" font-weight="700" fill="{OK}">直径路径 4-2-1-3</text>')
    b.append(f'<text x="320" y="122" text-anchor="middle" font-size="12" fill="#5b6b7a">包含 3 条边（答案 = 3）</text>')
    return wrap_svg(410, 185, '树的直径长度示例', '\n'.join(b))


def svg_min_path_sum() -> str:
    g = [[1, 3, 1], [1, 5, 1], [4, 2, 1]]
    path = {(0, 0), (0, 1), (0, 2), (1, 2), (2, 2)}
    b = []
    for r in range(3):
        for c in range(3):
            x, y = 48 + c * 46, 42 + r * 38
            hl = (r, c) in path
            b.append(f'<rect x="{x}" y="{y}" width="40" height="32" rx="6" fill="{OK_BG if hl else "#fff"}" stroke="{OK if hl else BLUE3}" stroke-width="{2 if hl else 1}"/>')
            b.append(f'<text x="{x+20}" y="{y+21}" text-anchor="middle" font-size="14" font-weight="700" fill="{OK if hl else BLUE9}">{g[r][c]}</text>')
    b.append(f'<text x="215" y="84" font-size="12" font-weight="700" fill="{OK}">最优路径：1 → 3 → 1 → 1 → 1</text>')
    b.append(f'<text x="215" y="106" font-size="12" fill="#5b6b7a">最小路径和 = 7</text>')
    return wrap_svg(400, 170, '网格最小路径和示例 (3×3)', '\n'.join(b))


def svg_n_queens() -> str:
    queens = {(0, 1), (1, 3), (2, 0), (3, 2)}
    b = []
    for r in range(4):
        for c in range(4):
            x, y = 44 + c * 30, 42 + r * 30
            bg = '#edf3fc' if (r + c) % 2 == 0 else '#ffffff'
            b.append(f'<rect x="{x}" y="{y}" width="30" height="30" fill="{bg}" stroke="{BLUE1}"/>')
            if (r, c) in queens:
                b.append(f'<text x="{x+15}" y="{y+21}" text-anchor="middle" font-size="18" fill="{BLUE9}">♛</text>')
    b.append(f'<text x="195" y="84" font-size="12" font-weight="700" fill="{BLUE9}">4×4 棋盘合法摆放之一</text>')
    b.append(f'<text x="195" y="106" font-size="12" fill="#5b6b7a">同行、同列、同对角线均无冲突</text>')
    b.append(f'<text x="195" y="128" font-size="12" font-weight="600" fill="{OK}">n = 4 共 2 种合法方案</text>')
    return wrap_svg(390, 178, 'N 皇后问题示例 (n = 4)', '\n'.join(b))


GENERATORS = {
    'cn-04-matrix-transpose': svg_matrix_transpose,
    'cn-14-binary-tree-depth': svg_binary_tree_depth,
    'cn-15-connected-components': svg_connected_components,
    'cn-16-interval-scheduling': svg_interval_scheduling,
    'gz-hot-12-container-water': svg_container_water,
    'gz-hot-13-trap-rain': svg_trap_rain,
    'gz-hot-16-merge-intervals': svg_merge_intervals,
    'gz-hot-18-sliding-window-max': svg_sliding_window,
    'gz-hot-22-rotated-search': svg_rotated_search,
    'gz-hot-23-num-islands': svg_num_islands,
    'gz-hot-25-dijkstra': svg_dijkstra,
    'gz-hot-26-tree-level-order': svg_tree_level_order,
    'gz-hot-27-tree-diameter': svg_tree_diameter,
    'gz-hot-29-n-queens': svg_n_queens,
    'gz-hot-31-min-path-sum': svg_min_path_sum,
}


def main():
    IMG_DIR.mkdir(parents=True, exist_ok=True)
    PUBLIC_IMG_DIR.mkdir(parents=True, exist_ok=True)
    slug_to_url = {}
    for slug, fn in GENERATORS.items():
        fname = f'orig-{slug}.svg'
        svg_text = fn()
        (IMG_DIR / fname).write_text(svg_text, encoding='utf-8')
        shutil.copy2(IMG_DIR / fname, PUBLIC_IMG_DIR / fname)
        slug_to_url[slug] = f'/images/{fname}'

    updated = 0
    for pack_path in PACKS:
        if not pack_path.exists():
            continue
        data = json.loads(pack_path.read_text(encoding='utf-8'))
        for item in data.get('problems', []):
            url = slug_to_url.get(item['slug'])
            if url and url not in item['statement']:
                item['statement'] = item['statement'].rstrip() + f'\n\n![题目配图]({url})'
                updated += 1
        pack_path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding='utf-8')

    print(f'Generated {len(slug_to_url)} SVG diagrams -> {IMG_DIR} & {PUBLIC_IMG_DIR}; updated {updated} problems.')


if __name__ == '__main__':
    main()
