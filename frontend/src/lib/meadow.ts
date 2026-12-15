import * as T from 'three'

// All movers share one clock. The river is in model coordinates, z downstream.
const effects: Record<string, string> = {
  Seeds:
    'transformed += vec3(.36*sin(uTime*.66+position.z), .18*cos(position.x+uTime), .16*sin(position.x+uTime*.8));',
  Woodland: 'transformed.x += .067*sin(1.7*uTime+.43*position.z)*smoothstep(1.4,4.25,position.y);',
  Breeze: 'transformed.x += 0.042 * sin(uTime*1.9+position.z*.94+position.x*.62);',
  Mist: 'transformed.y += .034*sin(uTime*3.4+position.x*21.);',
  Current: `
    float lane = position.x + 3.8 - 1.34*sin(.69*position.z+.4) - .29*sin(1.16*position.z-.5);
    float ripple = sin(position.z*10.0-uTime*4.6+sin(lane*9.0));
    transformed.y += .008*ripple;
  `,
  Cascade: 'transformed.x += .02*sin(4.*position.y+uTime*4.);',
}

export function animateMeadow(model: T.Group) {
  const time = { value: 0 }
  model.traverse((o) => {
    if (!(o instanceof T.Mesh) || !effects[o.name]) return
    const material: T.MeshStandardMaterial = o.material.clone()
    o.material = material
    if(o.name!=='Woodland')material.side = T.DoubleSide
    if (o.name === 'Seeds') material.emissive.setHex(0xffe888)
    const water = o.name === 'Cascade' || o.name === 'Current'
    if (water) {
      material.transparent = true
      material.depthWrite = false
      material.roughness = 0.39
      material.emissive.setHex(0x004678)
      material.emissiveIntensity = 0.65
    }
    material.customProgramCacheKey = () => o.name
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = time
      const prelude = 'uniform float uTime; varying vec3 vPlace;\n'
      shader.vertexShader =
        prelude +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvPlace=position;\n' + effects[o.name],
        )
      if (!water) return
      const foam =
        o.name === 'Cascade'
          ? `
        float flow = sin(vPlace.y*6.+uTime*6.+sin(18.*vPlace.x)*1.5);
        diffuseColor.a *= smoothstep(-4.2,-.7,vPlace.y)*.88;
      `
          : `
        float lane = vPlace.x + 3.8 - 1.34*sin(.69*vPlace.z+.4) - .29*sin(1.16*vPlace.z-.5);
        float flow = sin(vPlace.z*10.0-uTime*4.6+sin(lane*9.0))*.5+sin(21.*lane+vPlace.z)*.5;
        diffuseColor.a *= .95;
      `
      shader.fragmentShader =
        prelude +
        shader.fragmentShader.replace(
          '#include <color_fragment>',
          '#include <color_fragment>\n' + foam + '\ndiffuseColor.rgb+=.32*smoothstep(.86,1.,flow);',
        )
    }
  })
  return time
}
