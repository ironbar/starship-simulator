import * as T from 'three'
import { engineLayout } from './engines'
import { plumeProfile, smooth } from './flight-effects'

export type EngineJet = {
  origin: T.Vector3
  axis: T.Vector3
  width: number
  length: number
  power: number
  warmth: number
  rings: number
  cells: number
  seed: number
  mixed: boolean
}

export type VehicleExhaust = { stage:T.Group; jets:EngineJet[]; elapsed:number }

const up=new T.Vector3(0,1,0)
const capacity=engineLayout.booster.length+engineLayout.ship.length+2

export function enginePlumes(layout:'booster'|'ship',active:readonly number[],power:number,meters:number,room:number,
  gimbal:T.Vector3,base:number,flip:number):EngineJet[]{
  if(power<=0||!active.length)return []
  const profile=plumeProfile(meters,active.length,power,layout==='ship')
  const individual=active.flatMap(index=>{
    const engine=engineLayout[layout][index]
    if(!engine)return []
    const steerable=engine.group==='sea'||engine.group==='gimbal'
    const axis=(steerable?gimbal:up).clone()
    // The exit streams fan out more during the powered flip. The wider
    // vacuum bells also expand sooner as ambient pressure drops.
    const splay=(.012+flip*.095+(1-profile.warmth)*.023)/Math.max(.88,Math.hypot(engine.x,engine.z))
    axis.x-=engine.x*splay
    axis.z-=engine.z*splay
    axis.normalize()
    const expansion=engine.group==='vacuum'?1.24:1
    const length=Math.min(room,Math.min(profile.length*.72,engine.bell*(55+22*power)*expansion))
    const spacing=engine.bell*(7.2+(1-profile.warmth)*3.4)
    return [{
      origin:new T.Vector3(engine.x,base-.64,engine.z),axis,
      width:engine.bell*1.80*expansion,length,
      power:Math.sqrt(power),warmth:profile.warmth,
      rings:profile.rings*(engine.group==='vacuum'?.53:1),cells:length/spacing,
      seed:index+1,mixed:false,
    }]
  })
  if(individual.length<2)return individual
  const center=new T.Vector3(),meanAxis=new T.Vector3()
  for(const jet of individual){
    center.add(jet.origin)
    meanAxis.add(jet.axis)
  }
  center.divideScalar(individual.length)
  meanAxis.normalize()
  // Overlapping shear layers feed the diffuse downstream plume. Keep the
  // individual jets readable by delaying that blend when the axes splay.
  const start=2.8+flip*6.7
  const length=Math.max(0,Math.min(room,profile.length)-start)
  if(length>1){
    const radius=Math.max(...individual.map(jet=>jet.origin.distanceTo(center)+jet.width*.46))
    individual.unshift({
      origin:center.addScaledVector(meanAxis,-start),axis:meanAxis,width:Math.max(1.2,radius)*1.5,
      length,power:Math.sqrt(power)*(.76+.20*smooth(2,18,active.length))*(1-.70*flip),
      warmth:profile.warmth,rings:0,cells:0,seed:44,mixed:true,
    })
  }
  return individual
}

export function makePlumeMesh(){
  const geometry=new T.PlaneGeometry(2,1)
  geometry.translate(0,-.5,0)
  const parameters=new T.InstancedBufferAttribute(new Float32Array(capacity*4),4)
  const shape=new T.InstancedBufferAttribute(new Float32Array(capacity*2),2)
  geometry.setAttribute('plumeParameters',parameters)
  geometry.setAttribute('plumeShape',shape)
  const material=new T.ShaderMaterial({
    transparent:true,depthWrite:false,side:T.DoubleSide,toneMapped:false,
    uniforms:{clock:{value:0}},
    vertexShader:`
      attribute vec4 plumeParameters;
      attribute vec2 plumeShape;
      varying vec2 plumeUV;
      varying vec4 params;
      varying vec2 shape;
      void main(){
        plumeUV=uv; params=plumeParameters; shape=plumeShape;
        gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
      }`,
    fragmentShader:`
      varying vec2 plumeUV;
      varying vec4 params;
      varying vec2 shape;
      uniform float clock;

      float hash(vec2 p){
        return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));
      }
      float noise2(vec2 p){
        vec2 cell=floor(p),f=fract(p);
        f=f*f*(3.-2.*f);
        return mix(mix(hash(cell),hash(cell+vec2(1,0)),f.x),
                   mix(hash(cell+vec2(0,1)),hash(cell+vec2(1,1)),f.x),f.y);
      }
      void main(){
        float t=1.-plumeUV.y, x=2.*plumeUV.x-1.;
        float seed=shape.x, mixed=shape.y;
        float flow=clock*6.;
        float eddy=noise2(vec2(x*4.+seed,t*20.-flow));
        float filaments=noise2(vec2(x*12.+seed,t*42.-flow*2.3));
        float sway=(eddy-.5)*smoothstep(.02,.9,t)*mix(.24,.5,mixed);
        float radius=mix(.48+smoothstep(.18,.84,t)*.26,.64+smoothstep(.05,.72,t)*.29,mixed);
        float u=abs(x+sway)/(radius+(filaments-.5)*.24*smoothstep(.15,.82,t));
        float veil=exp(-3.4*u*u)*(1.-smoothstep(.78,1.18,u));
        float axis=exp(-11.*u*u);
        float phase=t*params.w*(1.-.18*t)+.51+sin(seed*2.7)*.09+(eddy-.5)*.17;
        float cell=abs(fract(phase)-.5)*2.;
        float diamond=.07+.32*cell;
        float edge=abs(abs(x+sway*.30)-diamond);
        float antialias=1.-smoothstep(.40,1.1,fwidth(phase));
        float shock=(exp(-edge*edge*210.)*.57+exp(-cell*cell*18.)*axis)*
          params.z*antialias*smoothstep(.015,.08,t)*(1.-smoothstep(.57,.91,t))*(1.-mixed);
        float envelope=(1.-smoothstep(.24,.99,t+(eddy-.5)*.12));
        float merge=mix(1.,smoothstep(.0,.21,t),mixed);
        vec3 violet=vec3(.66,.52,1.);
        vec3 pink=vec3(1.,.48,.76);
        vec3 hue=mix(violet,pink,smoothstep(.10,.72,t)*.72+filaments*.22);
        float rim=smoothstep(.44,1.12,u)*smoothstep(.28,.87,t);
        hue=mix(hue,vec3(1.,.43,.20),rim*params.y*(.20+.65*eddy));
        float nearExit=1.-smoothstep(.008,.20,t);
        vec3 emission=mix(hue,vec3(1.,.96,1.),clamp(axis*(.38+.62*nearExit+mixed*(.41*eddy+.17))+shock*.83,0.,1.));
        float opacity=params.x*envelope*merge*(veil*(.43+.31*eddy+.23*filaments)+axis*(nearExit*.34+mixed*.26)+shock*.46);
        gl_FragColor=vec4(emission,clamp(opacity,0.,1.));
      }`,
  })
  const mesh=new T.InstancedMesh(geometry,material,capacity)
  mesh.frustumCulled=false
  mesh.count=0
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
  parameters.setUsage(T.DynamicDrawUsage)
  shape.setUsage(T.DynamicDrawUsage)
  const billboarding=new T.Object3D()
  const localEye=new T.Vector3(), lateral=new T.Vector3(), inverse=new T.Quaternion()
  const roll=new T.Quaternion()
  return {
    mesh,
    update(exhaust:VehicleExhaust,cameraPosition:T.Vector3){
      mesh.count=exhaust.jets.length
      material.uniforms.clock.value=exhaust.elapsed
      inverse.copy(exhaust.stage.quaternion).invert()
      localEye.copy(cameraPosition).sub(exhaust.stage.position).applyQuaternion(inverse)
      for(const [index,jet] of exhaust.jets.entries()){
        billboarding.position.copy(jet.origin)
        billboarding.quaternion.setFromUnitVectors(up,jet.axis)
        lateral.copy(localEye).sub(jet.origin).applyQuaternion(inverse.copy(billboarding.quaternion).invert())
        billboarding.quaternion.multiply(roll.setFromAxisAngle(up,Math.atan2(lateral.x,lateral.z)))
        billboarding.scale.set(jet.width,jet.length,1)
        billboarding.updateMatrix()
        mesh.setMatrixAt(index,billboarding.matrix)
        parameters.setXYZW(index,jet.power,jet.warmth,jet.rings,jet.cells)
        shape.setXY(index,jet.seed,Number(jet.mixed))
      }
      mesh.instanceMatrix.needsUpdate=parameters.needsUpdate=shape.needsUpdate=true
    },
  }
}
