import { cross, plus, rad, scale, siteFrame, start, unit, type Vector } from './physics'
import { groundElevation } from './geography'
import { bodies } from './orbit'
import { addLaunch, catchHeight, dockSpacing, newSession, pointOnBody, rendezvous, selected, shipCatchHeight, shipTowerLongitude, type Craft, type Session } from './session'

export const scenarios = [
  ['launch','Launch from Starbase','Fly the integrated stack through ignition and liftoff.'],
  ['stage','Hot staging','Start above the atmosphere’s dense layers and separate the two stages.'],
  ['catch','Super Heavy catch','Start on the terminal descent with the tower in view.'],
  ['shipcatch','Starship tower catch','Start belly-down and fly the flip and landing burn into the second tower.'],
  ['orbit','Orbital insertion','Finish the final seconds of the burn into low Earth orbit.'],
  ['maneuver','Orbital maneuvers','Start in Earth orbit with enough fuel to raise the orbit or add a maneuver node.'],
  ['dock','Rendezvous and docking','Guide a tanker from close range to the receiving ship.'],
  ['refuel','Orbital refueling','Transfer propellant between two Starships already connected in Earth orbit.'],
  ['starbase','Return to Starbase','Start in a refueled orbit and plan a retrograde return to the launch site.'],
  ['entry','Earth landing','Start from a 52° orbit and plan a reentry to Pamplona.'],
  ['approach','Pamplona final approach','Start above Navarra with the landing site ahead and local terrain visible.'],
  ['lunar','Lunar expedition','Start from Earth orbit with the propellant to plan a Moon transfer.'],
  ['moonorbit','Lunar orbit','Observe lunar maria and craters from a sunlit orbit.'],
  ['marsorbit','Mars orbit','Explore the Martian surface from a low orbit.'],
  ['moonlanding','Lunar landing','Start in lunar orbit with the propellant to land near Apollo 11.'],
  ['deep','Interplanetary transfer','Start in a refueled Earth orbit and plan a transfer to Venus or Mars.'],
] as const

export type Scenario = typeof scenarios[number][0]

function parking(craft:Craft, primary:string, h:number, inclination:number, fuel:number, longitude=0) {
  const body=bodies[primary]
  const r=body.radius+h
  const angle=rad(inclination)
  const lon=rad(longitude)
  const position:Vector=[r*Math.cos(lon),r*Math.sin(lon),0]
  const tangent:Vector=[-Math.sin(lon)*Math.cos(angle),Math.cos(lon)*Math.cos(angle),Math.sin(angle)]
  Object.assign(craft,{
    kind:'ship', primary, status:'orbit', name:'Training Starship', phase:'Coast', position,
    velocity:scale(tangent,Math.sqrt(body.mu/r)), orbitNormal:unit(cross(position,tangent)),forward:tangent,guidance:tangent,
    fuel,flightTime:480, command:{pitch:0,yaw:0,roll:0,throttle:0},
  } satisfies Partial<Craft>)
}

export function loadScenario(key:Scenario):Session {
  const session=newSession({mode:'Autopilot',target:200})
  const craft=selected(session)
  if(key==='launch')return session
  if(key==='stage'||key==='catch'||key==='orbit'){
    const frame=siteFrame(0)
    if(key==='stage'){
      const pos=plus(frame.pad,plus(scale(frame.up,54000),scale(frame.east,17500)))
      const velocity=plus(scale(frame.up,1114),scale(frame.east,938))
      Object.assign(craft,{status:'flight',phase:'Ready to stage',position:pos,velocity,forward:unit(plus(frame.up,frame.east)),
        fuel:750000,flightTime:126,ignitionTime:128,config:{...craft.config,mode:'Assisted'},maxQ:true} satisfies Partial<Craft>)
    }else if(key==='catch'){
      const p=plus(frame.pad,plus(scale(frame.up,645-16+catchHeight),scale(frame.east,-95)))
      const velocity=plus(cross([0,0,bodies.Earth.rotation],p),plus(scale(frame.up,-120),scale(frame.east,32)))
      Object.assign(craft,{kind:'booster',status:'flight',name:'Training Super Heavy',phase:'Landing burn',position:p,velocity,
        forward:frame.up,fuel:150000,flightTime:470,recovery:'approach'} satisfies Partial<Craft>)
    }else {
      parking(craft,'Earth',195000,26,105000)
      craft.velocity=scale(craft.velocity,.968)
      craft.status='flight';craft.phase='Ship ascent';craft.stagedAt=0
    }
  }else if(key==='shipcatch'){
    const latitude=25.997, longitude=shipTowerLongitude
    const position=pointOnBody(bodies.Earth,latitude,longitude,0,shipCatchHeight+2200)
    const up=unit(position), east=unit(cross([0,0,1],up))
    Object.assign(craft,{kind:'ship',status:'flight',name:'Training Starship',phase:'Belly flop',position,
      velocity:plus(cross([0,0,bodies.Earth.rotation],position),scale(up,-75)),forward:east,guidance:east,
      fuel:130000,flightTime:4200,goal:{type:'land',latitude,longitude,site:'Starbase',tower:true}} satisfies Partial<Craft>)
  }else if(key==='dock'||key==='refuel'){
    parking(craft,'Earth',200000,26,220000)
    addLaunch(session,{mode:'Autopilot',target:200,role:'tanker'})
    const donor=selected(session)
    parking(donor,'Earth',200000,26,170000)
    donor.name='Training Tanker'
    donor.position=plus(craft.position,scale(craft.forward,key==='dock'?-460:-dockSpacing))
    if(key==='refuel'){
      craft.phase=donor.phase='Docked'
      craft.dockedTo=donor.id;donor.dockedTo=craft.id
      craft.dockOffset=-dockSpacing;donor.dockOffset=dockSpacing
      session.chosen=craft.id
    }else rendezvous(session,donor,craft.id)
  }else if(key==='approach'){
    const [lat,lon]=[42.818,-1.645]
    const a=rad(lat),b=rad(lon)
    const up:Vector=[Math.cos(a)*Math.cos(b),Math.cos(a)*Math.sin(b),Math.sin(a)]
    const north:Vector=[-Math.sin(a)*Math.cos(b),-Math.sin(a)*Math.sin(b),Math.cos(a)]
    const position=plus(scale(up,bodies.Earth.radius+groundElevation(lat,lon)+3200),scale(north,-1950))
    Object.assign(craft,{kind:'ship',status:'flight',name:'Training Starship',phase:'Final descent',position,
      velocity:plus(cross([0,0,bodies.Earth.rotation],position),plus(scale(up,-95),scale(north,52))),forward:up,
      guidance:up,fuel:180000,flightTime:436,goal:{type:'land',latitude:lat,longitude:lon,site:'Pamplona'}} satisfies Partial<Craft>)
  }else if(key==='starbase'){
    parking(craft,'Earth',200000,26,205000)
  }else if(key==='entry'){
    parking(craft,'Earth',200000,52,240000)
  }else if(key==='moonorbit'){
    parking(craft,'Moon',145000,27,450000,-78)
  }else if(key==='marsorbit'){
    parking(craft,'Mars',240000,26,450000)
  }else if(key==='moonlanding'){
    parking(craft,'Moon',320000,27,450000)
  }else {
    parking(craft,'Earth',200000,key==='deep'?0:26,key==='deep'?1_180_000:key==='lunar'?480000:520000)
  }
  if(key==='lunar'||key==='moonorbit'||key==='moonlanding'){
    craft.config.variant='lunar'
    craft.name='Training Starship HLS'
  }
  return session
}
