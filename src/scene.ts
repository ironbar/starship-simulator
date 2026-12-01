import * as T from 'three'
import { bodyFor, catchPinHeight, catchRailHeight, earthRouteTarget, pointOnBody, shipCatchHeight, shipCatchPinHeight, shipTowerLongitude, type Craft } from './session'
import { condensationStrength, padSequence, smooth, smokeTexture, sprayPressure, waterDropletTexture } from './flight-effects'
import { createPlanetBackdrop, solarDirection, type PlanetFrame } from './planet-view'
import { bodies, ephemeris } from './orbit'
import { coordinates } from './geography'
import { prefetchLandingImagery } from './earth-image'
import { terrainLayers } from './terrain-layer'
import { createLunarTerrain } from './lunar-terrain'
import { createStarshipSkin } from './starship-skin'
import { engineLayout } from './engines'
import { enginePlumes, makePlumeMesh, type VehicleExhaust } from './engine-plume'
import { createTrajectoryRenderer, type TrajectoryOverlay } from './flight-trajectory'
import { makeLaunchSteam } from './launch-steam'
import { createSoftwareRenderer } from './software-renderer'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { dot, cross, hotStageShipThrottle, unit, scale, minus, plus, norm, rad, siteFrame, telemetry, turnTowards, vehicle, type Vector } from './physics'

export const cameras = ['Drone', 'Ground', 'Chase', 'Tracking', 'Tower', 'Aft', 'Flap', 'Grid fin', 'Staging', 'Nose', 'Sun', 'Earth', 'Moon', 'Broadcast'] as const
export type CameraView = typeof cameras[number]
export const qualityLevels = ['Low', 'Medium', 'High'] as const
export type QualityLevel = typeof qualityLevels[number]
export type Quality = 'Auto' | QualityLevel
const companionRenderRange=19_000
const UP = new T.Vector3(0, 1, 0)
const delugeAmber = new T.Color('#ff9c51')
const warmSteam = new T.Color('#ffc98f')
const sunVector = new T.Vector3(.6,.45,.5).normalize()
const noise = /* glsl */`
float hash(vec2 p) { return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453123); }
float noise(vec2 p) {
  vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}
float fbm(vec2 p) {
  float v=.51*noise(p);
  p=mat2( .8,-.6,.6,.8)*p*2.03; v+=.26*noise(p);
  p=mat2( .8,-.6,.6,.8)*p*2.07; v+=.13*noise(p);
  p=mat2( .8,-.6,.6,.8)*p*2.04; v+=.065*noise(p);
  return v+.032*noise(p*2.02);
}
`
const steel = new T.MeshStandardMaterial({ color: 0xb8bdc1, metalness: .85, roughness: .3 })
const rim = new T.MeshStandardMaterial({ color: 0x7c8994, metalness: .66, roughness: .42 })
const shield = new T.MeshStandardMaterial({ color: 0x2c303a, metalness: .23, roughness: .68 })
const towerSteel = new T.MeshStandardMaterial({ color: 0x46515c, metalness: .48, roughness: .56 })
const concrete = new T.MeshStandardMaterial({ color: 0x656764, roughness: .91 })
const firingCore=new T.MeshStandardMaterial({color:0xffe2b7,emissive:0xffe7da,emissiveIntensity:4.5,side:T.DoubleSide})
const amber = new T.MeshStandardMaterial({ color: 0xf6a76e, emissive: 0xff8641, emissiveIntensity: 1.5 })

// Position survives mesh batching, so the tile courses follow the hull in every camera.
for (const material of [steel,shield]) {
  const tiles=material===shield
  material.customProgramCacheKey=()=>tiles?'thermal-tiles':'rolled-steel'
  material.onBeforeCompile=shader=>{
    shader.vertexShader='varying vec3 hullPoint;\n'+shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\nhullPoint=position;')
    shader.fragmentShader='varying vec3 hullPoint;\n'+noise+shader.fragmentShader.replace('#include <color_fragment>',
      `#include <color_fragment>
      float sector=atan(hullPoint.z,hullPoint.x)*4.5;
      `+(tiles?`
      vec2 course=vec2(sector*3.2+hullPoint.y*.12,hullPoint.y*4.05);
      course.x+=mod(floor(course.y),2.)*.5;
      vec2 edge=abs(fract(course)-.5);
      float seam=1.-smoothstep(.455,.49,max(edge.x,edge.y));
      float tileDetail=hash(floor(course));
      diffuseColor.rgb*=mix(1.,.68+seam*.28+tileDetail*.14,1.-smoothstep(.07,.22,length(fwidth(course))));
      `:`
      float mill=fbm(vec2(sector*5.,hullPoint.y*.45));
      float weld=exp(-pow((fract(hullPoint.y/1.84+.49)-.5)*27.,2.));
      diffuseColor.rgb*=(.94+mill*.16)*(1.-weld*.105);
      `))
  }
}

function add(group: T.Group, shape: T.BufferGeometry, material: T.Material | T.Material[], x: number, y: number, z: number) {
  const mesh = new T.Mesh(shape, material)
  mesh.position.set(x, y, z)
  group.add(mesh)
  return mesh
}
function box(group: T.Group, material: T.Material, x: number, y: number, z: number, w: number, h: number, d: number) {
  return add(group, new T.BoxGeometry(w, h, d), material, x, y, z)
}
function cylinder(group: T.Group, material: T.Material, x: number, y: number, z: number, r: number, h: number, n = 40) {
  return add(group, new T.CylinderGeometry(r, r, h, n), material, x, y, z)
}
function beam(group: T.Group, material: T.Material, a: number[], b: number[], width: number) {
  const A = new T.Vector3(...a), B = new T.Vector3(...b)
  const mid = A.clone().lerp(B, .5)
  const mesh = box(group, material, mid.x, mid.y, mid.z, width, A.distanceTo(B), width)
  mesh.quaternion.setFromUnitVectors(UP, B.sub(A).normalize())
}

function batch(group: T.Group) {
  const buckets = new Map<T.Material, T.BufferGeometry[]>()
  for (const part of [...group.children]) {
    if (!(part instanceof T.Mesh) || Array.isArray(part.material)) continue
    part.updateMatrix()
    const bucket = buckets.get(part.material) ?? []
    const geometry = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry
    if (geometry !== part.geometry) part.geometry.dispose()
    bucket.push(geometry.applyMatrix4(part.matrix))
    buckets.set(part.material, bucket)
    group.remove(part)
  }
  for (const [material, geometries] of buckets) {
    const merged = mergeGeometries(geometries)
    group.add(new T.Mesh(merged, material))
    for (const geometry of geometries) geometry.dispose()
  }
}

function makePad(recovery=false) {
  const pad = new T.Group()
  box(pad, concrete, 15, .57, 0, 52, 1.1, 38)
  if(!recovery){
    cylinder(pad, towerSteel, 0, 14.25, 0, 9.4, 2.8)
    cylinder(pad, rim, 0, 15.7, 0, 7.6, .57)
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3
      beam(pad, towerSteel, [11 * Math.cos(a), .4, 11 * Math.sin(a)], [7.1 * Math.cos(a+.1), 14, 7.1 * Math.sin(a+.1)], 2.9)
    }
    for (let i = 0; i < 13; i++) {
      const angle = i * Math.PI / 6.5
      box(pad, amber, Math.cos(angle) * 9.1, 15.65, Math.sin(angle) * 9.1, .4, .18, .4)
    }
  }
  const x = 30
  const z = -3
  box(pad, concrete, x, 1.6, z, 20, 2.5, 19)
  for (const xOff of [-5.2, 5.2]) for (const zOff of [-5.2, 5.2]) {
    box(pad, towerSteel, x + xOff, 68, z + zOff, 1.02, 133, 1.02)
  }
  for (let y = 7; y < 130; y += 8.7) {
    for (const off of [-5.2, 5.2]) {
      beam(pad, towerSteel, [x - 5.2, y, z + off], [x + 5.2, y, z + off], .58)
      beam(pad, towerSteel, [x - 5.2, y, z + off], [x + 5.2, y + 8.7, z + off], .43)
      beam(pad, towerSteel, [x + 5.2, y, z + off], [x - 5.2, y + 8.7, z + off], .37)
      beam(pad, towerSteel, [x + off, y, z - 5.2], [x + off, y, z + 5.2], .58)
      beam(pad, towerSteel, [x + off, y, z - 5.2], [x + off, y + 8.7, z + 5.2], .43)
    }
    if (y % 3 < 1) box(pad, amber, x - 5.5, y, z + 5.4, .46, .26, .23)
  }
  box(pad, towerSteel, x, 134, z, 12, 2.6, 12)
  box(pad, rim, x + 2, 136.7, z-2, 5, 3.2, 4)
  box(pad, amber, x+4, 138.38, z-2, .45, .3, .45)
  box(pad, rim, x + 4.1, 146.1, z-2, .11, 15.2, .11)
  box(pad, rim, x - 5.4, 67, z + 4, 1, 128, 1)
  box(pad, rim, x + 5.6, 67, z + 4, .31, 128, .34)
  const arms = [-1,1].map(side=>{
    const off=side*5.25
    const arm=new T.Group()
    arm.position.set(22.9,0,off)
    cylinder(arm,rim,0,.38,0,1.15,2.05,20)
    box(arm,towerSteel,-.4,.7,0,2.8,1.4,1.55)
    beam(arm,towerSteel,[0,0,0],[-28,0,0],1.08)
    beam(arm,rim,[-2,3,0],[-27,1.3,0],.45)
    for(let j=0;j<4;j++)beam(arm,towerSteel,[-2-j*5,3-j*.4,0],[-7-j*5,0,0],.43)
    box(arm,rim,-25,.03,0,8,.26,1.22)
    box(arm,amber,-27,.65,0,.48,.26,.34)
    batch(arm)
    return arm
  })

  if(!recovery){
    for (let i = 0; i < 9; i++) {
      const tx = -79 - (i % 5) * 13
      const tz = -115 - Math.floor(i / 5) * 15
      const height = i % 3 === 0 ? 20 : 15
      cylinder(pad, steel, tx, height / 2, tz, 4.9, height, 24)
      add(pad, new T.SphereGeometry(4.9, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2), rim, tx, height, tz).scale.y = .35
      box(pad, concrete, tx, .5, tz, 12, 1, 12)
    }
    box(pad, concrete, -151, 5, -157, 44, 10, 24)
    box(pad, rim, -151, 10.3, -157, 45, .6, 25)
    for (let i=0;i<18;i++) {
      const tx = i * 11 - 107
      box(pad, towerSteel, tx, 1.4, -46, .16, 2.8, .16)
    }
    beam(pad, rim, [-108, 2.5, -46], [80, 2.5, -46], .08)
    for (const [x,z] of [[-36,37],[63,28],[62,-43],[-42,-35],[-149,-133]]) {
      box(pad, towerSteel, x, 6, z, .22, 12, .22)
      box(pad, amber, x, 12, z, .84, .3, .43)
    }
  }
  const carriage=new T.Group()
  carriage.position.y=recovery?shipCatchHeight+shipCatchPinHeight:catchRailHeight
  box(carriage,towerSteel,25.2,-.35,-1.5,6.5,2.0,16.2)
  box(carriage,rim,24.5,1.25,-1.5,3.3,.45,15.6)
  for(const side of [-1,1]){
    box(carriage,rim,25.2,-1.6,-3+side*5.2,2.4,4.9,2.2)
    beam(carriage,towerSteel,[23.2,-.2,side*5.25],[26.7,2.3,-3+side*5.2],.68)
    box(carriage,amber,21.68,-1.6,side*5.2,.47,.72,.85)
  }
  batch(carriage)
  const floodlight=new T.PointLight(0xffe1bb,0,48,2)
  floodlight.position.set(20,-2,4)
  carriage.add(...arms,floodlight)
  batch(pad)
  pad.add(carriage)
  return {pad,arms,floodlight}
}

type AeroSurface={pivot:T.Group;axis:T.Vector3;side:number;forward:boolean;grid:boolean}

function animateSurfaces(surfaces:AeroSurface[],craft:Craft,airAngle:number){
  const pressure=smooth(80,3000,craft.q)
  const command=craft.config.mode==='Autopilot'?airAngle:craft.command.yaw
  const automatic=craft.config.mode==='Autopilot'
  const pitch=automatic?(craft.aeroDeflection??0):craft.command.pitch
  const attitudeError=automatic?norm(cross(craft.forward,craft.guidance)):0
  const roll=automatic?T.MathUtils.clamp(-craft.roll*2,-1,1):craft.command.roll
  const gridAuthority=craft.kind==='booster'&&craft.status==='flight'?pressure:0
  const belly=craft.phase==='Atmospheric entry'||craft.phase==='Belly flop'?1:
    craft.phase==='Landing flip'?1-smooth(.08,.91,Math.abs(dot(craft.forward,unit(craft.position)))):0
  for(const {pivot,axis,side,forward,grid} of surfaces){
    const oscillation=Math.sin(craft.elapsed*(grid?2.2:1.45)+side+(forward?1.2:0))
    const turn=grid?gridAuthority*(command*.44*side+(forward?1:-1)*pitch*.35+roll*.34+attitudeError*.16+oscillation*.14):
      belly*side*(forward?.48:.62)+pressure*(side*pitch*(forward?.41:-.42)+command*.30+roll*.38+oscillation*(belly?.14:.018))
    pivot.quaternion.setFromAxisAngle(axis,T.MathUtils.clamp(turn,-.85,.85))
  }
}

function rigImportedSurfaces(model:T.Object3D,kind:'booster'|'ship'):AeroSurface[]{
  const surfaces:AeroSurface[]=[]
  const surface=(numbers:number[],point:T.Vector3,axis:T.Vector3,side:number,forward:boolean)=>{
    const pivot=new T.Group()
    pivot.position.copy(point)
    for(const number of numbers){
      // GLTFLoader sanitizes node names for animation bindings.
      const part=model.children.find(child=>child.userData.name?.startsWith('Object_'+number+'.'))
      if(!part)continue
      pivot.add(part)
      part.position.sub(point)
    }
    model.add(pivot)
    return {pivot,axis,side,forward,grid:kind==='booster'}
  }
  if(kind==='booster'){
    for(const [index,pair] of [[165,166],[168,169],[171,172],[174,175]].entries()){
      const x=index===0||index===3?-1:1,z=index<2?-1:1
      surfaces.push(surface(pair,new T.Vector3(x*2.1,68.16,z*3.25),new T.Vector3(x*.53,0,z*.85),x,index<2))
    }
  }else{
    for(const [side,aft,nose] of [[1,[21,22,23],[32,33,34]],[-1,[25,26,27,28],[36,37,38]]] as const){
      surfaces.push(surface([...aft],new T.Vector3(0,6.4,side*4.91),UP,side,false))
      surfaces.push(surface([...nose],new T.Vector3(0,40.2,side*3.28),UP,side,true))
    }
  }
  return surfaces
}

function makeCondensationSheath() {
  const profiles=[
    [[11,55],[11,62],[10,70],[7.5,78],[5.1,84],[4.7,87]],
    [[14,84],[14,90],[12.5,97],[9,104],[6,111],[4.65,114],[4.2,116]],
  ]
  const material=new T.ShaderMaterial({
    transparent:true,depthWrite:false,side:T.FrontSide,toneMapped:false,
    uniforms:{clock:{value:0},power:{value:0},sun:{value:new T.Vector3()},eye:{value:new T.Vector3()}},
    vertexShader:`
      varying vec3 point,normalDir;
      varying float axial;
      void main() {
        point=position; normalDir=normal; axial=uv.y;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`
      varying vec3 point,normalDir;
      varying float axial;
      uniform vec3 sun,eye;
      uniform float clock,power;
      ${noise}
      void main() {
        vec3 n=normalize(normalDir);
        vec2 radial=normalize(point.xz);
        float t=1.-axial;
        // The flow advects texture down the skin. Sample around the circumference without a UV seam.
        vec2 v=vec2(radial.x*3.+radial.y*1.5,point.y*.48+clock*5.+radial.y*2.5);
        float curl=fbm(v);
        float ribbon=fbm(vec2(radial.y*10.+radial.x*4.,point.y*.15+clock*1.7)+curl);
        float ragged=t+(ribbon-.5)*.23;
        float coverage=smoothstep(.01,.17,ragged)*(1.-smoothstep(.35,.89,ragged));
        float facing=abs(dot(normalize(eye-point),n));
        float edge=.40+.60*(1.-smoothstep(.15,.94,facing));
        float density=smoothstep(.33,.72,curl*.74+ribbon*.44)*coverage*edge;
        vec3 color=mix(vec3(.70,.80,.88),vec3(.99,.98,.95),.55+.45*dot(n,sun));
        gl_FragColor=vec4(color,density*power*.88);
      }`,
  })
  const group=new T.Group()
  for(const profile of profiles){
    const points=profile.map(([radius,height])=>new T.Vector2(radius,height))
    const mesh=add(group,new T.LatheGeometry(points,64),material,0,0,0)
    mesh.renderOrder=2
  }
  group.visible=false
  return {group,material}
}

function makePlasmaSheath(){
  const outline=[
    new T.Vector2(3.8,-1),new T.Vector2(5.5,1),new T.Vector2(5.7,8),new T.Vector2(5.45,32),
    new T.Vector2(4.98,38),new T.Vector2(3.84,44),new T.Vector2(2.0,48),new T.Vector2(.05,51)
  ]
  const material=new T.ShaderMaterial({
    transparent:true,depthWrite:false,toneMapped:false,blending:T.AdditiveBlending,side:T.DoubleSide,
    uniforms:{clock:{value:0},power:{value:0},incoming:{value:new T.Vector3(1,0,0)},eye:{value:new T.Vector3()}},
    vertexShader:`
      varying vec3 point,normalDir;
      void main(){
        point=position; normalDir=normal;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`
      varying vec3 point,normalDir;
      uniform float clock,power;
      uniform vec3 incoming,eye;
      ${noise}
      void main(){
        vec3 n=normalize(normalDir);
        float incidence=dot(n,incoming);
        float lip=pow(1.-abs(dot(normalize(eye-point),n)),2.7);
        float wind=dot(point,incoming);
        float turbulence=fbm(vec2(wind*.80-clock*12.,point.y*.49+point.z*.22));
        float low=fbm(vec2(point.y*.17+point.z*.28,wind*.64-clock*5.));
        float front=smoothstep(-.32,.65,incidence);
        float coverage=smoothstep(.0,2.,point.y)*(1.-smoothstep(48.5,51.,point.y));
        float band=pow(max(0.,lip*front),1.05);
        float white=clamp((band+.22*front)*(.55+turbulence*.78)*power,0.,1.);
        vec3 hue=mix(vec3(.99,.085,.065),vec3(1.,.48,.16),front);
        hue=mix(hue,vec3(1.,.90,.73),smoothstep(.54,.97,white));
        float alpha=coverage*power*(.20+.74*lip)*front*(.26+.75*turbulence)*(.48+.75*low);
        gl_FragColor=vec4(hue,alpha);
      }`,
  })
  const mesh=new T.Mesh(new T.LatheGeometry(outline,64),material)
  mesh.visible=false
  mesh.renderOrder=5
  return mesh
}

const lunarWhite=new T.MeshStandardMaterial({color:0xf1f0eb,metalness:.24,roughness:.40})
const lunarMetal=new T.MeshStandardMaterial({color:0x9ea3ab,metalness:.69,roughness:.34})
const lunarGlass=new T.MeshStandardMaterial({color:0x23323d,metalness:.23,roughness:.18,
  emissive:0x394855,emissiveIntensity:.24})

function makeLunarShip(software:boolean){
  const hull=new T.Group()
  const panels=new T.Group()
  hull.add(panels)
  const sides=software?40:80
  const points=[[0,0],[4.32,0],[4.51,.75],[4.51,35.3]]
  for(let i=1;i<=24;i++){
    const t=i/24
    points.push([4.51*Math.cos(t*Math.PI/2)**.80,35.3+t*(vehicle.ship.height-35.3)])
  }
  add(panels,new T.LatheGeometry(points.map(([r,y])=>new T.Vector2(r,y)),sides),lunarWhite,0,0,0)
  cylinder(panels,rim,0,.33,0,4.35,.64,sides)
  for(const y of [4.7,11.7,19.2,26.7,34.5]){
    add(panels,new T.CylinderGeometry(4.516,4.516,.028,sides,1,true),lunarMetal,0,y,0)
  }
  for(const side of [-1,1]){
    const segment=new T.CylinderGeometry(4.527,4.527,1.47,22,1,true,side*Math.PI/2-.86,1.72)
    add(panels,segment,lunarGlass,0,32.9,0)
  }
  const front=.43
  const mount=(material:T.Material,angle:number,radius:number,y:number,width:number,height:number,depth:number)=>{
    const piece=box(panels,material,radius*Math.sin(angle),y,radius*Math.cos(angle),width,height,depth)
    piece.rotation.y=angle
  }
  for(let i=-4;i<=4;i++){
    const a=front+i*.105
    mount(lunarMetal,a,4.19,39.65,.39,.70,.14)
    mount(lunarGlass,a,4.273,39.67,.30,.54,.062)
  }
  mount(lunarMetal,front,4.51,36.65,1.36,2.35,.17)
  mount(lunarWhite,front,4.606,36.65,1.12,2.12,.08)
  for(const side of [-1,1])mount(lunarMetal,front+side*.113,4.53,20.85,.072,30.0,.099)
  mount(rim,front,4.65,5.77,1.42,.19,.50)
  batch(panels)
  const legs=Array.from({length:6},(_,index)=>{
    const base=new T.Group(),leg=new T.Group()
    base.rotation.y=index*Math.PI/3+.23
    base.position.set(4.28*Math.cos(base.rotation.y),4.05,-4.28*Math.sin(base.rotation.y))
    box(base,lunarMetal,.1,.12,0,.56,1.44,.89)
    beam(leg,rim,[0,0,0],[2.13,-3.78,0],.19)
    beam(leg,lunarMetal,[-.18,-.78,.33],[1.80,-3.32,.06],.13)
    beam(leg,lunarMetal,[-.18,-.78,-.33],[1.80,-3.32,-.06],.13)
    cylinder(leg,lunarMetal,2.13,-3.91,0,.49,.22,software?10:20)
    batch(leg)
    base.add(leg)
    hull.add(base)
    return leg
  })
  hull.visible=false
  return {hull,legs}
}

function poseLunarShip(stage:ReturnType<typeof makeVehicle>,craft:Craft){
  if(!stage.lunarShip)return
  const lunar=craft.config.variant==='lunar'
  stage.standardShip.visible=!lunar
  stage.lunarShip.hull.visible=lunar
  if(!lunar)return
  const height=norm(craft.position)-bodyFor(craft).radius
  const extension=craft.kind==='ship'&&craft.primary==='Moon'?
    craft.status==='landed'?1:craft.goal?.type==='land'&&!craft.burn?1-smooth(380,1150,height):0:0
  for(const leg of stage.lunarShip.legs)leg.rotation.z=(1-extension)*2.50
}

function makeVehicle(software: boolean, kind:Craft['kind'], inspection=false) {
  const stack = new T.Group()
  const body = new T.Group()
  const hardware=new T.Group()
  const standardShip=new T.Group()
  const shipPanels=new T.Group()
  standardShip.add(shipPanels)
  const surfaces:AeroSurface[]=[]
  stack.add(body,hardware)
  const { booster, ship } = vehicle
  const shipHeight = kind==='stack' ? booster.height : 0
  const lunarShip=kind==='booster'?undefined:makeLunarShip(software)
  const skin=kind==='booster'?undefined:createStarshipSkin(software,steel)
  if(lunarShip&&skin){
    lunarShip.hull.position.y=shipHeight
    stack.add(standardShip,lunarShip.hull)
    skin.shell.position.y=shipHeight
    standardShip.add(skin.shell)
  }
  if(kind!=='ship') {
  cylinder(body, steel, 0, booster.height / 2, 0, 4.5, booster.height - 1.6, 64)
  cylinder(body, rim, 0, 1.1, 0, 4.55, 2.1)
  cylinder(body, shield, 0, 69.74, 0, 4.07, 2.52)
  cylinder(body, rim, 0, 70.8, 0, 4.51, .42)
  for (let i=0;i<32;i++) {
    const a = i * Math.PI / 16
    box(body, rim, Math.cos(a)*4.47, 69.4, Math.sin(a)*4.47, .31, 2.75, .33)
  }
  for(const side of [-1,1]){
    box(hardware,rim,0,catchPinHeight+.18,side*4.76,1.05,.36,1.40)
    box(hardware,shield,0,catchPinHeight-.23,side*4.56,1.20,.36,.28)
  }
  for (const a of [Math.PI/4,3*Math.PI/4,5*Math.PI/4,7*Math.PI/4]) {
    const grid = new T.Group()
    grid.rotation.y = a
    grid.position.y = 65.2
    const hinge=new T.Group()
    hinge.position.x=4.37
    for (let j=0;j<=7;j++) {
      box(hinge, shield, 1.43, 0, (j-3.5)*.46, 2.76, .23, .14)
      box(hinge, rim, .13+j*.38, 0, 0, .13, .24, 3.25)
    }
    batch(hinge)
    grid.add(hinge)
    surfaces.push({pivot:hinge,axis:new T.Vector3(1,0,0),side:Math.sign(Math.cos(a)),forward:Math.sin(a)>0,grid:true})
    body.add(grid)
  }
  }
  if(kind!=='ship')for(const height of [13,31,47,63]){
    add(body,new T.CylinderGeometry(4.522,4.522,.036,software?24:44,1,true),rim,0,height,0)
  }
  const addEngineBay=(stage:'ship'|'booster',height:number)=>{
    if(stage==='ship')cylinder(hardware,shield,0,height+.83,0,4.32,.16,48)
    for(const engine of engineLayout[stage]){
      const r=engine.bell
      const profile=[
        [r,-.24],[r*.54,.81],[r*.44,.81],[r*.90,-.24],[r,-.24],
      ].map(([radius,y])=>new T.Vector2(radius,y))
      add(hardware,new T.LatheGeometry(profile,software?9:20),rim,engine.x,height,engine.z)
    }
  }
  if(kind!=='ship')addEngineBay('booster',0)
  if(kind!=='booster'){
  addEngineBay('ship',shipHeight)
  for(const side of [-1,1])box(hardware,rim,0,shipHeight+shipCatchPinHeight,side*4.56,1.05,.40,1.28)
  for (const side of [-1,1]) {
    const makeFlap = (y: number, span: number, height: number, sweep: number) => {
      const outline = new T.Shape()
      outline.moveTo(0,0)
      outline.lineTo(side*span,-sweep)
      outline.lineTo(side*span*.93,height*.43-sweep)
      outline.lineTo(0,height)
      outline.closePath()
      const pivot=new T.Group()
      pivot.position.set(side*3.73,y,-.48)
      add(pivot, new T.ExtrudeGeometry(outline,{depth:.38,bevelEnabled:true,bevelSegments:1,steps:1,bevelSize:.11,bevelThickness:.10}), shield, 0,0,0)
      shipPanels.add(pivot)
      surfaces.push({pivot,axis:UP,side,forward:span<3,grid:false})
    }
    makeFlap(shipHeight+.7, 5.6, 12.5, .5)
    makeFlap(shipHeight+35.3, 2.6, 6.0, 1.1)
  }
  }
  batch(body)
  batch(shipPanels)
  batch(hardware)
  const glow=new T.Group()
  const makeEmitters=(stage:'ship'|'booster',height:number)=>engineLayout[stage].map(engine=>{
    const emitter=new T.Group()
    emitter.position.set(engine.x,height,engine.z)
    const face=add(emitter,new T.CircleGeometry(engine.bell*.76,software?8:16),firingCore,0,-.28,0)
    face.rotation.x=Math.PI/2
    add(emitter,new T.CylinderGeometry(engine.bell*.55,engine.bell*.24,engine.bell*1.25,software?6:10,1,true),firingCore,0,-engine.bell*.79,0)
    emitter.visible=false
    glow.add(emitter)
    return emitter
  })
  const emitters=makeEmitters(kind==='ship'?'ship':'booster',0)
  const shipEmitters=kind==='stack'?makeEmitters('ship',shipHeight):[]
  stack.add(glow)
  const plumes=software||inspection?undefined:makePlumeMesh()
  if(plumes)stack.add(plumes.mesh)
  const light = new T.PointLight(0xff9868, 0, 140, 1.65)
  light.position.y = -5
  stack.add(light)
  return { stack, body, plumes, light, emitters, shipEmitters, surfaces, standardShip, shipPanels, lunarShip, steelSkin:skin?.steelSkin }
}

function removeRepeatedHullFaces(mesh:T.Mesh){
  const indices=mesh.geometry.getIndex()
  if(!indices)return
  const p=mesh.geometry.getAttribute('position')
  const seen=new Set<string>(), kept:number[]=[]
  for(let i=0;i<indices.count;i+=3){
    const triangle=[indices.getX(i),indices.getX(i+1),indices.getX(i+2)]
    const vertices=triangle.map(v=>[p.getX(v),p.getY(v),p.getZ(v)].map(n=>Math.round(n*100000)).join(','))
    const first=vertices.indexOf([...vertices].sort()[0])
    const key=[vertices[first],vertices[(first+1)%3],vertices[(first+2)%3]].join('|')
    if(seen.has(key))continue
    seen.add(key)
    kept.push(...triangle)
  }
  if(kept.length!==indices.count)mesh.geometry.setIndex(kept)
}

function disposeModel(model:T.Object3D) {
  const materials=new Set<T.MeshStandardMaterial>()
  model.traverse(object=>{
    if(object instanceof T.Mesh){
      object.geometry.dispose()
      if(object.material instanceof T.MeshStandardMaterial)materials.add(object.material)
    }
  })
  for(const material of materials){
    material.map?.dispose();material.roughnessMap?.dispose();material.metalnessMap?.dispose()
    material.dispose()
  }
}

const shipFlapParts=[21,22,23,25,26,27,28,32,33,34,36,37,38]

function loadDetailedVehicles(software:boolean,stages:[Craft['kind'],ReturnType<typeof makeVehicle>][],onReady:()=>void){
  let disposed=false
  let detailedAsset:T.Group|undefined
  const modelUrl=software?new URL('./assets/starship-hulls-compat.glb',import.meta.url).href:
    new URL('./assets/starship-hulls.glb',import.meta.url).href
  new GLTFLoader().load(modelUrl,asset=>{
    if(disposed){disposeModel(asset.scene);return}
    const ship=asset.scene.getObjectByName('Ship')??asset.scene.getObjectByName('Ship001')
    const booster=asset.scene.getObjectByName('Booster')??asset.scene.getObjectByName('Booster001')
    if(!ship||!booster){disposeModel(asset.scene);return}
    detailedAsset=asset.scene
    asset.scene.traverse(object=>{
      if(!(object instanceof T.Mesh)||!(object.material instanceof T.MeshStandardMaterial))return
      removeRepeatedHullFaces(object)
      const material=object.material
      if(material.name.includes('Cryo')){
        material.roughness=Math.min(.42,material.roughness)
        material.metalness=.86
        material.envMapIntensity=1.23
      }
      if(material.name.includes('Heatshield_Tiles')){
        material.metalness=.06
        material.roughness=.85
        material.color.multiplyScalar(.66)
      }
      if(material.map)material.map.anisotropy=4
      object.castShadow=true
    })
    const boosterSteel=booster.children.find((part):part is T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>=>
      part instanceof T.Mesh&&part.material instanceof T.MeshStandardMaterial&&part.material.name.endsWith('Cryo_Section1'),
    )?.material
    const loadStage=(stage:ReturnType<typeof makeVehicle>,kind:Craft['kind'])=>{
      stage.surfaces.length=0
      if(stage.steelSkin&&boosterSteel)stage.steelSkin.material=boosterSteel
      if(kind!=='ship'){
        const copy=booster.clone(true)
        stage.surfaces.push(...rigImportedSurfaces(copy,'booster'))
        stage.stack.add(copy)
      }
      if(kind!=='booster'){
        const copy=ship.clone(false)
        // The procedural shell owns the exterior. Keep only the rigged flap assemblies.
        for(const child of ship.children){
          if(shipFlapParts.some(n=>child.userData.name?.startsWith('Object_'+n+'.')))copy.add(child.clone(true))
        }
        if(kind==='stack')copy.position.y+=vehicle.booster.height
        stage.surfaces.push(...rigImportedSurfaces(copy,'ship'))
        stage.standardShip.add(copy)
      }
      stage.body.visible=false
      stage.shipPanels.visible=false
    }
    for(const [kind,stage] of stages)loadStage(stage,kind)
    onReady()
  })
  return ()=>{
    disposed=true
    if(detailedAsset)disposeModel(detailedAsset)
  }
}

function vehicleEnvironment(renderer:T.WebGLRenderer,scene:T.Scene){
  const pmrem=new T.PMREMGenerator(renderer)
  const room=new RoomEnvironment()
  const environment=pmrem.fromScene(room,.03)
  scene.environment=environment.texture
  room.dispose()
  pmrem.dispose()
  return environment
}

export type InspectionVehicle='ship'|'lunar'|'booster'|'stack'
export type InspectionView='overview'|'shield'|'steel'|'nose'|'engines'

export function createVehicleViewer(canvas:HTMLCanvasElement){
  const context=canvas.getContext('webgl2',{antialias:true,alpha:true})
  const renderer=context?new T.WebGLRenderer({canvas,context,alpha:true}):undefined
  const fallback=renderer?undefined:createSoftwareRenderer(canvas)
  const surface=renderer??fallback!
  const scene=new T.Scene()
  const camera=new T.PerspectiveCamera(36,1,.1,2200)
  const stage=makeVehicle(Boolean(fallback),'ship',true)
  const booster=makeVehicle(Boolean(fallback),'booster',true)
  const stack=makeVehicle(Boolean(fallback),'stack',true)
  scene.add(stage.stack,booster.stack,stack.stack)
  const env=renderer?vehicleEnvironment(renderer,scene):undefined
  if(renderer){
    renderer.toneMapping=T.ACESFilmicToneMapping
    renderer.toneMappingExposure=1.1
  }
  scene.environmentIntensity=.83
  scene.add(new T.HemisphereLight(0xe4eeff,0x737681,1.45))
  for(const [color,power,x,y,z] of [[0xffeee2,2.15,80,54,10],[0xe0edff,1.7,-90,75,-40],[0xf0f6ff,1.25,12,100,100],[0xe2e8fb,.85,30,-70,38]]){
    const light=new T.DirectionalLight(color,power)
    light.position.set(x,y,z)
    scene.add(light)
  }
  const orbit=new T.Spherical(), target=new T.Vector3()
  let selection:InspectionVehicle='ship',pitch=0,yaw=-1.05,zoom=1,aim=.5,scale=1
  const dimension=()=>selection==='booster'?vehicle.booster.height:selection==='stack'?vehicle.booster.height+vehicle.ship.height:vehicle.ship.height
  function draw(){
    const width=canvas.clientWidth,height=canvas.clientHeight
    if(!width||!height)return
    const model=selection==='stack'?stack:selection==='booster'?booster:stage
    stage.stack.visible=stage===model;booster.stack.visible=booster===model;stack.stack.visible=stack===model
    stage.standardShip.visible=selection!=='lunar'
    stage.lunarShip!.hull.visible=selection==='lunar'
    for(const leg of stage.lunarShip!.legs)leg.rotation.z=0
    const ratio=Math.min(window.devicePixelRatio||1,fallback?1:1.75)
    if(canvas.width!==Math.floor(width*ratio)||canvas.height!==Math.floor(height*ratio)){
      surface.setPixelRatio(ratio)
      surface.setSize(width,height,false)
    }
    camera.aspect=width/height
    camera.updateProjectionMatrix()
    const length=dimension()
    target.set(0,length*aim,0)
    const fit=Math.max(1,.53/camera.aspect)
    orbit.set(length*1.95*scale*zoom*fit,Math.PI/2-pitch,yaw)
    camera.position.setFromSpherical(orbit).add(target)
    camera.lookAt(target)
    if(renderer)renderer.render(scene,camera)
    else fallback?.inspect(camera,model.stack)
  }
  function frame(view:InspectionView){
    zoom=1
    const upper=selection==='stack'?vehicle.booster.height/dimension():0
    const midpoint=upper+(1-upper)*.5
    scale=1
    aim=.5
    pitch=.1
    yaw=-1.05
    if(view==='shield'||view==='steel'){
      yaw=view==='shield'?-Math.PI/2:Math.PI/2
      pitch=.03
      aim=midpoint
      scale=1-upper
    }else if(view==='nose'){
      aim=upper+(1-upper)*.78
      pitch=.24
      scale=(1-upper)*.55
    }else if(view==='engines'){
      aim=.045
      pitch=-1.19
      yaw=.9
      scale=selection==='stack'?.30:.45
    }
    draw()
  }
  const disposeDetailed=loadDetailedVehicles(Boolean(fallback),[['ship',stage],['booster',booster],['stack',stack]],draw)
  const resize=new ResizeObserver(draw)
  resize.observe(canvas)
  frame('overview')
  return {
    select(value:InspectionVehicle){selection=value;frame('overview')},
    frame,
    orbit(dx:number,dy:number){
      yaw-=dx*.008
      pitch=T.MathUtils.clamp(pitch+dy*.008,-1.54,1.54)
      draw()
    },
    zoom(delta:number){zoom=T.MathUtils.clamp(zoom*Math.exp(delta*.0015),.22,2.5);draw()},
    dispose(){
      resize.disconnect()
      disposeDetailed()
      scene.traverse(object=>{if(object instanceof T.Mesh)object.geometry.dispose()})
      env?.dispose()
      renderer?.dispose()
      renderer?.forceContextLoss()
    },
  }
}

export function createScene(canvas: HTMLCanvasElement) {
  const scene = new T.Scene()
  const context = canvas.getContext('webgl2', { antialias: true, powerPreference: 'high-performance' })
  const renderer = context ? new T.WebGLRenderer({ canvas, context }) : null
  const fallback = renderer ? null : createSoftwareRenderer(canvas)
  const surface = renderer ?? fallback!
  const drawTrajectory=createTrajectoryRenderer()
  if (renderer) {
    renderer.toneMapping = T.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.28
  }
  const camera = new T.PerspectiveCamera(39, 1, .5, 150_000)

  const {pad,arms,floodlight}=makePad()
  const recoveryTower=makePad(true)
  pad.add(recoveryTower.pad)
  const fleets = {
    stack:makeVehicle(Boolean(fallback),'stack'),
    booster:makeVehicle(Boolean(fallback),'booster'),
    ship:makeVehicle(Boolean(fallback),'ship'),
  }
  const otherStages = {booster:makeVehicle(Boolean(fallback),'booster'),ship:makeVehicle(Boolean(fallback),'ship')}
  let cameraDirty=true
  const disposeDetailed=loadDetailedVehicles(Boolean(fallback),[
    ['stack',fleets.stack],['booster',fleets.booster],['ship',fleets.ship],
    ['booster',otherStages.booster],['ship',otherStages.ship],
  ],()=>{cameraDirty=true})
  const lunarTerrain=createLunarTerrain(Boolean(fallback))
  scene.add(lunarTerrain.mesh)
  let lunarPatchKey=''
  const terrain=terrainLayers(Boolean(fallback),()=>{cameraDirty=true})
  scene.add(...terrain.map(t=>t.mesh))
  const planet=createPlanetBackdrop(()=>{cameraDirty=true},renderer?.capabilities.getMaxAnisotropy())
  scene.add(planet.mesh)
  const environment=renderer?vehicleEnvironment(renderer,scene):undefined
  scene.environmentIntensity=.80
  scene.add(pad, ...Object.values(fleets).map(v=>v.stack), ...Object.values(otherStages).map(v=>v.stack))
  const sun = new T.DirectionalLight(0xffbf93, 4.15)
  sun.position.copy(sunVector).multiplyScalar(400)
  const softbox = new T.DirectionalLight(0xb9d7ff, .85)
  softbox.position.set(100,55,180)
  const hemi=new T.HemisphereLight(0x96b9e9,0x635a44,.92)
  scene.add(sun,softbox,hemi)

  const cloud=smokeTexture()
  const vaporMaps=Array.from({length:5},(_,i)=>{
    const texture=new T.TextureLoader().load(new URL(`./assets/fx/vapor-${i}.webp`,import.meta.url).href,()=>{cameraDirty=true})
    texture.colorSpace=T.SRGBColorSpace
    return texture
  })
  const steamVolume=renderer?makeLaunchSteam():undefined
  if(steamVolume)scene.add(steamVolume)
  const waterJets=new T.Group()
  // Alternate transparent channels and bright aerated streaks across each sheet.
  const sheetCanvas=document.createElement('canvas')
  sheetCanvas.width=128
  sheetCanvas.height=128
  const sheetContext=sheetCanvas.getContext('2d')!
  const pixels=sheetContext.createImageData(128,128)
  for(let y=0;y<128;y++)for(let x=0;x<128;x++){
    const phase=y*Math.PI/64
    const streak=.5+.5*Math.sin(x*.73+1.8*Math.sin(phase+x*.09))
    const foam=streak*(.65+.35*Math.cos(x*.19-phase*2))
    const i=4*(128*y+x)
    pixels.data.set([185+66*foam,215+39*foam,225+30*foam,
      (70+175*foam)*Math.sin(Math.PI*x/127)**.45],i)
  }
  sheetContext.putImageData(pixels,0,0)
  const sheetMap=new T.CanvasTexture(sheetCanvas)
  sheetMap.wrapT=T.RepeatWrapping
  sheetMap.colorSpace=T.SRGBColorSpace
  const jetMaterial=new T.MeshBasicMaterial({map:sheetMap,transparent:true,side:T.DoubleSide,depthWrite:false})
  for(let outlet=0;outlet<8;outlet++){
    const vertices:number[]=[], uv:number[]=[], indices:number[]=[]
    for(let row=0;row<=20;row++)for(let column=0;column<=8;column++){
      const t=row/20, lateral=column/4-1
      const angle=outlet*Math.PI/4+lateral*(.13+.23*t)
      const radius=3.6+t*(26+1.7*Math.cos(outlet*2.7)-3*lateral*lateral)
      const height=(1-t)*(.9+(33-5*lateral*lateral)*t)
      vertices.push(radius*Math.cos(angle),height,radius*Math.sin(angle))
      uv.push(column/8,t*1.7)
      if(row<20&&column<8){
        const i=row*9+column
        indices.push(i,i+1,i+9,i+1,i+10,i+9)
      }
    }
    const sheet=new T.BufferGeometry()
    sheet.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
    sheet.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
    sheet.setIndex(indices)
    waterJets.add(new T.Mesh(sheet,jetMaterial))
  }
  scene.add(waterJets)
  const droplet=waterDropletTexture()
  const delugeGlow=new T.Sprite(new T.SpriteMaterial({map:cloud,color:delugeAmber,transparent:true,
    depthWrite:false,blending:T.AdditiveBlending,opacity:0}))
  delugeGlow.renderOrder=4
  const delugeLight=new T.PointLight(0xffa05c,0,82,1.65)
  scene.add(delugeGlow,delugeLight)
  const stagingExhaust=Array.from({length:16},()=>{
    const sprite=new T.Sprite(new T.SpriteMaterial({map:cloud,transparent:true,
      depthWrite:false,blending:T.AdditiveBlending,opacity:0}))
    sprite.renderOrder=4
    sprite.visible=false
    scene.add(sprite)
    return sprite
  })
  const condensation=renderer?makeCondensationSheath():undefined
  if(condensation)scene.add(condensation.group)
  const smoke=Array.from({length:fallback?228:312},(_,i)=>{
    const kind=i<54?'vent':i<100?'water':i<(fallback?150:126)?'shock':'steam'
    const material=new T.SpriteMaterial({map:kind==='water'?droplet:(kind==='shock'||(kind==='vent'||kind==='steam')&&i%3!==0)?cloud:vaporMaps[i%5],depthWrite:false,transparent:true,opacity:0})
    const sprite=new T.Sprite(material)
    sprite.visible=false
    sprite.renderOrder=kind==='water'?2:1
    scene.add(sprite)
    return {sprite,seed:i,kind,texture:material.map}
  })
  const plasmaSheath=makePlasmaSheath()
  const plasmaLight=new T.PointLight(0xff5f2c,0,38,2)
  scene.add(plasmaSheath,plasmaLight)
  const plasma=Array.from({length:64},()=>{
    const sprite=new T.Sprite(new T.SpriteMaterial({map:cloud,color:0xff5825,depthWrite:false,blending:T.AdditiveBlending,transparent:true}))
    sprite.visible=false
    scene.add(sprite)
    return sprite
  })
  const smokeSprites = smoke.map(p=>p.sprite)
  const effectPosition=new T.Vector3()
  const effectTangent=new T.Vector3()
  let prevFlight: Craft | undefined
  let width=0, height=0, ratio=0
  let theta=0, elevation=0, zoom=1
  let lastMode:CameraView = 'Drone'
  const gaze = new T.Vector3()
  const offset = new T.Vector3()

  let renderedTime = -1
  let renderedTrajectory:TrajectoryOverlay|undefined
  let renderedClean = false
  let visualClock=0
  let qualityIndex=fallback?1:2, slowFrames=0, fastFrames=0
  let reportedQuality=qualityLevels[qualityIndex]
  let renderedVariant:Craft['config']['variant']
  const viewOffset=new T.Vector3()
  const viewAim=new T.Vector3()
  let previousView='';let previousId=-1
  const landingCameraSide=new T.Vector3(1,0,0)

  function draw(flight: Craft, mode: CameraView, quality: Quality, dt: number, clean: boolean, companion?:Craft, trajectory?:TrajectoryOverlay) {
    const w=canvas.clientWidth, h=canvas.clientHeight
    // The software renderer can draw a sharper still frame while paused.
    const level=quality==='Auto'?(fallback&&dt===0?'High':qualityLevels[qualityIndex]):quality
    const dpr=window.devicePixelRatio||1
    const pixelRatio=level==='Low'?Math.min(.70*dpr,.85):level==='Medium'?Math.min(.88*dpr,1.25):Math.min(dpr,2)
    if (w && h && (w!==width || h!==height || pixelRatio!==ratio)) {
      cameraDirty=true
      width=w; height=h; ratio=pixelRatio
      surface.setPixelRatio(pixelRatio)
      surface.setSize(w,h,false)
      camera.aspect=w/h
      camera.updateProjectionMatrix()
    }
    if (mode!==lastMode) { theta=0; elevation=0; zoom=1; lastMode=mode; cameraDirty=true }
    const visualTime=flight.status==='landed'||flight.status==='caught' ? -3 : flight.status==='ready'?visualClock:flight.elapsed
    visualClock+=dt
    const trajectoryChanged=trajectory?.element!==renderedTrajectory?.element||trajectory?.clock!==renderedTrajectory?.clock||trajectory?.craft.id!==renderedTrajectory?.craft.id
    if (!cameraDirty && !trajectoryChanged && prevFlight===flight && renderedTime===visualTime && renderedClean===clean && renderedVariant===flight.config.variant
      && (fallback?!fallback.backdropChanged():dt===0)) return
    const seekingBack=!!prevFlight&&flight.elapsed<prevFlight.elapsed
    cameraDirty=false
    renderedTime=visualTime
    renderedTrajectory=trajectory
    renderedClean=clean
    renderedVariant=flight.config.variant
    for(const [kind,stage] of Object.entries(fleets))stage.stack.visible=flight.kind===kind
    const {stack} = fleets[flight.kind]
    poseLunarShip(fleets[flight.kind],flight)
    const primary=bodyFor(flight)
    const earthSite=siteFrame(flight.elapsed)
    const radial=unit(flight.position)
    const tangent=unit(cross([0,0,1],radial))
    const frame={ up:radial,east:tangent,north:cross(radial,tangent) }
    const metrics=telemetry(flight,primary)
    const relative=minus(flight.position,earthSite.pad)
    const physicalHeight=norm(flight.position)-primary.radius
    const launchSite=flight.primary==='Earth' && norm(relative)<9500
    const toLocal=(v:Vector)=>new T.Vector3(dot(v,frame.east),dot(v,frame.up),-dot(v,frame.north))
    const padPosition=toLocal(minus(earthSite.pad,flight.position))
    padPosition.addScaledVector(toLocal(earthSite.up),-16)
    pad.position.copy(padPosition)
    const shipTowerBase=pointOnBody(bodies.Earth,25.997,shipTowerLongitude,flight.elapsed)
    recoveryTower.pad.position.copy(toLocal(minus(shipTowerBase,flight.position))).sub(padPosition)
    const viewingShipTower=flight.kind==='ship'&&(flight.catchTower==='ship'||flight.goal?.type==='land'&&flight.goal.tower)
    const longitude=primary.rotation*flight.elapsed
    const toFixed=(v:Vector)=>new T.Vector3(Math.cos(longitude)*v[0]+Math.sin(longitude)*v[1],-Math.sin(longitude)*v[0]+Math.cos(longitude)*v[1],v[2])
    const x=toFixed(frame.east), y=toFixed(frame.up), z=toFixed(scale(frame.north,-1))
    const basis=new T.Matrix3().set(x.x,y.x,z.x,x.y,y.y,z.y,x.z,y.z,z.z)
    sunVector.copy(toLocal(solarDirection(flight.elapsed)))
    const moonWorld=ephemeris(bodies.Moon,flight.elapsed,flight.orbitNormal).position
    const moonRelative=flight.primary==='Earth'?minus(moonWorld,flight.position):[0,0,0] as Vector
    const moonDistance=norm(moonRelative)
    const heliocentric=(name:string):Vector=>{
      const body=bodies[name]
      const own=ephemeris(body,flight.elapsed,name==='Moon'?flight.orbitNormal:undefined).position
      return body.parent?plus(own,heliocentric(body.parent)):own
    }
    const earthRelative=flight.primary==='Moon'?minus(scale(moonWorld,-1),flight.position):primary.name==='Earth'
      ?scale(flight.position,-1):minus(minus(heliocentric('Earth'),heliocentric(primary.name)),flight.position)
    const earthDistance=norm(earthRelative)
    const earthRotation=bodies.Earth.rotation*flight.elapsed
    const earthFixed=(axis:Vector)=>new T.Vector3(
      Math.cos(earthRotation)*axis[0]+Math.sin(earthRotation)*axis[1],
      -Math.sin(earthRotation)*axis[0]+Math.cos(earthRotation)*axis[1],axis[2],
    )
    const ex=earthFixed(frame.east),ey=earthFixed(frame.up),ez=earthFixed(scale(frame.north,-1))
    const earthBasis=new T.Matrix3().set(ex.x,ey.x,ez.x,ex.y,ey.y,ez.y,ex.z,ey.z,ez.z)
    const destination=flight.goal?.type==='land'?flight.goal:earthRouteTarget(flight.config)
    if(primary.name==='Earth'&&destination){
      const track=flight.goal?.type==='land'?flight.landingTrack??[]:[]
      prefetchLandingImagery(destination,track,flight.elapsed)
    }
    const backdrop:PlanetFrame={body:primary.name,radius:primary.radius,center:new T.Vector3(0,-norm(flight.position),0),basis,
      sun:sunVector,moon:toLocal(unit(moonRelative)),moonRadius:moonDistance?Math.asin(bodies.Moon.radius/moonDistance):0,
      distantEarth:toLocal(unit(earthRelative)),earthBasis,
      earthRadius:primary.name==='Earth'||earthDistance<=bodies.Earth.radius?0:Math.asin(bodies.Earth.radius/earthDistance),
      earth:primary.name==='Earth',lunarSurface:primary.name==='Moon',martianSurface:primary.name==='Mars',atmosphere:!!primary.atmosphere,color:new T.Color(primary.color)}
    const lit=smooth(-.14,.10,sunVector.y)
    const twilight=1-smooth(.02,.38,sunVector.y)
    const siteLighting=launchSite&&physicalHeight<1300?(1-lit)*1550:0
    floodlight.intensity=siteLighting
    recoveryTower.floodlight.intensity=siteLighting
    sun.position.copy(sunVector).multiplyScalar(400)
    sun.intensity=(1.7+lit*2.0)*(physicalHeight>75_000&&sunVector.y>-.19?1:lit)
    sun.color.set('#fff0de').lerp(new T.Color('#ffa77b'),twilight*lit*.65)
    softbox.intensity=.25+lit*.76
    hemi.intensity=.17+lit*.65
    scene.environmentIntensity=.10+lit*.58
    const bodyHeight=flight.kind==='stack'?121.3:vehicle[flight.kind].height
    stack.position.set(0,0,0)
    stack.quaternion.setFromUnitVectors(UP,toLocal(flight.forward).normalize())
    stack.rotateY(flight.roll)
    const location=coordinates(flight.position,primary.rotation,flight.elapsed)
    for(const tile of terrain){
      const region=tile.region
      const local=Math.abs(location.latitude-region.latitude)<region.span*2&&Math.abs(location.longitude-region.longitude)<region.span*2
      const show=primary.name==='Earth'&&region.name!=='starbase'&&local && physicalHeight<20_000
      const nearDestination=destination&&Math.abs(destination.latitude-region.latitude)<region.span&&Math.abs(destination.longitude-region.longitude)<region.span
      if(show||primary.name==='Earth'&&nearDestination)tile.load()
      tile.mesh.visible=show&&tile.ready()
      if(!tile.mesh.visible)continue
      const a=rad(region.latitude),b=rad(region.longitude)+primary.rotation*flight.elapsed
      const radial:Vector=[Math.cos(a)*Math.cos(b),Math.cos(a)*Math.sin(b),Math.sin(a)]
      const reference=scale(radial,primary.radius)
      const point=toLocal(minus(reference,flight.position))
      tile.mesh.position.copy(point)
      const north=toLocal(radial).normalize()
      const east=toLocal([-Math.sin(b),Math.cos(b),0]).normalize()
      const south=new T.Vector3().crossVectors(east,north).normalize()
      tile.mesh.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(east,north,south))
    }
    const visibleTerrain=terrain.filter(t=>t.mesh.visible).map(t=>t.mesh)
    lunarTerrain.mesh.visible=backdrop.lunarSurface&&physicalHeight<14_000
    if(lunarTerrain.mesh.visible){
      const lunarGoal=flight.goal?.type==='land'?flight.goal:undefined
      const latitude=lunarGoal?.latitude??flight.latitude??Math.round(location.latitude*10)/10
      const longitude=lunarGoal?.longitude??flight.longitude??Math.round(location.longitude*10)/10
      const reference=pointOnBody(primary,latitude,longitude,flight.elapsed)
      const normal=unit(reference)
      const east=unit(cross([0,0,1],normal))
      const key=latitude+','+longitude
      if(key!==lunarPatchKey){
        lunarPatchKey=key
        lunarTerrain.shape(latitude,longitude,primary.radius)
      }
      lunarTerrain.mesh.position.copy(toLocal(minus(reference,flight.position)))
      lunarTerrain.mesh.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(toLocal(east),toLocal(normal),toLocal(cross(east,normal))))
      visibleTerrain.push(lunarTerrain.mesh)
    }
    pad.visible=launchSite
    const booster=flight.kind==='booster'?flight:companion?.kind==='booster'?companion:undefined
    const prep=padSequence(flight)
    const closeArms=(actuators:T.Group[],craft:Craft|undefined,height:number,opening?:number)=>{
      const alignment=craft?norm(craft.position)-primary.radius-height:100
      const arrival=craft?.status==='caught'?1:craft?.landingStart!==undefined?smooth(23,1,alignment):0
      const open=opening??1-arrival
      for(const [i,arm] of actuators.entries())arm.rotation.y=(i===0?-1:1)*open*.78
    }
    closeArms(arms,booster,catchRailHeight-catchPinHeight,flight.kind==='stack'?prep.arms:undefined)
    const recoverable=flight.kind==='ship'&&viewingShipTower?flight:
      companion?.kind==='ship'&&(companion.catchTower==='ship'||companion.goal?.type==='land'&&companion.goal.tower)?companion:undefined
    closeArms(recoveryTower.arms,recoverable,shipCatchHeight)
    const airAngle=(craft:Craft)=>dot(craft.guidance,unit(cross(craft.forward,unit(craft.position))))*3
    animateSurfaces(fleets[flight.kind].surfaces,flight,airAngle(flight))
    const companionOffset=companion&&companion.primary===flight.primary?minus(companion.position,flight.position):undefined
    const companionDistance=companionOffset?norm(companionOffset):Infinity
    const companionInRange=companionDistance<companionRenderRange
    for(const [kind,other] of Object.entries(otherStages)) {
      const show=companionInRange&&companion?.kind===kind
      other.stack.visible=show
      if(show&&companion&&companionOffset) {
        other.stack.position.copy(stack.position).add(toLocal(companionOffset))
        other.stack.quaternion.setFromUnitVectors(UP,toLocal(companion.forward).normalize())
        other.stack.rotateY(companion.roll)
        poseLunarShip(other,companion)
        animateSurfaces(other.surfaces,companion,airAngle(companion))
      }
    }

    const stagedSeconds=flight.stagedAt===undefined?Infinity:flight.elapsed-flight.stagedAt
    const stagingPower=flight.kind==='stack'?hotStageShipThrottle(flight):
      flight.kind==='ship'&&companion?.kind==='booster'&&stagedSeconds<1.4 ?
        flight.throttle*(1-smooth(.18,1.4,stagedSeconds)):0
    for(const [index,sprite] of stagingExhaust.entries()){
      sprite.visible=stagingPower>.005
      if(!sprite.visible)continue
      const age=(flight.elapsed*(3.5+index%3*.65)+index*.618034)%1
      const angle=index*2.399963+age*.36
      const radius=4.25+age*(4.8+index%4*1.3)
      const base=flight.kind==='stack'?vehicle.booster.height:0
      effectPosition.set(Math.cos(angle)*radius,base-.8-age*(3+index%3),Math.sin(angle)*radius)
      sprite.position.copy(effectPosition.applyQuaternion(stack.quaternion)).add(stack.position)
      sprite.scale.set(3.9+age*9,2.6+age*5,1)
      sprite.material.color.set(age<.23?'#fff2cf':age<.56?'#ffa76f':'#b58cea')
      sprite.material.opacity=stagingPower*(1-age)*.55
    }
    const switched=prevFlight?.id!==flight.id || prevFlight.kind!==flight.kind || seekingBack
    prevFlight=flight
    const power=flight.throttle
    const duringEntry=flight.kind==='ship'&&(flight.phase==='Atmospheric entry'||flight.phase==='Belly flop')
    const airVelocity=minus(flight.velocity,cross([0,0,primary.rotation],flight.position))
    const airspeed=norm(airVelocity)
    const heat=duringEntry?smooth(2100,24500,Math.sqrt(flight.q)*airspeed**2/45000):0
    shield.emissive.set(0xff5320)
    shield.emissiveIntensity=heat*.40
    const slip=toLocal(airVelocity).normalize()
    const longAxis=toLocal(flight.forward).normalize()
    const shieldNormal=slip.clone().addScaledVector(longAxis,-slip.dot(longAxis))
    if(duringEntry&&flight.config.mode==='Autopilot'&&shieldNormal.lengthSq()>.01){
      const x=shieldNormal.normalize().negate()
      stack.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(x,longAxis,x.clone().cross(longAxis)))
    }
    plasmaLight.intensity=heat*2600
    plasmaLight.position.copy(longAxis).multiplyScalar(25).addScaledVector(slip,7.2)
    plasmaSheath.visible=heat>.01
    plasmaSheath.quaternion.copy(stack.quaternion)
    const plasmaUniforms=plasmaSheath.material.uniforms
    plasmaUniforms.clock.value=flight.elapsed
    plasmaUniforms.power.value=heat
    plasmaUniforms.incoming.value.copy(slip).applyQuaternion(stack.quaternion.clone().invert())
    const wakeSide=effectTangent.crossVectors(slip,longAxis).normalize()
    for(const [index,sprite] of plasma.entries()){
      sprite.visible=heat>.02
      if(!sprite.visible)continue
      const age=(flight.elapsed*(index<16?.64:.94)+index*.618034)%1
      const shock=index<20
      const along=shock?(index+.5)/20:(index*.414213562+.016*Math.sin(flight.elapsed*5+index))%1
      const streak=age**1.48
      sprite.position.copy(longAxis).multiplyScalar(2.2+along*45)
        .addScaledVector(slip,shock?5.35-age*1.25:2.7-streak*(72+22*Math.sin(index)))
        .addScaledVector(wakeSide,Math.sin(index*2.4)*(shock?3:4+8*streak))
      sprite.scale.set(shock?12+age*7:19+streak*52,shock?5.6+age*2.8:4.6+10*streak,1)
      sprite.material.color.set(shock?(index%3===0?0xffdaaa:0xff712c):age<.24?0xffaa6a:age<.62?0xff4f27:0xa5164f)
      sprite.material.opacity=heat*(shock?.23:.11)*(1-age)**.94
      sprite.renderOrder=4
    }
    const padScene=flight.kind==='stack'&&launchSite&&physicalHeight<3400
    const spray=sprayPressure(prep.t)
    const ignited=flight.ignitionTime>0&&(flight.engineCount>0||flight.flightTime>0)
    const impingement=padScene?power*spray*(1-smooth(25,95,physicalHeight)):0
    waterJets.visible=padScene&&spray>.01
    if(waterJets.visible){
      waterJets.position.copy(padPosition)
      waterJets.scale.set(.70+.30*spray,spray, .70+.30*spray)
      sheetMap.offset.y=-prep.t*1.9
      jetMaterial.opacity=spray*(.96-.24*impingement)
    }
    delugeGlow.visible=impingement>.005
    delugeGlow.position.copy(padPosition).add(effectPosition.set(1.5,4,1.8))
    delugeGlow.scale.set(28+impingement*16,10+impingement*9,1)
    delugeGlow.material.opacity=impingement*.92
    delugeLight.position.copy(delugeGlow.position)
    delugeLight.intensity=impingement*6900
    if(steamVolume){
      const amount=padScene&&ignited?smooth(0,.85,flight.ignitionTime)*(1-smooth(19,51,prep.t)):0
      steamVolume.visible=amount>.012
      steamVolume.position.copy(padPosition)
      const uniforms=steamVolume.material.uniforms
      uniforms.time.value=prep.t
      uniforms.amount.value=amount
      uniforms.heat.value=impingement
      uniforms.samples.value=level==='Low'?14:level==='Medium'?21:28
      uniforms.sun.value.copy(sunVector)
    }
    const fxTime=flight.status==='ready'?visualClock:flight.elapsed
    const mach=airspeed/Math.max(294,340-.00345*physicalHeight)
    const shock=flight.primary==='Earth'?condensationStrength(flight,mach,physicalHeight):0
    const flow=toLocal(flight.forward).normalize()
    const slipFactor=effectTangent.copy(slip).lerp(flow,.13).normalize()
    if(condensation){
      condensation.group.visible=shock>.015
      condensation.group.quaternion.copy(stack.quaternion)
      condensation.material.uniforms.clock.value=fxTime
      condensation.material.uniforms.power.value=shock
    }
    for(const {sprite,seed,kind,texture} of smoke){
      const random=(n:number)=>{const a=Math.sin(seed*18.173+n*43.121)*45323.44;return a-Math.floor(a)}
      const time=fxTime+random(1)*12.5
      if(kind==='shock'){
        sprite.visible=shock>.016
        if(!sprite.visible)continue
        const age=(time*(1.8+random(8)*.61))%1
        const angle=seed*2.399963+age*.36
        const nose=seed%3!==0
        const level=(nose?112:82)+(random(2)-.5)*3
        const radius=4.45+age*(2+random(4)*5)*shock
        const travel=age*(10+random(5)*18)
        effectPosition.set(Math.cos(angle)*radius,level,Math.sin(angle)*radius).applyQuaternion(stack.quaternion)
        sprite.position.copy(effectPosition).addScaledVector(slipFactor,-travel)
        sprite.scale.set(3.5+age*8,5+age*16,1)
        sprite.material.color.set('#ebf7fd')
        sprite.material.opacity=shock*(nose?1:.77)*(fallback?.52:.40)*smooth(0,.15,age)*(1-smooth(.25,1,age))
      }else if(kind==='water'){
        const age=(time*(1.0+random(4)*.28))%1
        const seconds=age*.95
        const birth=prep.t-seconds
        const pressure=padScene?sprayPressure(birth):0
        sprite.visible=pressure>.02
        if(!sprite.visible)continue
        // Fixed outlets keep each fan anchored as individual droplets cycle.
        const angle=(seed%8)*Math.PI/4+(random(9)-.5)*(.16+.38*age)
        const distance=3.6+(13+random(9)*14)*seconds*Math.sqrt(pressure)
        const height=.7+(12+random(3)*6)*seconds*Math.sqrt(pressure)-10.8*seconds*seconds
        if(height<0){sprite.visible=false;continue}
        sprite.position.copy(padPosition).add(effectPosition.set(Math.cos(angle)*distance,height,Math.sin(angle)*distance))
        sprite.scale.set(.65+age*2.0,3.6-age*1.4,1)
        sprite.material.rotation=-Math.cos(angle)*(age*.85+.24)
        sprite.material.color.set('#d4efff')
        sprite.material.opacity=pressure*.88*(1-smooth(.55,1,age))
      }else if(kind==='vent'){
        const power=padScene?prep.vent:0
        sprite.visible=power>.01
        if(!sprite.visible)continue
        const p=(fxTime*(.47+random(4)*.055)+seed*.618034)%1
        const level=[33,55,68,86,101][seed%5]
        const side=seed%5===0?1:-1
        const stream=4.0+random(6)*.55
        effectPosition.set(side*stream-7*p-18*p*p,level-12*p-22*p*p,2.9+random(5)*1.1+p*(3.6+random(3)*6))
        if(prep.t>=0)sprite.position.copy(effectPosition.applyQuaternion(stack.quaternion))
        else sprite.position.copy(padPosition).add(effectPosition.setY(effectPosition.y+16))
        const size=2.7+p*(16+random(9)*14)
        sprite.scale.set(size*(.54+.75*p),size*(1.10+random(12)*.45),1)
        sprite.material.rotation=(random(14)-.5)*.74
        sprite.material.color.set('#f2f8ff')
        sprite.material.opacity=power*(seed%3===0?.63:.86)*smooth(0,.09,p)*(1-smooth(.58,1,p))
      }else{
        // Evaluate spray and exhaust at the time each parcel left the deflector.
        const lifetime=18+random(4)*19
        const age=((time/lifetime)%1)**1.48
        const seconds=age*lifetime
        const birth=prep.t-seconds
        const pressure=padScene?sprayPressure(birth):0
        const impact=ignited?(1-smooth(5,12,birth))*smooth(-1.65,-.36,birth):0
        const vapor=pressure*impact
        sprite.visible=vapor>.013
        if(!sprite.visible)continue
        const speed=(5.3+random(12)*13.8)*(1+impact*1.63)
        const radius=3.5+speed*seconds/(1+.085*seconds)
        const channel=seed%3===0?2.55:-.59
        const angle=channel+(random(2)-.5)*(1.25+age*1.59)
        const lift=(.70+random(7)*1.9)*(1+impact*3.0)*seconds/(1+.085*seconds)
        const turbulence=(Math.sin(time*1.4+seed)*.7+Math.sin(time*.48+seed*2))*seconds*.54
        sprite.position.copy(padPosition).add(effectPosition.set(
          Math.cos(angle)*radius+seconds*1.3,2.0+lift,Math.sin(angle)*radius+turbulence,
        ))
        const size=8.0+(2.8+random(10)*2.0)*seconds*(1+impact*.83)
        sprite.scale.set(size*(1.01+age*.62),size*(.66+random(7)*.73),1)
        sprite.material.rotation=random(11)*6.28+age*.43
        const hot=(1-smooth(9,61,radius))*impact*(1-smooth(6,13,prep.t))
        sprite.material.color.set('#e7ebec').lerp(warmSteam,hot*.86)
        sprite.material.opacity=vapor*(fallback?.95:.20)*smooth(0,.022,age)*(1-smooth(.63,1,age))
      }
      if(texture?.image)sprite.material.map=texture
    }

    const dawn=flight.status==='orbit'&&backdrop.earth&&dot(solarDirection(flight.elapsed),airVelocity)>0
      && Math.abs(sunVector.y+Math.sqrt(Math.max(0,1-(primary.radius/norm(flight.position))**2)))<.047
    const watchingStages=flight.stagedAt!==undefined&&companionInRange
      &&(flight.kind==='ship'&&companion?.kind==='booster'||flight.kind==='booster'&&companion?.kind==='ship')
    let view:CameraView|'Landing'=mode
    if(mode==='Broadcast'){
      const recovery=flight.phase==='Tower catch'||physicalHeight<340&&
        (flight.phase==='Landing burn'||viewingShipTower&&flight.phase==='Final descent')
      if(recovery&&launchSite)view='Tower'
      else if(flight.hotStage!==undefined||watchingStages)view='Staging'
      else if(flight.kind==='booster')view=flight.phase==='Landing burn'?'Tracking':'Grid fin'
      else if(flight.kind==='ship'&&physicalHeight<3500&&['Belly flop','Landing flip','Final descent'].includes(flight.phase))view='Landing'
      else if(dawn)view='Sun'
      else if(flight.kind==='ship')view='Flap'
      else if(flight.flightTime<9)view='Ground'
      else if(flight.flightTime<23)view='Drone'
      else view=Math.floor((flight.flightTime-23)/24)%2===0?'Tracking':'Flap'
    }
    const fov=view==='Tracking'?12:view==='Earth'&&!backdrop.earth?Math.max(3,backdrop.earthRadius*220):view==='Moon'?7:view==='Sun'?21:39
    if(camera.fov!==fov){camera.fov=fov;camera.updateProjectionMatrix()}
    const narrow=camera.aspect<1.2
    const horizontalOffset=clean?0:(narrow?-11:-70)
    gaze.copy(stack.position)
    if(view==='Drone') {
      gaze.add(new T.Vector3(horizontalOffset,bodyHeight*.48,0))
      const airborne=smooth(45,430,physicalHeight)
      const showPad=mode==='Broadcast'&&flight.kind==='stack'&&flight.status==='flight'?1-smooth(9.5,17,flight.flightTime):0
      gaze.y-=Math.min(physicalHeight,240)*.37*showPad
      offset.set(56+airborne*82+showPad*24,(narrow?-27:-40)+airborne*211+showPad*172,(narrow?268:240)+showPad*145)
    } else if(view==='Ground') {
      gaze.add(new T.Vector3(0,bodyHeight*.43,0))
      offset.copy(new T.Vector3(148,19,277).add(padPosition).sub(gaze))
    } else if(view==='Tower') {
      gaze.copy(padPosition)
      if(viewingShipTower)gaze.add(recoveryTower.pad.position)
      gaze.add(new T.Vector3(17,68,-2))
      offset.set(115,22,185)
    } else if(view==='Tracking'){
      gaze.addScaledVector(longAxis,bodyHeight*.47)
      offset.set(1,-.46,1.5).normalize().multiplyScalar(bodyHeight*6.6)
    } else if(view==='Landing') {
      if(view!==previousView||previousId!==flight.id||flight.phase==='Belly flop'){
        const side=new T.Vector3().crossVectors(UP,longAxis)
        if(side.lengthSq()>.1)landingCameraSide.copy(side.normalize())
      }
      gaze.addScaledVector(longAxis,bodyHeight*.44)
      offset.copy(landingCameraSide).multiplyScalar(narrow?103:115)
      offset.addScaledVector(longAxis,-15).addScaledVector(UP,23)
    } else if(view==='Aft') {
      gaze.add(new T.Vector3(0,4,0).applyQuaternion(stack.quaternion))
      offset.set(21,-50,23).applyQuaternion(stack.quaternion)
    } else if(view==='Earth'&&backdrop.earth){
      offset.set(95,145,30)
      gaze.copy(offset).addScaledVector(UP,-450)
      offset.sub(gaze)
    } else if(view==='Sun'||view==='Moon'||view==='Earth'){
      const direction=view==='Sun'?backdrop.sun:view==='Earth'?backdrop.distantEarth:backdrop.moon
      offset.set(0,bodyHeight*.53,8)
      gaze.copy(offset).addScaledVector(direction,450)
      offset.sub(gaze)
    } else if(view==='Flap'||view==='Grid fin'||view==='Nose'){
      const nose=view==='Nose'
      const attachment=new T.Vector3(nose?0:view==='Flap'?-8.5:8.5,bodyHeight*(nose?1.01:view==='Grid fin'?.965:.80),nose?4:8).applyQuaternion(stack.quaternion).add(stack.position)
      gaze.add(new T.Vector3(nose?0:view==='Flap'?-2:3,nose?bodyHeight+100:-17,nose?0:2).applyQuaternion(stack.quaternion))
      if(!nose)gaze.y-=smooth(2_000,35_000,physicalHeight)*12
      offset.copy(attachment.sub(gaze))
    } else {
      gaze.add(new T.Vector3(0,bodyHeight*.48,0).applyQuaternion(stack.quaternion))
      offset.set(44+bodyHeight*.38,8+bodyHeight*.13+smooth(35_000,140_000,physicalHeight)*33+(backdrop.lunarSurface?32:0),105+bodyHeight*.48)
      if(view==='Staging'){
        // Keep the broadcast camera on the same scale when the two meshes
        // replace the intact stack. Ease toward the upper stage as it clears.
        const stackCenter=(vehicle.booster.height+vehicle.ship.height)*.48
        const shipCenter=bodyHeight*.48
        const cleared=smooth(0,9,stagedSeconds)
        const center=flight.kind==='ship'
          ? T.MathUtils.lerp(stackCenter-vehicle.booster.height,shipCenter,cleared)
          : stackCenter
        gaze.copy(stack.position).addScaledVector(longAxis,center)
        offset.set(112,54,204)
        if(watchingStages&&companionOffset){
          // Widen as the stages separate, then let the companion leave the frame naturally.
          const coverage=mode==='Staging'?1:1-smooth(3_000,5_000,companionDistance)
          const halfFrame=Math.tan(rad(fov/2))*Math.min(1,camera.aspect)
          const pairRadius=companionDistance*.55+bodyHeight*.5
          gaze.addScaledVector(toLocal(companionOffset),.5*coverage*smooth(100,420,companionDistance))
          offset.setLength(T.MathUtils.lerp(offset.length(),Math.max(offset.length(),pairRadius/halfFrame),coverage))
        }
      }
    }
    const spherical=new T.Spherical().setFromVector3(offset)
    spherical.theta+=theta
    spherical.phi=T.MathUtils.clamp(spherical.phi+elevation,.09,Math.PI-.09)
    spherical.radius=Math.max(11,spherical.radius*zoom)
    offset.setFromSpherical(spherical)
    const viewChanged=previousView!==view||previousId!==flight.id
    if(viewChanged&&previousId!==flight.id){viewOffset.copy(offset);viewAim.copy(gaze)}
    const moving=mode==='Broadcast'&&!viewChanged&&!switched&&view!=='Staging'
    const blend=moving&&dt>0?1-Math.exp(-dt*4.5):1
    viewOffset.lerp(offset,blend);viewAim.lerp(gaze,blend)
    previousView=view;previousId=flight.id
    camera.position.copy(viewAim).add(viewOffset)
    camera.position.y=Math.max(-physicalHeight+2,camera.position.y)
    const near=T.MathUtils.clamp(viewOffset.length()/180,.5,8)
    if(camera.near!==near){camera.near=near;camera.updateProjectionMatrix()}
    camera.lookAt(viewAim)
    if(steamVolume?.visible){
      const eye=steamVolume.material.uniforms.eye.value.copy(camera.position).sub(padPosition)
      const inside=eye.x>-430&&eye.x<570&&eye.y>0&&eye.y<250&&Math.abs(eye.z)<360
      steamVolume.material.side=inside?T.BackSide:T.FrontSide
      steamVolume.material.depthTest=!inside
    }
    if(shock>.015){
      camera.updateMatrixWorld()
      const screenFlow=effectPosition.copy(slipFactor).transformDirection(camera.matrixWorldInverse)
      const angle=Math.atan2(-screenFlow.x,screenFlow.y)
      for(const {kind,sprite} of smoke)if(kind==='shock')sprite.material.rotation=angle
      if(condensation){
        const inverse=stack.quaternion.clone().invert()
        condensation.material.uniforms.sun.value.copy(sunVector).applyQuaternion(inverse)
        condensation.material.uniforms.eye.value.copy(camera.position).applyQuaternion(inverse)
      }
    }
    if(heat>.08){
      camera.updateMatrixWorld()
      const direction=effectPosition.copy(slip).transformDirection(camera.matrixWorldInverse)
      const angle=Math.atan2(direction.y,direction.x)
      for(const sprite of plasma)sprite.material.rotation=angle
      plasmaUniforms.eye.value.copy(camera.position).applyQuaternion(stack.quaternion.clone().invert())
    }
    if(trajectory)drawTrajectory(trajectory,flight,camera,frame)
    const aimPlume=(stage:ReturnType<typeof makeVehicle>,craft:Craft,meters:number):VehicleExhaust=>{
      const power=craft.throttle
      const layout=craft.kind==='ship'?'ship':'booster'
      const active=power>0?(craft.activeEngines??engineLayout[layout].slice(0,craft.engineCount).map((_,i)=>i)):[]
      // Use simulated gimbal during the flip. Elsewhere, show at most a
      // few degrees of steering toward the automatic attitude command.
      const thrust=craft.thrustDirection??(craft.config.mode==='Autopilot'&&power>0
        ?turnTowards(craft.forward,craft.guidance,rad(6)):craft.forward)
      const axis=toLocal(thrust).normalize().applyQuaternion(stage.stack.quaternion.clone().invert())
      const upFraction=dot(unit(craft.position),thrust)
      const groundGap=meters+(craft.kind==='stack'&&launchSite?16:0)
      const room=upFraction>.1?Math.max(1,groundGap/upFraction):Infinity
      const flip=craft.thrustDirection?1-smooth(.23,.90,dot(unit(craft.position),craft.forward)):0
      const jets=enginePlumes(layout,active,power,meters,room,axis,0,flip)
      const upperPower=hotStageShipThrottle(craft)
      const upperActive=upperPower>0?engineLayout.ship.map((_,i)=>i):[]
      if(upperActive.length)jets.push(...enginePlumes('ship',upperActive,upperPower,meters,10,UP,vehicle.booster.height,0))
      for(const [index,emitter] of stage.emitters.entries()){
        emitter.visible=active.includes(index)
        emitter.quaternion.setFromUnitVectors(UP,jets.find(jet=>!jet.mixed&&jet.seed===index+1)?.axis??UP)
      }
      for(const [index,emitter] of stage.shipEmitters.entries())emitter.visible=upperActive.includes(index)
      stage.light.intensity=power*(1300+Math.exp(-Math.max(0,meters)/7800)*1500)
      const exhaust={stage:stage.stack,jets,elapsed:craft.elapsed}
      stage.plumes?.update(exhaust,camera.position)
      return exhaust
    }
    const plumes=[aimPlume(fleets[flight.kind],flight,physicalHeight)]
    if(companion&&companion.kind!=='stack'&&otherStages[companion.kind].stack.visible){
      plumes.push(aimPlume(otherStages[companion.kind],companion,norm(companion.position)-primary.radius))
    }
    const renderStart=performance.now()
    if(renderer)planet.update(camera,backdrop)
    if (renderer) renderer.render(scene,camera)
    else fallback?.render(camera,pad,[...smokeSprites,...plasma,delugeGlow,...stagingExhaust],backdrop,visibleTerrain,plumes,level,fxTime)
    if(quality==='Auto')reportedQuality=level
    if(quality==='Auto'&&dt>0){
      // Sample the previous frame on WebGL and the CPU draw cost in the software renderer.
      const seconds=fallback?(performance.now()-renderStart)/1000:dt
      if(seconds>0){
        slowFrames=seconds>.044?slowFrames+1:0
        fastFrames=seconds<.023?fastFrames+1:0
        if(slowFrames>=8&&qualityIndex>0){qualityIndex--;slowFrames=fastFrames=0;cameraDirty=true}
        if(fastFrames>=60&&qualityIndex<2){qualityIndex++;slowFrames=fastFrames=0;cameraDirty=true}
      }
    }else slowFrames=fastFrames=0

  }

  return {
    draw,
    get autoQuality(){return reportedQuality},
    software: Boolean(fallback),
    orbit(dx:number,dy:number){theta-=dx*.006;elevation-=dy*.005;cameraDirty=true},
    zoom(delta:number){zoom=T.MathUtils.clamp(zoom*Math.exp(delta*.0012),.48,3.6);cameraDirty=true},
    dispose(){
      disposeDetailed()
      scene.traverse(object=>{
        if(object instanceof T.InstancedMesh)object.dispose()
        if(object instanceof T.Mesh && object.geometry) object.geometry.dispose()
        if(object instanceof T.Mesh && object.material instanceof T.ShaderMaterial) object.material.dispose()
      })
      planet.dispose()
      smoke.forEach(p=>p.sprite.material.dispose())
      cloud.dispose()
      plasma.forEach(sprite=>sprite.material.dispose())
      vaporMaps.forEach(texture=>texture.dispose())
      droplet.dispose()
      sheetMap.dispose()
      jetMaterial.dispose()
      delugeGlow.material.dispose()
      stagingExhaust.forEach(sprite=>sprite.material.dispose())
      for(const tile of terrain)tile.dispose()
      lunarTerrain.dispose()

      environment?.dispose()
      renderer?.dispose()
    },
  }
}
