import {FlightProfile} from './profile'
import { VehicleGallery } from './vehicle-gallery'
import {RecoveryFeed,CoastLocator} from './broadcast-feed'
import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Activity, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, AudioLines, CircleHelp, Compass, Crosshair, Droplet,
  Eye, EyeOff, Gauge, Layers3, List, Maximize, Minus, Mountain, Orbit, Pause, Play, Plus,
  Radio, Rewind, Rocket, RotateCcw, Settings2, SkipBack, SkipForward, Video, Volume2, VolumeX, X,
} from 'lucide-react'
import '@fontsource/inter/latin-400.css'
import '@fontsource/inter/latin-500.css'
import '@fontsource/inter/latin-600.css'
import '@fontsource/inter/latin-700.css'
import '@fontsource/ibm-plex-mono/latin-400.css'
import '@fontsource/ibm-plex-mono/latin-500.css'
import '@fontsource/barlow-condensed/latin-500.css'
import '@fontsource/barlow-condensed/latin-600.css'
import '@fontsource/barlow-condensed/latin-700.css'
import { siteFrame, setFlightMode, clamp, hotStageShipEngines, hotStageShipThrottle, skipCountdown, start, telemetry, vehicle, type Mode, type EarthDestination, type ShipVariant } from './physics'
import { addLaunch, advanceFrame, bodyFor, capacity, configureEarthRoute, earthRouteTarget, earthRouteInclination, maxRate, newSession, refillPropellant, resetPad, selected, separate, type Craft } from './session'
import { elements } from './orbit'
import { coordinates, regionAt } from './geography'
import { engineLayout } from './engines'
import { Operations } from './operations'
import { FlightRecording, replayEvents } from './replay'
import { prefetchLandingImagery } from './earth-image'
import { MissionTimeline } from './timeline'
import { MissionMap } from './mission-map'
import { createAudio } from './audio'
import { loadScenario, scenarios, type Scenario } from './training'
import { cameras, createScene, qualityLevels, type CameraView, type Quality, type QualityLevel } from './scene'
import './style.css'

const modes: Mode[] = ['Assisted', 'Autopilot', 'Manual']
const boosterCatchHoldSeconds=6
function holdingBoosterCatch(booster:Craft|undefined,clock:number){
  if(booster?.kind!=='booster'||booster.status!=='caught'||booster.caughtAt===undefined)return false
  const sinceCatch=clock-booster.caughtAt
  return sinceCatch>=0&&sinceCatch<boosterCatchHoldSeconds
}
function broadcastTarget(flight:Craft,companion:Craft|undefined,camera:CameraView,clock:number){
  if(camera!=='Broadcast'||companion?.kind!=='booster')return flight
  if(companion.phase==='Landing burn'||holdingBoosterCatch(companion,clock))return companion
  return flight
}

const cameraHelp: Record<CameraView, string> = {
  Drone: 'Aerial view', Ground: 'Ground tracking', Chase: 'Free chase', Tracking: 'Long-lens tracking', Tower: 'Fixed pad overview', Aft: 'Engine view', Flap: 'Ship-mounted view', 'Grid fin': 'Booster-mounted view', Staging: 'Both stages', Nose: 'Forward view', Sun: 'Solar view', Earth: 'Earth view', Moon: 'Lunar view', Broadcast: 'Automatic director',
}
const phaseNames = { ready: 'Awaiting launch', countdown: 'Countdown active', ignition: 'Engine ignition', flight: 'Powered ascent', cutoff: 'Propellant depleted', impact: 'Surface contact', orbit: 'In orbit', caught: 'Tower catch', landed: 'Landed' }
const format = (value: number, digits = 0) => value.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits })
const clock = (seconds: number) => {
  const n = Math.max(0, seconds)
  return [Math.floor(n / 3600), Math.floor(n / 60) % 60, Math.floor(n) % 60].map(v => String(v).padStart(2, '0')).join(':')
}

function IconButton({ title, children, onClick, selected }: { title: string; children: React.ReactNode; onClick: () => void; selected?: boolean }) {
  return <button className={'icon-button' + (selected ? ' selected' : '')} title={title} aria-label={title} aria-pressed={selected} onClick={onClick}>{children}</button>
}
function Diamond({ className = '' }: { className?: string }) {
  return <span aria-hidden="true" className={'diamond ' + className} />
}

function EngineDiagram({ kind, active, power }: { kind: 'booster' | 'ship'; active: number[]; power: number }) {
  return <div className="engine-diagram" role="img" aria-label={active.length + ' active engines'}>
    {engineLayout[kind].map((engine,i)=>{
      const firing=active.includes(i)
      return <i key={i} data-group={engine.group} className={firing?'firing':''} style={{
        left:(50+engine.x*10.6)+'%',top:(50+engine.z*10.6)+'%',
        width:engine.bell*17+'%',height:engine.bell*17+'%',opacity:firing?.62+.38*power:undefined,
      }}/>
    })}
  </div>
}

function Dial({ name, value, unit, fraction, icon }: { name: string; value: string; unit: string; fraction: number; icon: React.ReactNode }) {
  return <div className="dial" style={{ '--fill': Math.max(.02, Math.min(1, fraction)) * 270 + 'deg' } as React.CSSProperties}>
    <div className="dial-arc"/><div className="dial-ticks"/>
    <div className="dial-info">{icon}<small>{name}</small><strong>{value}</strong><span>{unit}</span></div>
  </div>
}

function FlightDeck() {
  const [mode, setMode] = useState<Mode>('Autopilot')
  const [target, setTarget] = useState(200)
  const [boosterMode,setBoosterMode]=useState<Mode>('Autopilot')
  const [role,setRole]=useState<'ship'|'tanker'>('ship')
  const [tankerTarget,setTankerTarget]=useState(0)
  const [inclination,setInclination]=useState(25.997)
  const [details,setDetails]=useState(false)
  const [view,setView]=useState<'flight'|'map'|'profile'|'vehicles'>('flight')
  const [ground,setGround]=useState<{latitude:number;longitude:number}>()
  const [showFleet,setShowFleet]=useState(false)
  const [message,setMessage]=useState('')
  const [volume,setVolume]=useState(.45)
  const [sound,setSound]=useState(true)
  const audio=useRef<ReturnType<typeof createAudio> | null>(null)
  const [quality, setQuality] = useState<Quality>('Auto')
  const [autoQuality,setAutoQuality]=useState<QualityLevel>('High')
  const state=useRef<ReturnType<typeof newSession> | null>(null)
  if(!state.current)state.current=newSession({mode,target,boosterMode,role})
  const sim=state.current
  const recording=useRef(new FlightRecording())
  const replay=useRef<{time:number;playing:boolean;id:number;wasPaused:boolean}|null>(null)
  const [replayTime,setReplayTime]=useState<number|null>(null)
  const [replayPlaying,setReplayPlaying]=useState(false)
  const [snap,setSnap]=useState<Craft>(()=>({...selected(sim)}))
  const [clockNow,setClockNow]=useState(0)
  const [camera, setCamera] = useState<CameraView>('Broadcast')
  const [showTrajectory,setShowTrajectory]=useState(false)
  const trajectoryElement=useRef<SVGSVGElement>(null)
  const [cameraMenu, setCameraMenu] = useState(false)
  const [paused, setPaused] = useState(false)
  const [rate, setRate] = useState(1)
  const [hud, setHud] = useState<'full' | 'cinematic' | 'hidden'>('full')
  const [dialog, setDialog] = useState<'help' | 'data' | 'settings' | 'training' | null>(null)
  const [training,setTraining]=useState(false)
  const trainingReturn=useRef<{session:typeof sim; paused:boolean; view:typeof view; rate:number;recording:FlightRecording} | null>(null)
  const [webglError, setWebglError] = useState(false)
  const [software, setSoftware] = useState(false)
  const [throttle, setThrottle] = useState(1)
  const canvas = useRef<HTMLCanvasElement>(null)
  const modal = useRef<HTMLDialogElement>(null)
  const renderer = useRef<ReturnType<typeof createScene> | null>(null)
  const keys = useRef(new Set<string>())
  const contacts = useRef(new Map<number, {x: number; y: number}>())
  const pinch = useRef(0)
  const last = useRef({ camera, quality, paused, rate, hud, view, showTrajectory, amount:0 })
  last.current = { camera, quality, paused, rate, hud, view, showTrajectory, amount:sound?volume:0 }
  function replaySession(){
    return replay.current ? recording.current.sample(replay.current.time)??sim : sim
  }
  function currentCraft(session:typeof sim) {
    return session.ships.find(ship=>ship.id===replay.current?.id)??selected(session)
  }
  const update = () => {
    const session=replaySession()
    const craft=currentCraft(session)
    setSnap({...craft,command:{...craft.command}})
    setClockNow(session.clock)
    if(replay.current)setReplayTime(replay.current.time)
    else if(sim.message)setMessage(sim.message)
  }
  function seekReplay(time:number,playing=false){
    if(!recording.current.available)return
    if(!replay.current){
      recording.current.capture(sim,true)
      replay.current={time,playing,id:sim.chosen,wasPaused:paused}
      keys.current.clear()
    }
    replay.current.time=clamp(time,recording.current.start,recording.current.end)
    replay.current.playing=playing
    setReplayPlaying(playing)
    update()
  }
  function leaveReplay(){
    const review=replay.current
    if(!review)return
    replay.current=null
    setReplayTime(null)
    setReplayPlaying(false)
    setPaused(review.wasPaused)
    update()
  }
  function notify(content?:string) {
    if(content)sim.message=content
    setMessage(sim.message)
    update()
  }
  function changeMode(value: Mode) {
    const craft=selected(sim)
    setFlightMode(craft,value)
    setThrottle(craft.command.throttle)
    setMode(value)
  }
  function changeThrottle(value: number) { const craft=selected(sim);craft.command.throttle = clamp(value, 0, 1); setThrottle(craft.command.throttle) }
  function changeTarget(value: number) { selected(sim).config.target = value; setTarget(value) }
  function changeEarthDestination(destination?:EarthDestination){
    const config=selected(sim).config
    config.earthDestination=destination
    if(destination==='Coordinates')config.earthCoordinates??={latitude:42.818,longitude:-1.645}
    update()
  }
  function changeEarthCoordinate(field:'latitude'|'longitude',value:number){
    const config=selected(sim).config
    if(!config.earthCoordinates)return
    config.earthCoordinates={...config.earthCoordinates,[field]:value}
    update()
  }
  function togglePause() {
    if(replay.current){seekReplay(replay.current.time,!replay.current.playing);return}
    setPaused(v=>!v)
  }
  function changeRate(value: number) { setRate(value) }
  function playAtNormalSpeed() {
    changeRate(1)
    setPaused(false)
  }
  function switchCamera() { setCamera(v => cameras[(cameras.indexOf(v) + 1) % cameras.length]) }
  function cycleHud() { setHud(v => v === 'full' ? 'cinematic' : v === 'cinematic' ? 'hidden' : 'full') }
  function changeVariant(variant:ShipVariant){
    const craft=selected(sim)
    if(craft.kind!=='stack'||craft.status!=='ready')return
    craft.config.variant=variant
    update()
  }
  function begin() {
    const craft=selected(sim)
    const destination=craft.config.earthDestination
    craft.config={...craft.config,target,boosterMode,role,inclination}
    if(destination){
      const routeConfig=configureEarthRoute(craft.config)
      if(!routeConfig){notify('Enter valid latitude and longitude for the destination.');return}
      craft.config=routeConfig
      craft.padEpoch=undefined
      craft.targetId=undefined
      setMode('Autopilot')
    }
    craft.name='Flight '+craft.id+' · '+(earthRouteTarget(craft.config)?.site??(role==='tanker'?'Tanker stack':'Stack'))
    recording.current.capture(sim,true)
    start(craft)
    if(craft.config.mode==='Autopilot')setHud('cinematic')
    if(window.matchMedia('(max-width: 690px), (max-width: 1024px) and (orientation: portrait), (max-width: 950px) and (max-height: 500px)').matches)
      canvas.current?.scrollIntoView({block:'nearest'})
    recording.current.capture(sim,true)
    setPaused(false)
    update()
  }
  function reset() {
    if(!resetPad(sim,{ mode, target,boosterMode,role,inclination,variant:selected(sim).config.variant,earthDestination:selected(sim).config.earthDestination,earthCoordinates:selected(sim).config.earthCoordinates }))return
    keys.current.clear()
    setPaused(false)
    changeRate(1)
    changeThrottle(1)
    setCamera('Broadcast')
    setHud('full')
    update()
  }
  function fastCountdown() { skipCountdown(selected(sim)); update() }
  function stage() { separate(sim,selected(sim));update() }
  function switchCraft(id:number) {
    if(replay.current){replay.current.id=id;update();return}
    const craft=sim.ships.find(v=>v.id===id)
    if(!craft)return
    sim.chosen=id
    setMode(craft.config.mode)
    setThrottle(craft.command.throttle)
    setGround(undefined)
    if(craft.kind==='stack'){
      setRole(craft.config.role??'ship');setTarget(craft.config.target)
      setBoosterMode(craft.config.boosterMode??'Autopilot');setInclination(craft.config.inclination??25.997)
      setTankerTarget(craft.targetId??0)
    }
    update()
  }
  function newLaunch() {
    const receiver=selected(sim)
    const launchingTanker=receiver.kind==='ship'&&receiver.status==='orbit'&&receiver.primary==='Earth'
    if(!addLaunch(sim,{mode:'Autopilot',target:200,boosterMode:'Autopilot',role:launchingTanker?'tanker':'ship'},launchingTanker?receiver.id:undefined)){
      notify('The launch mount is occupied. Select the stack already on the pad.')
      return
    }
    setRole(launchingTanker?'tanker':'ship');setTankerTarget(launchingTanker?receiver.id:0)
    setMode('Autopilot');setTarget(200);setInclination(receiver.config.inclination??25.997);setView('flight');setRate(1);setCamera('Broadcast');setThrottle(1);setMessage('')
    update()
  }
  function changeRole(value:'ship'|'tanker',id=tankerTarget) {
    const craft=selected(sim)
    setRole(value);setTankerTarget(id)
    const receiver=sim.ships.find(v=>v.id===id)
    const epoch=receiver?.launchReference
    if(value==='tanker' && epoch!==undefined) {
      const period=2*Math.PI/7.292115e-5
      craft.padEpoch=epoch+Math.ceil((sim.clock+12-epoch)/period)*period
      craft.targetId=receiver?.id
      setInclination(receiver?.config.inclination??25.997)
    }else {craft.padEpoch=undefined;craft.targetId=undefined}
    update()
  }
  function train(key:Scenario) {
    leaveReplay()
    trainingReturn.current??={session:{...sim},paused,view,rate,recording:recording.current}
    recording.current=new FlightRecording()
    const exercise=loadScenario(key)
    Object.assign(sim,exercise)
    recording.current.capture(sim,true)
    const craft=selected(sim)
    setTraining(true);setPaused(true);setRate(1);setDialog(null);setMessage('');setRole(craft.config.role??'ship');setTarget(craft.config.target)
    switchCraft(craft.id)
    setView(['maneuver','dock','refuel','entry','lunar','moonlanding','deep'].includes(key)?'map':'flight')
    if(key==='catch')setCamera('Tower')
  }
  function exitTraining(){
    leaveReplay()
    const previous=trainingReturn.current
    if(!previous)return
    trainingReturn.current=null
    Object.assign(sim,previous.session)
    recording.current=previous.recording
    const craft=selected(sim)
    setTraining(false);setPaused(previous.paused);setRole(craft.config.role??'ship');setMode(craft.config.mode)
    setRate(previous.rate);setTarget(craft.config.target);setView(previous.view);setDialog(null);setMessage(sim.message)
    setTankerTarget(craft.targetId??0);setBoosterMode(craft.config.boosterMode??'Autopilot')
    setInclination(craft.config.inclination??25.997)
    switchCraft(craft.id)
  }
  function toggleSound(){
    setSound(value=>!value)
  }

  useEffect(() => {
    // Browsers allow audio to start in response to a click or a key press.
    const unlockAudio=()=>{
      if(audio.current)return
      try {
        audio.current=createAudio()
        void audio.current.resume().catch(()=>notify('Audio is unavailable in this browser.'))
      }catch{notify('Audio is unavailable in this browser.')}
      window.removeEventListener('click',unlockAudio)
      window.removeEventListener('keydown',unlockAudio)
    }
    window.addEventListener('click',unlockAudio)
    window.addEventListener('keydown',unlockAudio)
    return ()=>{
      window.removeEventListener('click',unlockAudio)
      window.removeEventListener('keydown',unlockAudio)
    }
  }, [])

  useEffect(() => {
    try {
      renderer.current = createScene(canvas.current!)
      setSoftware(renderer.current.software)
    }
    catch (error) { console.error(error); setWebglError(true) }
    let frameId = 0, previous = performance.now(), accumulator = 0, lastPaint = 0, lastRender = 0
    let reportedQuality=renderer.current?.autoQuality
    if(reportedQuality)setAutoQuality(reportedQuality)
    let lastFlight = selected(sim)
    const frame = (now: number) => {
      const options = last.current
      const dt = Math.min(.24, (now - previous) / 1000)
      previous = now
      const live=selected(sim)
      const review=replay.current
      if(lastFlight!==live||review){lastFlight=live;accumulator=0}
      if(review?.playing){
        review.time=Math.min(recording.current.end,review.time+dt)
        if(review.time>=recording.current.end){review.playing=false;setReplayPlaying(false)}
      }
      if(!review&&!options.paused){
        const flight=live
        const held = keys.current
        flight.command.pitch = Number(held.has('w')) - Number(held.has('s'))
        flight.command.yaw = Number(held.has('d')) - Number(held.has('a'))
        flight.command.roll = Number(held.has('e')) - Number(held.has('q'))
        const delta = Number(held.has('shift')) - Number(held.has('control'))
        if (delta && flight.config.mode !== 'Autopilot') {
          flight.command.throttle = clamp(flight.command.throttle + delta * dt * .4, 0, 1)
          setThrottle(flight.command.throttle)
        }
        const recovery=flight.kind==='booster'?flight:sim.ships.find(craft=>craft.id===flight.related)
        const hold=options.view==='flight'&&options.camera==='Broadcast'&&holdingBoosterCatch(recovery,sim.clock)
        accumulator=advanceFrame(sim,accumulator+dt,hold?1:options.rate,()=>{
          if(sim.ships.some(ship=>ship.status!=='ready'))recording.current.capture(sim)
        })
      }
      const presentation=replaySession()
      const flight=currentCraft(presentation)
      if (options.view==='flight' && (!renderer.current?.software || now - lastRender >= 33)) {
        const renderDt = Math.min(.1, (now - (lastRender || now)) / 1000)
        const companion=presentation.ships.find(v=>v.id===(flight.dockedTo??flight.related))
        const director=broadcastTarget(flight,companion,options.camera,presentation.clock)
        const trajectory=options.showTrajectory&&trajectoryElement.current?
          {element:trajectoryElement.current,craft:flight,clock:presentation.clock}:undefined
        renderer.current?.draw(director, options.camera, options.quality, (review?!review.playing:options.paused) ? 0 : renderDt, options.hud !== 'full', director===flight?companion:flight,trajectory)
        const currentQuality=renderer.current?.autoQuality
        if(currentQuality&&currentQuality!==reportedQuality){
          reportedQuality=currentQuality
          setAutoQuality(currentQuality)
        }
        lastRender = now
      }
      if (now - lastPaint > 96) {
        if(options.view==='map'&&flight.primary==='Earth'&&flight.goal?.type==='land')
          prefetchLandingImagery(flight.goal,flight.landingTrack??[],flight.elapsed)
        if(review||sim.ships.some(v=>v.status!=='ready'))update()
        audio.current?.update(flight,options.amount,review?!review.playing:options.paused)
        lastPaint = now
      }
      frameId = requestAnimationFrame(frame)
    }
    frameId = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(frameId)
      renderer.current?.dispose()
      void audio.current?.close()
      audio.current=null
    }
  }, [])

  useEffect(() => {
    const keyDown = (event: KeyboardEvent) => {
      if (view==='vehicles' || dialog || (event.target instanceof HTMLElement && ['INPUT', 'SELECT', 'TEXTAREA'].includes(event.target.tagName))) return
      const key = event.key.toLowerCase()
      if (key === ' ' && event.target instanceof HTMLButtonElement) return
      if (['w', 'a', 's', 'd', 'q', 'e', 'shift', 'control', ' '].includes(key)) event.preventDefault()
      keys.current.add(key)
      if (event.repeat) return
      if(replay.current){
        if(key==='escape')leaveReplay()
        if(key===' ')togglePause()
        if(key==='c')switchCamera()
        if(key==='h')cycleHud()
        return
      }
      if (key === ' ') { if (selected(sim).status === 'ready') begin(); else togglePause() }
      if (key === 'm') setView(v=>v==='flight'?'map':'flight')
      if (key === 'j') stage()
      if (key === 'v') { const index=sim.ships.findIndex(v=>v.id===sim.chosen);switchCraft(sim.ships[(index+1)%sim.ships.length].id) }
      if (key === 'c') switchCamera()
      if (key === 'h') cycleHud()
      if (key === 'x') changeThrottle(0)
      if (key === 'z') changeThrottle(1)
    }
    const keyUp = (event: KeyboardEvent) => keys.current.delete(event.key.toLowerCase())
    const blur = () => keys.current.clear()
    window.addEventListener('keydown', keyDown)
    window.addEventListener('keyup', keyUp)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', keyDown)
      window.removeEventListener('keyup', keyUp)
      window.removeEventListener('blur', blur)
    }
  }, [view,dialog,target,boosterMode,role,inclination,camera,paused])
  useEffect(() => {
    const element = modal.current
    if (dialog) { keys.current.clear(); if (!element?.open) element?.showModal() }
    else if (element?.open) element.close()
  }, [dialog])

  const metrics = telemetry(snap,bodyFor(snap))
  const ready = snap.status === 'ready'
  const counting = snap.status === 'countdown'
  const ignition = snap.status === 'ignition'
  const launched = ['flight', 'cutoff', 'impact','orbit','caught','landed'].includes(snap.status)
  const towerInRange=snap.primary==='Earth'&&Math.hypot(...snap.position.map((v,i)=>v-siteFrame(snap.elapsed).pad[i]))<9500
  const terrainPosition=coordinates(snap.position,bodyFor(snap).rotation,snap.elapsed)
  const landscape=snap.primary==='Earth'&&regionAt(terrainPosition.latitude,terrainPosition.longitude,1.4)?.name
  const propellant = 100 * snap.fuel / capacity(snap)
  const reviewing=replayTime!==null
  const reviewCraft=sim.ships.find(ship=>ship.id===replay.current?.id)??selected(sim)
  const reviewLaunch=reviewCraft.kind==='booster'?(reviewCraft.related??reviewCraft.id):reviewCraft.id
  const presented=replaySession()
  const mate=presented.ships.find(v=>v.id===snap.related)
  const broadcastCraft=broadcastTarget(snap,mate,camera,presented.clock)
  const booster=snap.kind==='ship'?(mate?.kind==='booster'?mate:undefined):snap
  const effectiveRate=view==='flight'&&camera==='Broadcast'&&holdingBoosterCatch(booster,presented.clock)?1:Math.min(rate,maxRate(sim))
  const upper=snap.kind==='ship'?snap:mate?.kind==='ship'?mate:undefined
  const boosterEngines=booster?.activeEngines??Array.from({length:booster?.engineCount??0},(_,i)=>i)
  const ignitionThrottle=hotStageShipThrottle(snap)
  const shipEngines=ignitionThrottle>0?hotStageShipEngines:upper?.activeEngines??[]
  const currentOrbit=elements(snap.position,snap.velocity,bodyFor(snap))
  const hasOrbit=snap.kind==='ship'&&snap.status==='orbit'
  const directFlight=snap.kind==='ship'&&snap.goal?.type==='land'&&Boolean(snap.config.earthDestination)
  const showEarthLocator=hasOrbit||['Suborbital coast','Atmospheric entry','Belly flop','Landing flip','Final descent'].includes(snap.phase)
  const missionTitle=snap.kind==='stack'?'Launch Control':snap.kind==='booster'?'Booster Recovery':snap.primary+' Flight'
  const locationName=snap.kind==='stack'||snap.kind==='booster'?'STARBASE, TEXAS':snap.primary.toUpperCase()+' FLIGHT OPERATIONS'
  const earthDestination=snap.config.earthDestination
  const rates=[1,2,4,8,30,100,400,1600,6400,25000,100000,500000,2000000]
  const showPlay = paused || rate > 1
  const visibleHud = hud !== 'hidden'
  const panel = hud === 'full'

  const hold = (key: string) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => { e.currentTarget.setPointerCapture(e.pointerId); keys.current.add(key) },
    onPointerUp: () => keys.current.delete(key),
    onPointerCancel: () => keys.current.delete(key),
    onLostPointerCapture: () => keys.current.delete(key),
    onKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>) => { if (e.key === ' ' || e.key === 'Enter') keys.current.add(key) },
    onKeyUp: () => keys.current.delete(key),
  })

  return <div className={'app hud-' + hud + ' view-'+view +(ready?' on-pad':' in-flight')+(reviewing?' reviewing':'')}>
    <header className="topbar">
      <div className="brand"><div className="brand-mark"><Orbit size={25} strokeWidth={1.45}/></div><div>STARSHIP<span>SIMULATOR</span></div></div>
      <nav aria-label="Main navigation">
        <button aria-label="Flight Deck" className={view==='flight'&&!dialog ? 'active' : ''} onClick={() => {setDialog(null);setView('flight')}}><Crosshair size={15} /> <span>Flight Deck</span></button>
        <button aria-label="Orbit Map" className={view==='map'&&!dialog?'active':''} onClick={()=>{setView('map');setHud('full')}}><Orbit size={16}/><span>Orbit Map</span></button>
        <button aria-label="Flight Profile" className={view==='profile'&&!dialog?'active':''} onClick={()=>{setDialog(null);setView('profile')}}><Mountain size={15}/><span>Flight Profile</span></button>
        <button aria-label="Vehicles" aria-current={view==='vehicles'?'page':undefined} className={view==='vehicles'&&!dialog?'active':''}
          onClick={()=>{keys.current.clear();setDialog(null);setView('vehicles')}}><Rocket size={15}/><span>Vehicles</span></button>
        <button aria-label="Flight Data" className={dialog === 'data' ? 'active' : ''} onClick={() => setDialog('data')}><Activity size={15} /> <span>Flight Data</span></button>
        <button aria-label="Controls" className={dialog === 'help' ? 'active' : ''} onClick={() => setDialog('help')}><CircleHelp size={15} /> <span>Controls</span></button>
      </nav>
      <div className="header-right"><span className="online"><i /> SIM ONLINE</span><IconButton title={sound?"Mute sound":"Enable sound"} onClick={toggleSound}>{sound?<Volume2 size={17}/>:<VolumeX size={17}/>}</IconButton><IconButton title="Settings" onClick={() => setDialog('settings')}><Settings2 size={18} /></IconButton></div>
    </header>

    <main className="deck">
      {view==='vehicles'&&<VehicleGallery/>}
      {view==='profile'&&<FlightProfile history={recording.current.profile} time={clockNow}/>}
      <section className={'stage ' + (view==='map'?'map-stage':'')} aria-label={view==='map'?'Orbital planning view':'Live flight scene'}>
        <canvas ref={canvas} className={'world ' + (view==='map'||camera==='Tower'&&!towerInRange?'world-hidden':'')} aria-label="Interactive 3D view of the launch site and rocket"
          onPointerDown={e => {
            e.currentTarget.setPointerCapture(e.pointerId)
            contacts.current.set(e.pointerId, {x:e.clientX, y:e.clientY})
            const points=[...contacts.current.values()]
            pinch.current=points.length===2?Math.hypot(points[0].x-points[1].x,points[0].y-points[1].y):0
          }}
          onPointerMove={e => {
            const old = contacts.current.get(e.pointerId)
            if (!old) return
            contacts.current.set(e.pointerId,{x:e.clientX,y:e.clientY})
            const points = [...contacts.current.values()]
            if (points.length === 1) renderer.current?.orbit(e.clientX-old.x,e.clientY-old.y)
            if (points.length === 2) {
              const distance=Math.hypot(points[0].x-points[1].x,points[0].y-points[1].y)
              if (pinch.current) renderer.current?.zoom((pinch.current-distance)*3)
              pinch.current=distance
            }
          }}
          onLostPointerCapture={e=>{ contacts.current.delete(e.pointerId); pinch.current=0 }}
          onWheel={e => renderer.current?.zoom(e.deltaY)} />
        {view==='map'&&<MissionMap session={{...presented,clock:clockNow}} craft={snap} showTrajectory={showTrajectory} toggleTrajectory={()=>setShowTrajectory(value=>!value)} onCraft={switchCraft} onGround={(latitude,longitude)=>{if(reviewing)return;setGround({latitude,longitude});notify('Landing coordinates marked on the map.')}}/>}
        {view==='flight'&&<div className="scene-shade"/>}
        {view==='flight'&&showTrajectory&&<svg className="world flight-trajectory" ref={trajectoryElement} role="img" aria-label="Flight trajectory. Cyan is the current orbit, dashed orange is the planned orbit.">
          <defs><mask id="flight-trajectory-occlusion" maskUnits="userSpaceOnUse">
            <rect width="100%" height="100%" fill="white"/><line stroke="black" strokeLinecap="round"/>
          </mask></defs>
          <g mask="url(#flight-trajectory-occlusion)"><path/><path/></g>
        </svg>}
        {webglError && <div role="status" className="render-error">The 3D view could not start. Flight controls and telemetry still work.</div>}
        {visibleHud && <div className="live"><i /> {reviewing?'REPLAY':training?'TRAINING FLIGHT':'LIVE SIMULATION'}</div>}
        {visibleHud && (view==='map'||presented.ships.length>1) && <div className="fleet-control">
          <button aria-expanded={showFleet} onClick={()=>setShowFleet(v=>!v)}><Layers3 size={15}/>{snap.name}<span className="chevron"/></button>
          {showFleet&&<div className="fleet-list">{presented.ships.slice().reverse().map(v=><button key={v.id} className={v.id===snap.id?'current':''} onClick={()=>{switchCraft(v.id);setShowFleet(false)}}>{v.name}<small>{v.phase} · {v.primary}</small></button>)}{!reviewing&&<button onClick={()=>{newLaunch();setShowFleet(false)}}><Plus size={14}/> New launch</button>}</div>}
        </div>}
        {(panel||counting) && view==='flight' && !reviewing && <div className={'mission '+(snap.kind!=='stack'?'small-mission':'')}>
          <div className="location"><Diamond /> {locationName}</div>
          <h1>{missionTitle}</h1>
          <p className="coordinates">{snap.kind==='stack'?<>PAD A <span></span> 25.997° N, 97.156° W</>:<>{snap.name} <span></span> {snap.phase}</>}</p>
          <div className="setup">
            <div className="setup-head"><span><Layers3 size={16} />{ready ? 'Mission setup' : 'Flight controls'}</span><span className={'status-tag ' + (ready ? 'ready' : '')}><i/>{ready ? 'ON PAD' : snap.kind==='stack'&&!snap.hotStage?phaseNames[snap.status].toUpperCase():snap.phase.toUpperCase()}</span></div>
            {ready ? <>
              {!earthDestination&&<label className="field"><span>Starship variant</span><select value={snap.config.variant??'standard'} onChange={e=>changeVariant(e.target.value as ShipVariant)}><option value="standard">Starship</option><option value="lunar">Starship HLS · Lunar</option></select></label>}
              <label className="field"><span>Target orbit </span><select value={earthDestination?'earth-route':target} onChange={e=>{
                if(e.target.value==='earth-route'){changeEarthDestination('Cape Canaveral');return}
                changeEarthDestination()
                const value=+e.target.value
                if(value===-1){changeTarget(250);setDetails(true)}else changeTarget(value)
              }} aria-label="Target orbit">
              {![200,300,400,600,20000,35786].includes(target)&&<option value={target}>Custom · {target.toLocaleString()} km</option>}<option value="200">Low Earth Orbit · 200 km</option><option value="300">Low Earth Orbit · 300 km</option><option value="400">Low Earth Orbit · 400 km</option><option value="600">Low Earth Orbit · 600 km</option><option value="20000">Medium Earth Orbit · 20,000 km</option><option value="35786">Geostationary altitude · 35,786 km</option><option value={-1}>Custom orbit</option><option value="earth-route">Earth point-to-point</option></select></label>
              {earthDestination&&<>
                <label className="field"><span>Earth destination</span><select aria-label="Earth destination" value={earthDestination} onChange={e=>changeEarthDestination(e.target.value as EarthDestination)}>
                  {Object.keys(earthRouteInclination).map(site=><option key={site}>{site}</option>)}
                  <option value="Coordinates">Custom coordinates</option>
                </select></label>
                {earthDestination==='Coordinates'&&(['latitude','longitude'] as const).map(field=><label className="field" key={field}>
                  <span>{field==='latitude'?'Destination latitude':'Destination longitude'}</span>
                  <input aria-label={'Destination '+field} type="number" min={field==='latitude'?-90:-180} max={field==='latitude'?90:180}
                    step="any" value={Number.isFinite(snap.config.earthCoordinates?.[field])?snap.config.earthCoordinates?.[field]:''}
                    onChange={e=>changeEarthCoordinate(field,e.target.valueAsNumber)}/>
                </label>)}
                <p className="target-warning">{earthDestination==='Coordinates'
                  ?'Autopilot will attempt a suborbital route. Some coordinates are outside the planner’s reach.'
                  :'Autopilot flies a suborbital route to the selected destination.'}</p>
              </>}
              {!earthDestination&&<><div className="field mode-field"><span>Flight control</span><div className="segmented" role="group" aria-label="Flight control">{modes.map(item=><button key={item} aria-pressed={mode===item} className={mode===item?'active':''} onClick={()=>changeMode(item)}>{item}</button>)}</div></div>
              {target>325&&<p className="target-warning">Launch begins in low Earth orbit. Plan later burns for altitude and inclination. Higher targets may require refueling.</p>}
              <button className="advanced-button" aria-expanded={details} onClick={()=>setDetails(v=>!v)}><Settings2 size={13}/> Mission options</button>
              {details&&<div className="advanced-options">
                <label className="field"><span>Mission role</span><select value={role} onChange={e=>changeRole(e.target.value as typeof role)}><option value="ship">Starship</option><option value="tanker">Orbital tanker</option></select></label>
                {role==='tanker'&&<label className="field"><span>Rendezvous target</span><select value={tankerTarget} onChange={e=>changeRole(role,+e.target.value)}><option value="0">Select in orbit</option>{sim.ships.filter(v=>v.kind==='ship'&&v.status==='orbit'&&v.primary==='Earth').map(v=><option key={v.id} value={v.id}>{v.name}</option>)}</select></label>}
                <label className="field"><span>Super Heavy control</span><select value={boosterMode} onChange={e=>setBoosterMode(e.target.value as Mode)}>{modes.map(item=><option key={item}>{item}</option>)}</select></label>
                <label className="field"><span>Inclination (degrees)</span><input type="number" min="25.997" max="154.003" step=".001" key={snap.id+'-inclination-'+inclination} defaultValue={inclination} onBlur={e=>{const value=clamp(+e.target.value,25.997,154.003);setInclination(value);e.target.value=String(value)}}/></label>
                <label className="field"><span>Target altitude (km)</span><input type="number" min="160" max="80000" key={snap.id+'-altitude-'+target} defaultValue={target} onBlur={e=>{const value=Math.round(clamp(+e.target.value,160,80000));changeTarget(value);e.target.value=String(value)}}/></label>
              </div>}
              </>}
              <button className="primary" disabled={!!earthDestination&&!earthRouteTarget(snap.config)} onClick={begin}><Play size={16} fill="currentColor"/> Start countdown</button>
              <button className="training-link" onClick={()=>setDialog('training')}><Crosshair size={13}/> Practice a flight phase</button>
            </> : <>
              <div className="field mode-field inflight-mode"><span>Flight control</span><div className="segmented" role="group" aria-label="Flight control">{modes.map(item=><button key={item} aria-pressed={mode===item} className={mode===item?'active':''} onClick={()=>changeMode(item)}>{item}</button>)}</div></div>
              {counting ? (snap.padEpoch && snap.padEpoch>clockNow ? <div className="guidance launch-window"><Compass size={16}/> Launch window in {clock(snap.padEpoch-clockNow)} <button onClick={()=>changeRate(100000)}>Warp to window</button></div>:<button className="primary" onClick={fastCountdown}><SkipForward size={16}/> Skip countdown</button>) :
                <>
                  <label className="throttle"><span>Throttle <b>{Math.round((mode==='Autopilot'?snap.throttle:throttle)*100)}%</b></span><input aria-label="Throttle" type="range" min="0" max="100" value={(mode==='Autopilot'?snap.throttle:throttle)*100} disabled={mode==='Autopilot' || snap.status==='impact' || snap.status==='cutoff'} onChange={e=>changeThrottle(Number(e.target.value)/100)} /></label>
                  {snap.kind==='stack'&&launched&&metrics.altitude>12000&&<button className="stage-command" onClick={stage}><Layers3 size={14}/> Hot stage <kbd>J</kbd></button>}
                  {hasOrbit&&<button className="stage-command" onClick={()=>setView('map')}><Orbit size={15}/> Mission planning <kbd>M</kbd></button>}
                  {mode==='Assisted'  && <div className="guidance"><Compass size={16}/> Target pitch {format(metrics.targetPitch)}° · throttle {Math.round(snap.recommended*100)}%</div>}
                  {mode!=='Autopilot' && launched && snap.status!=='impact' && <div className="touch-flight" aria-label="Touch steering">
                    <button aria-label="Pitch down" {...hold('w')}><ArrowUp size={15}/></button><button aria-label="Pitch up" {...hold('s')}><ArrowDown size={15}/></button>
                    <button aria-label="Yaw left" {...hold('a')}><ArrowLeft size={15}/></button><button aria-label="Yaw right" {...hold('d')}><ArrowRight size={15}/></button>
                    <button aria-label="Roll left" {...hold('q')}>Q</button><button aria-label="Roll right" {...hold('e')}>E</button>
                  </div>}
                </>}
              <div className="flight-actions">
                <button onClick={togglePause}>{paused?<Play size={14}/>:<Pause size={14}/>} {paused?'Resume':'Pause'}</button>
                {snap.kind==='stack'?<button onClick={reset} title="Reset flight"><RotateCcw size={14}/> Reset</button>:<button onClick={newLaunch}><Plus size={14}/> New launch</button>}
              </div>
            </>}
          </div>
        </div>}
        {view==='flight'&&camera==='Broadcast'&&snap.kind==='ship'&&booster&&broadcastCraft.id===snap.id&&booster.status==='flight'&&<RecoveryFeed booster={booster}/>}
        {view==='flight'&&visibleHud&&camera==='Broadcast'&&showEarthLocator&&snap.primary==='Earth'&&broadcastCraft.id===snap.id&&<CoastLocator {...terrainPosition}/>}
        {visibleHud && view==='flight'&&camera==='Tower'&&!towerInRange&&<div className="tower-offline">Tower camera outside local scene</div>}
        {visibleHud && view==='flight' && <div className="scene-bottom">
          <div className="source"><Radio size={15}/><span>{camera.toUpperCase()}<i/>{(broadcastCraft.id!==snap.id?(broadcastCraft.name+' · '+broadcastCraft.phase+(broadcastCraft.status==='caught'&&broadcastCraft.engineCount===0?' · ENGINES OFF':'')):cameraHelp[camera]).toUpperCase()}{landscape&&metrics.altitude>550&&<em>NASA EARTHDATA · MAPZEN TERRAIN</em>}</span></div>
          <div className="view-tools">
            <div className="camera-picker">
              <button className="camera-button" aria-expanded={cameraMenu} onClick={()=>setCameraMenu(v=>!v)}><Video size={16}/><span>{camera}</span><span className="chevron"/></button>
              {cameraMenu && <div className="camera-menu">{cameras.map(item=><button key={item} disabled={item==='Tower'&&!towerInRange} className={camera===item?'current':''} onClick={()=>{ setCamera(item); setCameraMenu(false) }}>{item}<small>{cameraHelp[item]}</small></button>)}</div>}
            </div>
            <IconButton title="Trajectory overlay" selected={showTrajectory} onClick={()=>setShowTrajectory(value=>!value)}><Orbit size={16}/></IconButton>
            {recording.current.available&&!reviewing&&<IconButton title="Replay flight" onClick={()=>seekReplay(recording.current.end)}><Rewind size={16}/></IconButton>}
            {!ready&&!reviewing&&<IconButton title={rate>1?'Play at normal speed':paused?'Play flight':'Pause flight'} onClick={showPlay?playAtNormalSpeed:togglePause}>{showPlay?<Play size={16}/>:<Pause size={16}/>}</IconButton>}
            {!ready&&!reviewing&&<label className="warp-select"><SkipForward size={13}/><select aria-label="Time acceleration" value={rate} onChange={e=>changeRate(+e.target.value)}>{rates.map(n=><option value={n} key={n}>{format(n)}×</option>)}</select></label>}
            <div className="zoom-commands">
              <IconButton title="Zoom out" onClick={()=>renderer.current?.zoom(145)}><Minus size={16}/></IconButton>
              <IconButton title="Zoom in" onClick={()=>renderer.current?.zoom(-145)}><Plus size={16}/></IconButton>
            </div>
            <IconButton title={hud==='full'?'Cinematic view':'Hide HUD'} onClick={cycleHud}><Eye size={17}/></IconButton>
            {document.fullscreenEnabled&&<IconButton title="Toggle full screen" onClick={()=>{if(document.fullscreenElement) void document.exitFullscreen().catch(()=>{});else void document.documentElement.requestFullscreen?.().catch(()=>{})}}><Maximize size={16}/></IconButton>}
          </div>
        </div>}
        {!visibleHud && <button className="restore-hud" onClick={cycleHud}><EyeOff size={16}/> Show HUD</button>}
        {message&&visibleHud&&!reviewing&&<div role="status" className="mission-message"><span>{message}</span><button aria-label="Dismiss mission message" onClick={()=>{sim.message='';setMessage('')}}><X size={14}/></button></div>}
      </section>

      {reviewing&&<section className="replay-console" aria-label="Flight replay">
        <div className="replay-transport">
          <IconButton title="Back 10 seconds" onClick={()=>seekReplay(replayTime-10)}><SkipBack size={17}/></IconButton>
          <IconButton title={replayPlaying?'Pause replay':'Play replay'} onClick={togglePause}>{replayPlaying?<Pause size={17}/>:<Play size={17}/>}</IconButton>
          <input type="range" aria-label="Replay position" min={recording.current.start} max={recording.current.end} step="any" value={replayTime} onChange={event=>seekReplay(+event.target.value)}/>
          <span>{clock(replayTime-recording.current.start)} / {clock(recording.current.end-recording.current.start)}</span>
          <button onClick={leaveReplay}>Return live</button>
        </div>
        <div className="replay-chapters">{replayEvents.map(([event,label,lead])=>{
          const point=recording.current.marker(event,reviewLaunch)
          return point===undefined?null:<button key={event} onClick={()=>{
            if(replay.current)replay.current.id=reviewLaunch
            setCamera('Broadcast')
            seekReplay(point-lead,true)
          }}>{label}</button>
        })}</div>
      </section>}
      {view==='map'&&!reviewing&&<div className="map-console">
        <div className="map-strip"><span>{snap.name} · {snap.phase}</span><span>{directFlight?'SUBORBITAL FLIGHT':<>AP {Number.isFinite(currentOrbit.apoapsis)?format(currentOrbit.apoapsis/1000):'∞'} km · PE {format(currentOrbit.periapsis/1000)} km · INC {format(currentOrbit.inclination,1)}°</>}</span><div>{recording.current.available&&<IconButton title="Replay flight" onClick={()=>seekReplay(recording.current.end)}><Rewind size={16}/></IconButton>}<button onClick={togglePause}>{paused?<Play size={14}/>:<Pause size={14}/>} {paused?'Resume':'Pause'}</button><label className="warp-select"><SkipForward size={13}/><select aria-label="Time acceleration" value={rate} onChange={e=>changeRate(+e.target.value)}>{rates.map(n=><option value={n} key={n}>{format(n)}×</option>)}</select></label><button onClick={newLaunch}><Plus size={14}/> New launch</button></div></div>
        {snap.kind==='ship'&&<Operations session={sim} craft={selected(sim)} ground={ground} notify={notify} showTrajectory={showTrajectory} toggleTrajectory={()=>setShowTrajectory(value=>!value)}/>}
      </div>}

      {visibleHud && <section className="telemetry" aria-label="Live telemetry">
        <div className="telemetry-top"><div><AudioLines size={16}/> FLIGHT TELEMETRY</div><span className={paused?'telemetry-paused':undefined}><i/> {reviewing?'REPLAY DATA':paused?'PAUSED':'LIVE DATA'}</span><button onClick={()=>setDialog('data')} title="Flight data" aria-label="Flight data"><List size={17}/></button></div>
        <div className="instruments">
          <div className="engines">
            <div className="engine"><EngineDiagram kind="booster" active={boosterEngines} power={booster?.throttle??0}/><div><h2>SUPER HEAVY</h2><span className="engine-count">{String(boosterEngines.length).padStart(2,'0')} / {vehicle.booster.engines}</span><small>{booster&&booster.kind==='booster'?format(telemetry(booster).speed*3.6)+' KM/H  ·  '+format(telemetry(booster).altitude/1000,1)+' KM':'ENGINES ACTIVE'}</small></div></div>
            <div className="attitude" role="img" aria-label={'Vehicle pitch '+Math.round(metrics.pitch)+' degrees'}>
              <span>N</span><div className="attitude-cross"/><i style={{transform:'translate(-50%,-50%) rotate('+(90-metrics.pitch)+'deg)'}}/>
            </div>
          </div>
          <div className="timing">
            <div className="timer"><span>{launched ? 'T+' : 'T−'}</span>{clock(launched ? snap.flightTime : ignition ? 0 : Math.ceil(snap.countdown - 1e-7))}</div>
            <MissionTimeline craft={snap} booster={booster} launched={launched}/>
            <div className="broadcast-flight-name">{snap.kind==='stack'?'STARSHIP FLIGHT '+snap.id:mate?.kind==='ship'?mate.name.toUpperCase():snap.name.toUpperCase()}</div>
          </div>
          <div className="gauges">
            <Dial name="SPEED" value={format(metrics.speed * 3.6)} unit="KM/H" fraction={metrics.speed/2000} icon={<Gauge size={14}/>} />
            <Dial name="ALTITUDE" value={format(metrics.altitude / 1000, 1)} unit="KM" fraction={metrics.altitude/120000} icon={<Mountain size={14}/>} />
          </div>
          <div className="ship-instrument">
            <div className="engine ship"><EngineDiagram kind="ship" active={shipEngines} power={ignitionThrottle||(upper?.throttle??0)}/><div><h2>STARSHIP</h2><span className="engine-count">{String(shipEngines.length).padStart(2,'0')} / {String(vehicle.ship.engines).padStart(2,'0')}</span><small>{upper?format(telemetry(upper,bodyFor(upper)).speed*3.6)+' KM/H  ·  '+format(telemetry(upper,bodyFor(upper)).altitude/1000,1)+' KM':'ENGINES ACTIVE'}</small></div></div>
          </div>
        </div>
        <div className="telemetry-bottom">
          <div className="fuel"><span>{snap.kind==='ship'?'SHIP':'BOOSTER'} PROPELLANT</span><div className="fuel-track"><div style={{width:propellant+'%'}}/></div><b>{format(propellant,1)}%</b></div>
          <div className="flight-summary"><span><Compass size={13}/> PITCH <b>{format(metrics.pitch)}°</b></span><span><Activity size={13}/> G-LOAD <b>{format(snap.gLoad,2)} g</b></span></div>
          <div className="session"><span>{mode.toUpperCase()}</span><b>{effectiveRate}×</b></div>
        </div>
      </section>}
    </main>

    <dialog ref={modal} onCancel={()=>setDialog(null)} onClick={e=>{ if(e.target===modal.current) setDialog(null) }}>
      <div className="modal-content">
        <div className="modal-head"><h2>{dialog==='help'?'Flight controls':dialog==='data'?'Flight data':dialog==='training'?'Practice a flight phase':'Settings'}</h2><IconButton title="Close" onClick={()=>setDialog(null)}><X size={20}/></IconButton></div>
        {dialog==='training' && <>
          <p>Open a practice flight with preset position and propellant. It starts paused so you can review the controls.</p>
          <div className="training-list">{scenarios.map(([id,title,description])=><button key={id} onClick={()=>train(id)}><b>{title}</b><small>{description}</small></button>)}</div>
        </>}
        {dialog==='help' && <>
          <p>Start a countdown from the pad. Assisted flight stabilizes the stack when you release the direction controls. Autopilot manages ascent, recovery and planned maneuvers.</p>
          <dl className="shortcuts">
            <dt>Pitch / yaw</dt><dd><kbd>W</kbd> <kbd>S</kbd> / <kbd>A</kbd> <kbd>D</kbd></dd>
            <dt>Roll</dt><dd><kbd>Q</kbd> <kbd>E</kbd></dd>
            <dt>Increase / decrease throttle</dt><dd><kbd>Shift</kbd> <kbd>Ctrl</kbd></dd>
            <dt>Full throttle / cutoff</dt><dd><kbd>Z</kbd> <kbd>X</kbd></dd>
            <dt>Start / pause</dt><dd><kbd>Space</kbd></dd>
            <dt>Next camera / HUD</dt><dd><kbd>C</kbd> <kbd>H</kbd></dd>
            <dt>Map / stage / next vehicle</dt><dd><kbd>M</kbd> <kbd>J</kbd> <kbd>V</kbd></dd>
            <dt>Camera orbit / zoom</dt><dd>Drag / scroll or pinch</dd>
          </dl><p>On touch screens, use the flight panel buttons to steer and the slider to set throttle.</p>
          <button className="training-link" onClick={()=>setDialog('training')}><Crosshair size={14}/> Practice a flight phase</button>
        </>}
        {dialog==='data' && <>
          <p>Starship Block 1 · {snap.name} · {snap.primary} · {snap.config.target} km orbit target</p>
          <dl className="shortcuts">{[
            ['Surface-relative speed',format(metrics.speed,1)+' m/s'], ['Inertial speed',format(metrics.inertial,1)+' m/s'],
            ['Vertical speed',format(metrics.vertical,1)+' m/s'], ['Horizontal speed',format(metrics.horizontal,1)+' m/s'],
            [snap.kind==='stack'?'Height above mount':'Altitude above datum',format(metrics.altitude)+' m'], ['Pitch / heading',format(metrics.pitch,1)+'° / '+(metrics.pitch >= 89.9 ? '—' : format(metrics.heading)+'°')],
            ['Dynamic pressure',format(snap.q/1000,2)+' kPa'], ['Peak dynamic pressure',format(snap.peakQ/1000,2)+' kPa'],
            ['Propellant',format(snap.fuel/1000,1)+' t'],['Apoapsis / periapsis',(Number.isFinite(currentOrbit.apoapsis)?format(currentOrbit.apoapsis/1000):'∞')+' / '+format(currentOrbit.periapsis/1000)+' km'],
            ['Inclination',format(currentOrbit.inclination,2)+'°'],['Orbital period',Number.isFinite(currentOrbit.period)?clock(currentOrbit.period):'—'],
            ['Heating indicator',format(Math.sqrt(Math.max(0,snap.q))*metrics.speed**2/12000)+' relative units'], ['Propellant flow',format(snap.flow/1000,2)+' t/s'],
            ['Guidance error',format(metrics.guidanceError,1)+'°'],
          ].map(([key,value])=><React.Fragment key={key}><dt>{key}</dt><dd>{value}</dd></React.Fragment>)}</dl>
          <p>{snap.phase} · {clock(clockNow)} elapsed on the shared simulation clock.</p>
        </>}
        {dialog==='settings' && <>
          <label className="field"><span>Graphics quality</span><select value={quality} onChange={e=>setQuality(e.target.value as Quality)}><option value="Auto">Auto ({autoQuality})</option>{qualityLevels.map(q=><option key={q} value={q}>{q}</option>)}</select></label>
          <label className="field"><span>Telemetry overlay</span><select value={hud} onChange={e=>setHud(e.target.value as typeof hud)}><option value="full">Flight deck</option><option value="cinematic">Cinematic</option><option value="hidden">Hidden</option></select></label>
          <label className="throttle"><span>Sound volume <b>{Math.round(volume*100)}%</b></span><input type="range" aria-label="Sound volume" min="0" max="100" value={volume*100} onChange={e=>setVolume(+e.target.value/100)}/></label>
          <div className="sandbox-settings">
            <h3>Sandbox cheats</h3>
            <button className="training-link" disabled={reviewing} onClick={()=>{
              const craft=selected(sim)
              const added=refillPropellant(craft)
              recording.current.capture(sim,true)
              notify(added>.1?craft.name+' refilled to 100%.':craft.name+' already has full tanks.')
              setDialog(null)
            }}><Droplet size={14}/> Refill propellant</button>
          </div>
          {training&&<button className="training-link" onClick={exitTraining}><RotateCcw size={14}/> Return to the main mission</button>}
          <p>{software ? "Software 3D rendering is active." : "WebGL 2 rendering is active."} Reloading starts a new flight session.</p>
          <p className="asset-credit">Vehicle hull model by <a href="https://sketchfab.com/3d-models/spacex-starship-ship-s25-booster-9-f76be07d358f454b8396d4e8f1cc5329" target="_blank" rel="noreferrer">Clarence365</a> under <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>. Adapted for this simulator.</p>
          <p className="asset-credit">Planet and cloud textures adapted from <a href="https://www.solarsystemscope.com/textures/" target="_blank" rel="noreferrer">Solar System Scope</a> under <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>.</p>
        </>}
      </div>
    </dialog>
  </div>
}

createRoot(document.getElementById('root')!).render(<FlightDeck/>)
