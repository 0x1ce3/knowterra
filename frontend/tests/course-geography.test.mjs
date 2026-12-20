import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildGeography, geographyKey } from '../src/lib/course-geography.ts'
import { courseDirectory } from '../src/lib/study-route.ts'

function fixture() {
  const nodes = Array.from({ length: 15 }, (_, i) => ({
    id: `lesson-${i + 1}`,
    title: `知识点 ${i + 1}`,
    level: 'leaf',
    parent_id: i > 0 ? `lesson-${i}` : null,
    blocks: [],
  }))
  return {
    id: 'geography-fixture', created_at: '2026-12-06T00:00:00Z',
    title: '稳定课程', format: 'custom', progress: {}, edges: [
      { source: 'lesson-1', target: 'lesson-2', relation: 'prerequisite' },
      { source: 'lesson-5', target: 'lesson-11', relation: 'extension' },
    ], cross_links: [], study_route: { ids: nodes.map(node => node.id) },
    regions: [
      { id: 'region-a', title: '第一洲', nodes: nodes.slice(0, 5) },
      { id: 'region-b', title: '第二洲', nodes: nodes.slice(5, 10) },
      { id: 'region-c', title: '第三洲', nodes: nodes.slice(10) },
    ],
    exploration_map: { id: 'world', title: '稳定课程', node_ids: [], children: [] },
    atlas_world: { seed: 'stable-geography' },
  }
}

function coordinates(map) {
  return [...map.values()].map(item => item.pos.join(','))
}

test('every lesson receives a unique deterministic coordinate', () => {
  const project = fixture()
  const directory = courseDirectory(project)
  const first = buildGeography(project, directory)
  const second = buildGeography(structuredClone(project), courseDirectory(project))
  assert.equal(first.lessons.size, 15)
  assert.equal(new Set(coordinates(first.lessons)).size, 15)
  assert.deepEqual(coordinates(first.lessons), coordinates(second.lessons))
  assert.equal(first.key, geographyKey(project, directory))
})

test('background progress and lesson text never change the geography seed or positions', () => {
  const project = fixture()
  const before = buildGeography(project, courseDirectory(project))
  const updated = structuredClone(project)
  updated.progress['lesson-7'] = { explored: true, mastered: false, attempts: 1, selected_option: null }
  updated.regions[1].nodes[1].lesson = { status: 'ready', pages: [{ id: 'formal-1', text: 'generated later' }] }
  const after = buildGeography(updated, courseDirectory(updated))
  assert.equal(before.key, after.key)
  assert.deepEqual(coordinates(before.lessons), coordinates(after.lessons))
})

test('adding a lesson to an existing region keeps every existing coordinate', () => {
  const project = fixture()
  const before = buildGeography(project, courseDirectory(project))
  const added = { id: 'lesson-new', title: '后台补齐的知识点', level: 'leaf', parent_id: null, blocks: [] }
  project.regions[0].nodes.push(added)
  project.study_route.ids.push(added.id)
  project.progress[added.id] = undefined
  const after = buildGeography(project, courseDirectory(project))
  for (const [id, landmark] of before.lessons) assert.deepEqual(after.lessons.get(id)?.pos, landmark.pos)
})

test('hierarchical child lessons stay close to their local parent without losing uniqueness', () => {
  const project = fixture()
  const geography = buildGeography(project, courseDirectory(project))
  const parent = geography.lessons.get('lesson-6').pos
  const child = geography.lessons.get('lesson-7').pos
  assert.ok(Math.hypot(parent[0] - child[0], parent[1] - child[1]) <= 5)
  assert.notEqual(parent.join(','), child.join(','))
})
