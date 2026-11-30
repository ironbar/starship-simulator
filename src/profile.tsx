import {useState} from 'react'
import {standardGravity,telemetry} from './physics'
import {bodyFor,type Session} from './session'

type Point={time:number;altitude:number;speed:number;acceleration:number}
type Trace={label:string;mission:number;booster:boolean;points:Point[];ended:boolean;interval:number}
export class ProfileHistory {
  traces=new Map<string,Trace>()
  capture(session:Session){
    for(const craft of session.ships){
      if(craft.status==='ready')continue
      const booster=craft.kind==='booster'
      const mission=booster?craft.related??craft.id:craft.id
      const key=mission+'-'+craft.kind
      let trace=this.traces.get(key)
      if(!trace){
        trace={label:craft.kind==='stack'?'Joined stages':booster?'Super Heavy':'Starship',mission,booster,points:[],ended:false,interval:1}
        const shared=this.traces.get(mission+'-stack')?.points.at(-1)
        if(craft.kind!=='stack'&&shared)trace.points.push(shared)
        this.traces.set(key,trace)
      }
      const last=trace.points.at(-1)
      const ended=['caught','impact','landed'].includes(craft.status)
      if(trace.ended||last&&session.clock-last.time<trace.interval&&!ended)continue
      const m=telemetry(craft,bodyFor(craft))
      trace.points.push({time:session.clock,altitude:m.altitude/1000,speed:m.speed*3.6,acceleration:last&&session.clock>last.time?(m.speed-last.speed/3.6)/(session.clock-last.time):0})
      trace.ended=ended
      if(trace.points.length>4096){
        trace.points=trace.points.filter((_,i)=>i%2===0)
        trace.interval*=2
      }
    }
  }
}
const colors=['#ffad81','#7dd8e6','#c6a8fa','#aadc89','#ffcc68']
export function FlightProfile({history,time}:{history:ProfileHistory;time:number}){
  const [hidden,setHidden]=useState<string[]>([])
  const entries=[...history.traces.entries()]
  const series=entries.filter(([key])=>!hidden.includes(key))
    .map(([key,s])=>({key,s,points:s.points.filter(p=>p.time<=time)}))
    .filter(({points})=>points.length>0)
  const first=Math.min(...series.map(({points})=>points[0].time))
  const last=Math.max(...series.map(({points})=>points.at(-1)!.time))
  const duration=Math.max(1,last-first)
  return <section className="flight-profile"><h1>Flight profile</h1>
    {entries.length===0?<p>Start a flight to record altitude, speed and acceleration.</p>:<>
    <div className="profile-legend">{entries.map(([key,s])=><button key={key} aria-pressed={!hidden.includes(key)} onClick={()=>setHidden(hidden.includes(key)?hidden.filter(k=>k!==key):[...hidden,key])} style={{color:colors[(s.mission-1)%colors.length]}}>{s.booster?'┄':'━'} Flight {s.mission} · {s.label}</button>)}</div>
    {series.length===0?<p>Select a recorded trace to display the charts.</p>:(['altitude','speed','acceleration'] as const).map((metric,index)=>{
      const displayValue=(point:Point)=>metric==='acceleration'?point.acceleration/standardGravity:point[metric]
      const max=Math.max(0,...series.map(({points})=>points.reduce((v,p)=>Math.max(v,displayValue(p)),0)))
      const min=Math.min(0,...series.map(({points})=>points.reduce((v,p)=>Math.min(v,displayValue(p)),0)))
      const range=max-min||1
      const round=(n:number)=>Number(n.toPrecision(3)).toLocaleString()
      return <figure key={metric}><figcaption>{['Altitude (km)','Surface-relative speed (km/h)','Acceleration · change in speed (g)'][index]}</figcaption>
      <svg viewBox="0 0 680 108" role="img" aria-label={metric+' by elapsed session time'}>
      {[0,.5,1].map(f=><g key={f}><text x="48" y={83-74*f} textAnchor="end">{round(min+f*range)}</text><path d={`M55 ${80-74*f}h608`} stroke="#354155"/></g>)}
      {series.map(({key,s,points})=><polyline key={key} points={points.map(p=>(55+608*(p.time-first)/duration)+','+(80-74*(displayValue(p)-min)/range)).join(' ')} fill="none" stroke={colors[(s.mission-1)%colors.length]} strokeDasharray={s.booster?'6 3':s.label==='Joined stages'?'2 2':undefined} strokeWidth="2"/>)}
      <text x="55" y="102">{round(first/60)}</text><text x="359" y="102" textAnchor="middle">Elapsed session time (min)</text><text x="663" y="102" textAnchor="end">{round((first+duration)/60)}</text></svg></figure>
    })}</>}</section>
}
