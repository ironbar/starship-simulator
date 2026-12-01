import { useEffect, useRef, useState } from 'react'
import { RotateCcw, Minus, Plus, Orbit, Crosshair } from 'lucide-react'
import { clamp, cross, dot, minus, norm, plus, scale, unit, type Vector } from './physics'
import { bodies, coast, elements, ephemeris, orbitPoints } from './orbit'
import { paintEarth } from './globe'
import { bodyImage, sceneImage, scenePixels } from './earth-image'
import { bodyFor, pointOnBody, type Craft, type Session } from './session'

// NASA dimensions in km. Keep the map geometry independent from the physics radius.
const martianMoonAxes:Record<string,Vector>={Phobos:[.96,.79,.64],Deimos:[.96,.77,.70]}
const solarBodies = Object.values(bodies).filter(b=>b.parent==='Sun')
const colors = { ship:'#81dce2', booster:'#f6a07a', stack:'#f3c68c' }

// Cache the projection and lighting for the current camera. Planet rotation
// only changes the longitude sampled from that projection.
function projectGlobe(ctx:CanvasRenderingContext2D,dim:number,source:ImageData,body:string,right:Vector,up:Vector,eye:Vector,axes?:Vector) {
  const pixels=ctx.createImageData(dim,dim)
  const row=new Int32Array(dim*dim).fill(-1)
  const longitude=new Float32Array(row.length)
  const light=new Float32Array(row.length)
  const haze=new Float32Array(row.length)
  for(let y=0;y<dim;y++)for(let x=0;x<dim;x++){
    const tx=(x+.5)/dim*2-1,ty=1-(y+.5)/dim*2
    const length=tx*tx+ty*ty
    if(length>1)continue
    const sphereFront=Math.sqrt(1-length)
    let px=tx*right[0]+ty*up[0]+sphereFront*eye[0]
    let py=tx*right[1]+ty*up[1]+sphereFront*eye[1]
    let pz=tx*right[2]+ty*up[2]+sphereFront*eye[2]
    let diffuse=.84*sphereFront-.38*tx+.32*ty,edge=1-Math.sqrt(length)
    if(axes){
      const warp=1+.040*Math.sin(9*tx+5*ty)+.021*Math.sin(16*ty-3*tx)
      const origin=plus(scale(right,tx),scale(up,ty))
      const direction:Vector=[eye[0]/axes[0],eye[1]/axes[1],eye[2]/axes[2]]
      const offset:Vector=[origin[0]/axes[0],origin[1]/axes[1],origin[2]/axes[2]]
      const a=dot(direction,direction), b=dot(direction,offset)
      const d=b*b-a*(dot(offset,offset)-warp*warp)
      if(d<=0)continue
      const point=plus(origin,scale(eye,(-b+Math.sqrt(d))/a))
      const normal=unit([point[0]/axes[0]**2,point[1]/axes[1]**2,point[2]/axes[2]**2])
      ;[px,py,pz]=unit(point)
      diffuse=.84*dot(normal,eye)-.38*dot(normal,right)+.32*dot(normal,up)
      edge=d/a
    }
    const index=y*dim+x
    longitude[index]=((Math.atan2(py,px)/(2*Math.PI)+1.5)%1)*source.width
    const latitude=.5-Math.asin(clamp(pz,-1,1))/Math.PI
    row[index]=Math.min(source.height-1,Math.floor(latitude*source.height))*source.width
    light[index]=body==='sun'?1:(body==='moon'?.15:.24)+(body==='moon'?.93:.90)*Math.sqrt(Math.max(0,diffuse))
    haze[index]=(body==='earth'?1:body==='mars'?.25:0)*(1-sphereFront)**3
    pixels.data[index*4+3]=Math.min(255,edge*dim*255)
  }
  return {pixels,row,longitude,light,haze}
}

export function MissionMap({ session, craft, showTrajectory, toggleTrajectory, onCraft, onGround }: { session:Session; craft:Craft; showTrajectory:boolean; toggleTrajectory:()=>void; onCraft:(id:number)=>void; onGround:(latitude:number,longitude:number)=>void }) {
  const canvas=useRef<HTMLCanvasElement>(null)
  const raster=useRef<HTMLCanvasElement|null>(null)
  const globeFallback=useRef<ImageData|null>(null)
  const projection=useRef<{key:string; data:ReturnType<typeof projectGlobe>} | undefined>(undefined)
  const paintedGlobe=useRef('')
  const camera=useRef({yaw:-.26,pitch:.32,zoom:1})
  const drag=useRef({moved:false})
  const mapPointers=useRef(new Map<number,{x:number;y:number}>())
  const pinchDistance=()=>{
    const points=[...mapPointers.current.values()]
    return points.length===2?Math.hypot(points[0].x-points[1].x,points[0].y-points[1].y):0
  }
  const marker=useRef<{x:number;y:number;id:number}[]>([])
  const planetMarker=useRef<{x:number;y:number;name:string}[]>([])
  const projector=useRef<{x:Vector;y:Vector;h:Vector;cx:number;cy:number;r:number} | undefined>(undefined)
  const [system,setSystem]=useState(false)
  const [focus,setFocus]=useState(craft.primary)
  const [redraw,setRedraw]=useState(0)
  const refresh=()=>setRedraw(n=>n+1)
  const zoom=(amount:number)=>{camera.current.zoom=clamp(camera.current.zoom*amount,.26,14);refresh()}
  useEffect(()=>{setFocus(craft.primary)},[craft.primary])
  useEffect(()=>{
    const element=canvas.current!
    const observer=new ResizeObserver(refresh)
    observer.observe(element)
    sceneImage('earth',refresh)
    return()=>observer.disconnect()
  },[])
  useEffect(()=>{
    const key=bodyImage(focus)
    if(key)sceneImage(key,refresh)
    if(focus==='Saturn')sceneImage('saturn-ring',refresh)
  },[focus])
  useEffect(()=>{
    const el=canvas.current!,ctx=el.getContext('2d')!
    const w=el.clientWidth,h=el.clientHeight
    if(!h||!w)return
    const dpr=Math.min(2,devicePixelRatio||1)
    if(el.width!==Math.floor(w*dpr)||el.height!==Math.floor(h*dpr)){el.width=Math.floor(w*dpr);el.height=Math.floor(h*dpr)}
    ctx.setTransform(dpr,0,0,dpr,0,0)
    const sky=ctx.createRadialGradient(w*.48,h*.51,5,w*.49,h*.5,Math.max(w,h)*.62)
    sky.addColorStop(0,'#17233a');sky.addColorStop(1,'#070b13');ctx.fillStyle=sky;ctx.fillRect(0,0,w,h)
    for(let i=0;i<260;i++){
      const x=(Math.sin(i*78.233)*1e4%1+1)%1*w,y=(Math.sin(i*19.317+1)*1e4%1+1)%1*h
      ctx.fillStyle=i%7===0?'#d2e1fa93':'#a0bfef3a'
      ctx.fillRect(x,y,i%11===0?1.3:.65,i%11===0?1.3:.65)
    }
    const {yaw,pitch,zoom:zoomValue}=camera.current
    const eye:Vector=[Math.cos(yaw)*Math.cos(pitch),Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch)]
    const right=unit(cross([0,0,1],eye)),up=cross(eye,right)
    const centerX=w*.5,centerY=h*.53
    const body=bodies[focus]??bodyFor(craft)
    const farObjects=system?solarBodies:Object.values(bodies).filter(v=>v.parent===body.name)
    const unitRatio=system?Math.min(w,h)*.44/(bodies.Neptune.distance??1):Math.min(w,h)*(body.name==='Saturn'?.187:.257)/body.radius
    const ratio=unitRatio*zoomValue
    const r=body.radius*ratio
    const project=(point:Vector)=>{
      const distance=norm(point)
      const p=system&&distance>0?scale(point,Math.sqrt(bodies.Neptune.distance!/distance)):point
      return [centerX+dot(p,right)*ratio,centerY-dot(p,up)*ratio,dot(p,eye)]
    }
    marker.current=[]
    planetMarker.current=[]
    projector.current={x:right,y:up,h:eye,cx:centerX,cy:centerY,r}
    function path(points:Vector[],color:string,dash:number[]=[],back?:boolean) {
      ctx.beginPath();ctx.strokeStyle=color;ctx.lineWidth=1.45;ctx.setLineDash(dash)
      let pen=false
      for(const point of points){
        const [x,y,z]=project(point)
        if(back!==undefined && (z<0)!==back){pen=false;continue}
        if(pen)ctx.lineTo(x,y);else{ctx.moveTo(x,y);pen=true}
      }
      ctx.stroke();ctx.setLineDash([])
    }
    function label(x:number,y:number,text:string,color='#aab8cf'){
      ctx.font='11px "IBM Plex Mono", monospace'
      ctx.fillStyle=color
      ctx.fillText(text,x+8,y-7)
    }
    const rings=!system&&body.name==='Saturn'?scenePixels('saturn-ring'):undefined
    function drawRings(front:boolean){
      if(!rings)return
      const tilt=Math.max(.02,Math.abs(Math.sin(pitch)))
      const nearHalf=front===(pitch>=0)
      ctx.lineWidth=Math.max(.66,r*.010)
      for(let i=0;i<180;i++){
        const radius=r*(1.24+1.13*i/179)
        const j=Math.min(rings.width-1,Math.round(i/179*(rings.width-1)))*4
        const rgb=rings.data
        const alpha=rgb[j+3]/255
        if(alpha<.025)continue
        ctx.strokeStyle=`rgba(${Math.round(130+rgb[j]*.85)},${Math.round(118+rgb[j+1]*.85)},${Math.round(98+rgb[j+2]*.60)},${alpha*.89})`
        ctx.beginPath()
        ctx.ellipse(centerX,centerY,radius,radius*tilt,0,nearHalf?0:Math.PI,nearHalf?Math.PI:2*Math.PI)
        ctx.stroke()
      }
    }
    if(system){
      ctx.fillStyle='#ffc673';ctx.shadowColor='#ff912d';ctx.shadowBlur=18
      ctx.beginPath();ctx.arc(centerX,centerY,6,0,Math.PI*2);ctx.fill();ctx.shadowBlur=0
      label(centerX,centerY,'SUN','#fec181')
    }else{
      drawRings(false)
      const texture=ctx.createRadialGradient(centerX-r*.33,centerY-r*.42,r*.06,centerX,centerY,r*1.16)
      texture.addColorStop(0,body.name==='Earth'?'#2c75a9':body.color)
      texture.addColorStop(.54,body.name==='Earth'?'#174a79':body.color+'aa')
      texture.addColorStop(1,'#0a1324')
      const axes=martianMoonAxes[body.name]
      if(!axes){ctx.beginPath();ctx.arc(centerX,centerY,r,0,Math.PI*2);ctx.fillStyle=texture;ctx.fill()}
      const key=bodyImage(body.name)
      if(key){
        if(!raster.current)raster.current=document.createElement('canvas')
        if(key==='earth'&&!globeFallback.current){
          const fallback=paintEarth()
          globeFallback.current=fallback.getContext('2d')!.getImageData(0,0,fallback.width,fallback.height)
        }
        const fallback=axes?new ImageData(new Uint8ClampedArray([157,144,131,255]),1,1):null
        const source=scenePixels(key)??(key==='earth'?globeFallback.current:fallback)
        if(source){
          const target=raster.current,dim=Math.min(1200,Math.max(120,Math.round(r*2*dpr)))
          const angle=Math.round((body.rotation*session.clock%(Math.PI*2))*dim)/dim
          const projectionKey=[key,source.width,source.height,dim,yaw,pitch,axes?Math.round(angle*18):0].join(':')
          const signature=projectionKey+':'+angle
          if(paintedGlobe.current!==signature){
            paintedGlobe.current=signature
            if(target.width!==dim||target.height!==dim)target.width=target.height=dim
            const pen=target.getContext('2d')!
            if(projection.current?.key!==projectionKey){
              const rotation=axes?Math.round(angle*18)/18:0
              const cos=Math.cos(rotation),sin=Math.sin(rotation)
              const fixed=([x,y,z]:Vector):Vector=>[cos*x+sin*y,-sin*x+cos*y,z]
              projection.current={key:projectionKey,data:projectGlobe(pen,dim,source,key,fixed(right),fixed(up),fixed(eye),axes)}
            }
            const {pixels,row,longitude,light,haze}=projection.current.data
            const shift=axes?0:((angle/(2*Math.PI)%1+1)%1)*source.width
            for(let i=0;i<row.length;i++){
              if(row[i]<0)continue
              let x=Math.floor(longitude[i]-shift)
              if(x<0)x+=source.width
              else if(x>=source.width)x-=source.width
              const spot=(row[i]+x)*4,out=i*4
              pixels.data[out]=source.data[spot]*light[i]+haze[i]*(key==='mars'?136:24)
              pixels.data[out+1]=source.data[spot+1]*light[i]+haze[i]*(key==='mars'?65:50)
              pixels.data[out+2]=source.data[spot+2]*light[i]+haze[i]*(key==='mars'?29:88)
            }
            pen.putImageData(pixels,0,0)
          }
          ctx.drawImage(target,centerX-r,centerY-r,2*r,2*r)
        }
      }
      if(!axes){
        ctx.beginPath();ctx.arc(centerX,centerY,r,0,Math.PI*2)
        ctx.strokeStyle=body.name==='Earth'?'#82ccfd77':body.name==='Moon'?'#c2c1c524':body.color+'44';ctx.lineWidth=1.15;ctx.stroke()
      }
      drawRings(true)
      label(centerX,centerY+r+27,body.name.toUpperCase(),body.color)
    }

    for(const object of farObjects) {
      const visible=system || (object.distance??0)*ratio<Math.max(w,h)*2.1
      if(!visible)continue
      const full=Array.from({length:129},(_,i)=>ephemeris(object,(object.period??0)*i/128).position)
      path(full,object.color+'46')
      const [x,y]=project(ephemeris(object,session.clock).position)
      ctx.beginPath();ctx.arc(x,y,system?3.5:5,0,Math.PI*2);ctx.fillStyle=object.color;ctx.fill();label(x,y,object.name,object.color)
      if(system)planetMarker.current.push({x,y,name:object.name})
    }
    if(!system){
      for(const vessel of session.ships.filter(v=>v.primary===body.name && !['impact','ready'].includes(v.status))){
        const color=colors[vessel.kind]
        function above(points:Vector[]){
          return points.map(p=>norm(p)<body.radius?scale(unit(p),body.radius):p)
        }
        const directFlight=vessel.kind==='ship'&&vessel.config.earthDestination==='Indian Ocean'&&vessel.status!=='orbit'
        if(showTrajectory&&(vessel.kind==='ship'||vessel.status==='flight')) {
          const trace=directFlight
            ? [vessel.position,...(vessel.landingTrack??[]).filter(point=>point.at>session.clock)
              .map(point=>pointOnBody(body,point.latitude,point.longitude,point.at,point.altitude))]
            : orbitPoints(vessel.position,vessel.velocity,body)
          path(above(trace),color+(vessel.id===craft.id?'75':'29'),[],true)
          path(above(trace),color+(vessel.id===craft.id?'e0':'77'),[],false)
        }
        const [x,y,z]=project(vessel.position)
        if(x>=0&&x<=w&&y>=0&&y<=h && (z>=0||Math.hypot(x-centerX,y-centerY)>r)){
          ctx.beginPath();ctx.arc(x,y,4.5,0,Math.PI*2);ctx.fillStyle=color;ctx.fill()
          label(x,y,vessel.name,color);marker.current.push({x,y,id:vessel.id})
        }
        if(showTrajectory&&!directFlight&&vessel.burn&&vessel.id===craft.id){
          const state=coast(vessel.position,vessel.velocity,body,Math.max(0,vessel.burn.at-session.clock))
          path(above(orbitPoints(state.position,plus(state.velocity,vessel.burn.remaining),body)),'#f6a07ad0',[3,5])
          const [x,y]=project(state.position)
          ctx.fillStyle='#f6a07a';ctx.fillRect(x-3,y-3,6,6)
          label(x,y,'BURN NODE','#f6a07a')
        }
        if(showTrajectory&&vessel.id===craft.id&&vessel.status==='orbit'){
          const o=elements(vessel.position,vessel.velocity,body)
          if(o.eccentricity>.00003&&o.eccentricity<1){
            const dn=unit(o.eccentricityVector)
            for(const [name,alt,sign] of [['PE',o.periapsis,1],['AP',o.apoapsis,-1]] as const){
              const [x,y]=project(scale(dn,(body.radius+alt)*sign));label(x,y,name+' '+Math.round(alt/1000)+' km','#a7c9eb')
            }
          }
        }
      }
    }
  },[craft,session.clock,system,focus,redraw,session.ships,showTrajectory])

  return <div className="orbital-map">
    <canvas ref={canvas} aria-label="Interactive orbital map. Drawn trajectories and maneuver predictions."
      onPointerDown={e=>{
        e.currentTarget.setPointerCapture(e.pointerId)
        if(!mapPointers.current.size)drag.current.moved=false
        else drag.current.moved=true
        mapPointers.current.set(e.pointerId,{x:e.clientX,y:e.clientY})
      }}
      onPointerMove={e=>{
        const previous=mapPointers.current.get(e.pointerId)
        if(!previous)return
        const distance=pinchDistance()
        const dx=e.clientX-previous.x,dy=e.clientY-previous.y
        if(Math.abs(dx)+Math.abs(dy)<1)return
        drag.current.moved=true
        mapPointers.current.set(e.pointerId,{x:e.clientX,y:e.clientY})
        if(distance>0){zoom(pinchDistance()/distance);return}
        if(mapPointers.current.size!==1)return
        camera.current.yaw+=dx*.006
        camera.current.pitch=clamp(camera.current.pitch+dy*.006,-1.5,1.5);refresh()
      }}
      onLostPointerCapture={e=>mapPointers.current.delete(e.pointerId)}
      onPointerUp={e=>{
        if(drag.current.moved)return
        const rect=e.currentTarget.getBoundingClientRect(),x=e.clientX-rect.left,y=e.clientY-rect.top
        if(system){
          const planet=planetMarker.current.find(v=>Math.hypot(x-v.x,y-v.y)<13)
          if(planet){setSystem(false);setFocus(planet.name);camera.current.zoom=1;refresh()}
          return
        }
        const object=marker.current.find(v=>Math.hypot(x-v.x,y-v.y)<14)
        if(object){onCraft(object.id);return}
        const p=projector.current
        if(!p||focus!==craft.primary)return
        const rx=(x-p.cx)/p.r,ry=(p.cy-y)/p.r,bias=rx*rx+ry*ry
        if(bias>1)return
        const spot=plus(plus(scale(p.x,rx),scale(p.y,ry)),scale(p.h,Math.sqrt(1-bias)))
        const angle=(Math.atan2(spot[1],spot[0]) - bodyFor(craft).rotation*session.clock)*180/Math.PI
        onGround(Math.asin(spot[2])*180/Math.PI,((angle%360+540)%360)-180)
      }}
      onWheel={e=>zoom(Math.exp(-e.deltaY*.0011))}/>
    <div className="map-title"><Crosshair size={16}/>{system?'SOLAR SYSTEM':focus.toUpperCase()+' ORBITAL MAP'}<small>{system?'Planet distances compressed · click to inspect':'Drag to rotate · scroll to zoom'}</small></div>
    <div className="map-tools">
      <button onClick={()=>{setSystem(!system);camera.current.zoom=1;refresh()}}><Orbit size={15}/>{system?'Local view':'Solar System'}</button>
      {!system&&<select aria-label="Focus body" value={focus} onChange={e=>{setFocus(e.target.value);camera.current.zoom=1;refresh()}}>{Object.keys(bodies).map(name=><option key={name}>{name}</option>)}</select>}
      {!system&&<button aria-pressed={showTrajectory} aria-label="Map trajectory overlay" title="Map trajectory overlay" onClick={toggleTrajectory}><Orbit size={15}/></button>}
      <button aria-label="Zoom map out" onClick={()=>zoom(.78)}><Minus size={15}/></button>
      <button aria-label="Zoom map in" onClick={()=>zoom(1.28)}><Plus size={15}/></button>
      <button aria-label="Reset map camera" onClick={()=>{camera.current={yaw:-.26,pitch:.32,zoom:1};refresh()}}><RotateCcw size={15}/></button>
    </div>
  </div>
}
