import { clamp } from './physics'
import type { Craft } from './session'

const schedule = [
  ['Liftoff',0], ['Max Q',53], ['MECO',126], ['Stage sep',129],
  ['Boostback',146], ['Landing burn',364], ['Tower catch',468], ['SECO',480],
  ['Starship landing burn',0], ['Starship catch',0],
] as const

export function MissionTimeline({craft, booster, launched}: {craft:Craft;booster?:Craft;launched:boolean}) {
  const elapsed=launched?craft.flightTime:craft.status==='countdown'?-craft.countdown:0
  const scale=Math.min(1, .95/(1+Math.max(0,elapsed-550)/210))
  return <div className="broadcast-track" aria-label="Moving mission timeline">
    <div className="broadcast-rail"/><div className="broadcast-progress"/><div className="broadcast-cursor"/>
    {schedule.map(([label,estimate],index)=>{
      const actual=craft.events?.[label]??(label==='Landing burn'?booster?.events?.[label]:undefined)
      const recovery= label==='Boostback'||label==='Landing burn'||label==='Tower catch'||label==='Starship landing burn'||label==='Starship catch'
      if(recovery&&label!=='Landing burn'&&actual===undefined)return null
      const active=recovery&&(booster?.phase===label&&booster.engineCount>0 || label==='Tower catch'&&elapsed-(actual??0)<2)
      const eventTime=actual??estimate
      // Separate markers separated by only seconds while retaining elapsed motion between them.
      const spacing=actual===undefined?[0,12,10,36,0,0,0,32][index]:0
      const position=50+(eventTime-elapsed)*.255*scale+spacing/6
      const x=label==='Landing burn'&&actual===undefined?Math.min(position,93):position
      if(x< -10||x>110)return null
      return <div key={label} className={'broadcast-event '+(active?'active':actual!==undefined?'complete':'')}
       style={{left:x+'%',opacity:clamp(Math.min(x,100-x)/9,0,1)}} data-event={label} title={actual===undefined?label+' (estimated)':label}>
        <span>{label}</span><i/>
      </div>
    })}
  </div>
}
