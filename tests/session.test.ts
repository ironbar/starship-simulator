import assert from 'node:assert/strict'
import { test } from 'node:test'
import { groundElevation } from '../src/geography'
import { engineLayout } from '../src/engines'
import { cross, dot, hotStageShipThrottle, norm, minus, rad, scale, setFlightMode, skipCountdown, start, telemetry, type Vector } from '../src/physics'
import { bodies, coast, elements, intercept } from '../src/orbit'
import { FlightRecording } from '../src/replay'
import { loadScenario } from '../src/training'
import {
  addLaunch, advance, advanceFrame, altitude, beginTransfer, capacity, catchHeight, configureEarthRoute, dock, earthRouteInclination, integrationStep, landingSites, shipCatchHeight, maxRate, planLanding, planNode,
  planOrbit, planTravel, refillPropellant, selected, separate, undock, newSession, type Craft, type Session,
} from '../src/session'

function until(session:Session, limit:number, predicate:()=>boolean) {
  while(session.clock<limit&&!predicate()){
    const cap=maxRate(session)
    advance(session,cap<=8?1/60:cap<=50?.2:cap<=600?1:Math.min(180,cap/30))
  }
  return predicate()
}

test('Block 1 engine placement has a 20/10/3 booster and two distinct ship triangles',()=>{
  const {booster,ship}=engineLayout
  assert.equal(booster.length,33)
  assert.equal(booster.filter(engine=>engine.group==='fixed').length,20)
  assert.equal(booster.filter(engine=>Math.hypot(engine.x,engine.z)<1.2).length,3)
  assert.equal(booster.filter(engine=>Math.abs(Math.hypot(engine.x,engine.z)-2.51)<.01).length,10)
  assert.deepEqual(ship.map(engine=>engine.group),['vacuum','vacuum','vacuum','sea','sea','sea'])
  for(const layout of [booster,ship]){
    for(let i=0;i<layout.length;i++)for(let j=i+1;j<layout.length;j++){
      const a=layout[i],b=layout[j]
      assert.ok(Math.hypot(a.x-b.x,a.z-b.z)>(a.bell+b.bell)*.78)
    }
  }
})

test('elliptic propagation conserves energy and angular momentum and returns after a period',()=>{
  const body=bodies.Earth
  const p:Vector=[body.radius+240000,0,0], v:Vector=[0,8010,400]
  const orbit=elements(p,v,body)
  const state=coast(p,v,body,orbit.period*327+.45*orbit.period)
  const originalEnergy=dot(v,v)*.5-body.mu/norm(p)
  const finalEnergy=dot(state.velocity,state.velocity)*.5-body.mu/norm(state.position)
  assert.ok(Math.abs((finalEnergy-originalEnergy)/originalEnergy)<1e-12)
  assert.ok(norm(minus(cross(p,v),cross(state.position,state.velocity)))<1e-3)
  assert.ok(norm(minus(coast(p,v,body,orbit.period).position,p))<.01)
  const rendezvous=intercept(p,state.position,.45*orbit.period,body)
  assert.ok(rendezvous && norm(minus(rendezvous.departure,v))<.01)
})

test('nominal mission hot stages, catches Super Heavy, and inserts Starship with reserve',()=>{
  const session=newSession({mode:'Autopilot',target:200})
  const ship=selected(session)
  start(ship);skipCountdown(ship)
  assert.ok(until(session,190,()=>ship.hotStage!==undefined))
  assert.equal(session.ships.length,1)
  const before=ship.shipFuel
  assert.equal(hotStageShipThrottle(ship),0)
  assert.ok(until(session,195,()=>hotStageShipThrottle(ship)===1))
  assert.equal(session.ships.length,1,'both stages must be lit while still attached')
  assert.deepEqual(ship.activeEngines,[30,31,32])
  assert.ok((ship.shipFuel??Infinity)<(before??0))
  assert.ok(until(session,200,()=>session.ships.length===2))
  assert.ok((ship.events?.['Stage sep']??0)-(ship.events?.MECO??0)>2.8)
  const booster=session.ships[1]
  assert.equal(booster.kind,'booster')
  assert.equal(ship.kind,'ship')
  assert.ok(ship.fuel<(before??1_200_000))
  assert.ok(norm(minus(ship.velocity,booster.velocity))<.5,'release must preserve velocity continuity')
  assert.equal(ship.engineCount,6)
  assert.deepEqual(ship.activeEngines,[0,1,2,3,4,5])
  assert.equal(booster.engineCount,3)
  assert.ok(ship.throttle>0,'the upper stage must remain lit after release')
  assert.ok(dot(ship.forward,booster.forward)>.999)

  const separationAxis=ship.forward
  const releasedAt=session.clock
  const releaseSpacing=dot(minus(ship.position,booster.position),separationAxis)
  advance(session,.5)
  assert.ok(dot(minus(ship.position,booster.position),separationAxis)>releaseSpacing)
  let boostbackIgnition:number|undefined
  let landingIgnition:number|undefined
  let peakBoostbackEngines=0
  let lastApproachHeight=Infinity
  while(session.clock<560&&(ship.status!=='orbit'||booster.status!=='caught')){
    advance(session,1/60)
    if(session.clock-releasedAt<8)assert.equal(ship.engineCount,6,'Starship must stay lit as it pitches away')
    if(boostbackIgnition===undefined&&booster.phase!=='Boostback')assert.equal(booster.engineCount,3,'Super Heavy must remain lit through clearance and the flip')
    if(booster.phase==='Boostback'&&booster.engineCount>0){
      boostbackIgnition??=booster.flightTime
      peakBoostbackEngines=Math.max(peakBoostbackEngines,booster.engineCount)
    }
    if(booster.phase==='Landing burn'&&booster.engineCount>0)landingIgnition??=booster.flightTime
    if(booster.status==='flight'&&telemetry(booster).altitude<180){
      const height=telemetry(booster).altitude
      assert.ok(height>=catchHeight,'booster passed below the catch arms')
      assert.ok(height<=lastApproachHeight+.01,'booster climbed during the final approach')
      lastApproachHeight=height
    }
  }
  assert.equal(booster.status,'caught')
  assert.equal(booster.engineCount,0)
  assert.ok(booster.caughtAt!==undefined&&booster.caughtAt<=session.clock)
  assert.ok(booster.flightTime>=375&&booster.flightTime<=425,'catch must occur near the nominal window')
  assert.equal(ship.status,'orbit')
  assert.ok(boostbackIgnition!==undefined&&landingIgnition!==undefined)
  assert.equal(peakBoostbackEngines,13)
  assert.ok(boostbackIgnition-(ship.events?.['Stage sep']??0)<10)
  assert.ok(booster.flightTime-landingIgnition<35,'landing burn must finish without a long hover')
  assert.equal(ship.events?.Boostback,boostbackIgnition)
  assert.equal(ship.events?.['Landing burn'],landingIgnition)
  const trajectory=elements(ship.position,ship.velocity)
  assert.ok(trajectory.periapsis>165000&&trajectory.apoapsis<240000)
  assert.ok(ship.fuel>40000)
  assert.ok(booster.fuel>0)
  assert.ok(maxRate(session)>8)
})

test('all Earth launch profiles hold Starship attitude and thrust through separation',()=>{
  for(const destination of [undefined,'Pamplona','Cape Canaveral','Indian Ocean','Coordinates'] as const){
    const initial={mode:'Autopilot',target:200,earthDestination:destination,
      earthCoordinates:{latitude:51.51,longitude:-.12}} as const
    const session=newSession(configureEarthRoute(initial)??initial)
    const ship=selected(session)
    start(ship)
    skipCountdown(ship)
    const mission=destination??'Orbit'
    assert.ok(until(session,200,()=>ship.hotStage!==undefined),mission)
    let lastSpeed=telemetry(ship).speed
    let overlap=false
    while(ship.kind==='stack'&&ship.hotStage!==undefined){
      assert.ok(ship.engineCount>0,mission)
      if(hotStageShipThrottle(ship)>0)overlap=true
      advance(session,1/60)
      const speed=telemetry(ship).speed
      assert.ok(speed>=lastSpeed-.02,mission+' lost speed during hot staging')
      lastSpeed=speed
    }
    assert.ok(overlap,mission)
    assert.equal(ship.kind,'ship')
    const axis=ship.forward
    const releaseSpeed=telemetry(ship).speed
    advance(session,1.95)
    assert.ok(dot(axis,ship.forward)>1-1e-10,destination??'Orbit')
    assert.equal(ship.engineCount,6)
    advance(session,1.05)
    const angle=Math.acos(Math.min(1,dot(axis,ship.forward)))
    assert.ok(angle>0&&angle<rad(3),destination??'Orbit')
    assert.equal(ship.engineCount,6)
    assert.ok(telemetry(ship).speed>releaseSpeed,destination??'Orbit')
  }
})

test('warp advances coasts every frame and preserves fixed ascent steps',()=>{
  const coastSession=loadScenario('maneuver')
  for(const rate of [8,30,400]){
    for(let i=0;i<60;i++){
      const before=coastSession.clock
      assert.equal(advanceFrame(coastSession,1/60,rate),0)
      assert.ok(Math.abs(coastSession.clock-before-rate/60)<1e-7)
    }
  }
  const warped=newSession({mode:'Autopilot',target:200})
  const reference=newSession({mode:'Autopilot',target:200})
  for(const session of [warped,reference]){
    start(selected(session))
    advance(session,13)
  }
  let carry=0
  for(let i=0;i<420;i++) carry=advanceFrame(warped,1/60+carry,8)
  for(let i=0;i<56*60;i++) advance(reference,1/60)
  assert.ok(Math.abs(warped.clock-reference.clock)<1e-8)
  assert.ok(norm(minus(selected(warped).position,selected(reference).position))<1e-5)
})

test('planned burn and circularization raise a parking orbit using propellant',()=>{
  const session=loadScenario('maneuver')
  const ship=selected(session)
  const initial=ship.fuel
  assert.ok(planNode(session,ship,20,14,0,0))
  assert.ok(until(session,70,()=>!ship.burn))
  assert.ok(elements(ship.position,ship.velocity).apoapsis>230000)
  assert.ok(planOrbit(session,ship,330))
  assert.ok(until(session,12010,()=>!ship.burn&&!ship.goal))
  const o=elements(ship.position,ship.velocity)
  assert.ok(o.periapsis>280000&&o.apoapsis<425000,JSON.stringify(o))
  assert.ok(ship.fuel<initial)
})

test('dock capture rejects unsafe approach and transfer conserves inventories',()=>{
  const session=loadScenario('dock')
  const tanker=selected(session), receiver=session.ships[0]
  assert.equal(dock(session,tanker,receiver),false)
  assert.ok(until(session,620,()=>Boolean(tanker.dockedTo)))
  const total=receiver.fuel+tanker.fuel
  const fuel=receiver.fuel
  assert.ok(beginTransfer(session,tanker,receiver,34420))
  assert.ok(until(session,session.clock+150,()=>!session.transfer))
  assert.ok(Math.abs(receiver.fuel-fuel-34420)<.1)
  assert.ok(Math.abs(receiver.fuel+tanker.fuel-total)<.1)
  assert.ok(receiver.fuel<=capacity(receiver))
  assert.ok(undock(session,tanker))
  assert.ok(norm(minus(receiver.velocity,tanker.velocity))>.24)
})

test('successive launches refuel a real Starship and the original ship captures into lunar orbit',()=>{
  const session=newSession({mode:'Autopilot',target:200})
  const receiver=selected(session)
  start(receiver)
  assert.ok(until(session,610,()=>receiver.status==='orbit'&&session.ships[1]?.status==='caught'))
  assert.equal(planTravel(session,receiver,'Moon'),false)
  let launches=0
  while(receiver.fuel<365000 && launches++<14){
    assert.ok(addLaunch(session,{mode:'Autopilot',target:200,role:'tanker'},receiver.id))
    const tanker=selected(session)
    start(tanker)
    assert.ok(tanker.padEpoch && tanker.padEpoch>session.clock)
    assert.ok(until(session,tanker.padEpoch+140000,()=>Boolean(tanker.dockedTo)),session.message)
    const total=receiver.fuel+tanker.fuel
    assert.ok(beginTransfer(session,tanker,receiver,capacity(receiver)))
    assert.ok(until(session,session.clock+140,()=>!session.transfer))
    assert.ok(Math.abs(total-receiver.fuel-tanker.fuel)<.1)
    assert.ok(undock(session,tanker))
  }
  assert.ok(launches>1&&launches<15)
  assert.ok(planTravel(session,receiver,'Moon'),session.message)
  assert.ok(until(session,session.clock+940000,()=>receiver.primary==='Moon'&&receiver.status==='orbit'&&!receiver.goal&&!receiver.burn),session.message)
  const orbit=elements(receiver.position,receiver.velocity,bodies.Moon)
  assert.ok(orbit.periapsis>90000&&orbit.apoapsis<900000)
})

test('Earth entry responds to the incoming flight path regardless of destination',()=>{
  const arrive=(site:string,vertical:number)=>{
    const session=loadScenario('entry')
    const craft=selected(session)
    const radius=bodies.Earth.radius+105000
    Object.assign(craft,{
      status:'flight',position:[radius,0,0],velocity:[vertical,7300+bodies.Earth.rotation*radius,0],
      forward:[0,1,0],goal:{type:'land',latitude:0,longitude:25,site},
    } satisfies Partial<Craft>)
    advance(session,10)
    assert.equal(craft.phase,'Atmospheric entry')
    assert.equal(craft.engineCount,0)
    return craft
  }
  const shallow=arrive('Pamplona',-120)
  const ocean=arrive('Indian Ocean',-120)
  assert.deepEqual(shallow.velocity,ocean.velocity)
  assert.deepEqual(shallow.position,ocean.position)
  const steep=arrive('Pamplona',-950)
  assert.ok((shallow.entryBlend??0)>(steep.entryBlend??0))
})

for(const [scenario,body,site] of [['entry','Earth','Pamplona'],['starbase','Earth','Starbase'],['moonlanding','Moon','Apollo 11 site']] as const){
  test('autopilot executes a powered landing at '+site,()=>{
    const session=loadScenario(scenario)
    const ship=selected(session)
    const [latitude,longitude]=landingSites[site]
    assert.ok(planLanding(session,ship,latitude,longitude,site),session.message)
    if(body==='Earth'){
      const burn=ship.burn!
      const node=coast(ship.position,ship.velocity,bodies.Earth,burn.at-session.clock)
      assert.ok(dot(node.velocity,burn.remaining)<0)
      assert.ok(norm(minus(node.velocity,scale(burn.remaining,-1)))<norm(node.velocity))
      assert.ok(burn.predictedPeriapsis!<79000)
    }
    const terminal=site==='Starbase'?'caught':'landed'
    assert.ok(until(session,175000,()=>ship.status===terminal),ship.phase+' '+altitude(ship))
    assert.equal(ship.primary,body)
    assert.equal(ship.fuel>0,true)
    const terrain=site==='Starbase'?shipCatchHeight:body==='Earth'?groundElevation(latitude,longitude):0
    assert.ok(Math.abs(altitude(ship)-terrain)<35)
  })
}

for(const [site,deadline] of [['Pamplona',2400],['Cape Canaveral',1600]] as const){
  test('Earth point-to-point lands without orbiting at '+site,()=>{
    const session=newSession({mode:'Autopilot',target:200,inclination:earthRouteInclination[site],earthDestination:site})
    const ship=selected(session)
    start(ship)
    let entryLoad=0
    let reachedAtmosphere=false
    assert.ok(until(session,deadline,()=>{
      assert.notEqual(ship.status,'orbit')
      assert.notEqual(ship.status,'impact')
      if(ship.phase==='Atmospheric entry'){
        reachedAtmosphere=true
        entryLoad=Math.max(entryLoad,ship.gLoad)
      }
      return ship.status==='landed'
    }),ship.phase)
    assert.equal(ship.phase,'Landed at '+site)
    assert.ok(ship.landingTrack && ship.landingTrack.length>5)
    assert.ok(reachedAtmosphere)
    assert.ok(entryLoad<9,'Peak atmospheric-entry load was '+entryLoad)
    assert.equal(session.ships.find(craft=>craft.kind==='booster')?.status,'caught')
  })
}

for(const skip of [false,true]){
  test('Indian Ocean ascent stays powered until its low suborbital coast'+(skip?' at high warp':''),()=>{
    const config=configureEarthRoute({mode:'Autopilot',target:200,earthDestination:'Indian Ocean'})
    assert.ok(config)
    const session=newSession(config)
    const ship=selected(session)
    start(ship)
    if(skip)skipCountdown(ship)
    let apogee=0, coastStarted=false, cutoffTime=0, carry=0, fastestAscent=0
    let speedSample:[number,number]|undefined
    let peakDeceleration=0
    let speedAt160:number|undefined
    let speedAt220:number|undefined
    let at26000:number|undefined
    let at25000:number|undefined
    const observe=()=>{
      assert.notEqual(ship.status,'orbit',session.message)
      assert.notEqual(ship.status,'impact')
      apogee=Math.max(apogee,altitude(ship))
      if(!coastStarted&&ship.phase==='Suborbital coast'){
        coastStarted=true
        cutoffTime=ship.flightTime
      }
      const speed=telemetry(ship).speed
      if(ship.flightTime>=160)speedAt160??=speed
      if(ship.flightTime>=220)speedAt220??=speed
      if(coastStarted&&ship.flightTime>2400){
        if(speed<=26000/3.6)at26000??=ship.flightTime
        if(speed<=25000/3.6)at25000??=ship.flightTime
      }
      if(!coastStarted){
        fastestAscent=Math.max(fastestAscent,speed)
        assert.ok(speed>=fastestAscent-.1,'Powered speed fell during '+ship.phase)
        if(ship.kind==='ship')assert.ok(ship.engineCount>0,ship.phase)
      }
      if(coastStarted){
        if(speedSample&&ship.flightTime-speedSample[0]>=10){
          const [time,previousSpeed]=speedSample
          if(speed>1000&&previousSpeed<7250)
            peakDeceleration=Math.max(peakDeceleration,(previousSpeed-speed)/(ship.flightTime-time))
          speedSample=[ship.flightTime,speed]
        }
        speedSample??=[ship.flightTime,speed]
      }
    }
    while(session.clock<4300&&ship.status!=='landed'){
      if(skip)carry=advanceFrame(session,.15+carry,90,observe)
      else {advance(session,.05);observe()}
    }
    assert.ok(coastStarted)
    assert.ok(cutoffTime>430&&cutoffTime<485)
    const separation=ship.events?.['Stage sep']??0
    assert.ok(separation>140&&separation<155,'Separation was at '+separation)
    assert.ok(speedAt220!==undefined&&speedAt160!==undefined&&speedAt220-speedAt160>400,
      'Upper-stage acceleration must stay strong after separation')
    assert.ok(apogee>195000&&apogee<215000,'Apogee was '+apogee)
    assert.ok(at26000!==undefined&&at26000>2940&&at26000<3020,'26,000 km/h crossing was '+at26000)
    assert.ok(at25000!==undefined&&at25000>2990&&at25000<3100,'25,000 km/h crossing was '+at25000)
    assert.ok(peakDeceleration>10&&peakDeceleration<20,'Peak entry deceleration was '+peakDeceleration)
    assert.ok(ship.landingTrack && ship.landingTrack.some(point=>point.altitude>200000))
    assert.equal(ship.phase,'Indian Ocean splashdown',session.message)
    assert.deepEqual([ship.latitude,ship.longitude],landingSites['Indian Ocean'])
    assert.equal(session.ships.find(craft=>craft.kind==='booster')?.status,'caught')
  })
}

for(const [latitude,longitude] of [[51.51,-.12],[-12.04,-77.03],[34.052,-118.24]]){
  test('Custom Earth route lands at '+latitude+', '+longitude,()=>{
    const config=configureEarthRoute({mode:'Autopilot',target:200,earthDestination:'Coordinates',earthCoordinates:{latitude,longitude}})
    assert.ok(config)
    const session=newSession(config)
    const ship=selected(session)
    start(ship)
    skipCountdown(ship)
    assert.ok(until(session,4500,()=>{
      assert.notEqual(ship.status,'orbit')
      assert.notEqual(ship.status,'impact')
      return ship.status==='landed'
    }),session.message)
    assert.equal(ship.latitude,latitude)
    assert.equal(ship.longitude,longitude)
  })
}

test('interplanetary flight uses Earth and Sun escape frames and captures into Mars orbit',()=>{
  const session=loadScenario('deep')
  const ship=selected(session)
  assert.ok(planTravel(session,ship,'Mars'),session.message)
  assert.ok(until(session,ship.burn!.at+1_000_000,()=>ship.primary==='Sun'))
  assert.ok(until(session,session.clock+34_000_000,()=>ship.primary==='Mars'&&ship.status==='orbit'&&!ship.burn&&!ship.goal),session.message)
  const trajectory=elements(ship.position,ship.velocity,bodies.Mars)
  assert.ok(trajectory.periapsis>250000&&trajectory.apoapsis<1000000)
  assert.ok(ship.fuel>0)
})

test('replay can seek before staging and after the catch without changing the live fleet',()=>{
  const live=newSession({mode:'Autopilot',target:200})
  const record=new FlightRecording()
  record.capture(live,true)
  start(selected(live));skipCountdown(selected(live))
  while(live.clock<510&&live.ships[1]?.status!=='caught'){
    advance(live,1/60)
    record.capture(live)
  }
  const separation=record.marker('Stage sep')!,catchTime=record.marker('Tower catch')!
  assert.ok(separation>0&&catchTime>separation)
  assert.equal(record.sample(separation-1)?.ships.length,1)
  assert.equal(record.sample(separation+1)?.ships.length,2)
  assert.equal(record.sample(catchTime)?.ships[1].status,'caught')
  const state=structuredClone(live)
  record.sample(record.marker('Liftoff')!)
  assert.deepEqual(live,state)
})


test('sandbox refill restores capacity without moving a ship or modifying its maneuver',()=>{
  const session=loadScenario('starbase')
  const ship=selected(session)
  assert.ok(planNode(session,ship,30,25,0,0))
  const before=structuredClone(ship)
  assert.equal(refillPropellant(ship),capacity(ship)-before.fuel)
  assert.equal(ship.fuel,capacity(ship))
  assert.deepEqual(ship.position,before.position)
  assert.deepEqual(ship.velocity,before.velocity)
  assert.deepEqual(ship.burn,before.burn)
  assert.equal(refillPropellant(ship),0)
})

test('taking manual control preserves a coast and a running engine group',()=>{
  const session=loadScenario('maneuver')
  const craft=selected(session)
  craft.command.throttle=1
  setFlightMode(craft,'Manual')
  advance(session,1/60)
  assert.equal(craft.throttle,0)
  assert.equal(craft.engineCount,0)
  assert.equal(craft.command.throttle,0)

  const returnFlight=loadScenario('shipcatch')
  const ship=selected(returnFlight)
  assert.ok(until(returnFlight,120,()=>ship.engineCount>0))
  assert.equal(ship.phase,'Landing flip')
  assert.ok(Math.abs(dot(ship.forward,scale(ship.position,1/norm(ship.position))))<.3)
  assert.ok(ship.thrustDirection&&dot(ship.thrustDirection,ship.forward)<.999)
  const previousThrottle=ship.throttle,previousEngines=ship.engineCount
  setFlightMode(ship,'Manual')
  advance(returnFlight,1/60)
  assert.equal(ship.throttle,previousThrottle)
  assert.equal(ship.engineCount,previousEngines)
})

test('simulated time batches preserve the terminal sequence and do not power the belly flop',()=>{
  function terminalFlight(batch:number) {
    const session=loadScenario('shipcatch')
    const craft=selected(session)
    const firstFuel=craft.fuel
    advance(session,12)
    assert.equal(craft.phase,'Belly flop')
    assert.equal(craft.throttle,0)
    assert.equal(craft.fuel,firstFuel)
    assert.equal(integrationStep(session),1/60)
    while(craft.status==='flight'&&session.clock<120)advance(session,batch)
    assert.equal(craft.status,'caught')
    assert.equal(craft.catchTower,'ship')
    const burn=craft.events?.['Starship landing burn']
    const caught=craft.events?.['Starship catch']
    assert.ok(burn!==undefined&&caught!==undefined&&caught-burn<25)
    return {burn,caught,fuel:craft.fuel}
  }
  const realtime=terminalFlight(1/60), accelerated=terminalFlight(4)
  assert.ok(Math.abs(realtime.caught-accelerated.caught)<.04)
  assert.ok(Math.abs(realtime.fuel-accelerated.fuel)<25)
})


test('lunar HLS stays selected through hot staging and is used in lunar practice',()=>{
  const session=loadScenario('stage')
  const craft=selected(session)
  craft.config.variant='lunar'
  assert.ok(separate(session,craft))
  assert.ok(until(session,4,()=>craft.kind==='ship'))
  assert.equal(craft.config.variant,'lunar')
  assert.match(craft.name,/^Starship HLS /)
  assert.equal(selected(loadScenario('moonorbit')).config.variant,'lunar')
  assert.equal(selected(loadScenario('moonlanding')).config.variant,'lunar')
})
