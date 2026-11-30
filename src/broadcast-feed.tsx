import {useEffect,useRef} from 'react'
import {createScene} from './scene'
import type {Craft} from './session'
import earth from './assets/earth/global.webp'

export function RecoveryFeed({booster}:{booster:Craft}){
  const canvas=useRef<HTMLCanvasElement>(null)
  const scene=useRef<ReturnType<typeof createScene>|null>(null)
  useEffect(()=>{
    scene.current=createScene(canvas.current!)
    return ()=>{scene.current?.dispose();scene.current=null}
  },[])
  useEffect(()=>{
    scene.current?.draw(booster,booster.phase==='Landing burn'?'Tracking':'Grid fin','Low',.1,true)
  },[booster,booster.elapsed])
  return <aside className="recovery-feed"><canvas ref={canvas} aria-label="Live Super Heavy recovery camera"/><span>SUPER HEAVY · {booster.phase}</span></aside>
}

// Reuse the satellite image for a small orthographic globe. Only the visible
// hemisphere is sampled, and the longitude wraps at the antimeridian.
let surface:Promise<ImageData>|undefined
function globeSurface(){
  return surface??=new Promise<ImageData>((resolve,reject)=>{
    const img=new Image()
    img.onload=()=>{
      const c=document.createElement('canvas')
      c.width=720;c.height=360
      const ctx=c.getContext('2d')!
      ctx.drawImage(img,0,0,c.width,c.height)
      resolve(ctx.getImageData(0,0,c.width,c.height))
    }
    img.onerror=()=>{surface=undefined;reject(new Error('Earth image unavailable'))}
    img.src=earth
  })
}
export function CoastLocator({latitude,longitude}:{latitude:number;longitude:number}){
  const canvas=useRef<HTMLCanvasElement>(null)
  const lat=Math.round(latitude*2)/2, lon=Math.round(longitude*2)/2
  useEffect(()=>{
    let cancelled=false
    globeSurface().then(map=>{
      const ctx=canvas.current?.getContext('2d')
      if(!ctx||cancelled)return
      const r=60, n=128, out=ctx.createImageData(n,n),rad=Math.PI/180
      const center=lat*.75*rad,meridian=(lon-21)*rad
      const c=Math.cos(center),s=Math.sin(center)
      for(let y=0;y<n;y++)for(let x=0;x<n;x++){
        const east=(x+.5-n/2)/r,north=(n/2-y-.5)/r
        const depth=1-east*east-north*north
        if(depth<0)continue
        const z=Math.sqrt(depth)
        const phi=Math.asin(Math.max(-1,Math.min(1,north*c+z*s)))
        const lambda=meridian+Math.atan2(east,z*c-north*s)
        const mx=((Math.floor((lambda/(2*Math.PI)+.5)*map.width)%map.width)+map.width)%map.width
        const my=Math.min(map.height-1,Math.floor((.5-phi/Math.PI)*map.height))
        const src=(my*map.width+mx)*4,dst=(y*n+x)*4
        const light=.56+.44*z
        for(let k=0;k<3;k++)out.data[dst+k]=map.data[src+k]*light
        out.data[dst+3]=Math.min(255,depth*r*255)
      }
      ctx.putImageData(out,0,0)
      const phi=lat*rad,delta=lon*rad-meridian
      const px=n/2+r*Math.cos(phi)*Math.sin(delta)
      const py=n/2-r*(c*Math.sin(phi)-s*Math.cos(phi)*Math.cos(delta))
      ctx.beginPath();ctx.arc(px,py,3,0,Math.PI*2)
      ctx.fillStyle='#ff9259';ctx.fill();ctx.strokeStyle='white';ctx.lineWidth=1.5;ctx.stroke()
    }).catch(()=>{})
    return ()=>{cancelled=true}
  },[lat,lon])
  return <figure className="coast-locator"><canvas ref={canvas} width="128" height="128" role="img" aria-label="Earth ground position"/>
  <figcaption>STARSHIP · {Math.abs(latitude).toFixed(1)}°{latitude<0?'S':'N'} {Math.abs(longitude).toFixed(1)}°{longitude<0?'W':'E'}</figcaption></figure>
}
