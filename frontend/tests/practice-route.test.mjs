import assert from 'node:assert/strict'
import test from 'node:test'
import { corrections, feedbackDetails, practiceStart, newMastery } from '../src/lib/practice-route.ts'

test('resume missed groups before new ones and preserve correct answers on correction', () => {
  assert.equal(practiceStart({group_states:['unseen','review']}),1)
  assert.equal(practiceStart({group_states:['passed','unseen']}),1)
  assert.equal(practiceStart({group_states:['passed','passed']}),0)
  const answers = [{correct:true, selected_option:2},{correct:false,selected_option:0}]
  assert.deepEqual(corrections(answers),{indices:[1], choices:[2,-1]})
  assert.equal(answers[1].selected_option,0)
})
test('feedback keeps the selected option rationale once', () => {
  assert.deepEqual(feedbackDetails({hint:'检查顺序',basis:'先访问根',supplement:'你选了左。先访问根',explanation:'这是先序。'}), ['检查顺序','先访问根'])
})
test('viewing, recorrecting and revisiting never repeat mastery rewards', () => {
  assert.equal(newMastery(undefined,{explored:true}),false)
  assert.equal(newMastery({mastered:false},{mastered:true,historical_mastered:true}),true)
  assert.equal(newMastery({mastered:false,historical_mastered:true},{mastered:true}),false)
  assert.equal(newMastery({mastered:true},{mastered:true}),false)
})
