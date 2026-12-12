"""Bake reduced overview meshes from the reviewed close-ups with Blender 4.5.
blender -b -P archipelago.py -- frontend/src/asset-lab/models
Keep axes and origin intact so the camera can travel between levels.
"""
import bpy
import sys
from pathlib import Path
from mathutils import Matrix

out=Path(sys.argv[sys.argv.index('--')+1])


def load(stem):
    before=set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(out/(stem+'.glb')))
    return [o for o in bpy.data.objects if o not in before and o.type=='MESH']


def offset(x,y,z):
    return Matrix.Translation((x,-z,y))


def build(stem,subject=None,mid=False):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    land=load(stem)
    objects=[]
    for o in land:
        if o.name in ('Seeds','Breeze','Mist','Ford'):continue
        objects.append((o,.64 if mid else .29 if o.name!='Woodland' else .38))
    living=subject is not None and not mid
    if subject:
        whale=subject=='L01'
        matrix=offset(.39,1.32 if whale else 1.39,-1.28)@Matrix.Rotation(.18 if whale else -.16,4,'Z')
        for o in load(subject+'-far'):
            if o.name in ('Starlight','Droplets'):continue
            if not living and o.name.startswith('Page'):continue
            local=Matrix.Identity(4)
            if o.name.startswith('Fin'):
                s=1 if o.name=='FinNear' else -1
                local=offset(-.48,2.498,.09+s*1.09)@Matrix.Rotation(.22*s,4,'X')
            if o.name.startswith('Page'):
                side=1 if o.name=='PageRight' else -1
                local=offset(2.1*side,1.285,0)@Matrix.Rotation(.27*side,4,'Y')
            if o.name=='Whale':local=offset(0,.118,0)
            o.matrix_world=matrix@local@o.matrix_world
            objects.append((o,.87 if mid else .52))
    bpy.ops.object.select_all(action='DESELECT')
    mat=land[0].data.materials[0]
    for o,ratio in objects:
        o.data.materials.clear()
        o.data.materials.append(mat)
        bpy.context.view_layer.objects.active=o
        o.select_set(True)
        mod=o.modifiers.new('Distant silhouette','DECIMATE')
        mod.ratio=ratio
        mod.use_collapse_triangulate=True
        bpy.ops.object.modifier_apply(modifier=mod.name)
        if living:
            # Preserve motion weights through the mesh join. Positive values
            # lift the whale and fins, negative bands identify foliage and paper.
            sway=o.data.attributes.new('_SWAY','FLOAT','POINT')
            for v in o.data.vertices:
                x,depth,height=v.co
                weight=0
                if o.name=='Whale':
                    weight=.18+.095*max(0,x-.75)
                elif o.name.startswith('Fin'):
                    weight=.18+.24*abs(depth)
                elif o.name=='Flight':
                    weight=-1
                elif o.name.startswith('Page'):
                    weight=-2-abs(x)
                elif o.name=='Woodland' and height>1:
                    weight=-4
                sway.data[v.index].value=weight
    if len(objects)>1:bpy.ops.object.join()
    obj=bpy.context.object
    obj.data.validate(clean_customdata=False)
    assert not obj.data.validate(clean_customdata=False)
    obj.name='Overview'
    key=('mid-' if mid else '')+(subject or stem)
    print('LOD',key,len(obj.data.polygons),flush=True)
    bpy.ops.export_scene.gltf(filepath=str(out/('atlas-'+key+'.glb')),use_selection=True,
       export_format='GLB',export_attributes=living,export_vertex_color='ACTIVE',export_normals=False,export_animations=False)


def paper_cape():
    # Preserve the book clearing and four crystal pads. Fold the outer
    # shelves into two capes and lower the ridge to reveal the folio.
    import math
    bpy.ops.wm.read_factory_settings(use_empty=True)
    land=load('grove')
    bpy.ops.object.select_all(action='DESELECT')
    for o in land:
        o.select_set(True)
        world=o.matrix_world.copy()
        local=world.inverted()
        for v in o.data.vertices:
            x,z,y=world @ v.co
            u=min(1,max(0,(math.hypot(x,z)-8)/4))
            w=u*u*(3-2*u)
            angle=math.atan2(z,x)
            fan=1+w*(.16*math.cos(3*angle+.55)+.055*math.sin(5*angle)-.05)
            y-=max(0,y-2.5)*(.47+.21*math.sin(x*.79))*min(1,max(0,(z-3)/3))
            v.co=local @ Vector((-x*fan,z*fan+1.6*w*math.sin(2*angle),y))
        o.data.flip_normals()
        o.data.update()
    bpy.ops.export_scene.gltf(filepath=str(out/'paper-cape.glb'),use_selection=True,
       export_format='GLB',export_vertex_color='ACTIVE',export_normals=False,export_animations=False)


from mathutils import Vector
if '--living-only' in sys.argv:
    build('grove','L01')
    build('paper-cape','L02')
elif '--mid-only' not in sys.argv:
    if '--paper-only' not in sys.argv:
        for land in ('fjord','mesa','grove'):build(land)
        build('grove','L01')
    paper_cape()
    build('paper-cape','L02')
if '--living-only' not in sys.argv and '--paper-only' not in sys.argv:
    for land in ('fjord','mesa','grove'):build(land,mid=True)
    build('grove','L01',True)
if '--living-only' not in sys.argv:build('paper-cape','L02',True)
