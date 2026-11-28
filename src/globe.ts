import { feature } from 'topojson-client'
import type { MultiPolygon, Polygon } from 'geojson'
import type { GeometryCollection, Topology } from 'topojson-specification'
import landData from 'world-atlas/land-110m.json'
import { rad, type Vector } from './physics'

const land = feature(landData as unknown as Topology, landData.objects.land as unknown as GeometryCollection)
const rings = land.features.flatMap(({geometry}) => {
  if(!geometry) return []
  if(geometry.type==='MultiPolygon')return (geometry as MultiPolygon).coordinates
  return geometry.type==='Polygon'?[(geometry as Polygon).coordinates]:[]
})
export const coastlines=rings.map(polygon=>polygon.map(ring=>ring.map(([lon,lat]):Vector=>{
  const latitude=rad(lat),longitude=rad(lon)
  return [Math.cos(latitude)*Math.cos(longitude),Math.cos(latitude)*Math.sin(longitude),Math.sin(latitude)]
})))

export function paintEarth() {
  const canvas=document.createElement('canvas')
  canvas.width=1536; canvas.height=768
  const ctx=canvas.getContext('2d')!
  const sea=ctx.createLinearGradient(0,0,0,canvas.height)
  sea.addColorStop(0,'#195285');sea.addColorStop(.48,'#093766');sea.addColorStop(1,'#215687')
  ctx.fillStyle=sea;ctx.fillRect(0,0,canvas.width,canvas.height)
  const land=ctx.createLinearGradient(0,0,0,canvas.height)
  land.addColorStop(0,'#d1dee1');land.addColorStop(.18,'#637f68');land.addColorStop(.38,'#a39669');land.addColorStop(.52,'#728454');land.addColorStop(.75,'#65836b');land.addColorStop(.93,'#c7d5d5');land.addColorStop(1,'#e0e9e9')
  ctx.fillStyle=land;ctx.strokeStyle='#799982';ctx.lineWidth=.9
  for(const polygon of rings){
    ctx.beginPath()
    for(const ring of polygon)ring.forEach(([lon,lat],i)=>{
      const x=(lon+180)/360*canvas.width,y=(90-lat)/180*canvas.height
      if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y)
    })
    ctx.fill('evenodd');ctx.stroke()
  }
  return canvas
}
