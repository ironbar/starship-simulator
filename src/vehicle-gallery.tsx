import { useEffect, useRef, useState } from 'react'
import { Minus, Plus, RotateCcw } from 'lucide-react'
import { createVehicleViewer, type InspectionVehicle, type InspectionView } from './scene'
import { vehicle } from './physics'

const vehicles=[
  {id:'ship',name:'Starship',description:'Earth-return upper stage',height:vehicle.ship.height,engines:vehicle.ship.engines},
  {id:'lunar',name:'Starship HLS',description:'Lunar lander',height:vehicle.ship.height,engines:vehicle.ship.engines},
  {id:'booster',name:'Super Heavy',description:'First-stage booster',height:vehicle.booster.height,engines:vehicle.booster.engines},
  {id:'stack',name:'Full stack',description:'Starship and Super Heavy',height:vehicle.booster.height+vehicle.ship.height,engines:vehicle.booster.engines+vehicle.ship.engines},
] as const

export function VehicleGallery(){
  const [selection,setSelection]=useState<InspectionVehicle>('ship')
  const [error,setError]=useState(false)
  const canvas=useRef<HTMLCanvasElement>(null)
  const viewer=useRef<ReturnType<typeof createVehicleViewer>|undefined>(undefined)
  const touches=useRef(new Map<number,{x:number;y:number}>())
  const pinch=useRef(0)
  const selected=vehicles.find(item=>item.id===selection)!
  const shield=selection==='ship'||selection==='stack'

  useEffect(()=>{
    const element=canvas.current!
    let scene:ReturnType<typeof createVehicleViewer>
    try{scene=createVehicleViewer(element)}catch{
      setError(true)
      return
    }
    viewer.current=scene
    const wheel=(event:WheelEvent)=>{
      event.preventDefault()
      scene.zoom(event.deltaY)
    }
    element.addEventListener('wheel',wheel,{passive:false})
    return ()=>{
      element.removeEventListener('wheel',wheel)
      viewer.current=undefined
      scene.dispose()
    }
  },[])
  useEffect(()=>{viewer.current?.select(selection)},[selection])

  const views:[InspectionView,string][]=[
    ['shield',shield?'Heat shield':'Left side'],
    ['steel',shield?'Steel side':'Right side'],
    ['nose',selection==='booster'?'Grid fins':'Nose'],
    ['engines','Engines'],
  ]
  function distance(){
    const [a,b]=touches.current.values()
    return a&&b?Math.hypot(a.x-b.x,a.y-b.y):0
  }
  return <section className="vehicle-gallery" aria-labelledby="vehicles-title">
    <aside className="vehicle-sidebar">
      <h1 id="vehicles-title">Vehicles</h1>
      <div className="vehicle-options" role="group" aria-label="Vehicle model">
        {vehicles.map(item=><button key={item.id} aria-pressed={selection===item.id}
          onClick={()=>setSelection(item.id)}>
          <span>{item.name}</span><small>{item.description}</small>
        </button>)}
      </div>
      <dl className="vehicle-dimensions">
        <div><dt>Height</dt><dd>{selected.height.toFixed(1)} m</dd></div>
        <div><dt>Engines</dt><dd>{selected.engines}</dd></div>
      </dl>
    </aside>
    <div className="vehicle-viewport">
      <h2>{selected.name}</h2>
      <canvas ref={canvas} tabIndex={0} aria-label={'3D model of '+selected.name} aria-describedby="vehicle-model-controls"
        onPointerDown={event=>{
          event.currentTarget.setPointerCapture(event.pointerId)
          touches.current.set(event.pointerId,{x:event.clientX,y:event.clientY})
          pinch.current=distance()
        }}
        onPointerMove={event=>{
          const point=touches.current.get(event.pointerId)
          if(!point)return
          touches.current.set(event.pointerId,{x:event.clientX,y:event.clientY})
          if(touches.current.size===1)viewer.current?.orbit(event.clientX-point.x,event.clientY-point.y)
          if(touches.current.size===2){
            const next=distance()
            if(pinch.current)viewer.current?.zoom((pinch.current-next)*3)
            pinch.current=next
          }
        }}
        onLostPointerCapture={event=>{touches.current.delete(event.pointerId);pinch.current=0}}
        onKeyDown={event=>{
          const actions:Record<string,()=>void>={
            ArrowLeft:()=>viewer.current?.orbit(-15,0),ArrowRight:()=>viewer.current?.orbit(15,0),
            ArrowUp:()=>viewer.current?.orbit(0,15),ArrowDown:()=>viewer.current?.orbit(0,-15),
            '+':()=>viewer.current?.zoom(-135),'-':()=>viewer.current?.zoom(135),
            Home:()=>viewer.current?.frame('overview'),
          }
          const action=actions[event.key]
          if(action){event.preventDefault();action()}
        }}/>
      {error&&<p role="status" className="vehicle-render-error">The 3D model could not start.</p>}
      <div className="vehicle-tools">
        <div className="vehicle-views" role="group" aria-label="Model views">
          {views.map(([view,label])=><button key={view} onClick={()=>viewer.current?.frame(view)}>{label}</button>)}
        </div>
        <div className="vehicle-zoom" role="group" aria-label="Model zoom">
          <button className="icon-button" aria-label="Zoom out" onClick={()=>viewer.current?.zoom(145)}><Minus size={16}/></button>
          <button className="icon-button" aria-label="Zoom in" onClick={()=>viewer.current?.zoom(-145)}><Plus size={16}/></button>
          <button className="icon-button" aria-label="Reset model view" title="Reset model view" onClick={()=>viewer.current?.frame('overview')}><RotateCcw size={15}/></button>
        </div>
      </div>
      <p className="vehicle-hint" id="vehicle-model-controls">Drag to rotate. Scroll or pinch to zoom. Use the arrow keys to rotate when the model is focused.</p>
    </div>
  </section>
}
