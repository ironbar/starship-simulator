type Ring = { count:number; radius:number; phase:number; bell:number; group:'fixed'|'gimbal'|'sea'|'vacuum' }
const configurations = {
  booster: [
    {count:20,radius:3.84,phase:0,bell:.48,group:'fixed'},
    {count:10,radius:2.51,phase:Math.PI/20,bell:.47,group:'gimbal'},
    {count:3,radius:1.05,phase:Math.PI,bell:.46,group:'gimbal'},
  ],
  ship: [
    {count:3,radius:2.82,phase:Math.PI,bell:1.03,group:'vacuum'},
    {count:3,radius:.88,phase:0,bell:.45,group:'sea'},
  ],
} as const satisfies Record<string,readonly Ring[]>

function layout(rings:readonly Ring[]) {
  return rings.flatMap(ring=>Array.from({length:ring.count},(_,i)=>{
    const azimuth=ring.phase+2*Math.PI*i/ring.count
    return {x:Math.sin(azimuth)*ring.radius,z:-Math.cos(azimuth)*ring.radius,bell:ring.bell,group:ring.group}
  }))
}

export const engineLayout = { booster:layout(configurations.booster),ship:layout(configurations.ship) }
