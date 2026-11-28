import * as T from 'three'
import { clamp } from './physics'
import type { Craft } from './session'

export const smooth=(a:number,b:number,x:number)=>{
  const t=clamp((x-a)/(b-a),0,1)
  return t*t*(3-2*t)
}

export function padSequence(craft:Craft) {
  if(craft.kind!=='stack'||craft.phase==='Waiting for launch window')return {vent:0,water:0,arms:1,t:0}
  const phase=craft.status
  const t=phase==='ready'?-12:phase==='countdown'?-craft.countdown-1.65:phase==='ignition'?craft.ignitionTime-1.65:craft.flightTime
  const before=phase==='ready'||phase==='countdown'||phase==='ignition'
  const vent=before?.75:1-smooth(0,9,t)
  const water=phase==='ready'?0:smooth(-8,-5,t)*(1-smooth(12,28,t))
  const arms=phase==='ready'?.34:.34+.66*smooth(-6,-.35,t)
  return {vent,water,arms,t}
}

export function plumeProfile(altitude:number,engines:number,power:number,ship:boolean) {
  const ambient=Math.exp(-Math.max(0,altitude)/7800)
  const booster=engines>16
  const width=booster?8.4:ship&&engines>=6?7.2:engines>=10?5:engines===3?3.8:2
  const expansion=1-ambient
  const rings=engines>0?Math.exp(-Math.max(0,altitude)/42000):0
  return {
    width:width*(1+expansion*.34),
    spread: .98+expansion*(ship?1.7:.88),
    rings,
    length:(booster?197:ship&&engines>=6?116:engines>=10?95:58)*(.62+power*.38)*(1+expansion*.30),
    warmth:ambient,
  }
}

export function smokeTexture(tint=[1,1,1]) {
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=128
  const ctx=canvas.getContext('2d')!
  const image=ctx.createImageData(128,128)
  const hash=(a:number,b:number)=>{const v=Math.sin(a*127.1+b*311.7)*43758.5453;return v-Math.floor(v)}
  function noise(x:number,y:number) {
    const a=Math.floor(x),b=Math.floor(y),u=smooth(0,1,x-a),v=smooth(0,1,y-b)
    return ((1-u)*hash(a,b)+u*hash(a+1,b))*(1-v)+((1-u)*hash(a,b+1)+u*hash(a+1,b+1))*v
  }
  function density(x:number,y:number){
    const f=noise(x*7+6,y*7-5)*.47+noise(x*15-9,y*15+5)*.25+noise(x*31,y*31+4)*.12+noise(x*65,y*65)*.06
    return smooth(1.04,.24,Math.hypot(x,y)+.6*(.45-f))*smooth(.19,.61,f)*1.36
  }
  for(let y=0;y<128;y++)for(let x=0;x<128;x++){
    const u=(x+.5)/64-1,v=(y+.5)/64-1
    const d=density(u,v)
    const light=clamp(.55+(.55-v*.27)+(d-density(u-.045,v-.047))*.41,.43,1)
    const i=(y*128+x)*4
    image.data[i]=255*light*tint[0];image.data[i+1]=251*light*tint[1];image.data[i+2]=245*light*tint[2]
    image.data[i+3]=clamp(d,0,.91)*255
  }
  ctx.putImageData(image,0,0)
  const texture=new T.CanvasTexture(canvas)
  texture.colorSpace=T.SRGBColorSpace
  return texture
}

export function condensationStrength(craft:Craft,mach:number,height:number) {
  if(craft.kind!=='stack'||craft.status!=='flight'||craft.throttle<.05)return 0
  const humidity=1-smooth(10500,17000,height)
  const transonic=smooth(.75,.93,mach)*(1-smooth(1.32,2.12,mach))
  const pressure=smooth(7800,23500,craft.q)
  return humidity*transonic*pressure
}

export const sprayPressure=(seconds:number)=>smooth(-7.8,-4.3,seconds)*(1-smooth(8,13,seconds))

export function waterDropletTexture() {
  const canvas=document.createElement('canvas')
  canvas.width=32;canvas.height=96
  const context=canvas.getContext('2d')!
  context.translate(16,47)
  context.scale(4,35)
  const highlights=context.createRadialGradient(-.15,-.1,0,0,0,1)
  highlights.addColorStop(0,'#f7ffff')
  highlights.addColorStop(.27,'#def7ffd8')
  highlights.addColorStop(.68,'#97c7e075')
  highlights.addColorStop(1,'#8fbfd900')
  context.fillStyle=highlights
  context.fillRect(-1,-1,2,2)
  const texture=new T.CanvasTexture(canvas)
  texture.colorSpace=T.SRGBColorSpace
  return texture
}
