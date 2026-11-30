import {ProfileHistory} from './profile'
import { clamp, unit, type Vector } from './physics'
import type { Craft, Session } from './session'

export const replayEvents = [
  ['Liftoff','Launch',7], ['Max Q','Max Q',8], ['Stage sep','Staging',8],
  ['Boostback','Boostback',4], ['Landing burn','Landing burn',5], ['Tower catch','Super Heavy catch',14],
  ['Starship landing burn','Starship landing burn',4], ['Starship catch','Starship catch',10],
] as const

export type ReplayEvent = typeof replayEvents[number][0]

export class FlightRecording {
  readonly profile=new ProfileHistory()
  private frames:Session[]=[]
  private markers=new Map<number,Map<ReplayEvent,number>>()

  get start(){return this.frames[0]?.clock??0}
  get end(){return this.frames.at(-1)?.clock??0}
  get available(){return this.frames.length>1}
  marker(event:ReplayEvent,launch=1){return this.markers.get(launch)?.get(event)}

  capture(session:Session,force=false){
    const last=this.frames.at(-1)
    if(last&&session.clock<last.clock)return
    this.profile.capture(session)
    let newEvent=false
    for(const craft of session.ships){
      const launch=craft.kind==='booster'?(craft.related??craft.id):craft.id
      for(const [event] of replayEvents){
        if(craft.events?.[event]===undefined || this.markers.get(launch)?.has(event))continue
        const markers=this.markers.get(launch)??new Map<ReplayEvent,number>()
        markers.set(event,session.clock)
        this.markers.set(launch,markers)
        newEvent=true
      }
    }
    const active=session.ships.some(craft=>craft.status==='ignition'||craft.status==='countdown'||craft.status==='flight')
    const interval=active?.12:Math.max(2,(session.clock-this.start)/1600)
    if(last&&!force&&!newEvent&&session.clock-last.clock<interval)return
    if(last?.clock===session.clock)this.frames[this.frames.length-1]=structuredClone(session)
    else this.frames.push(structuredClone(session))
    // Keep the dense launch and recovery footage and thin long subsequent coasts.
    if(this.frames.length>12500)this.frames=this.frames.filter((frame,i)=>frame.clock<this.start+610||i%2===0||i===this.frames.length-1)
  }

  sample(time:number):Session|undefined{
    if(!this.frames.length)return
    time=clamp(time,this.start,this.end)
    let low=0,high=this.frames.length-1
    while(low<high){
      const middle=Math.ceil((low+high)/2)
      if(this.frames[middle].clock<=time)low=middle
      else high=middle-1
    }
    const frame=this.frames[low], next=this.frames[low+1]
    if(!next||time===frame.clock)return frame
    const gap=next.clock-frame.clock
    if(gap>4)return frame
    const fraction=(time-frame.clock)/gap
    return {...frame,clock:time,ships:frame.ships.map(craft=>{
      const after=next.ships.find(ship=>ship.id===craft.id&&ship.kind===craft.kind&&ship.primary===craft.primary)
      return after?interpolate(craft,after,fraction):craft
    })}
  }
}

function interpolate(from:Craft,to:Craft,t:number):Craft {
  const lerp=(a:number,b:number)=>a+(b-a)*t
  const vector=(a:Vector,b:Vector):Vector=>[lerp(a[0],b[0]),lerp(a[1],b[1]),lerp(a[2],b[2])]
  return {...from,position:vector(from.position,to.position),forward:unit(vector(from.forward,to.forward)),
    velocity:vector(from.velocity,to.velocity),elapsed:lerp(from.elapsed,to.elapsed),
    countdown:lerp(from.countdown,to.countdown),flightTime:lerp(from.flightTime,to.flightTime),
    ignitionTime:lerp(from.ignitionTime,to.ignitionTime),
    shipIgnition:from.shipIgnition!==undefined&&to.shipIgnition!==undefined?lerp(from.shipIgnition,to.shipIgnition):from.shipIgnition,
    throttle:lerp(from.throttle,to.throttle),
    fuel:lerp(from.fuel,to.fuel),roll:lerp(from.roll,to.roll),q:lerp(from.q,to.q)}
}
