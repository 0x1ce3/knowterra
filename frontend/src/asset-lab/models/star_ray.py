"""Blender 4.5: build the atlas star ray. Forward is +Z after glTF export."""
import math
from pathlib import Path

import bpy

sin, cos, pi = math.sin, math.cos, math.pi
bpy.ops.wm.read_factory_settings(use_empty=True)
vertices, faces, colors = [], [], []


def vertex(x, y, z, rgb):
    vertices.append((x, -z, y))
    colors.append((*rgb, 1))
    return len(vertices) - 1


def grid(rows, cols, point):
    for i in range(rows + 1):
        for j in range(cols + 1):
            k = vertex(*point(i / rows, j / cols))
            if i and j:
                faces.append((k - cols - 2, k - 1, k, k - cols - 1))


def blend(a, b, t):
    return tuple(x + (y - x) * t for x, y in zip(a, b))


ink = (.009, .024, .13)
azure = (.02, .24, .65)
aqua = (.045, .89, .94)
pearl = (.76, 1, .97)
gold = (1, .61, .17)


def bead(x, y, z, w, h, d, color, n=8):
    def point(u, v):
        a, b = u * pi, v * pi * 2
        return (x + w * sin(a) * cos(b), y + h * cos(a),
                z + d * sin(a) * sin(b), blend(ink, color, .78 + .22 * cos(a)))
    grid(n // 2, n, point)


def wing(t, v):
    # Rounded leading shoulder, swept tip and scalloped trailing edge.
    chord = (1.26 - .34 * t) * (1 - t ** 1.6) ** .63
    z = .12 - .95 * t ** 2 + chord * (.68 - v)
    z -= .14 * v ** 3 * cos(t * 12) * (1 - t)
    y = .19 * sin(v * pi) * (1 - t) + .13 * sin(t * 5) + .14 * t ** 4
    return y, z


for side in (-1, 1):
    def fin(t, v):
        y, z = wing(t, v)
        base = blend(ink, azure, .18 + .72 * sin(pi * t))
        base = blend(base, aqua, max(t ** 4, v ** 4, (1 - v) ** 5))
        if v <= .01 or v >= .99:
            base = pearl
        return side * (.11 + 1.74 * t), y, z, base

    grid(24, 14, fin)
    for k in range(3):
        def filament(u, v):
            t = .16 + u * (.79 - k * .145)
            f = .16 + .19 * k + .32 * sin(pi * u * .77) + (v - .5) * .038 * sin(u * pi)
            y, z = wing(t, f)
            return side * (.11 + 1.74 * t), y + .012, z, gold if k == 0 else aqua
        grid(16, 1, filament)

    for t, v, size in [(.3, .24, .047), (.42, .33, .021), (.59, .31, .035),
                       (.72, .34, .021), (.25, .75, .027), (.51, .8, .018)]:
        y, z = wing(t, v)
        bead(side * (.11 + 1.74 * t), y + .018, z, size, .018, size, pearl, 6)

    def horn(u, v):
        a = 2 * pi * v
        r = .095 * (1 - .91 * u)
        return (side * (.235 + .155 * sin(u * 2.7)) + r * cos(a),
                .07 + .16 * u ** 3 + r * sin(a), .55 + .66 * u, blend(aqua, gold, u ** 2))

    grid(10, 6, horn)
    bead(side * .305, .127, .55, .092, .068, .118, ink)
    bead(side * .322, .17, .587, .061, .037, .072, gold)
    bead(side * .326, .205, .598, .025, .012, .034, pearl)


def body(u, v):
    a = v * 2 * pi
    b = (sin(u * pi) ** .51) * (.45 + u * .85)
    rgb = blend(pearl, aqua, .32) if sin(a) < -.08 else blend(ink, azure, .38 * sin(a) ** 2)
    return .41 * b * cos(a), .03 + .265 * b * sin(a), -1.04 + 1.96 * u, rgb


grid(20, 16, body)
for z, size in [(-.48, .045), (-.23, .07), (.09, .14), (.43, .073)]:
    u = (z + 1.04) / 1.96
    bead(0, body(u, .25)[1] + .009, z, size, size * .54, size * 1.45, gold, 4)


def tail(u, v):
    a = v * 2 * pi
    r = .019 + .086 * (1 - u) ** 3
    return r * cos(a), .032 + r * sin(a), -.84 - 1.88 * u, blend(azure, aqua, u)


grid(24, 6, tail)
bead(0, .03, -2.72, .068, .051, .165, gold, 6)
mesh = bpy.data.meshes.new('StarRay')
mesh.from_pydata(vertices, [], faces)
tint = mesh.color_attributes.new(name='Tint', type='FLOAT_COLOR', domain='POINT')
for i, color in enumerate(colors):
    tint.data[i].color = color
mesh.color_attributes.active_color = tint
obj = bpy.data.objects.new('StarRay', mesh)
bpy.context.collection.objects.link(obj)
bpy.ops.export_scene.gltf(filepath=str(Path(__file__).with_name('star-ray.glb')),
                          export_vertex_color='ACTIVE', export_normals=False,
                          export_texcoords=False, export_materials='NONE')
