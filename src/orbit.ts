import { cross, dot, earth, norm, plus, scale, unit, type Vector } from './physics'

const AU = 149_597_870_700
const day = 86400
const tau = 2*Math.PI

export type Body = { name: string; radius: number; mu: number; rotation: number; color: string; distance?: number; period?: number; phase?: number; parent?: string; atmosphere?: [number,number] }
export const bodies: Record<string, Body> = {
  Sun: { name:'Sun', radius:696_340_000, mu:1.3271244e20, rotation:2.87e-6, color:'#fbbb64' },
  Mercury: {name:'Mercury',radius:2_439_700,mu:2.2032e13,rotation:1.24e-6,color:'#aaa197',distance:.3871*AU,period:87.97*day,phase:1.38,parent:'Sun'},
  Venus: {name:'Venus',radius:6_051_800,mu:3.24859e14,rotation:-2.99e-7,color:'#e5be83',distance:.7233*AU,period:224.7*day,phase:3.09,parent:'Sun',atmosphere:[65,15900]},
  Earth: {...earth,name:'Earth',color:'#77addf',distance:AU,period:365.256*day,phase:1.75,parent:'Sun',atmosphere:[1.225,8500]},
  Moon: {name:'Moon',radius:1_737_400,mu:4.90487e12,rotation:2.66e-6,color:'#c2c1c5',distance:384_400_000,period:27.322*day,phase:1.4,parent:'Earth'},
  Mars: {name:'Mars',radius:3_389_500,mu:4.28284e13,rotation:7.088e-5,color:'#d98161',distance:1.5237*AU,period:686.98*day,phase:6.2,parent:'Sun',atmosphere:[.020,11100]},
  Phobos: {name:'Phobos',radius:11080,mu:7.11e5,rotation:2.28e-4,color:'#aa8b70',distance:9_376_000,period:.319*day,phase:0,parent:'Mars'},
  Deimos: {name:'Deimos',radius:6200,mu:9.62e4,rotation:5.76e-5,color:'#b29582',distance:23_463_000,period:1.263*day,phase:1,parent:'Mars'},
  Jupiter: {name:'Jupiter',radius:69_911_000,mu:1.26687e17,rotation:1.76e-4,color:'#dec0a1',distance:5.203*AU,period:4332.59*day,phase:.6,parent:'Sun'},
  Io: {name:'Io',radius:1_821_600,mu:5.96e12,rotation:4.11e-5,color:'#dfc96b',distance:421_700_000,period:1.769*day,phase:0,parent:'Jupiter'},
  Europa: {name:'Europa',radius:1_560_800,mu:3.20e12,rotation:2.05e-5,color:'#d2c7a3',distance:671_100_000,period:3.551*day,phase:1,parent:'Jupiter'},
  Ganymede: {name:'Ganymede',radius:2_634_100,mu:9.887e12,rotation:1.01e-5,color:'#978372',distance:1_070_400_000,period:7.155*day,phase:2,parent:'Jupiter'},
  Callisto: {name:'Callisto',radius:2_410_300,mu:7.18e12,rotation:4.36e-6,color:'#8a827b',distance:1_882_700_000,period:16.689*day,phase:3,parent:'Jupiter'},
  Saturn: {name:'Saturn',radius:58_232_000,mu:3.79312e16,rotation:1.64e-4,color:'#daca99',distance:9.537*AU,period:10759*day,phase:.87,parent:'Sun'},
  Titan: {name:'Titan',radius:2_574_700,mu:8.978e12,rotation:4.56e-6,color:'#d5a670',distance:1_221_870_000,period:15.945*day,phase:1,parent:'Saturn',atmosphere:[5.3,20000]},
  Uranus: {name:'Uranus',radius:25_362_000,mu:5.79394e15,rotation:-1.01e-4,color:'#94d9df',distance:19.191*AU,period:30688*day,phase:5.47,parent:'Sun'},
  Neptune: {name:'Neptune',radius:24_622_000,mu:6.8365e15,rotation:1.08e-4,color:'#7491dd',distance:30.069*AU,period:60182*day,phase:5.31,parent:'Sun'},
}

export function ephemeris(body: Body, t: number, normal: Vector = [0,0,1]) {
  if (!body.distance || !body.period) return {position:[0,0,0] as Vector,velocity:[0,0,0] as Vector}
  const x = Math.abs(normal[0]) > .95 ? unit(cross([0,1,0],normal)) : unit(cross(normal,cross([1,0,0],normal)))
  const y = cross(normal,x)
  const angular = tau/body.period
  const angle = (body.phase ?? 0) + t*angular
  return {
    position:scale(plus(scale(x,Math.cos(angle)),scale(y,Math.sin(angle))),body.distance),
    velocity:scale(plus(scale(x,-Math.sin(angle)),scale(y,Math.cos(angle))),body.distance*angular),
  }
}

export function elements(position: Vector, velocity: Vector, body: Body = bodies.Earth) {
  const r = norm(position), v2=dot(velocity,velocity)
  const momentum=cross(position,velocity)
  const eccentricityVector=plus(scale(cross(velocity,momentum),1/body.mu),scale(position,-1/r))
  const eccentricity=norm(eccentricityVector)
  const parameter=dot(momentum,momentum)/body.mu
  const axis=1/(2/r-v2/body.mu)
  return {
    apoapsis: eccentricity<1 ? axis*(1+eccentricity)-body.radius : Infinity,
    periapsis: parameter/(1+eccentricity)-body.radius,
    period: axis>0 ? tau*Math.sqrt(axis**3/body.mu) : Infinity,
    eccentricity, eccentricityVector, axis, parameter,
    inclination: Math.atan2(Math.hypot(momentum[0],momentum[1]),momentum[2])*180/Math.PI,
    normal:unit(momentum),
  }
}

export function orbitPoints(position:Vector, velocity:Vector, body:Body, count=128) {
  const o=elements(position,velocity,body)
  if(o.parameter<1) return []
  const p=o.eccentricity>.00001?unit(o.eccentricityVector):unit(position)
  const q=cross(o.normal,p)
  const limit=o.eccentricity>1?Math.acos(-1/o.eccentricity)*.95:Math.PI
  return Array.from({length:count+1},(_,i)=>{
    const theta=limit*(2*i/count-1)
    const distance=o.parameter/(1+o.eccentricity*Math.cos(theta))
    return plus(scale(p,distance*Math.cos(theta)),scale(q,distance*Math.sin(theta)))
  })
}

/** Solve Kepler's equation in the current osculating ellipse. */
export function coast(position:Vector,velocity:Vector,body:Body,dt:number) {
  const o=elements(position,velocity,body)
  if (o.axis<=0 || o.eccentricity>.995 || o.parameter<1) {
    const f=(p:Vector)=>scale(p,-body.mu/norm(p)**3)
    const next=plus(plus(position,scale(velocity,dt)),scale(f(position),.5*dt*dt))
    return {position:next,velocity:plus(velocity,scale(plus(f(position),f(next)),dt*.5))}
  }
  const a=o.axis, e=o.eccentricity, b=a*Math.sqrt(1-e*e)
  const p=e>1e-8?unit(o.eccentricityVector):unit(position)
  const q=cross(o.normal,p)
  let anomaly=Math.atan2(dot(position,q)/b,dot(position,p)/a+e)
  const mean=(anomaly-e*Math.sin(anomaly)+Math.sqrt(body.mu/a**3)*dt)%tau
  anomaly=mean
  for(let i=0;i<12;i++) {
    const error=anomaly-e*Math.sin(anomaly)-mean
    if(Math.abs(error)<1e-12) break
    anomaly-=error/(1-e*Math.cos(anomaly))
  }
  const c=Math.cos(anomaly), s=Math.sin(anomaly)
  const d=Math.sqrt(body.mu/a**3)/(1-e*c)
  return {position:plus(scale(p,a*(c-e)),scale(q,b*s)),velocity:plus(scale(p,-a*s*d),scale(q,b*c*d))}
}

function stumpff(z:number) {
  if(z>1e-5) return [(1-Math.cos(Math.sqrt(z)))/z,(Math.sqrt(z)-Math.sin(Math.sqrt(z)))/z**1.5]
  if(z< -1e-5) return [(Math.cosh(Math.sqrt(-z))-1)/-z,(Math.sinh(Math.sqrt(-z))-Math.sqrt(-z))/(-z)**1.5]
  return [.5-z/24+z*z/720,1/6-z/120+z*z/5040]
}

/** Zero-revolution universal-variable Lambert solution. */
export function intercept(from:Vector,to:Vector,duration:number,body:Body,longWay=false) {
  const r1=norm(from),r2=norm(to)
  const cosine=Math.max(-1,Math.min(1,dot(from,to)/r1/r2))
  const a=(longWay?-1:1)*Math.sqrt(r1*r2*(1+cosine))
  if (Math.abs(a)<1) return null
  function time(z:number) {
    const [c,s]=stumpff(z)
    const y=r1+r2+a*(z*s-1)/Math.sqrt(c)
    if(y<0) return {t:0,y}
    return {t:((y/c)**1.5*s+a*Math.sqrt(y))/Math.sqrt(body.mu),y}
  }
  let lo=-4*Math.PI**2, hi=4*Math.PI**2-1e-4, result=time(0)
  for(let i=0;i<62;i++){
    const z=(lo+hi)/2
    result=time(z)
    if(result.t<duration) lo=z
    else hi=z
  }
  if(result.y<=0 || Math.abs(result.t-duration)>Math.max(.01,duration*1e-6))return null
  const f=1-result.y/r1,g=a*Math.sqrt(result.y/body.mu),gd=1-result.y/r2
  return { departure:scale(plus(to,scale(from,-f)),1/g), arrival:scale(plus(scale(to,gd),scale(from,-1)),1/g) }
}

/** Hyperbolic velocity at a parking position for a requested outgoing velocity at infinity. */
export function ejection(position:Vector, infinity:Vector, body:Body) {
  const r=norm(position), up=unit(position), outgoing=unit(infinity)
  const cosine=dot(up,outgoing)
  const plane=unit(cross(up,outgoing))
  if(norm(plane)<.9)return null
  const sideways=unit(cross(plane,up))
  const sine=dot(sideways,outgoing)
  const speed=Math.sqrt(dot(infinity,infinity)+2*body.mu/r)
  const total=r*speed**2/body.mu
  const func=(angle:number)=>(total*Math.cos(angle)**2-1)*cosine-total*Math.cos(angle)*Math.sin(angle)*sine+1
  let prev=func(-Math.PI/2+.0001),left=-Math.PI/2+.0001
  const candidates:Vector[]=[]
  for(let i=1;i<=80;i++){
    let right=-Math.PI/2+.0001+(Math.PI-.0002)*i/80
    const next=func(right)
    if(next*prev<=0){
      const edge=right
      for(let j=0;j<34;j++){
        const mid=(left+right)/2
        if(func(mid)*prev<=0)right=mid
        else left=mid
      }
      const angle=(left+right)/2
      const velocity=plus(scale(up,speed*Math.sin(angle)),scale(sideways,speed*Math.cos(angle)))
      const o=elements(position,velocity,body)
      if(dot(o.eccentricityVector,cross(plane,outgoing))<0 && (dot(velocity,up)>=0||o.periapsis>120000))candidates.push(velocity)
      right=edge
    }
    left=right;prev=next
  }
  return candidates
}

export function timeToApsis(position:Vector,velocity:Vector,body:Body,apoapsis:boolean) {
  const orbit=elements(position,velocity,body)
  if(orbit.eccentricity>=1||orbit.eccentricity<1e-6)return 0
  const axis=orbit.axis, eccentricity=orbit.eccentricity
  const eccentricAxis=unit(orbit.eccentricityVector)
  const transverse=cross(orbit.normal,eccentricAxis)
  const eccentric=Math.atan2(dot(position,transverse)/(axis*Math.sqrt(1-eccentricity**2)),dot(position,eccentricAxis)/axis+eccentricity)
  const mean=eccentric-eccentricity*Math.sin(eccentric)
  const phase=((apoapsis?Math.PI:0)-mean+tau)%tau
  return phase*orbit.period/tau
}
