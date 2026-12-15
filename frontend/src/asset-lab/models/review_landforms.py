"""Blender 4.5: import the reviewed GLBs without re-exporting or changing them.
Save editable, annotated .blend files beside their procedural source scripts.
"""
import bpy,json
from math import sin,cos,hypot
from pathlib import Path
out=Path(__file__).parent
pads=json.loads((out/'climates.json').read_text())
pads['grove']=json.loads((out/'valley.json').read_text())['anchors']

for name,anchors in pads.items():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(out/(name+'.glb')))
    source=bpy.data.objects['Valley' if name=='grove' else name]
    ground=source.data
    masks={k:[] for k in ['Walkable','Water','Steep','Reserved']}
    for f in ground.polygons:
        x,b,z=f.center;y=-b
        if name=='grove':
            wet=y>-3.5 and abs(x+3.8-1.34*sin(.69*y+.4)-.29*sin(1.16*y-.5))<.88 and abs(y-.38)>.36
        elif name=='fjord':
            wet=y>-3.3 and abs(x+3.45-.55*cos(.72*y)+max(0,y-3.85)*.6)<1.01+.159*y+.13*sin(2.41*y) and z<.36
        else:wet=False
        kind=('Reserved' if z<-.2 or f.normal.z<0 else 'Water' if wet else 'Steep' if f.normal.z<.72 else 'Walkable')
        masks[kind].append(tuple(f.vertices))
    for key,faces in masks.items():
        if not faces:continue
        m=bpy.data.meshes.new(key)
        m.from_pydata([v.co[:] for v in ground.vertices],[],faces)
        o=bpy.data.objects.new(key,m);bpy.context.collection.objects.link(o)
        o.hide_set(True);o.hide_render=True
    hit=source.ray_cast((.42,1.36,20),(0,0,-1))
    assert hit[0]
    for i,(x,h,y) in enumerate(anchors+[[.42,hit[1].z,-1.36]]):
        marker=bpy.data.objects.new('Pad'+str(i) if i<4 else 'Landmark',None)
        marker.location=(x,-y,h);bpy.context.collection.objects.link(marker)
    camera=bpy.data.objects.new('Approach',bpy.data.cameras.new('Approach'))
    camera.location=(15,-85,77);camera.rotation_euler=(-camera.location).to_track_quat('-Z','Y').to_euler()
    camera.data.type='ORTHO';camera.data.ortho_scale=37
    bpy.context.collection.objects.link(camera);bpy.context.scene.camera=camera
    bpy.context.preferences.filepaths.save_version=0
    bpy.ops.wm.save_as_mainfile(filepath=str(out/(name+'.blend')),compress=True)
