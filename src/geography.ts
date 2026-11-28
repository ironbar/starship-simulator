import { earth, norm, rad, type Vector } from './physics'
import elevations from './assets/earth/elevation.json'

export type Region = {
  name:string; latitude:number; longitude:number; span:number; grid:number; heights:number[]
}

export const regions:Region[]=Object.values(elevations)
const degrees=180/Math.PI
const longitudeAt=(x:number)=>((x%360+540)%360)-180

export function coordinates(position:Vector, rotation:number, elapsed:number) {
  return {
    latitude:Math.atan2(position[2],Math.hypot(position[0],position[1]))*degrees,
    longitude:longitudeAt((Math.atan2(position[1],position[0])-rotation*elapsed)*degrees),
  }
}
export function regionAt(latitude:number,longitude:number, expansion=1) {
  return regions.find(region=>Math.abs(latitude-region.latitude)<=region.span*expansion&&Math.abs(longitudeAt(longitude-region.longitude))<=region.span*expansion)
}
export function sampleElevation(region:Region, latitude:number,longitude:number) {
  const c=(longitudeAt(longitude-region.longitude)/region.span+1)*.5*(region.grid-1)
  const r=(1-(latitude-region.latitude)/region.span)*.5*(region.grid-1)
  if(c<0||r<0||c>region.grid-1||r>region.grid-1)return 0
  const x=Math.min(region.grid-2,Math.floor(c)),y=Math.min(region.grid-2,Math.floor(r))
  const f=c-x,g=r-y
  const a=region.heights[y*region.grid+x],b=region.heights[y*region.grid+x+1]
  const u=region.heights[(y+1)*region.grid+x],v=region.heights[(y+1)*region.grid+x+1]
  // Same south-west to north-east diagonal used by Three's PlaneGeometry.
  return f+g<=1?a+(b-a)*f+(u-a)*g:v+(u-v)*(1-f)+(b-v)*(1-g)
}
export function groundElevation(latitude:number,longitude:number) {
  const region=regionAt(latitude,longitude)
  return region?sampleElevation(region,latitude,longitude):0
}
export function underEarthCraft(position:Vector,elapsed:number) {
  if(norm(position)-earth.radius>4000)return 0
  const {latitude,longitude}=coordinates(position,earth.rotation,elapsed)
  return groundElevation(latitude,longitude)
}
export function terrainWidth(region:Region) {
  return 2*earth.radius*rad(region.span)*Math.cos(rad(region.latitude))
}
export function terrainDepth(region:Region) {
  return 2*earth.radius*rad(region.span)
}
