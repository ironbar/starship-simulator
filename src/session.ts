import {
  clamp, createFlight, cross, dot, earth, hotStageShipEngines, hotStageShipThrottle, norm, minus, plus, rad, scale, siteFrame, standardGravity, start, stepFlight, stepSeconds,
  starbase, turnTowards, unit, vehicle, type Config, type EarthDestination, type EarthCoordinates, type State, type Vector,
} from './physics'
import { coordinates, groundElevation, underEarthCraft } from './geography'
import { bodies, coast, elements, ephemeris, intercept, ejection, timeToApsis, type Body } from './orbit'

export type Burn = { at:number; remaining:Vector; label:string; initial:number; retrograde?:number; predictedPeriapsis?:number }
export type Goal =
  | { type:'land'; latitude:number; longitude:number; site:string; tower?:boolean }
  | { type:'meet'; target:number }
  | { type:'transfer'; destination:string; arrival:number; nextCheck:number; corrections?:number }
  | { type:'capture'; radius:number }
export type LandingTrackPoint = EarthCoordinates & {at:number; altitude:number}
export type Craft = State & {
  id:number; kind:'stack'|'booster'|'ship'; primary:string; phase:string; name:string
  burn?:Burn; goal?:Goal; landingTrack?:readonly LandingTrackPoint[]; thrustDirection?:Vector; reef?:number; entryBlend?:number; latitude?:number; longitude?:number
  recovery?:'return'|'approach'; boostStart?:number; landingStart?:number; landingCenter?:boolean; aeroDeflection?:number; catchTower?:'ship'|'booster'; caughtAt?:number; boostTaper?:number; orbitNormal?:Vector; padEpoch?:number; launchReference?:number; dockOffset?:number; targetId?:number
}
export type Session = {
  clock:number; ships:Craft[]; chosen:number; serial:number
  transfer?: { donor:number; receiver:number; remaining:number }
  message:string
}
export const stagingReserve=610_000
const oceanStagingReserve=485_000
export const catchHeight=66
export const catchPinHeight=63
export const shipCatchHeight=58
export const shipCatchPinHeight=34
export const shipTowerLongitude=-97.1535
export const catchRailHeight=catchHeight+catchPinHeight
export const dockSpacing=vehicle.ship.height+2
export const landingSites = {
  Starbase: [25.997,-97.156],
  Pamplona: [42.818,-1.645],
  'Cape Canaveral': [28.56,-80.57],
  'Indian Ocean': [-18,109],
  'Apollo 11 site': [.674,23.473],
  'Jezero Crater': [18.38,77.58],
} as const
// Launch guidance takes time to pitch out of the vertical climb. These
// heading settings give the landing planner reachable ground tracks.
export const earthRouteInclination: Record<Exclude<EarthDestination,'Coordinates'>, number> = {
  Pamplona: 65,
  'Cape Canaveral': 42,
  'Indian Ocean': 26,
}
export function earthRouteTarget(config:Config){
  const destination=config.earthDestination
  if(!destination)return undefined
  if(destination==='Coordinates'){
    const point=config.earthCoordinates
    if(!point||!Number.isFinite(point.latitude)||!Number.isFinite(point.longitude)||
      Math.abs(point.latitude)>90||Math.abs(point.longitude)>180)return undefined
    return {...point,site:Math.abs(point.latitude).toFixed(3)+'° '+(point.latitude<0?'S':'N')+
      ', '+Math.abs(point.longitude).toFixed(3)+'° '+(point.longitude<0?'W':'E')}
  }
  const [latitude,longitude]=landingSites[destination]
  return {latitude,longitude,site:destination}
}

export function configureEarthRoute(config:Config){
  const route=earthRouteTarget(config)
  if(!route)return undefined
  const lat=rad(route.latitude), delta=rad(route.longitude)-starbase.longitude+earth.rotation*1600
  const east=Math.cos(lat)*Math.sin(delta)
  const north=Math.cos(starbase.latitude)*Math.sin(lat)-Math.sin(starbase.latitude)*Math.cos(lat)*Math.cos(delta)
  // The booster pitches out gradually. Aim farther north or south to
  // compensate for Earth rotation and the shallow turn early in ascent.
  const heading=Math.atan2(east,north)
  const eastComponent=Math.sin(heading)
  const shortRangeWest=east<0&&Math.hypot(east,north)<.38&&Math.cos(delta)>.85
  const correctedEast=shortRangeWest?-.99:Math.sign(eastComponent)*Math.abs(eastComponent)**2
  const custom=config.earthDestination==='Coordinates'
  const inclination=custom?Math.acos(Math.cos(starbase.latitude)*correctedEast)*180/Math.PI:
    earthRouteInclination[config.earthDestination as keyof typeof earthRouteInclination]
  return {...config,target:200,role:'ship',variant:'standard',mode:'Autopilot',boosterMode:'Autopilot',
    inclination,southbound:custom&&north<0} satisfies Config
}

export const catchEnvelope = { range:11, speed:5, tilt:12 }
const landingEnvelope = { range:220, speed:6, tilt:15 }
const reserve = 15_000
const capacities={booster:vehicle.booster.propellant,ship:vehicle.ship.propellant,stack:vehicle.booster.propellant}
const configFor=(craft:Craft)=>craft.kind==='ship'?vehicle.ship:vehicle.booster
export const capacity=(craft:Craft)=>capacities[craft.kind]

export function refillPropellant(craft:Craft) {
  const added=capacity(craft)-craft.fuel+(craft.kind==='stack'?vehicle.ship.propellant-(craft.shipFuel??vehicle.ship.propellant):0)
  craft.fuel=capacity(craft)
  if(craft.kind==='stack')craft.shipFuel=vehicle.ship.propellant
  return added
}
export const bodyFor=(craft:Craft)=>bodies[craft.primary]
export const selected=(session:Session)=>session.ships.find(ship=>ship.id===session.chosen)!
export const mass=(craft:Craft)=>configFor(craft).dry+craft.fuel
export const deltaV=(craft:Craft)=>configFor(craft).isp*standardGravity*Math.log(mass(craft)/configFor(craft).dry)
const active=(craft:Craft)=>!['impact','caught','landed','ready'].includes(craft.status)
const surfaceVelocity=(p:Vector,body:Body)=>cross([0,0,body.rotation],p)
const tangent=(v:Vector,n:Vector)=>minus(v,scale(n,dot(v,n)))
export const altitude=(craft:Craft)=>norm(craft.position)-bodyFor(craft).radius
const parallel=(craft:Craft)=>unit(cross(unit(cross(craft.position,craft.velocity)),unit(craft.position)))
const shipReady=(session:Session)=>!session.ships.some(v=>v.kind==='stack' && ['ready','countdown','ignition'].includes(v.status))

export function newSession(config:Config):Session {
  const session={ clock:0, ships:[], chosen:0, serial:0, message:'' }
  addLaunch(session,config)
  return session
}
export function addLaunch(session:Session,config:Config, rendezvousId?:number) {
  if(!shipReady(session)) return false
  const id=++session.serial
  const startState=createFlight(config)
  const frame=siteFrame(session.clock)
  const stack:Craft={...startState,id,kind:'stack',name:'Flight '+id+' · Stack',primary:'Earth',phase:'On pad',
    events:{},elapsed:session.clock,position:frame.pad,forward:frame.up,guidance:frame.up,velocity:surfaceVelocity(frame.pad,bodies.Earth)}
  const rendezvousShip=session.ships.find(v=>v.id===rendezvousId&&v.primary==='Earth'&&v.status==='orbit')
  if (rendezvousShip?.launchReference!==undefined) {
    const sidereal=2*Math.PI/earth.rotation
    const offset=rendezvousShip.launchReference
    stack.padEpoch=offset+Math.ceil((session.clock+12-offset)/sidereal)*sidereal
    stack.config.inclination=rendezvousShip.config.inclination
    stack.targetId=rendezvousShip.id
  }
  session.ships.push(stack)
  session.chosen=id
  session.message=''
  return true
}
export function resetPad(session:Session,config:Config) {
  const old=selected(session)
  if(old.kind!=='stack') return false
  session.ships=session.ships.filter(v=>v.id!==old.id)
  return addLaunch(session,config)
}

export function separate(session:Session,stack:Craft) {
  if(stack.kind!=='stack'||stack.status!=='flight'||altitude(stack)<12000){
    session.message='Stage above 12 km while the stack is in flight.'
    return false
  }
  if(stack.hotStage!==undefined)return false
  stack.mecoAt=session.clock
  // Let the three center engines settle before igniting the upper stage.
  const upperStageIgnitionDelay=2.3
  const hotStageOverlap=.8
  stack.hotStage=session.clock+upperStageIgnitionDelay+hotStageOverlap
  stack.shipIgnition=-upperStageIgnitionDelay
  stack.phase='Booster MECO'
  if(stack.events)stack.events.MECO=stack.flightTime
  return true
}

function releaseStages(session:Session,stack:Craft) {
  const id=++session.serial
  const upperFuel=stack.shipFuel??vehicle.ship.propellant
  const shipThrottle=hotStageShipThrottle(stack)
  const shipEngines=shipThrottle>0?hotStageShipEngines:[]
  // The vehicle state is at the base of the stack. At release the two
  // stages inherit its velocity and pull apart under their own thrust.
  const booster:Craft={...stack, id, kind:'booster', related:stack.id, name:'Super Heavy '+stack.id,phase:'Separation clearance',
    recovery:'return',hotStage:undefined,shipIgnition:undefined,
    config:{...stack.config,mode:stack.config.boosterMode??'Autopilot'}, command:{pitch:0,yaw:0,roll:0,throttle:0},
    stagedAt:session.clock, activeEngines:stack.activeEngines, engineCount:stack.engineCount }
  if(stack.events)stack.events['Stage sep']=stack.flightTime
  const direction=unit(cross(stack.position,stack.velocity))
  Object.assign(stack,{
    kind:'ship',name:(stack.config.role==='tanker'?'Tanker ':stack.config.variant==='lunar'?'Starship HLS ':'Starship ')+stack.id,
    position:plus(stack.position,scale(stack.forward,vehicle.booster.height)),
    fuel:upperFuel,hotStage:undefined,shipIgnition:undefined,
    stagedAt:session.clock, related:id, phase:'Ship ascent', throttle:shipThrottle, engineCount:shipEngines.length, activeEngines:shipEngines,
    flow:shipThrottle*shipEngines.length*vehicle.ship.engineThrust/(vehicle.ship.isp*standardGravity),
    orbitNormal:direction,
  } satisfies Partial<Craft>)
  session.ships.push(booster)
  session.message='Hot staging complete. Both stages are flying independently.'
  return true
}

function local(craft:Craft,body:Body) {
  const r=norm(craft.position), up=scale(craft.position,1/r)
  const air=minus(craft.velocity,surfaceVelocity(craft.position,body))
  const vertical=dot(air,up)
  return {r,up,air,vertical,horizontal:tangent(air,up),g:body.mu/r**2}
}

export function pointOnBody(body:Body,latitude:number,longitude:number,time:number,height=0):Vector {
  const a=rad(latitude), b=rad(longitude)+body.rotation*time
  return scale([Math.cos(a)*Math.cos(b),Math.cos(a)*Math.sin(b),Math.sin(a)],body.radius+height)
}

function guidanceAcceleration(craft:Craft, acceleration:Vector, max:number, engines:number) {
  if(norm(acceleration)<.025) return {target:craft.forward, throttle:0, engines}
  return {target:unit(acceleration),throttle:clamp(norm(acceleration)*mass(craft)/max,0,1),engines}
}

function approach(craft:Craft, body:Body, t:number, latitude:number, longitude:number, tower:boolean, shipTower=false) {
  const frame=local(craft,body)
  const height=tower?catchHeight:shipTower?shipCatchHeight:body.name==='Earth'?groundElevation(latitude,longitude):0
  const target=pointOnBody(body,latitude,longitude,t,height)
  const error=minus(target,craft.position)
  const difference=tangent(error,frame.up)
  const distance=norm(difference)
  const remainingHeight=Math.max(0,frame.r-body.radius-height)
  const horizontal=frame.horizontal
  const horizontalSpeed=norm(horizontal)
  const heading=unit(difference)
  if(tower && craft.recovery==='return') {
    const eta=(frame.vertical+Math.sqrt(frame.vertical**2+2*frame.g*remainingHeight))/frame.g
    const returnVelocity=scale(difference,1/Math.max(30,eta*.935))
    // Cancel enough of the ascent velocity during boostback to avoid a high,
    // slow ballistic arc. Lateral guidance still targets the rotating tower.
    const change=plus(minus(returnVelocity,horizontal),scale(frame.up,-Math.max(0,frame.vertical-555)))
    const seconds=t-(craft.stagedAt??t)
    if(seconds<.62)return {target:craft.forward,throttle:.66,engines:3,phase:'Separation clearance'}
    const target=unit(change)
    const aligned=dot(craft.forward,target)>.975
    if(seconds<5||(seconds<11&&!aligned))
      return {target,throttle:.58,engines:3,phase:'Separation flip'}
    if(norm(change)>7 && remainingHeight>16000 && craft.fuel>170000) {
      const main=norm(change)>65?13:3
      const phase=aligned?'Boostback':'Boostback alignment'
      return {...guidanceAcceleration(craft,scale(change,1/4),main*vehicle.booster.engineThrust,main),phase}
    }
    craft.recovery='approach'
  }
  const vacuum=body.atmosphere===undefined
  const braking=Math.max(0,-frame.vertical)
  const availableDecel=13*vehicle.booster.engineThrust/mass(craft)-frame.g
  const ignitionHeight=clamp(braking**2/(2*Math.max(15,availableDecel)*.82)+braking*.9,1500,4700)
  if(tower && craft.landingStart===undefined && (remainingHeight>ignitionHeight || frame.vertical>0)) {
    // Return engines first; grid fins steer with a modest tilt in the direction of the target.
    const steer=scale(minus(scale(heading,Math.min(320,distance/14)),horizontal),.0015)
    const dragTilt=remainingHeight>ignitionHeight+3000&&remainingHeight<43000 ? scale(unit(tangent(frame.air,frame.up)),-.54):[0,0,0] as Vector
    return {target:unit(plus(plus(frame.up,steer),dragTilt)),throttle:0,engines:13,phase:'Booster coast'}
  }
  if(tower)craft.landingStart??=t
  const near=remainingHeight<(vacuum?38000:tower?51000:14000)
  if(tower && (braking<19&&remainingHeight<160))craft.landingCenter=true
  let engines=tower?(craft.landingCenter?3:13):6
  let max=engines*configFor(craft).engineThrust
  const accel=Math.max(3,Math.min(tower?40:30,max/mass(craft)*(tower?.76:.42)-frame.g))
  let desiredV=-Math.min(vacuum?760:tower?1250:480,Math.max(tower?1.8:1.05,Math.min(Math.sqrt(2*accel*remainingHeight),remainingHeight*(tower?.30:.15))))
  const terminal=tower&&remainingHeight<260
  const aligned=distance<1.5&&horizontalSpeed<1.45&&dot(craft.forward,frame.up)>.984
  if(tower&&remainingHeight<430){
    const deckClearance=aligned?0:24
    const aboveHold=remainingHeight-deckClearance
    const descentLimit=Math.min(Math.sqrt(2*1.9*Math.max(0,aboveHold)),aligned?Math.max(1.8,aboveHold*.48):aboveHold*.70)
    desiredV=Math.max(desiredV,-descentLimit)
  }
  if(!tower&&remainingHeight<9000 && distance>170)
    desiredV=Math.max(desiredV,-Math.max(1,(remainingHeight-85)/Math.max(13,distance/145)))
  const horizontalGoal=Math.min(tower?360:vacuum?1150:near?360:520,Math.sqrt(distance*(near?5:16)),distance/(terminal?2.7:tower?4:near?5:22))
  const lateral=scale(minus(scale(heading,horizontalGoal),horizontal),1/(terminal?1.25:near?2:9))
  const verticalA=frame.g+(desiredV-frame.vertical)/(near?.62:5)
  const aim=plus(lateral,scale(frame.up,Math.max(near?1:0,verticalA)))
  const drag=craft.q*(craft.reef??64)/mass(craft)
  const antiDrag=scale(unit(frame.air),drag*.93)
  const omega:[number,number,number]=[0,0,body.rotation]
  const rotatingFrame=plus(scale(cross(omega,frame.air),2),cross(omega,cross(omega,craft.position)))
  const desired=plus(plus(aim,antiDrag),rotatingFrame)
  if(!tower&&remainingHeight<9000){
    const engine=vehicle.ship.engineThrust
    const needed=norm(desired)*mass(craft)
    const group=remainingHeight>420?3:remainingHeight>75?2:1
    engines=clamp(Math.max(group,Math.ceil(needed/(engine*.88))),1,6)
    max=engines*engine
  }
  const wait=!near && frame.vertical>-650 && remainingHeight>22000 && distance<Math.max(7000,horizontalSpeed*13) && body.atmosphere
  return {
    ...guidanceAcceleration(craft,wait?[0,0,0]:desired,max,engines),
    phase:tower?(near?'Landing burn':'Booster descent'):(near?'Final descent':'Entry approach'),
  }
}

const entryModelCeiling=147000

function hypersonicEntryWeight(speed:number,vertical:number){
  const fast=clamp((speed-5300)/1450,0,1)
  const shallow=clamp((.12-Math.max(0,-vertical)/Math.max(1,speed))/.075,0,1)
  return fast*fast*(3-2*fast)*shallow*shallow*(3-2*shallow)
}

function entryDragArea(height:number,speed:number,q:number,massKg:number,energy:number){
  const ramp=(from:number,to:number)=>{
    const fraction=clamp((height-from)/(to-from),0,1)
    return fraction*fraction*(3-2*fraction)
  }
  // The hypersonic drag rise fades before the lower-atmosphere trim.
  const earlyEntryDrag=3200*Math.exp(-(((speed-7030)/320)**2))
  const upperEntry=(2500+earlyEntryDrag)*ramp(70000,90000)*(1-ramp(111000,147000))
  const highArea=64+800*(1-ramp(102000,142000))+136*(1-ramp(12000,30000))+upperEntry
  const lowArea=64+266*(1-ramp(78000,110000))+670*(1-ramp(12000,30000))
  const slowTrim=clamp((speed-650)/1100,0,1)
  const fastTrim=clamp((speed-120)/130,0,1)
  const loadArea=6*standardGravity*massKg/Math.max(1,q)
  const transonic=clamp((1500-speed)/1050,0,1)
  const loadLimit=(1.93+.52*transonic*transonic*(3-2*transonic))*standardGravity
  const areaLimit=loadLimit*massKg/Math.max(1,q)
  const slowDrag=lowArea+(Math.min(lowArea,loadArea)-lowArea)*slowTrim
  const fastDrag=highArea+(highArea/(1+(highArea/areaLimit)**3)**(1/3)-highArea)*fastTrim**2*(3-2*fastTrim)
  return slowDrag+(fastDrag-slowDrag)*energy
}

function entryLift(up:Vector,flow:Vector,speed:number,drag:number,energy:number){
  const authority=clamp((speed-950)/2100,0,1)
  // Use more lift at the start of entry, then blend it out as speed falls
  // so the trajectory can descend into the thicker atmosphere.
  const hypersonic=clamp((speed-6250)/1050,0,1)
  const earlyLift=.28*hypersonic*hypersonic*(3-2*hypersonic)
  const hypersonicLift=.25+.14*clamp((6800-speed)/1500,0,1)+earlyLift
  const liftToDrag=.28+(hypersonicLift-.28)*energy
  return scale(unit(tangent(up,flow)),drag*liftToDrag*authority)
}

function atmosphericApproach(craft:Craft,body:Body,time:number,goal:Extract<Goal,{type:'land'}>,frame:ReturnType<typeof local>){
  const height=frame.r-body.radius
  const floor=goal.tower?shipCatchHeight:body.name==='Earth'?groundElevation(goal.latitude,goal.longitude):0
  const remainingHeight=height-floor
  const braking=Math.max(0,-frame.vertical)
  const netDeceleration=Math.max(.5,3*vehicle.ship.engineThrust/mass(craft)-frame.g)
  const ignitionHeight=clamp(braking*4.8+braking**2/(2*netDeceleration*.69)+210,650,18000)
  if(craft.landingStart!==undefined || (braking>0 && remainingHeight<=ignitionHeight)){
    craft.landingStart??=time
    const near=remainingHeight<190
    const point=pointOnBody(body,goal.latitude,goal.longitude,time,floor)
    const error=tangent(minus(point,craft.position),frame.up)
    const hSpeed=Math.min(55,norm(error)*(near?.65:.25))
    const lateral=scale(minus(scale(unit(error),hSpeed),frame.horizontal),near?1.16:.65)
    const stable=norm(error)<1.25 && norm(frame.horizontal)<1.2
    const waterApproach=goal.site==='Indian Ocean'&&norm(error)<2000
    const holdingHeight=!stable&&near?(goal.tower?4:waterApproach?30:0):0
    const descentRoom=Math.max(0,remainingHeight-holdingHeight)
    const stopping=Math.sqrt(2*Math.min(27,netDeceleration*.53)*descentRoom)
    const desiredV=waterApproach&&holdingHeight>0&&descentRoom===0
      ? clamp((holdingHeight-remainingHeight)*.4,0,4)
      : -Math.max(goal.tower?1.3:1.8,Math.min(stopping,descentRoom*.68))
    const following=stopping<descentRoom*.68?Math.min(27,netDeceleration*.53):Math.abs(desiredV)*.68
    const vertical=frame.g+following+(desiredV-frame.vertical)*2.15
    const acceleration=plus(lateral,scale(frame.up,Math.max(2,vertical)))
    const engine=vehicle.ship.engineThrust
    const engines=near&&braking<18&&mass(craft)*norm(acceleration)<engine*1.85?2:3
    return {...guidanceAcceleration(craft,acceleration,engines*engine,engines),
      phase:dot(craft.forward,frame.up)<.88?'Landing flip':'Final descent'}
  }
  const speed=norm(frame.air)
  const direction=unit(frame.air)
  const aim=pointOnBody(body,goal.latitude,goal.longitude,time,floor)
  const error=tangent(minus(aim,craft.position),frame.up)
  const lead=clamp(Math.max(0,remainingHeight-ignitionHeight)/Math.max(80,braking),4,140)
  const targetVelocity=scale(unit(error),Math.min(240,norm(error)/Math.max(4,lead*.68)))
  const correction=scale(minus(targetVelocity,frame.horizontal),1/Math.max(2,lead*.18))
  const aero=craft.q*(craft.reef??330)/mass(craft)
  const energy=craft.entryBlend??hypersonicEntryWeight(speed,frame.vertical)
  const liftingEntry=entryLift(frame.up,direction,speed,aero,energy)
  const steeringLift=scale(unit(tangent(correction,direction)),Math.min(norm(correction),aero*.47))
  const lowSteering=height<26000&&speed<1150?1:0
  const highSteering=clamp((1050-speed)/650,0,1)*clamp((43000-height)/17000,0,1)
  const steeringBlend=lowSteering+(highSteering-lowSteering)*energy
  const lift=plus(scale(liftingEntry,1-steeringBlend),scale(steeringLift,steeringBlend))
  const belly=unit(tangent(frame.up,direction))
  const horizontal=unit(tangent(belly,frame.up))
  const bodyAxis=norm(horizontal)>.5?horizontal:unit(tangent(unit(error),frame.up))
  const target=height>24000||speed>620?unit(plus(belly,scale(direction,.38))):unit(plus(bodyAxis,scale(unit(lift),.28)))
  return {target,throttle:0,engines:3,phase:height>120000?(craft.config.earthDestination?'Suborbital coast':'Deorbit coast'):speed>750?'Atmospheric entry':'Belly flop',lift}
}

function upperAscent(craft:Craft,body:Body) {
  const f=local(craft,body)
  const planned=craft.config.earthDestination==='Indian Ocean'?139000:clamp(craft.config.target,160,325)*1000
  const orbitalV=Math.sqrt(body.mu/f.r)
  const tangential=tangent(craft.velocity,f.up)
  const horizontal=norm(tangential)
  const error=planned-altitude(craft)
  const requestedVertical=clamp(error*.008,-360,700)
  const gravityLoss=f.g-horizontal**2/f.r
  // Damp radial velocity as the ship approaches insertion speed.
  const insertionDamping=.026+.055*clamp((horizontal-orbitalV+900)/850,0,1)
  const tilt=clamp((gravityLoss+(requestedVertical-f.vertical)*insertionDamping)/(vehicle.ship.engines*vehicle.ship.engineThrust/mass(craft)),-.83,.85)
  let target=plus(scale(parallel(craft),Math.sqrt(1-tilt*tilt)),scale(f.up,tilt))
  if(craft.config.mode==='Autopilot'){
    // Keep enough thrust projected along the velocity while pitching over.
    const along=unit(f.air)
    const thrust=vehicle.ship.engines*vehicle.ship.engineThrust
    const required=(mass(craft)*(f.g*dot(f.up,along)+.35)+craft.q*vehicle.dragArea)/thrust
    target=turnTowards(along,target,Math.acos(clamp(required,0,1)))
  }
  const o=elements(craft.position,craft.velocity,body)
  const inserted=o.periapsis>Math.max(145000,planned-28000)&&o.apoapsis<planned+85000&&horizontal>=orbitalV-32
  const throttle=inserted?0:clamp((orbitalV-horizontal)/165,.025,1)
  const coastToApoapsis = horizontal>orbitalV-160 && f.vertical>85 && o.apoapsis>planned-10_000 && o.periapsis<planned-62000
  return {target,throttle:coastToApoapsis?0:throttle,engines:6,phase:inserted?'Orbital insertion':coastToApoapsis?'Coasting to apoapsis':'Ship ascent',inserted}
}

export function setBurn(craft:Craft, at:number, vector:Vector, label='Maneuver') {
  const amount=norm(vector)
  if(craft.dockedTo||!Number.isFinite(at)||!Number.isFinite(amount)||amount<.1||amount>deltaV(craft)) return false
  craft.burn={at,remaining:vector,initial:amount,label}
  return true
}
export function planNode(session:Session,craft:Craft,delay:number,prograde:number,radial:number,normal:number) {
  if(craft.status!=='orbit'||delay<0) return false
  const predicted=coast(craft.position,craft.velocity,bodyFor(craft),delay)
  const along=unit(predicted.velocity),up=unit(tangent(predicted.position,along)),out=unit(cross(predicted.position,predicted.velocity))
  return setBurn(craft,session.clock+delay,plus(plus(scale(along,prograde),scale(up,radial)),scale(out,normal)))
}
export function planOrbit(session:Session,craft:Craft,height:number) {
  if(craft.status!=='orbit'||!Number.isFinite(height)||height<30)return false
  const body=bodyFor(craft)
  const node=coast(craft.position,craft.velocity,body,12)
  const r=norm(node.position), radius=body.radius+height*1000
  const along=unit(cross(cross(node.position,node.velocity),node.position))
  const speed=Math.sqrt(body.mu*(2/r-2/(r+radius)))
  if(!setBurn(craft,session.clock+12,minus(scale(along,speed),node.velocity),'Raise/lower orbit'))return false
  craft.goal={type:'capture',radius}
  return true
}

export function rendezvous(session:Session,craft:Craft,id:number) {
  const target=session.ships.find(v=>v.id===id&&v.kind==='ship'&&v.status==='orbit')
  if (!target||target.id===craft.id||target.primary!==craft.primary||craft.status!=='orbit'||target.dockedTo||craft.dockedTo) return false
  craft.goal={type:'meet',target:id}
  craft.burn=undefined
  return true
}

type Point = { position: Vector; velocity: Vector }
function planeFor(craft:Craft):Vector { return craft.orbitNormal??[0,0,1] }
function nearby(body:Body, t:number, craft:Craft):Point {return ephemeris(body,t,body.name==='Moon'?planeFor(craft):[0,0,1])}

export function travelPlan(session:Session,craft:Craft,destination:string) {
  const target=bodies[destination]
  const origin=bodyFor(craft)
  if(!target||destination===craft.primary||craft.status!=='orbit')return null
  const moon=target.parent===origin.name
  const interplanetary=origin.parent==='Sun'&&target.parent==='Sun'
  if(!moon&&!interplanetary)return null
  const center=moon?origin:bodies.Sun
  const distance=target.distance!
  const parking=norm(craft.position)
  let best: {at:number; arrival:number; departure:Vector; cost:number; capture:number} | null=null
  const lunarCandidates:{at:number;arrival:number;departure:Vector;cost:number;capture:number}[]=[]
  const durationBase=moon?Math.PI*Math.sqrt(((parking+distance)/2)**3/center.mu):Math.PI*Math.sqrt(((origin.distance!+distance)/2)**3/center.mu)
  const interval=moon?250:5*86400
  for(let sample=1;sample<=(moon?28:170);sample++) {
    const delay=sample*interval
    const at=session.clock+delay
    const parkingPoint=coast(craft.position,craft.velocity,origin,delay)
    for(const multiplier of (moon?[.61,.76,1,1.25]:[.86,1.0,1.14])) {
      const time=durationBase*multiplier, arrival=at+time
      const targetPoint=nearby(target,arrival,craft)
      const encounterOffset=scale(unit(targetPoint.velocity),-(target.radius+(moon?130000:360000)))
      const endpoint=plus(targetPoint.position,encounterOffset)
      const source=moon?parkingPoint:ephemeris(origin,at)
      for(const longWay of [false,true]){
        const solution=intercept(source.position,endpoint,time,center,longWay)
        if(!solution||dot(cross(source.position,solution.departure),moon?planeFor(craft):[0,0,1])<=0)continue
        const excess=minus(solution.departure,source.velocity)
        const relative=norm(minus(solution.arrival,targetPoint.velocity))
        const arrivalRadius=target.radius+(moon?130000:360000)
        const capture=Math.sqrt(relative**2+2*target.mu/arrivalRadius)-Math.sqrt(target.mu/arrivalRadius)
        const trials=moon?[{time:at,departure:excess,v:parkingPoint.velocity,pos:parkingPoint.position}]:Array.from({length:16},(_,i)=>{
          const parkingPeriod=elements(craft.position,craft.velocity,origin).period
          const phase=parkingPeriod*i/16
          const point=coast(craft.position,craft.velocity,origin,delay+phase)
          const candidates=ejection(point.position,excess,origin)??[]
          const departure=candidates.map(v=>minus(v,point.velocity)).sort((a,b)=>norm(a)-norm(b))[0]
          return {time:at+phase,departure,v:point.velocity,pos:point.position}
        })
        for(const trial of trials){
          if(!trial.departure)continue
          const orbit=elements(trial.pos,plus(trial.v,trial.departure),origin)
          if(dot(trial.pos,plus(trial.v,trial.departure))<0 && orbit.periapsis<125000)continue
          const cost=norm(trial.departure)+capture
          if(moon)lunarCandidates.push({at:trial.time,arrival,departure:trial.departure,cost,capture})
          if(!best||cost<best.cost)best={at:trial.time,arrival,departure:trial.departure,cost,capture}
        }
      }
    }
  }
  if(moon) {
    best=null
    for(const candidate of lunarCandidates.sort((a,b)=>a.cost-b.cost).slice(0,22)){
      const from=coast(craft.position,craft.velocity,origin,candidate.at-session.clock)
      const targetState=nearby(target,candidate.arrival,craft)
      const endpoint=plus(targetState.position,scale(unit(targetState.velocity),-(target.radius+280000)))
      let remaining=candidate.departure
      let finalCost=candidate.cost
      let solvedArrival=false
      for(let i=0;i<12;i++){
        const burn=finiteBurnPrediction(from,remaining,origin,mass(craft))
        const time=candidate.arrival-candidate.at-burn.duration
        const options=[false,true].map(longWay=>intercept(burn.position,endpoint,time,origin,longWay))
          .filter((solution):solution is NonNullable<typeof solution>=>solution!==null)
          .filter(solution=>dot(cross(burn.position,solution.departure),planeFor(craft))>0)
          .sort((a,b)=>norm(minus(a.departure,burn.velocity))-norm(minus(b.departure,burn.velocity)))
        const solution=options[0]
        if(!solution)break
        const correction=minus(solution.departure,burn.velocity)
        if(norm(correction)>2450)break
        const arrivalSpeed=norm(minus(solution.arrival,targetState.velocity))
        const atRadius=target.radius+130000
        const capture=Math.sqrt(arrivalSpeed**2+2*target.mu/atRadius)-Math.sqrt(target.mu/atRadius)
        finalCost=norm(remaining)+capture+norm(correction)
        if(norm(correction)<4) {solvedArrival=true;break}
        remaining=plus(remaining,scale(correction,.83))
      }
      if(solvedArrival&&(!best||finalCost<best.cost))best={...candidate,departure:remaining,cost:finalCost}
    }
  }
  return best
}

export function planTravel(session:Session,craft:Craft,destination:string) {
  const plan=travelPlan(session,craft,destination)
  if(!plan) {session.message='No transfer found from the current orbit.';return false}
  if(plan.cost+155>deltaV(craft)){
    session.message='Transfer requires '+Math.ceil(plan.cost+155).toLocaleString()+' m/s with margin. Refuel before departure.'
    return false
  }
  if(!setBurn(craft,plan.at,plan.departure,'Departure to '+destination))return false
  craft.goal={type:'transfer',destination,arrival:plan.arrival,nextCheck:plan.at+240}
  session.message='Transfer to '+destination+' planned · '+Math.ceil(plan.cost).toLocaleString()+' m/s including capture.'
  return true
}

function finiteBurnPrediction(start:Point, impulse:Vector, body:Body, massKg:number) {
  let {position,velocity}=start
  let duration=0
  let remaining=norm(impulse)
  const heading=unit(impulse)
  const isp=vehicle.ship.isp*standardGravity
  const engine=vehicle.ship.engineThrust
  const dt=.25
  while(remaining>.06&&duration<540){
    const thrust=Math.min((remaining<12?1:6)*engine,remaining*massKg/dt)
    const acceleration=thrust/massKg
    const gravity=scale(position,-body.mu/norm(position)**3)
    const a=plus(gravity,scale(heading,acceleration))
    const next=plus(plus(position,scale(velocity,dt)),scale(a,dt*dt*.5))
    const nextGravity=scale(next,-body.mu/norm(next)**3)
    velocity=plus(velocity,scale(plus(scale(heading,acceleration),scale(plus(gravity,nextGravity),.5)),dt))
    position=next;massKg-=thrust/isp*dt;remaining-=acceleration*dt;duration+=dt
  }
  return {position,velocity,duration,massKg}
}

function predictEntry(position:Vector,velocity:Vector,body:Body, duration:number, massKg:number, epoch:number,lat:number,lon:number) {
  if(!body.atmosphere)return null
  let t=0
  let p=position,v=velocity
  const dt=.75
  let energy:number|undefined
  while(t<duration*1.25){
    const height=norm(p)-body.radius
    if(height<=entryModelCeiling&&energy===undefined){
      const air=minus(v,surfaceVelocity(p,body))
      energy=hypersonicEntryWeight(norm(air),dot(air,unit(p)))
    }
    if(height<=(energy?entryModelCeiling:106000))break
    const step=Math.min(14,duration*1.25-t)
    const next=coast(p,v,body,step)
    p=next.position;v=next.velocity;t+=step
  }
  if(energy===undefined||norm(p)-body.radius>(energy?entryModelCeiling:106000))return null
  for(let i=0;i<2500;i++){
    const r=norm(p), height=r-body.radius
    const relative=minus(v,surfaceVelocity(p,body))
    if(height<2400){
      const up=unit(p)
      const target=pointOnBody(body,lat,lon,epoch+t+16)
      const ahead=plus(p,scale(tangent(relative,up),9))
      const correction=tangent(minus(target,ahead),up)
      return {correction,error:norm(correction)}
    }
    if(height>(energy>.5?entryModelCeiling:120000)){
      const step=Math.min(12,duration*1.4-t)
      if(step<=0)return null
      const next=coast(p,v,body,step)
      p=next.position;v=next.velocity;t+=step
      continue
    }
    const q=.5*body.atmosphere[0]*Math.exp(-Math.max(0,height)/body.atmosphere[1])*dot(relative,relative)
    const flow=unit(relative)
    const drag=q*entryDragArea(height,norm(relative),q,massKg,energy)/massKg
    const dv=plus(plus(scale(p,-body.mu/r**3),scale(flow,-drag)),entryLift(unit(p),flow,norm(relative),drag,energy))
    p=plus(plus(p,scale(v,dt)),scale(dv,.5*dt*dt))
    v=plus(v,scale(dv,dt))
    t+=dt
  }
  return null
}

function planDirectLanding(session:Session,ship:Craft,{site,latitude,longitude}:EarthCoordinates & {site:string},step:number){
  const body=bodies.Earth
  const delay=16
  const from=coast(ship.position,ship.velocity,body,delay)
  const departureTime=session.clock-step+delay
  const candidates:{vector:Vector;score:number}[]=[]
  for(let duration=100;duration<=5200;duration+=28){
    const targetTime=departureTime+duration
    const surface=pointOnBody(body,latitude,longitude,targetTime,14000)
    const normal=cross(from.position,surface)
    const longWay=dot(normal,cross(from.position,from.velocity))<0&&duration>=3600
    const ahead=scale(unit(cross(normal,surface)),longWay?-1:1)
    let target=scale(unit(plus(surface,scale(ahead,250000))),norm(surface))
    for(let pass=0;pass<9;pass++){
      const solution=intercept(from.position,target,duration,body,longWay)
      if(!solution||dot(solution.arrival,unit(target))>=0)break
      const vector=minus(solution.departure,from.velocity)
      const post=finiteBurnPrediction(from,vector,body,mass(ship))
      if(post.massKg<vehicle.ship.dry+18000)break
      const orbit=elements(post.position,post.velocity,body)
      if(orbit.periapsis>75000)break
      const prediction=predictEntry(post.position,post.velocity,body,duration,post.massKg,departureTime+post.duration,latitude,longitude)
      if(!prediction)break
      candidates.push({vector,score:prediction.error*.12+duration*.7+norm(vector)*.06})
      if(prediction.error<300)break
      target=scale(unit(plus(target,scale(prediction.correction,1.06))),norm(target))
    }
  }
  candidates.sort((a,b)=>a.score-b.score)
  for(const {vector} of candidates.slice(0,180)){
    const post=finiteBurnPrediction(from,vector,body,mass(ship))
    if(!testEntry(ship,body,post,departureTime+post.duration,latitude,longitude,site,false,9))continue
    const trialShip:Craft={...ship,events:undefined,landingTrack:undefined,
      goal:{type:'land',latitude,longitude,site}}
    if(!setBurn(trialShip,departureTime,vector,'Point-to-point burn'))continue
    const track=verifyDirectFlight(trialShip,session.clock-step)
    if(!track)continue
    setBurn(ship,departureTime,vector,'Point-to-point burn')
    ship.goal={type:'land',latitude,longitude,site}
    ship.landingTrack=track
    return true
  }
  return false
}

const oceanHandoff=202
const oceanApogeeLimit=255000

function planIndianOceanFlight(ship:Craft,epoch:number){
  const [latitude,longitude]=landingSites['Indian Ocean']
  const goal={type:'land',latitude,longitude,site:'Indian Ocean'} as const
  const body=bodies.Earth
  // The preset's reference impulse was fitted to a continuous burn and a
  // low coast arc. Rotate it with Earth so repeat launches use the same track.
  const referenceEpoch=360.41666666659
  const referenceImpulse:Vector=[3758.7046547019427,-744.730650186989,-568.7667061684026]
  const rotation=body.rotation*(epoch-referenceEpoch)
  const cos=Math.cos(rotation),sin=Math.sin(rotation)
  const [x,y,z]=referenceImpulse
  let impulse:Vector=[x*cos-y*sin,x*sin+y*cos,z]
  const simulate=(vector:Vector)=>{
    const trial:Craft={...ship,events:undefined,landingTrack:undefined,goal}
    const track=setBurn(trial,epoch,vector,'Point-to-point burn')?verifyDirectFlight(trial,epoch):undefined
    const point=coordinates(trial.position,body.rotation,trial.elapsed)
    return {track,miss:trial.status==='impact'?[point.latitude-latitude,((point.longitude-longitude+540)%360)-180]:undefined}
  }
  let result=simulate(impulse)
  const along=unit(impulse), across=unit(cross(ship.position,ship.velocity))
  for(let correction=0;correction<5&&!result.track&&result.miss;correction++){
    // Fit small along-track and cross-track corrections using the full
    // powered ascent, entry and landing simulation.
    const probe=Math.hypot(...result.miss)<.05?.02:.2
    const alongTrial=plus(impulse,scale(along,probe))
    const acrossTrial=plus(impulse,scale(across,probe))
    const alongResult=simulate(alongTrial)
    if(alongResult.track){impulse=alongTrial;result=alongResult;break}
    const acrossResult=simulate(acrossTrial)
    if(acrossResult.track){impulse=acrossTrial;result=acrossResult;break}
    const a=alongResult.miss,b=acrossResult.miss
    if(!a||!b)break
    const [latError,lonError]=result.miss
    const ax=a[0]-latError,ay=a[1]-lonError,bx=b[0]-latError,by=b[1]-lonError
    const determinant=ax*by-ay*bx
    if(Math.abs(determinant)<1e-8)break
    const alongCorrection=clamp(probe*(lonError*bx-latError*by)/determinant,-20,20)
    const acrossCorrection=clamp(probe*(latError*ay-lonError*ax)/determinant,-20,20)
    impulse=plus(impulse,plus(scale(along,alongCorrection),scale(across,acrossCorrection)))
    result=simulate(impulse)
  }
  if(!result.track||!setBurn(ship,epoch,impulse,'Point-to-point burn'))return false
  ship.goal=goal
  ship.landingTrack=result.track
  return true
}

function verifyDirectFlight(ship:Craft,epoch:number):LandingTrackPoint[]|undefined{
  const trial:Session={clock:epoch,ships:[ship],chosen:ship.id,serial:ship.id,message:''}
  const track:LandingTrackPoint[]=[]
  const body=bodies.Earth
  while(trial.clock-epoch<5800&&ship.status==='flight'){
    const height=altitude(ship)
    if((ship.config.earthDestination==='Indian Ocean'||height<130000)&&trial.clock-(track.at(-1)?.at??-Infinity)>=18)
      track.push({...coordinates(ship.position,body.rotation,trial.clock),at:trial.clock,altitude:height})
    const dt=Math.min(integrationStep(trial),2)
    trial.clock+=dt
    ship.elapsed=trial.clock
    fly(trial,ship,dt)
    if(ship.gLoad>9||ship.fuel<2500)return
    if(ship.config.earthDestination==='Indian Ocean'){
      if(height>oceanApogeeLimit)return
      if(ship.phase==='Suborbital coast'&&elements(ship.position,ship.velocity,body).periapsis>=100000)return
    }
  }
  if(ship.status!=='landed')return
  track.push({...coordinates(ship.position,body.rotation,trial.clock),at:trial.clock,altitude:altitude(ship)})
  return track
}

export function planLanding(session:Session,craft:Craft, latitude:number,longitude:number,site:string) {
  const body=bodyFor(craft)
  if(!Number.isFinite(latitude)||!Number.isFinite(longitude)||Math.abs(latitude)>90||Math.abs(longitude)>180||craft.kind!=='ship'||craft.status!=='orbit'||['Sun','Jupiter','Saturn','Uranus','Neptune'].includes(body.name)||deltaV(craft)<(body.name==='Earth'?600:2200)) {
    session.message='Landing requires a solid surface, a stable orbit and adequate propellant.'
    return false
  }
  const tower=body.name==='Earth'&&site==='Starbase'
  if(tower){
    if(session.ships.some(ship=>ship.kind==='ship'&&ship.catchTower==='ship'&&ship.status==='caught')){session.message='Starship recovery tower is occupied.';return false}
    longitude=shipTowerLongitude
  }
  const period=elements(craft.position,craft.velocity,body).period
  const candidates:{score:number;wait:number;duration:number;departure:Vector;from:Point;destination:Vector;longWay:boolean}[]=[]
  for(let i=0;i<=(body.atmosphere?1400:145);i++){
    const wait=1+i*period/60
    const from=coast(craft.position,craft.velocity,body,wait)
    const preferred=unit(cross(from.position,from.velocity))
    for(const fraction of (body.atmosphere?[.22,.32,.43,.51,.60,.69]:[.12,.2,.28,.36,.44,.52])) {
      const duration=period*fraction
      const t=session.clock+wait+duration
      const surfacePoint=pointOnBody(body,latitude,longitude,t,body.atmosphere?14000:3000)
      const forward=body.atmosphere?1_000_000:0
      const dest=scale(unit(plus(surfacePoint,scale(unit(cross(preferred,surfacePoint)),forward))),norm(surfacePoint))
      const longWay=dot(cross(from.position,dest),preferred)<0
      const solution=intercept(from.position,dest,duration,body,longWay)
      if(!solution)continue
      const diff=minus(solution.departure,from.velocity)
      const entryVelocity=dot(solution.arrival,unit(dest))
      if(entryVelocity>=0 || norm(coast(from.position,solution.departure,body,duration*.75).position)<body.radius)continue
      const penalty=body.atmosphere?Math.abs(entryVelocity+170)*.25:Math.max(0,-entryVelocity-380)*.75
      const score=norm(diff)+wait*(body.atmosphere?.0008:.005)+penalty
      candidates.push({score,wait,duration,departure:solution.departure,from,destination:dest,longWay})
    }
  }
  candidates.sort((a,b)=>a.score-b.score)
  let delay=0, answer:Vector=[0,0,0]
  let retrograde:number|undefined, predictedPeriapsis:number|undefined
  let landingTrack:LandingTrackPoint[]|undefined
  const options:{score:number;wait:number;vector:Vector;retro:number;pe:number}[]=[]
  for(const candidate of candidates.slice(0,body.atmosphere?52:1)){
    const {from,wait,duration,longWay}=candidate
    let departure=candidate.departure,destination=candidate.destination
    if(body.atmosphere)for(let pass=0;pass<12;pass++){
      const impulse=minus(departure,from.velocity)
      const burn=finiteBurnPrediction(from,impulse,body,mass(craft))
      if(burn.massKg < vehicle.ship.dry+18_000)break
      const prediction=predictEntry(burn.position,burn.velocity,body,duration, burn.massKg, session.clock+wait+burn.duration,latitude,longitude)
      if(!prediction)break
      const retro=dot(impulse,unit(from.velocity))
      const pe=elements(burn.position,burn.velocity,body).periapsis
      const fuelPenalty=Math.max(0,45000-(burn.massKg-vehicle.ship.dry))*.014
      const score=norm(impulse)*.4+prediction.error*.028+wait*.0001+fuelPenalty
      const energyChange=dot(from.velocity,impulse)+dot(impulse,impulse)*.5
      if(retro< -8 && energyChange<0 && pe<79000)options.push({score,wait,vector:impulse,retro,pe})
      if(prediction.error<2200)break
      destination=scale(unit(plus(destination,scale(prediction.correction,1.10))),norm(destination))
      const solution=intercept(from.position,destination,duration,body,longWay)
      if(!solution)break
      departure=solution.departure
    }else{
      delay=wait;answer=minus(departure,from.velocity);break
    }
  }
  if(body.atmosphere){
    const ranking=options.sort((a,b)=>a.score-b.score).slice(0,body.name==='Earth'?22:7)
    for(const candidate of ranking){
      const probe=coast(craft.position,craft.velocity,body,candidate.wait)
      const post=finiteBurnPrediction(probe,candidate.vector,body,mass(craft))
      const track:LandingTrackPoint[]=[]
      if(!testEntry(craft,body,post,session.clock+candidate.wait+post.duration,latitude,longitude,site,tower,Infinity,track))continue
      landingTrack=track
      delay=candidate.wait; answer=candidate.vector; retrograde=candidate.retro; predictedPeriapsis=candidate.pe
      break
    }
  }
  if(!setBurn(craft,session.clock+delay,answer,'Deorbit burn')) {
    session.message='No safe landing trajectory with the current ground track and fuel. Try a better aligned orbit or refuel.'
    return false
  }
  craft.burn!.retrograde=retrograde
  craft.burn!.predictedPeriapsis=predictedPeriapsis
  craft.goal={type:'land',latitude,longitude,site,tower}
  craft.landingTrack=landingTrack
  return true
}

function testEntry(origin:Craft,body:Body,state:Point & {massKg:number},epoch:number,latitude:number,longitude:number,site:string,tower:boolean,maxLoad=Infinity,track?:LandingTrackPoint[]){
  const craft:Craft={...origin,...state,events:undefined,config:{...origin.config,mode:'Autopilot'}, status:'flight',
    phase:'Atmospheric entry',burn:undefined,fuel:state.massKg-vehicle.ship.dry,
    goal:{type:'land',latitude,longitude,site,tower},landingStart:undefined,entryBlend:undefined,forward:unit(state.velocity),dockedTo:undefined}
  const trial:Session={clock:epoch,ships:[craft],chosen:craft.id,serial:craft.id,message:''}
  for(let i=0;i<10000;i++){
    if(craft.status==='landed'||craft.status==='caught')return craft.fuel>2500
    if(craft.status==='impact'||craft.fuel<2500)return false
    const height=altitude(craft)
    if(track&&body.name==='Earth'&&height<130000&&trial.clock-(track.at(-1)?.at??-Infinity)>=18){
      track.push({...coordinates(craft.position,body.rotation,trial.clock),at:trial.clock,altitude:height})
    }
    const dt=height>108000?3:height>30000?.65:height>3500?.20:.05
    trial.clock+=dt;craft.elapsed=trial.clock
    fly(trial,craft,dt)
    if(craft.gLoad>maxLoad)return false
  }
  return false
}

function dynamicGoal(session:Session,craft:Craft) {
  const goal=craft.goal
  const body=bodyFor(craft)
  if(!goal||craft.burn)return
  if(goal.type==='capture') {
    const o=elements(craft.position,craft.velocity,body)
    if(o.eccentricity>=1){craft.goal=undefined;return}
    const higher=Math.abs(o.apoapsis+body.radius-goal.radius)<Math.abs(o.periapsis+body.radius-goal.radius)
    const delay=timeToApsis(craft.position,craft.velocity,body,higher)
    const node=coast(craft.position,craft.velocity,body,delay)
    const v=scale(unit(cross(o.normal,node.position)),Math.sqrt(body.mu/norm(node.position)))
    const dv=minus(v,node.velocity)
    if(norm(dv)>.1&&!setBurn(craft,session.clock+Math.max(.1,delay),dv,'Circularization'))session.message='Circularization exceeds remaining propellant.'
    craft.goal=undefined
  }
  if(goal.type==='meet') {
    const other=session.ships.find(v=>v.id===goal.target)
    if(!other||other.status!=='orbit'||craft.primary!==other.primary){craft.goal=undefined;return}
    const range=norm(minus(other.position,craft.position))
    if(range<25000)return
    let best: { dv:Vector; duration:number; cost:number } | undefined
    for(const duration of [520,900,1600,2300,3000,3700,4400,5050,5700,6500,7300,8200,9600,11000,13500]){
      const destination=coast(other.position,other.velocity,body,duration)
      for(const longWay of [false,true]){
        const solved=intercept(craft.position,destination.position,duration,body,longWay)
        if(!solved)continue
        const orbit=elements(craft.position,solved.departure,body)
        const dv=minus(solved.departure,craft.velocity)
        const cost=norm(dv)+norm(minus(solved.arrival,destination.velocity))
        if(orbit.periapsis<120000||cost>deltaV(craft)*.90)continue
        if(!best||cost<best.cost)best={dv,duration,cost}
      }
    }
    const o=elements(other.position,other.velocity,body)
    const own=elements(craft.position,craft.velocity,body)
    if (dot(o.normal,own.normal)>.998 && o.eccentricity<.055 && own.eccentricity<.055) {
      const point=unit(craft.position)
      const tangential=unit(cross(o.normal,point))
      const targetAngle=Math.atan2(dot(unit(other.position),tangential),dot(unit(other.position),point))
      const angular=2*Math.PI/o.period
      let arrivalOffset=((2*Math.PI-targetAngle)%(2*Math.PI))/angular
      for(let j=0;j<6;j++){
        const next=coast(other.position,other.velocity,body,arrivalOffset)
        const direction=unit(next.position)
        const error=Math.atan2(dot(direction,tangential),dot(direction,point))
        arrivalOffset-=error/(norm(cross(next.position,next.velocity))/norm(next.position)**2)
      }
      arrivalOffset=(arrivalOffset+o.period)%o.period
      const r=norm(craft.position)
      for(let n=3;n<=9;n++)for(let cycles=n-1;cycles<=n+1;cycles++) {
        const duration=arrivalOffset+cycles*o.period
        const a=Math.cbrt(body.mu*(duration/n/(2*Math.PI))**2)
        if(2*a-r-body.radius<145000)continue
        const v=scale(tangential,Math.sqrt(body.mu*(2/r-1/a)))
        const dv=minus(v,craft.velocity)
        const cost=norm(dv)*2+25
        if(cost>deltaV(craft)*.65)continue
        if(!best||cost<best.cost)best={dv,duration,cost}
      }
    }
    if(best && setBurn(craft,session.clock,best.dv,'Rendezvous intercept')) {
      craft.secondary=session.clock+best.duration-110
      return
    }
    craft.goal=undefined
    session.message='Rendezvous exceeds available propellant or intersects the atmosphere.'
  }
  if(goal.type==='transfer'){
    const target=bodies[goal.destination]
    if(craft.primary===target.name){
      const f=local(craft,target)
      const o=elements(craft.position,craft.velocity,target)
      const radius=target.radius+(target.name==='Moon'?130_000:360_000)
      if(o.periapsis>30_000 && altitude(craft)<1_800_000 && (f.vertical>-230 || norm(craft.position)<radius+200000)){
        const v=scale(parallel(craft),Math.sqrt(target.mu/f.r))
        const dv=minus(v,craft.velocity)
        if(norm(dv)<3||setBurn(craft,session.clock,dv,'Capture at '+target.name)) craft.goal=undefined
        else {session.message='Insufficient propellant for capture.';craft.goal=undefined}
      } else if(Math.abs(o.periapsis-(radius-target.radius))>70000 && f.vertical<-30 && session.clock>=goal.nextCheck && f.r>radius*1.17){
        const vRadial=dot(craft.velocity,f.up)
        const vt=Math.sqrt(Math.max(0,(vRadial**2 + 2*target.mu*(1/radius-1/f.r))/(f.r**2/radius**2-1)))
        const desired=scale(parallel(craft),vt)
        const dv=minus(desired,tangent(craft.velocity,f.up))
        if(norm(dv)>1)setBurn(craft,session.clock,dv,'Target periapsis')
        goal.nextCheck=session.clock+Math.max(130,(f.r-radius)/Math.abs(f.vertical)*.60)
      }
      return
    }
    const closeTime=goal.arrival-session.clock
    if(closeTime < -10000){session.message='Transfer missed its encounter window.';craft.goal=undefined;return}
    if(session.clock<goal.nextCheck||closeTime<120||(goal.corrections??0)>=2)return
    const targetPoint=nearby(target,goal.arrival,craft)
    if(target.parent!==craft.primary)return
    const endpoint=plus(targetPoint.position,scale(unit(targetPoint.velocity),-(target.radius+(target.name==='Moon'?260000:520000))))
    const trials=[false,true].map(longWay=>intercept(craft.position,endpoint,closeTime,body,longWay))
      .filter((p):p is NonNullable<typeof p>=>p!==null)
      .map(p=>minus(p.departure,craft.velocity)).sort((a,b)=>norm(a)-norm(b))
    const dv=trials[0]
    if(dv && norm(dv)>4 && norm(dv)<Math.min(deltaV(craft)*.35, body.name==='Sun'?1050:395) && setBurn(craft,session.clock,dv,'Course correction')) {
      goal.corrections=(goal.corrections??0)+1
    }
    goal.nextCheck=session.clock+Math.max(900,closeTime*(body.name==='Sun'?.21:.40))
  }
}

function changePrimary(session:Session,craft:Craft) {
  if(craft.kind!=='ship')return
  const goal=craft.goal
  const primary=bodyFor(craft)
  if(goal?.type==='transfer' && goal.destination!==craft.primary) {
    const target=bodies[goal.destination]
    if(target.parent===primary.name) {
      const targetState=nearby(target,session.clock,craft)
      const separation=minus(craft.position,targetState.position)
      const sphere=target.distance!*(target.mu/primary.mu)**.4
      if(norm(separation)<sphere) {
        craft.position=separation
        craft.velocity=minus(craft.velocity,targetState.velocity)
        craft.primary=target.name
        craft.status='flight'
        craft.orbitNormal=unit(cross(craft.position,craft.velocity))
        goal.nextCheck=session.clock
        session.message='Entered '+target.name+' sphere of influence.'
        return
      }
    }
  }
  if(primary.parent) {
    const parent=bodies[primary.parent]
    const sphere=primary.distance!*(primary.mu/parent.mu)**.4
    if(norm(craft.position)>sphere) {
      const binding=nearby(primary,session.clock,craft)
      craft.position=plus(craft.position,binding.position)
      craft.velocity=plus(craft.velocity,binding.velocity)
      craft.primary=parent.name
      craft.orbitNormal=unit(cross(craft.position,craft.velocity))
      session.message='Departed '+primary.name+' sphere of influence.'
    }
  }
}

const assemblyUnsafe=(craft:Craft)=>craft.dockedTo!==undefined

function fly(session:Session,craft:Craft,dt:number) {
  const body=bodyFor(craft), f=local(craft,body)
  const height=f.r-body.radius
  const density=body.atmosphere?body.atmosphere[0]*Math.exp(-Math.max(0,height)/body.atmosphere[1]):0
  craft.q=.5*density*dot(f.air,f.air)
  craft.peakQ=Math.max(craft.q,craft.peakQ)
  const recovering=craft.kind==='booster'
  craft.reef=vehicle.dragArea
  if(recovering){
    craft.reef=craft.recovery==='approach'&&craft.landingStart===undefined&&height<65000?260:55
  }else if(craft.goal?.type==='land'&&body.atmosphere&&height<entryModelCeiling){
    const speed=norm(f.air)
    // Retain the initial entry regime as the vehicle slows through the atmosphere.
    if(!craft.burn&&f.vertical<0)craft.entryBlend??=hypersonicEntryWeight(speed,f.vertical)
    const area=entryDragArea(height,speed,craft.q,mass(craft),craft.entryBlend??hypersonicEntryWeight(speed,f.vertical))
    const broadside=1-Math.abs(dot(craft.forward,unit(f.air)))
    craft.reef=craft.landingStart===undefined?area:vehicle.dragArea+(area-vehicle.dragArea)*broadside**2
  }
  let order:{target:Vector;throttle:number;engines:number;phase:string;lift?:Vector}={target:craft.forward,throttle:0,engines:configFor(craft).engines,phase:craft.phase}
  const elapsedSinceRelease=craft.stagedAt===undefined?Infinity:session.clock-craft.stagedAt
  const destination=craft.config.earthDestination
  if(craft.kind==='ship'&&destination&&!craft.goal&&craft.config.mode==='Autopilot'){
    const custom=destination==='Coordinates'
    const firstCheck=destination==='Pamplona'?230:190
    const routeChecks=destination==='Indian Ocean'?[oceanHandoff]:
      custom?[105,155,190,220,245,270,295,315,330]:[firstCheck,firstCheck+15,firstCheck+30]
    const attempt=routeChecks.find(at=>elapsedSinceRelease>=at&&elapsedSinceRelease-dt<at)
    if(attempt!==undefined){
      const target=earthRouteTarget(craft.config)
      if(target&&(destination==='Indian Ocean'?planIndianOceanFlight(craft,session.clock-dt):planDirectLanding(session,craft,target,dt))){
        session.message='Direct flight to '+target.site+' planned.'
      }else if(attempt===routeChecks.at(-1)){
        session.message='No direct flight solution for '+(target?.site??destination)+'. Continuing to parking orbit.'
      }
    }
  }
  const insertion=craft.kind==='ship'&&craft.phase!=='Orbital insertion'&&craft.primary==='Earth'&&elapsedSinceRelease<700&&craft.status!=='orbit'&&!craft.goal
  const separationClearance=insertion&&elapsedSinceRelease<2||recovering&&elapsedSinceRelease<.62
  if(recovering) {
    order=approach(craft,body,session.clock-dt,25.997,-97.156,true)
  } else if(insertion) {
    const ascent=upperAscent(craft,body)
    order=separationClearance?{target:craft.forward,throttle:1,engines:vehicle.ship.engines,phase:'Ship ascent'}:ascent
    if(ascent.inserted&&(craft.config.mode==='Autopilot'||craft.command.throttle===0)) {
      craft.status='orbit';craft.phase='Orbital insertion'
      if(craft.events)craft.events.SECO??=craft.flightTime
      if(craft.config.target>325)session.message='Parking orbit reached. Use the orbital planner to raise the orbit after checking the fuel budget.'
      if(craft.config.role==='tanker'&&craft.targetId!==undefined)craft.goal={type:'meet',target:craft.targetId}
    }
  } else {
    if(craft.secondary!==undefined&&craft.secondary>session.clock && !craft.burn && craft.goal?.type==='meet') {
      order.phase='Intercept coast'
    } else if(craft.secondary!==undefined && !craft.burn && craft.goal?.type==='meet') {
      const goal=craft.goal
      const other=session.ships.find(v=>v.id===goal.target)
      if(other) {
        const remaining=Math.max(110,craft.secondary+160-session.clock)
        const to=coast(other.position,other.velocity,body,remaining)
        const sol=intercept(craft.position,to.position,remaining,body,false)
        if(sol && norm(minus(sol.departure,craft.velocity))>5 && norm(minus(sol.departure,craft.velocity))<deltaV(craft)*.24) {
          setBurn(craft,session.clock,minus(sol.departure,craft.velocity),'Intercept correction')
          craft.secondary=session.clock+remaining-90
        } else craft.secondary=undefined
      } else craft.secondary=undefined
    } else if(!craft.burn && !(craft.goal?.type==='meet' && craft.phase==='Rendezvous approach')) {
      dynamicGoal(session,craft)
    }
    if(craft.burn && session.clock-dt>=craft.burn.at-1e-8) {
      const remaining=norm(craft.burn.remaining)
      const main=vehicle.ship.engineThrust
      const engines=remaining<12?1:6
      order={target:unit(craft.burn.remaining), throttle:Math.min(1,remaining*mass(craft)/(engines*main*Math.max(.3,dt))),engines,phase:craft.burn.label}
      if(norm(craft.burn.remaining)<.06){
        if(craft.burn.label==='Point-to-point burn'&&craft.events)craft.events.SECO??=craft.flightTime
        if(craft.config.earthDestination==='Indian Ocean'&&craft.burn.label==='Point-to-point burn')
          order.phase='Suborbital coast'
        craft.burn=undefined
        order.throttle=0
      }
    } else if(craft.burn) {
      if(craft.burn.at-session.clock<45)order.target=unit(craft.burn.remaining)
      order.phase='Coast to maneuver'
    } else if(craft.goal?.type==='land' && !craft.burn) {
      order=body.atmosphere
        ? atmosphericApproach(craft,body,session.clock-dt,craft.goal,f)
        : approach(craft,body,session.clock-dt,craft.goal.latitude,craft.goal.longitude,false)
      if(!body.atmosphere && (height>38000 || f.vertical>0)){
        order.throttle=0;order.target=unit(scale(f.air,-1));order.phase='Descent coast'
      }
    } else if(craft.goal?.type==='meet' && !craft.secondary) {
      const other=session.ships.find(v=>v.id===(craft.goal as Extract<Goal,{type:'meet'}>).target)
      if(other) {
        const rel=minus(craft.position,other.position), offset=scale(other.forward,-dockSpacing)
        const error=minus(offset,rel)
        const rv=minus(craft.velocity,other.velocity)
        const range=norm(error)
        const maxSpeed=Math.min(480,Math.sqrt(3*range),range/14)
        const tidal=minus(scale(craft.position,-body.mu/norm(craft.position)**3),scale(other.position,-body.mu/norm(other.position)**3))
        const a=minus(scale(minus(scale(unit(error),maxSpeed),rv),1/5),tidal)
        order={...guidanceAcceleration(craft,a,vehicle.ship.engineThrust,1),phase:'Rendezvous approach'}
        if(range<9&&norm(rv)<.75){order={target:other.forward,throttle:0,engines:1,phase:'Docking alignment'}
          if(craft.config.mode==='Autopilot' && dock(session,craft,other))return
        }
      }
    } else {
      order.phase=craft.status==='orbit'?'Coast':craft.phase
      if(craft.status==='orbit' && !craft.burn) order.target=parallel(craft)
    }
  }

  craft.guidance=order.target
  craft.recommended=order.throttle
  const automatic=craft.config.mode==='Autopilot'
  const poweredFlip=automatic&&craft.kind==='ship'&&order.phase==='Landing flip'
  const flipAlignment=dot(craft.forward,order.target)
  const flipPower=poweredFlip?Math.max(.16,Math.min(order.throttle,.20+.80*clamp(flipAlignment/.88,0,1))):0
  const holdShipAttitude=separationClearance&&!recovering
  if(automatic&&!holdShipAttitude){
    const turningForBoostback=order.phase==='Separation flip'||order.phase==='Boostback alignment'
    const turningForCatch=height<1200&&(recovering||craft.landingStart!==undefined)
    const stagingTurn=insertion?Math.min(12,2+Math.max(0,elapsedSinceRelease-2)*.75):12
    const rate=poweredFlip?(craft.fuel>0?37:0):turningForCatch||turningForBoostback?30:stagingTurn
    craft.forward=turnTowards(craft.forward,order.target,rad(rate)*dt)
    craft.roll*=Math.exp(-dt)
  } else if(!holdShipAttitude){
    const prograde=unit(tangent(craft.velocity,f.up))
    const east=unit(cross([0,0,1],f.up))
    const pitchAxis=norm(prograde)>.5?prograde:east
    const pitchDerivative=unit(cross(unit(cross(f.up,pitchAxis)),craft.forward))
    const yawDerivative=unit(cross(f.up,craft.forward))
    const desired=plus(scale(pitchDerivative,craft.command.pitch),scale(norm(yawDerivative)>.5?yawDerivative:cross(f.up,east),craft.command.yaw))
    craft.forward=unit(plus(craft.forward,scale(tangent(desired,craft.forward),rad(12)*dt)))
    craft.roll+=craft.command.roll*dt*rad(12)
    if(craft.config.mode==='Assisted' && !craft.command.pitch&&!craft.command.yaw)craft.forward=turnTowards(craft.forward,order.target,rad(3.5)*dt)
  }

  craft.aeroDeflection=order.lift?clamp(dot(order.lift,f.up)/5+dot(order.lift,unit(f.horizontal))/5,-1,1):clamp(dot(order.target,unit(f.horizontal))*1.4,-1,1)
  const cfg=configFor(craft)
  const alignment=dot(craft.forward,order.target)
  // Starship starts its pitch maneuver under power as it clears the booster.
  const poweredStagingTurn=order.phase==='Separation flip'||(order.phase==='Ship ascent'&&elapsedSinceRelease<12)
  const terminalApproach=(recovering&&height<650)||order.phase==='Landing flip'||order.phase==='Final descent'
  const requiredAlignment=craft.burn ? .9997 : terminalApproach ? .88 : .975
  const oceanAscent=order.phase==='Point-to-point burn'&&craft.config.earthDestination==='Indian Ocean'
  const autoThrottle=poweredFlip?flipPower:poweredStagingTurn||oceanAscent||alignment>requiredAlignment?order.throttle:0
  const command=separationClearance?order.throttle:automatic?autoThrottle:craft.command.throttle
  const engines=automatic||separationClearance?order.engines:Math.min(cfg.engines,craft.manualEngines??order.engines)
  const available=engines*cfg.engineThrust
  const limit=craft.fuel*cfg.isp*standardGravity/(dt*available)
  const min=recovering||order.phase==='Final descent'||order.phase==='Landing flip'? .025: .04
  const request=command<=0||assemblyUnsafe(craft)?0:clamp(command,min,1)
  const throttle=Math.min(request,limit)
  const thrust=throttle*available
  const assembly=craft.dockedTo?session.ships.find(v=>v.id===craft.dockedTo):undefined
  const shipMass=mass(craft)+(assembly?mass(assembly):0)
  craft.thrustDirection=poweredFlip&&thrust>0?turnTowards(craft.forward,order.target,rad(12)):undefined
  const thrustAcceleration=scale(craft.thrustDirection??craft.forward,thrust/shipMass)
  const drag=plus(scale(unit(f.air),-craft.q*craft.reef/shipMass),automatic?order.lift??[0,0,0]:[0,0,0])
  const g=scale(f.up,-f.g)
  const consumption=thrust/(cfg.isp*standardGravity)
  if(craft.burn&&session.clock-dt>=craft.burn.at-1e-8&&thrust>0){
    const progress=scale(thrustAcceleration,dt)
    if(dot(progress,craft.burn.remaining)>0){
      if(norm(progress)>=norm(craft.burn.remaining)){
        if(craft.burn.label==='Point-to-point burn'&&craft.events)craft.events.SECO??=craft.flightTime
        craft.burn=undefined
      }
      else craft.burn.remaining=minus(craft.burn.remaining,progress)
    }
  }
  craft.fuel=Math.max(0,craft.fuel-consumption*dt)
  craft.flow=consumption
  craft.throttle=throttle
  craft.engineCount=throttle>0?engines:0
  craft.activeEngines=Array.from({length:craft.engineCount},(_,i)=>recovering?33-i-1:craft.engineCount<=3?i+3:i)
  craft.gLoad=norm(plus(thrustAcceleration,drag))/standardGravity
  if(craft.events && craft.engineCount>0){
    if(craft.recovery==='return'&&(order.phase==='Boostback'||order.phase==='Boostback alignment'))craft.events.Boostback??=craft.flightTime
    if(recovering&&order.phase==='Landing burn')craft.events['Landing burn']??=craft.flightTime
    if(!recovering&&(order.phase==='Final descent'||order.phase==='Landing flip'))craft.events['Starship landing burn']??=craft.flightTime
  }
  craft.phase=recovering&&order.phase==='Boostback alignment'&&craft.engineCount>0?'Boostback':order.phase

  if(throttle===0&&density<1e-8&&height>110000) Object.assign(craft,coast(craft.position,craft.velocity,body,dt))
  else {
    const acceleration=plus(plus(thrustAcceleration,drag),g)
    craft.position=plus(plus(craft.position,scale(craft.velocity,dt)),scale(acceleration,.5*dt**2))
    const nextG=scale(craft.position,-body.mu/norm(craft.position)**3)
    craft.velocity=plus(craft.velocity,scale(plus(plus(thrustAcceleration,drag),scale(plus(g,nextG),.5)),dt))
  }
  if(craft.kind==='ship'){
    const o=elements(craft.position,craft.velocity,body)
    const directLanding=craft.config.earthDestination&&craft.goal?.type==='land'
    if(!insertion && !directLanding && o.periapsis>Math.min(130000,body.radius*.035)&&o.eccentricity<1)craft.status='orbit'
    else if(craft.status==='orbit')craft.status='flight'
    if(craft.status==='orbit'&&craft.stagedAt!==undefined&&craft.events)craft.events.SECO??=craft.flightTime
  }
  const goal=craft.goal
  const elevation=body.name==='Earth'?underEarthCraft(craft.position,session.clock):0
  const contactRadius=body.radius+elevation
  const point=recovering?pointOnBody(body,25.997,-97.156,session.clock,catchHeight):goal?.type==='land'?
    pointOnBody(body,goal.latitude,goal.longitude,session.clock,goal.tower?shipCatchHeight:body.name==='Earth'?groundElevation(goal.latitude,goal.longitude):0):undefined
  const shipCatch=goal?.type==='land'&&goal.tower?goal:undefined
  const towerFree=!shipCatch||!session.ships.some(ship=>ship!==craft&&ship.catchTower==='ship'&&ship.status==='caught')
  if(point && (recovering||shipCatch&&towerFree) && norm(craft.position)-norm(point)>=0 && norm(craft.position)-norm(point)<1.0 &&
    norm(tangent(minus(craft.position,point),unit(point)))<1.8 && f.vertical<=.3 && landingSafe(craft,body,catchEnvelope)) {
    if(craft.events)craft.events[recovering?'Tower catch':'Starship catch']=craft.flightTime
    craft.catchTower=recovering?'booster':'ship'
    craft.caughtAt=session.clock
    lock(craft,point,body,'caught','Tower catch',shipCatch?.latitude??25.997,shipCatch?.longitude??-97.156)
    session.message=recovering?'Super Heavy caught. The launch pad is available.':'Starship caught at the recovery tower.'
  } else if(norm(craft.position)<=contactRadius) {
    const radial=scale(unit(craft.position),contactRadius)
    if(goal?.type==='land' && !goal.tower && point && norm(minus(radial,point))<landingEnvelope.range&&landingSafe(craft,body,landingEnvelope)){
      const phase=goal.site==='Indian Ocean'?'Indian Ocean splashdown':'Landed at '+goal.site
      lock(craft,radial,body,'landed',phase,goal.latitude,goal.longitude)
      session.message=craft.phase
    } else {
      craft.position=radial;craft.status='impact';craft.phase='Surface impact';craft.burn=undefined;craft.goal=undefined
      craft.throttle=craft.flow=craft.engineCount=0;craft.activeEngines=[]
    }
  }
}

export function landingSafe(craft:Craft,body:Body,envelope:{speed:number;tilt:number}){
  const relative=minus(craft.velocity,surfaceVelocity(craft.position,body))
  return norm(relative)<=envelope.speed&&dot(craft.forward,unit(craft.position))>=Math.cos(rad(envelope.tilt))
}
function lock(craft:Craft,point:Vector,body:Body,status:'caught'|'landed',phase:string,latitude:number,longitude:number) {
  Object.assign(craft,{position:point,velocity:surfaceVelocity(point,body),status,phase,latitude,longitude,
    throttle:0,flow:0,engineCount:0,activeEngines:[],goal:undefined,burn:undefined})
}
export function dock(session:Session,craft:Craft,other:Craft) {
  if(craft===other||craft.kind!=='ship'||other.kind!=='ship'||craft.primary!==other.primary||craft.dockedTo||other.dockedTo) return false
  const connector=plus(other.position,scale(other.forward,-dockSpacing))
  if(norm(minus(craft.position,connector))>9||norm(minus(craft.velocity,other.velocity))>.75||dot(craft.forward,other.forward)<.96) return false
  other.velocity=scale(plus(scale(craft.velocity,mass(craft)),scale(other.velocity,mass(other))),1/(mass(craft)+mass(other)))
  craft.position=connector;craft.velocity=other.velocity;craft.forward=other.forward
  craft.dockedTo=other.id;other.dockedTo=craft.id
  craft.dockOffset=dockSpacing;other.dockOffset=-dockSpacing
  craft.phase=other.phase='Docked';craft.goal=other.goal=undefined;craft.burn=other.burn=undefined
  craft.throttle=other.throttle=craft.flow=other.flow=craft.engineCount=other.engineCount=0
  session.message='Docked · propellant transfer available.'
  return true
}
export function beginTransfer(session:Session,donor:Craft,receiver:Craft,amount:number) {
  if(donor.dockedTo!==receiver.id||receiver.dockedTo!==donor.id||!Number.isFinite(amount)||amount<=0)return false
  const usable=Math.min(amount,donor.fuel-reserve,capacity(receiver)-receiver.fuel)
  if(usable<=0)return false
  session.transfer={donor:donor.id,receiver:receiver.id,remaining:usable}
  return true
}
export function undock(session:Session,craft:Craft) {
  const other=session.ships.find(s=>s.id===craft.dockedTo)
  if(!other)return false
  craft.dockedTo=other.dockedTo=undefined
  craft.phase=other.phase='Coast'
  const relative=unit(minus(craft.position,other.position))
  const combined=mass(craft)+mass(other)
  craft.velocity=plus(craft.velocity,scale(relative,.25*mass(other)/combined))
  other.velocity=minus(other.velocity,scale(relative,.25*mass(craft)/combined))
  session.transfer=undefined
  session.message='Undocked.'
  return true
}
export function maxRate(session:Session) {
  let rate=2_000_000
  for(const craft of session.ships){
    if(!active(craft))continue
    if(craft.kind==='stack'){rate=Math.min(rate,craft.padEpoch&&craft.padEpoch-session.clock>45?Math.floor((craft.padEpoch-session.clock)/2):craft.status==='ignition'||craft.hotStage?2:8);continue}
    if(craft.kind==='booster'){
      const closeup=craft.phase==='Boostback'||craft.phase==='Landing burn'||craft.phase==='Separation flip'
      rate=Math.min(rate,closeup?4:8);continue
    }
    if(craft.goal?.type==='meet'||craft.dockedTo){rate=Math.min(rate,craft.dockedTo?50:craft.burn?6:craft.secondary&&craft.secondary-session.clock>120?Math.floor((craft.secondary-session.clock)/2):30);continue}
    const t=craft.burn?craft.burn.at-session.clock:Infinity
    if(craft.throttle>0||t<45||altitude(craft)<120_000||craft.status!=='orbit'&&craft.phase==='Ship ascent'){rate=Math.min(rate,6);continue}
    if(t<Infinity)rate=Math.min(rate,Math.max(6,Math.floor((t-32)/2)))
    if(craft.goal?.type==='transfer') {
      const goal=craft.goal
      if(craft.primary===goal.destination)rate=Math.min(rate,altitude(craft)<2_000_000?35:400)
      if(goal.arrival-session.clock<15_000)rate=Math.min(rate,300)
    }
    if(craft.goal?.type==='land'&&!craft.burn)rate=Math.min(rate,altitude(craft)<145_000?6:90)
  }
  return rate
}
/** Warp budgets elapsed simulation seconds; the next step is determined by the flight state. */
export function integrationStep(session:Session){
  let limit=180
  for(const craft of session.ships){
    if(!active(craft))continue
    if(craft.kind==='stack'){
      const wait=(craft.padEpoch??0)-session.clock
      const release=(craft.hotStage??Infinity)-session.clock
      limit=Math.min(limit,wait>1e-8?wait:stepSeconds,release>1e-8?release:stepSeconds)
      continue
    }
    if(craft.kind==='booster'){limit=Math.min(limit,1/60);continue}
    const pending=craft.burn?craft.burn.at-session.clock:Infinity
    if(pending>1e-8)limit=Math.min(limit,pending)
    const body=bodyFor(craft),radius=norm(craft.position),height=radius-body.radius
    const closeToSurface=body.atmosphere?150000:20000
    const approaching=craft.status!=='orbit'||craft.goal?.type==='land'&&!craft.burn
    if(approaching&&height>closeToSurface){
      // Use the fastest plausible fall toward the next step-size boundary.
      const vertical=Math.max(0,-dot(craft.velocity,craft.position)/radius)
      const gravity=body.mu/radius**2
      const clearance=height-closeToSurface
      const time=2*clearance/(vertical+Math.sqrt(vertical**2+2*gravity*clearance))
      limit=Math.min(limit,Math.max(1/60,time))
    }
    const powered=craft.throttle>0||(craft.config.mode!=='Autopilot'&&craft.command.throttle>0)||
      pending<45||craft.phase==='Ship ascent'||craft.phase==='Coasting to apoapsis'
    if((craft.goal?.type==='meet'&&!craft.burn)||craft.dockedTo){
      const nextCheck=(craft.secondary??session.clock)-session.clock
      limit=Math.min(limit,nextCheck>120?Math.max(.2,nextCheck-110):.2)
    } else if(powered||height<=closeToSurface&&(body.atmosphere||approaching)||craft.goal?.type==='land'&&!craft.burn&&height<95000){
      limit=Math.min(limit,1/60)
    } else if(craft.goal?.type==='transfer'){
      const goal=craft.goal
      if(craft.primary===goal.destination)limit=Math.min(limit,height<2_000_000?.5:12)
      else if(goal.arrival-session.clock<16000)limit=Math.min(limit,10)
    }
  }
  return limit
}

// Use real time for the budget so a warp cap change takes effect within the frame.
export function advanceFrame(session:Session, realSeconds:number, requestedRate:number, onStep?:()=>void) {
  for(let steps=0;steps<600&&realSeconds>1e-8;steps++){
    const rate=Math.min(requestedRate,maxRate(session))
    const budget=realSeconds*rate
    const limit=integrationStep(session)
    // Powered flight keeps fixed substeps. Analytic coast can render every frame.
    const step=limit<=.2?limit:Math.min(limit,budget)
    if(step<1e-8||budget+1e-9<step)return realSeconds
    advanceStep(session,step)
    realSeconds=Math.max(0,realSeconds-step/rate)
    onStep?.()
  }
  return 0
}

export function advance(session:Session,dt:number){
  if(!Number.isFinite(dt)||dt<=0)return
  const finish=session.clock+dt
  while(finish-session.clock>1e-8)advanceStep(session,Math.min(finish-session.clock,integrationStep(session)))
}

function advanceStep(session:Session,dt:number) {
  session.clock+=dt
  for(const craft of [...session.ships]){
    if(craft.kind==='stack'){
      if(craft.status==='ready' || (craft.padEpoch!==undefined&&session.clock<craft.padEpoch)) {
        const frame=siteFrame(session.clock)
        Object.assign(craft,{elapsed:session.clock,position:frame.pad,forward:frame.up,guidance:frame.up,velocity:surfaceVelocity(frame.pad,bodies.Earth)})
        if(craft.status!=='ready')craft.phase='Waiting for launch window'
        continue
      }
      if(craft.launchReference===undefined)craft.launchReference=session.clock-dt
      if(craft.hotStage!==undefined)craft.shipIgnition=(craft.shipIgnition??0)+dt
      stepFlight(craft,dt)
      if(craft.hotStage!==undefined) {
        craft.phase=(craft.shipIgnition??0)>0?'Hot stage ignition':'Booster MECO'
        if(session.clock>=craft.hotStage-1e-8)releaseStages(session,craft)
        continue
      }
      craft.phase=craft.status==='impact'?'Surface impact':craft.status==='cutoff'?'Booster cutoff':craft.status==='flight'?'Stack ascent':craft.status==='ignition'?'Ignition':'Countdown'
      if(craft.status==='flight' && craft.config.mode==='Autopilot' && altitude(craft)>20_000 && craft.fuel<(craft.config.earthDestination==='Indian Ocean'?oceanStagingReserve:stagingReserve))separate(session,craft)
      continue
    }
    if(craft.status==='caught'||craft.status==='landed'){
      const height=craft.status==='caught'?(craft.catchTower==='ship'?shipCatchHeight:catchHeight):craft.primary==='Earth'?groundElevation(craft.latitude!,craft.longitude!):0
      craft.position=pointOnBody(bodyFor(craft),craft.latitude!,craft.longitude!,session.clock,height)
      craft.elapsed=session.clock
      craft.velocity=surfaceVelocity(craft.position,bodyFor(craft))
      craft.forward=unit(craft.position)
      continue
    }
    if(craft.status==='impact')continue
    craft.elapsed=session.clock
    craft.flightTime+=dt
    if(craft.dockedTo && craft.id>craft.dockedTo) continue
    fly(session,craft,dt)
    changePrimary(session,craft)
    if(craft.dockedTo){
      const partner=session.ships.find(v=>v.id===craft.dockedTo)
      if(partner){
        partner.position=plus(craft.position,scale(craft.forward,craft.dockOffset??dockSpacing))
        partner.velocity=craft.velocity;partner.forward=craft.forward
        partner.status=craft.status;partner.primary=craft.primary;partner.phase='Docked'
        craft.phase='Docked'
      }
    }
  }
  const transfer=session.transfer
  if(transfer){
    const donor=session.ships.find(v=>v.id===transfer.donor)
    const receiver=session.ships.find(v=>v.id===transfer.receiver)
    if(donor&&receiver&&donor.dockedTo===receiver.id){
      const amount=Math.max(0,Math.min(450*dt,transfer.remaining,donor.fuel-reserve,capacity(receiver)-receiver.fuel))
      donor.fuel-=amount;receiver.fuel+=amount;transfer.remaining-=amount
      if(transfer.remaining<.01||amount===0){session.transfer=undefined;session.message='Propellant transfer complete.'}
    }else session.transfer=undefined
  }
}
