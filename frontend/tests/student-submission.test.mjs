import assert from 'node:assert/strict'
import test from 'node:test'
import {
  acknowledgeSubmission, learnerKey, legacyChoices, prepareSubmission, readDraft, saveDraft,
} from '../src/lib/practice-route.ts'

const questions = [{ options: ['A', 'B'] }, { options: ['C', 'D'] }]
const draft = { choices: [1, 0], retry: null }

test('reply lost and tab reloaded: replay the same request including its original visited pages', async t => {
  const storage = new Map()
  const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'sessionStorage', original)
    else delete globalThis.sessionStorage
  })
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: key => storage.get(key),
    setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key),
  } })
  const submit = (route, page) => route('a', 'rev1', questions, draft, new Set([page]))
  const first = submit(prepareSubmission, 'intro')
  assert.match(first.submission_id, /^[a-f0-9]{32}$/)
  assert.equal(first.draft_key, 'rev1')
  assert.deepEqual(first.visited_pages, ['intro'])
  const fresh = await import('../src/lib/practice-route.ts?refresh')
  for (let i = 0; i < 10; i++) assert.deepEqual(submit(fresh.prepareSubmission, 'close'), first)
  fresh.acknowledgeSubmission('a', first, questions)
  assert.equal(fresh.readDraft(learnerKey('rev1', 'a'), questions), null)
  assert.notEqual(submit(fresh.prepareSubmission, 'intro').submission_id, first.submission_id)
})

test('a correction gets a new ID even with identical answers; a late success cannot wipe it', () => {
  const first = prepareSubmission('default', 'rev2', questions, draft)
  saveDraft('rev2', { choices: [1, -1], retry: [1] })
  const retry = prepareSubmission('default', 'rev2', questions, { ...draft, retry: [1] })
  assert.notEqual(retry.submission_id, first.submission_id)
  acknowledgeSubmission('default', first, questions)
  const stored = readDraft('rev2', questions)
  assert.deepEqual(stored.retry, [1])
  assert.equal(stored.pending.submission_id, retry.submission_id)
})

test('changing a question version or learner cannot replay an old selection or key', () => {
  const first = prepareSubmission('a', 'old', questions, draft)
  assert.equal(readDraft(learnerKey('new', 'a'), questions), null)
  assert.equal(readDraft(learnerKey('old', 'b'), questions), null)
  acknowledgeSubmission('b', first, questions)
  assert.equal(readDraft(learnerKey('old', 'a'), questions).pending.submission_id, first.submission_id)
  assert.throws(() => prepareSubmission('a', '', questions, draft), /缺少题目版本/)
})

test('local bookmarks and legacy drafts survive; a broken replay key is never sent', () => {
  const oldKey = 'atlas:page:["course","chapter"]'
  assert.equal(learnerKey(oldKey, 'default'), oldKey)
  assert.notEqual(learnerKey(oldKey, 'a'), learnerKey(oldKey, 'b'))
  saveDraft('old-default', draft)
  assert.deepEqual(readDraft(learnerKey('old-default', 'default'), questions), draft)
  saveDraft('invalid', { ...draft, pending: { submission_id: 'bad key', visited_pages: [] } })
  assert.equal(readDraft('invalid', questions), null)
})

test('standalone quiz recovers in memory with browser storage disabled', () => {
  const quiz = questions.slice(0, 1)
  const answer = index => prepareSubmission('student', 'quiz', quiz, { choices: [index], retry: null })
  const first = answer(0)
  assert.deepEqual(answer(0), first)
  assert.notEqual(answer(1).submission_id, first.submission_id)
})

test('the old local key only supplies a read-only reference and never preloads the new form', () => {
  const old = { choices: [0, -1], retry: null }
  saveDraft('prior-prompt', old)
  assert.deepEqual(legacyChoices('default', 'prior-prompt', questions), old.choices)
  assert.equal(legacyChoices('student', 'prior-prompt', questions), null)
  assert.equal(legacyChoices('default', undefined, questions), null)
  assert.equal(readDraft('current-grading-key', questions), null)
  const submission = prepareSubmission('default', 'current-grading-key', questions, draft)
  acknowledgeSubmission('default', submission, questions)
  assert.deepEqual(readDraft('prior-prompt', questions), old)
})
