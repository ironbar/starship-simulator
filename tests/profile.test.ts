import test from 'node:test'
import assert from 'node:assert/strict'
import {ProfileHistory} from '../src/profile'
import {loadScenario} from '../src/training'
import {addLaunch,advance,selected,separate} from '../src/session'
import {start} from '../src/physics'

test('profiles branch at separation and survive the next launch',()=>{
  const session=loadScenario('stage')
  const history=new ProfileHistory()
  history.capture(session)
  separate(session,selected(session))
  for(let i=0;i<50;i++){
    advance(session,.1)
    history.capture(session)
  }
  const ship=history.traces.get('1-ship')!,booster=history.traces.get('1-booster')!
  assert.deepEqual(ship.points[0],booster.points[0])
  assert.notEqual(ship.points.at(-1)?.speed,booster.points.at(-1)?.speed)
  assert.ok(addLaunch(session,{mode:'Autopilot',target:200}))
  start(selected(session))
  history.capture(session)
  assert.equal(history.traces.size,4)
  assert.equal(history.traces.get('1-ship'),ship)
})
