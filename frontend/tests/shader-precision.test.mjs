// Node 24: node --test frontend/tests/shader-precision.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

function extractFragmentShaders(path) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8')
  const matches = [...source.matchAll(/fragmentShader\s*:\s*`([\s\S]*?)`/g)]
  assert.ok(matches.length > 0, `expected fragmentShader template in ${path}`)
  return matches.map((m) => m[1])
}

test('atmosphere particle fragment shader rounds interpolated style before branching', () => {
  const shaders = extractFragmentShaders('../src/lib/atmosphere.ts')
  const particleFrag = shaders.find((s) => s.includes('varying float glow,style'))
  assert.ok(particleFrag, 'expected particle fragment shader with style varying')
  assert.match(particleFrag, /int\s+kind\s*=\s*int\(floor\(style\s*\+\s*\.?5\)\)/)
  assert.doesNotMatch(particleFrag, /\bstyle\s*[!=]=\s*\d/)
})

test('clearing-light fragment shader avoids exact equality on interpolated varyings', () => {
  const [frag] = extractFragmentShaders('../src/lib/clearing-light.ts')
  assert.match(frag, /int\s+kind\s*=\s*int\(floor\(v\.x\s*\+\s*\.?5\)\)/)
  assert.doesNotMatch(frag, /\b(?:k|seed|v\.x|v\.y)\s*[!=]=\s*\d/)
})
