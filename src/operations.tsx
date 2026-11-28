import { useState } from 'react'
import { Anchor, CalendarClock, Droplet, Flag, Navigation, Orbit, Target } from 'lucide-react'
import { minus, norm } from './physics'
import { bodies } from './orbit'
import {
  beginTransfer, capacity, deltaV, dock, landingSites, planLanding, planNode, planOrbit, planTravel, rendezvous, undock,
  type Craft, type Session,
} from './session'

const number=(value:number)=>Math.round(value).toLocaleString('en-US')
const sitesByBody:Record<string,(keyof typeof landingSites)[]>={Earth:['Starbase','Pamplona','Cape Canaveral'],Moon:['Apollo 11 site'],Mars:['Jezero Crater']}
const tabs=['Maneuver','Rendezvous','Destinations'] as const

export function Operations({session,craft,ground,notify,showTrajectory,toggleTrajectory}:{session:Session;craft:Craft;ground?:{latitude:number;longitude:number};notify:(message?:string)=>void;showTrajectory:boolean;toggleTrajectory:()=>void}){
  const [tab,setTab]=useState<typeof tabs[number]>('Maneuver')
  const [desiredOrbit,setDesiredOrbit]=useState(300)
  const [node,setNode]=useState({ delay:30,prograde:0,radial:0,normal:0 })
  const [meet,setMeet]=useState('')
  const [amount,setAmount]=useState(25)
  const [destination,setDestination]=useState('')
  const [site,setSite]=useState('')
  const [latitude,setLatitude]=useState(0)
  const [longitude,setLongitude]=useState(0)
  const targets=session.ships.filter(v=>v.id!==craft.id&&v.kind==='ship'&&v.primary===craft.primary&&v.status==='orbit')
  const other=targets.find(v=>v.id===Number(meet))??targets[0]
  const partner=session.ships.find(v=>v.id===craft.dockedTo)
  const destinations=Object.values(bodies).filter(b=>b.name!==craft.primary&&(b.parent===craft.primary||b.parent==='Sun'&&bodies[craft.primary].parent==='Sun'))
  const sites=sitesByBody[craft.primary]??[]
  const chosenSite=site==='Coordinates'?'Coordinates':sites.includes(site as keyof typeof landingSites)?site:sites[0]??'Coordinates'
  const target=destinations.find(b=>b.name===destination)??destinations[0]
  const active=craft.status==='orbit'&&!partner
  const canLand=!['Sun','Jupiter','Saturn','Uranus','Neptune'].includes(craft.primary)
  const report=(worked:boolean,success:string,failure:string)=>{
    if(worked)notify(success)
    else notify(failure)
  }
  return <section className="operations">
    <div className="operations-head"><Navigation size={15}/><h2>Mission planning</h2><span>{number(deltaV(craft))} m/s available Δv</span></div>
    <div className="operation-tabs" role="group" aria-label="Mission planning section">{tabs.map(t=><button key={t} className={t===tab?'active':''} onClick={()=>setTab(t)}>{t}</button>)}</div>
    {craft.burn && <div className="burn-status"><CalendarClock size={15}/><div><b>{craft.burn.label}</b><small>{craft.burn.at>session.clock?'In '+number(craft.burn.at-session.clock)+' s':'Burn active'} · {number(norm(craft.burn.remaining))} m/s{craft.burn.retrograde!==undefined?' · '+number(-craft.burn.retrograde)+' m/s retrograde':''}{craft.burn.predictedPeriapsis!==undefined?' · predicted Pe '+number(craft.burn.predictedPeriapsis/1000)+' km':''}</small></div><button onClick={()=>{craft.burn=undefined;craft.goal=undefined;notify('Maneuver cancelled.')}}>Cancel</button></div>}
    {tab==='Maneuver' && <div className="operation-fields">
      <label className="trajectory-toggle"><input type="checkbox" checked={showTrajectory} onChange={toggleTrajectory}/> Show current and planned trajectory</label>
      <form onSubmit={e=>{e.preventDefault();report(planOrbit(session,craft,desiredOrbit),'Orbit change planned.','Orbit change requires a stable orbit and sufficient fuel.')}}>
        <label>Orbit altitude (km)<input type="number" min="30" max="80000" value={desiredOrbit} onChange={e=>setDesiredOrbit(+e.target.value)} required/></label>
        <button disabled={!active}><Orbit size={14}/> Plan orbit change</button>
      </form>
      <form onSubmit={e=>{e.preventDefault();report(planNode(session,craft,node.delay,node.prograde,node.radial,node.normal),'Maneuver node added.','Enter a nonzero maneuver within the available Δv.')}}>
        {(['delay','prograde','radial','normal'] as const).map(key=><label key={key}>{key==='delay'?'Delay (s)':key.charAt(0).toUpperCase()+key.slice(1)+' (m/s)'}<input type="number" min={key==='delay'?0:-10000} max={key==='delay'?500000:10000} required value={node[key]} onChange={e=>setNode({...node,[key]:+e.target.value})}/></label>)}
        <button disabled={!active}><Target size={15}/> Add maneuver node</button>
      </form>
    </div>}
    {tab==='Rendezvous' && <div className="operation-fields">
      {partner ? <>
        <p>Docked to {partner.name}. {number(craft.fuel/1000)} t aboard · {number((capacity(craft)-craft.fuel)/1000)} t of tank space.</p>
        <form onSubmit={e=>{e.preventDefault();report(beginTransfer(session,partner,craft,amount*1000),'Propellant transfer started.','Donor reserve or tank capacity limits this transfer.')}}>
          <label>Receive from partner (t)<input type="number" min="1" max="1200" required value={amount} onChange={e=>setAmount(+e.target.value)}/></label>
          <button disabled={!!session.transfer}><Droplet size={15}/> Receive fuel</button>
          <button type="button" disabled={!!session.transfer} onClick={()=>report(beginTransfer(session,partner,craft,capacity(craft)),'Filling to capacity or donor reserve.','The donor has no transferable fuel.')}>Fill tanks</button>
          <button type="button" onClick={()=>{undock(session,craft);notify()}}><Anchor size={15}/> Undock</button>
        </form>
        {session.transfer&&<p>{(session.transfer.remaining/1000).toFixed(1)} t remaining to transfer.</p>}
      </> : <>
        <form onSubmit={e=>{e.preventDefault();report(!!other&&rendezvous(session,craft,other.id),'Rendezvous guidance active.','Select a free spacecraft orbiting the same body.')}}>
          <label>Target spacecraft<select value={other?.id??''} onChange={e=>setMeet(e.target.value)}><option value="" disabled>Choose a vessel</option>{targets.map(v=><option key={v.id} value={v.id}>{v.name}</option>)}</select></label>
          <button disabled={!other||!active}><Target size={15}/> Plan rendezvous</button>
          <button type="button" disabled={!other||!active} onClick={()=>report(!!other&&dock(session,craft,other),'Docked.','Dock within 9 m of the port with less than 0.75 m/s closing speed and compatible attitude.')}><Anchor size={15}/> Dock</button>
        </form>
        {other?<p>{number(norm(minus(craft.position,other.position))/1000)} km range · {number(norm(minus(craft.velocity,other.velocity)))} m/s relative velocity</p>:<p>Launch a tanker that targets this orbit to begin a refueling mission.</p>}
      </>}
    </div>}
    {tab==='Destinations' && <div className="operation-fields">
      <form onSubmit={e=>{e.preventDefault();if(target){planTravel(session,craft,target.name);notify()}}}>
        <label>Transfer destination<select value={target?.name??''} onChange={e=>setDestination(e.target.value)}><option value="" disabled>No transfer destination</option>{destinations.map(b=><option key={b.name}>{b.name}</option>)}</select></label>
        <button disabled={!active||!target}><Navigation size={15}/> Plan transfer</button>
      </form>
      {canLand&&<form onSubmit={e=>{
        e.preventDefault()
        const point=chosenSite==='Coordinates'?(ground?[ground.latitude,ground.longitude]:[latitude,longitude]):landingSites[chosenSite as keyof typeof landingSites]
        if(planLanding(session,craft,point[0],point[1],chosenSite))notify('Landing approach planned.');else notify()
      }}>
        <label>Landing site<select value={chosenSite} onChange={e=>setSite(e.target.value)}>{sites.map(name=><option key={name}>{name}</option>)}<option>Coordinates</option></select></label>
        {chosenSite==='Coordinates' && <>
          <label>Latitude<input type="number" min="-90" max="90" step="any" value={ground?.latitude.toFixed(3)??latitude} readOnly={!!ground} onChange={e=>setLatitude(+e.target.value)}/></label>
          <label>Longitude<input type="number" min="-180" max="180" step="any" value={ground?.longitude.toFixed(3)??longitude} readOnly={!!ground} onChange={e=>setLongitude(+e.target.value)}/></label>
        </>}
        <button disabled={!active}><Flag size={15}/> {chosenSite==='Starbase'?'Plan return to Starbase':'Plan landing'}</button>
      </form>}
    </div>}
  </section>
}
