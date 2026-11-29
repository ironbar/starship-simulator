import * as T from 'three'
import { engineLayout } from './engines'
import { plumeProfile, smooth } from './flight-effects'

export type EngineJet = {
  origin: T.Vector3
  axis: T.Vector3
  radius: number
  spread: number
  mixing: number
  length: number
  power: number
  warmth: number
  rings: number
  cells: number
  seed: number
  mixed: boolean
}

// The cross-section continues to expand even when the jet is clipped by the ground.
export const jetRadiusAt=(jet:EngineJet,distance:number)=>jet.radius+distance*jet.spread

export type VehicleExhaust = { stage:T.Group; jets:EngineJet[]; elapsed:number }

const up=new T.Vector3(0,1,0)
const capacity=engineLayout.booster.length+engineLayout.ship.length+2

export function enginePlumes(layout:'booster'|'ship',active:readonly number[],power:number,meters:number,room:number,
  gimbal:T.Vector3,base:number,flip:number):EngineJet[]{
  if(power<=0||!active.length)return []
  const booster=layout==='booster'
  const profile=plumeProfile(meters,active.length,power,!booster)
  const relief=(1-profile.warmth)**1.4
  const formation=smooth(4,24,active.length)
  const individual=active.flatMap(index=>{
    const engine=engineLayout[layout][index]
    if(!engine)return []
    const steerable=engine.group==='sea'||engine.group==='gimbal'
    const axis=(steerable?gimbal:up).clone()
    // The exit streams fan out more during the powered flip. The wider
    // vacuum bells also expand sooner as ambient pressure drops.
    const splay=(.012+flip*.095+(1-profile.warmth)*.023)/Math.max(.88,Math.hypot(engine.x,engine.z))
    const outward=splay+(booster?relief*.055:0)
    axis.x-=engine.x*outward
    axis.z-=engine.z*outward
    axis.normalize()
    const expansion=engine.group==='vacuum'?1.24:1
    const length=Math.min(room,Math.min(profile.length*.72,engine.bell*(55+22*power)*expansion*(booster?1+.7*relief:1)))
    const spacing=engine.bell*(7.2+(1-profile.warmth)*3.4)
    return [{
      origin:new T.Vector3(engine.x,base-.64,engine.z),axis,
      radius:engine.bell*.94,
      spread:expansion*(booster?.032+.22*relief:.022+.10*relief),
      mixing:Infinity,length,
      power:Math.sqrt(power),warmth:profile.warmth,
      rings:profile.rings*(engine.group==='vacuum'?.53:1)*(1-formation*.48),cells:length/spacing,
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
  if(booster){
    // Estimate where neighboring shear layers meet in their shared wake.
    // Splayed or gimbaled jets take longer to overlap, or can stay separate.
    for(const [index,jet] of individual.entries()){
      for(let next=index+1;next<individual.length;next++){
        const neighbor=individual[next]
        const dx=neighbor.origin.x-jet.origin.x,dz=neighbor.origin.z-jet.origin.z
        const separation=Math.hypot(dx,dz)
        if(separation===0)continue
        const divergence=((jet.axis.x-neighbor.axis.x)*dx+(jet.axis.z-neighbor.axis.z)*dz)/separation
        const widening=jet.spread+neighbor.spread-divergence
        if(widening<=0)continue
        const overlap=Math.max(2,(separation-jet.radius-neighbor.radius)/widening)
        jet.mixing=Math.min(jet.mixing,overlap)
        neighbor.mixing=Math.min(neighbor.mixing,overlap)
      }
    }
  }
  const start=booster?Math.min(...individual.map(jet=>jet.mixing))+2:2.8+flip*6.7
  const length=Math.max(0,Math.min(room,profile.length)-start)
  if(length>1){
    const wakeOrigin=center.addScaledVector(meanAxis,-start)
    const radius=Math.max(...individual.map(jet=>{
      const section=jet.origin.clone().addScaledVector(jet.axis,-start)
      return section.distanceTo(wakeOrigin)+jetRadiusAt(jet,start)
    }))
    // The merged wake starts inside the ring of jets and carries their combined
    // silhouette downstream as the individual shock cells lose definition.
    const wake={
      origin:wakeOrigin,axis:meanAxis,
      radius:Math.max(1.2,radius)*(booster?1.12:1),spread:booster?.036+.22*relief:.010+.058*relief,
      mixing:booster?0:Infinity,length,
      power:Math.sqrt(power)*(.76+.20*formation)*(1-.70*flip),
      warmth:profile.warmth,rings:0,cells:0,seed:44,mixed:true,
    }
    if(booster)individual.push(wake)
    else individual.unshift(wake)
  }
  return individual
}

export function makePlumeMesh(){
  const geometry=new T.PlaneGeometry(2,1,8,6)
  geometry.translate(0,-.5,0)
  const parameters=new T.InstancedBufferAttribute(new Float32Array(capacity*4),4)
  const shape=new T.InstancedBufferAttribute(new Float32Array(capacity*4),4)
  geometry.setAttribute('plumeParameters',parameters)
  geometry.setAttribute('plumeShape',shape)
  const material=new T.ShaderMaterial({
    transparent:true,depthWrite:false,side:T.DoubleSide,toneMapped:false,
    uniforms:{clock:{value:0}},
    vertexShader:`
      attribute vec4 plumeParameters;
      attribute vec4 plumeShape;
      varying vec2 plumeUV;
      varying vec4 params;
      varying vec4 shape;
      void main(){
        plumeUV=uv; params=plumeParameters; shape=plumeShape;
        // Give an axial camera a curved cross-section to look into.
        // A flat ribbon collapses to a line when viewed along the stream.
        mat4 modelView=modelViewMatrix*instanceMatrix;
        vec3 local=position;
        vec3 eye=normalize(-modelView[3].xyz);
        float axial=smoothstep(.65,.98,abs(dot(eye,normalize(modelView[1].xyz))));
        float width=length(modelView[0].xyz)*mix(shape.z,1.,1.-uv.y);
        local.z+=axial*width*.65*(1.-position.x*position.x);
        gl_Position=projectionMatrix*modelView*vec4(local,1.);
      }`,
    fragmentShader:`
      varying vec2 plumeUV;
      varying vec4 params;
      varying vec4 shape;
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
        float overlap=(1.-mixed)*smoothstep(shape.w,shape.w+.29,t);
        float wake=mixed*(1.-step(1.,shape.w));
        float radius=mix(shape.z,1.,t);
        float radial=1.6*x/radius;
        float eddy=noise2(vec2(radial*4.+seed,t*18.-flow));
        float roll=noise2(vec2(radial*3.+seed,t*9.-flow*.55));
        float filaments=noise2(vec2(radial*12.+seed+roll*4.,t*37.-flow*2.3));
        float sway=(roll-.5)*smoothstep(.02,.58,t)*mix(.22,.76,mixed);
        float roughness=(filaments-.5)*.40*smoothstep(.04,.60,t);
        float wakeErosion=wake*(roll-.5)*smoothstep(.035,.32,t);
        float u=abs(radial+sway)/(1.+roughness+wakeErosion*.82);
        float veil=exp(-2.3*u*u)*(1.-smoothstep(.68,1.28,u));
        float axis=exp(-mix(9.,5.,overlap)*u*u);
        float phase=t*params.w*(1.-.18*t)+.51+sin(seed*2.7)*.19+(eddy-.5)*.17;
        float cell=abs(fract(phase)-.5)*2.;
        float diamond=.07+.32*cell;
        float edge=abs(abs(radial+sway*.30)-diamond);
        float antialias=1.-smoothstep(.40,1.1,fwidth(phase));
        float shock=(exp(-edge*edge*210.)*.57+exp(-cell*cell*18.)*axis)*
          params.z*antialias*smoothstep(.015,.08,t)*(1.-smoothstep(.57,.91,t))*(1.-mixed)*(1.-overlap*.80);
        float envelope=(1.-smoothstep(.24,.99,t+(eddy-.5)*.12));
        float merge=mix(1.,smoothstep(0.,mix(.19,mix(.035,.055,params.y),wake),t),mixed);
        vec3 violet=vec3(.69,.60,1.);
        vec3 pink=vec3(1.,.41,.63);
        vec3 hue=mix(violet,pink,smoothstep(.10,.72,t)*.72+filaments*.22);
        float rim=smoothstep(.44,1.12,u)*smoothstep(.28,.87,t);
        hue=mix(hue,vec3(1.,.43,.20),rim*params.y*(.20+.65*eddy));
        float nearExit=1.-smoothstep(.008,.20,t);
        // Advect oblique shear filaments across the merged column. Their
        // contrast grows downstream of the distinct nozzle streams.
        float shear=noise2(vec2(radial*4.6+roll*2.,t*32.-flow-.9*abs(radial)));
        float knots=.5+.5*cos(30.*t-3.5*abs(radial)+2.8*roll);
        float turbulentHeat=smoothstep(.24,.79,.38*shear+.32*filaments+.30*knots);
        float dilution=smoothstep(.22,.88,t)*(1.-params.y);
        hue=mix(hue,vec3(.55,.83,1.),(1.-params.y)*(1.-mixed)*(1.-smoothstep(.15,.80,t))*.90);
        hue=mix(hue,vec3(1.,.48,.27),wake*smoothstep(.16,.67,t)*(.30+.70*shear)*smoothstep(.15,.89,u));
        hue=mix(hue,vec3(1.,.58,.48),wake*params.y*turbulentHeat*.40);
        float hotCore=axis*(.29+.54*nearExit+mixed*.18)+shock*.60;
        vec3 emission=mix(hue,vec3(1.,.96,1.),clamp(hotCore+wake*turbulentHeat*.58*(1.-smoothstep(.3,1.15,u)),0.,1.));
        float opacity=params.x*envelope*merge*
          (veil*(.42+.27*eddy+.20*filaments+wake*.58)+axis*(nearExit*.30+mixed*.26)+shock*.39)*
          (1.-overlap*mix(.43,.80,params.y))*(1.-wake*dilution*.53)*mix(1.,.55+.64*turbulentHeat,wake);
        if(wake>.5){
          // The merged booster exhaust fills the cross-section. Carry broad
          // eddies downstream at a slower rate than the nozzle filaments.
          float drift=noise2(vec2(t*9.-clock*1.8,17.));
          float r=radial+(drift-.5)*smoothstep(.03,.65,t)*.58;
          float billow=noise2(vec2(r*3.+drift,t*24.-clock*4.));
          float detail=noise2(vec2(r*8.+2.*billow,t*54.-clock*9.));
          float grain=.68*billow+.32*detail;
          float edgeRadius=.90+(grain-.5)*(.25+.60*t);
          float crossFade=1.-smoothstep(edgeRadius*.37,edgeRadius*1.30,abs(r));
          float hot=(1.-smoothstep(.28,1.13,abs(r)))*smoothstep(.18,.83,grain);
          vec3 shell=mix(vec3(.78,.52,.91),vec3(1.,.49,.36),smoothstep(.05,.80,t));
          emission=mix(shell,vec3(1.,.80,.91),hot*.91);
          opacity=params.x*merge*crossFade*(.60+.39*grain)*
                  (1.-smoothstep(.36,.99,t+(grain-.5)*.18));
        }else if(mixed<.5&&shape.w<1.){
          opacity*=1.-.78*overlap;
        }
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
        const endRadius=jetRadiusAt(jet,jet.length)
        billboarding.scale.set(endRadius*1.6,jet.length,1)
        billboarding.updateMatrix()
        mesh.setMatrixAt(index,billboarding.matrix)
        parameters.setXYZW(index,jet.power,jet.warmth,jet.rings,jet.cells)
        shape.setXYZW(index,jet.seed,Number(jet.mixed),jet.radius/endRadius,Math.min(1.5,jet.mixing/jet.length))
      }
      mesh.instanceMatrix.needsUpdate=parameters.needsUpdate=shape.needsUpdate=true
    },
  }
}
