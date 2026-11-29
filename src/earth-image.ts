import type { EarthCoordinates } from './physics'
import type { LandingTrackPoint } from './session'

const urls={
  earth:new URL('./assets/earth/global.webp',import.meta.url).href,
  orbitCloudDetail:new URL('./assets/earth/orbit-cloud-detail.webp',import.meta.url).href,
  weather:new URL('./assets/earth/weather.webp',import.meta.url).href,
  coast:new URL('./assets/earth/boca-chica.webp',import.meta.url).href,
  region:new URL('./assets/earth/south-texas.webp',import.meta.url).href,
  pad:new URL('./assets/earth/starbase-pad.webp',import.meta.url).href,
  aerial:new URL('./assets/earth/starbase-aerial.webp',import.meta.url).href,
  mars:new URL('./assets/earth/mars.webp',import.meta.url).href,
  moon:new URL('./assets/earth/moon.webp',import.meta.url).href,
}

const planetImages = ['sun','mercury','venus','jupiter','saturn','uranus','neptune','phobos','deimos','io','europa','ganymede','callisto','titan'] as const
type PlanetImage=typeof planetImages[number]
type BaseImage=keyof typeof urls
type LandingImageKey=`landing-${number}-${number}-${number}`
type EarthDetailKey=`world-${number}-${number}`|`gulf-${'west'|'central'|'east'}`
export type SceneImage=BaseImage|LandingImageKey|EarthDetailKey|PlanetImage|'saturn-ring'
export type EarthTile={key:SceneImage;west:number;east:number;south:number;north:number;feather:number;range:number}

export const globalTileSlots=4
export const isLandingImagery=(tile:EarthTile)=>tile.key.startsWith('landing-')
const worldTiles:EarthTile[]=Array.from({length:24},(_,i)=>{
  const x=i%6,y=Math.floor(i/6),west=x*60-180,south=y*45-90
  return {key:`world-${x}-${y}`,west:Math.max(-180,west-.8),east:Math.min(180,west+60.8),
    south:Math.max(-90,south-.8),north:Math.min(90,south+45.8),feather:.018,range:0}
})

export function regionalEarthTiles(latitude:number,longitude:number) {
  const radians=Math.PI/180, cos=Math.cos(latitude*radians)
  return worldTiles.map(tile=>{
    const lat=Math.max(tile.south,Math.min(tile.north,latitude))
    const middle=(tile.east+tile.west)/2
    const delta=((longitude-middle+540)%360)-180
    const lonDistance=Math.max(0,Math.abs(delta)-(tile.east-tile.west)/2)
    return {tile,distance:Math.hypot(lat-latitude,lonDistance*cos)+.001*Math.abs(delta)}
  }).sort((a,b)=>a.distance-b.distance).slice(0,globalTileSlots).map(entry=>entry.tile)
}
// Overlapping patches keep the current image usable as the next one loads.
export function landingImagery(latitude:number,longitude:number):EarthTile[] {
  return [1.5,.24].map((span,index)=>{
    const row=Math.round(latitude/span),column=Math.round(longitude/span)
    const lat=row*span,lon=column*span
    return {
      key:`landing-${index}-${row}-${column}`,
      west:Math.max(-180,lon-span),east:Math.min(180,lon+span),
      south:Math.max(-90,lat-span),north:Math.min(90,lat+span),
      feather:.17,range:index===0?200000:36000,
    }
  })
}

const landingRequests=new Map<SceneImage,string>()
export function prefetchLandingImagery(destination:EarthCoordinates|undefined,track:readonly LandingTrackPoint[],clock:number){
  if(destination)for(const tile of landingImagery(destination.latitude,destination.longitude))requestLandingImage(tile)
  // Warm the first low-altitude approach tile as soon as the route is known,
  // so high time acceleration during coast cannot outrun the image request.
  const approach=track.find(point=>point.at>=clock&&point.altitude<65000)
  if(approach)requestLandingImage(landingImagery(approach.latitude,approach.longitude)[0])
  for(const lead of [25,60,115,180]){
    const point=track.find(point=>point.at>=clock+lead)
    if(!point||point.at>clock+220)continue
    for(const tile of landingImagery(point.latitude,point.longitude)){
      if(point.altitude<tile.range)requestLandingImage(tile)
    }
  }
}

export function surfaceImagery(latitude:number,longitude:number,altitude:number){
  if(altitude>65000)return regionalEarthTiles(latitude,longitude)
  const local=landingImagery(latitude,longitude).filter(tile=>altitude<tile.range)
  for(const tile of local)requestLandingImage(tile)
  return [...regionalEarthTiles(latitude,longitude).slice(0,globalTileSlots-local.length),...local]
}

function requestLandingImage(tile:EarthTile){
  if(!landingRequests.has(tile.key)){
    const params=new URLSearchParams({
      SERVICE:'WMS',REQUEST:'GetMap',VERSION:'1.3.0',CRS:'EPSG:4326',
      LAYERS:'Landsat_WELD_CorrectedReflectance_TrueColor_Global_Annual',STYLES:'',
      BBOX:[tile.south,tile.west,tile.north,tile.east].map(value=>value.toFixed(5)).join(','),
      WIDTH:'1024',HEIGHT:'1024',FORMAT:'image/png',TRANSPARENT:'TRUE',TIME:'2000-12-01',
    })
    landingRequests.set(tile.key,'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?'+params)
  }
  sceneImage(tile.key)
}

export const terrainCoverage:readonly EarthTile[]=[
  {key:'gulf-west',west:-106,east:-88,south:14,north:32,feather:.18,range:0},
  {key:'gulf-central',west:-90,east:-76,south:14,north:32,feather:.17,range:0},
  {key:'gulf-east',west:-78,east:-63,south:15,north:32,feather:.17,range:0},
  {key:'region',west:-98.356,east:-95.956,south:24.797,north:27.197,feather:.22,range:175000},
  {key:'coast',west:-97.35,east:-96.962,south:25.803,north:26.191,feather:.24,range:53000},
  {key:'aerial',west:-97.182,east:-97.13,south:25.973,north:26.025,feather:.24,range:9300},
  {key:'pad',west:-97.169,east:-97.142,south:25.988,north:26.009,feather:.20,range:4300},
]

export function earthTileOrder(tile:EarthTile){
  if(isLandingImagery(tile))return 2
  if(tile.key.startsWith('world-'))return 0
  return tile.range===0?1:3
}

export function bodyImage(body:string):SceneImage|undefined {
  if(body==='Earth')return 'earth'
  if(body==='Moon')return 'moon'
  if(body==='Mars')return 'mars'
  return planetImages.find(name=>name===body.toLowerCase())
}
const images=new Map<SceneImage,{image:HTMLImageElement;pixels?:ImageData;listeners:Set<()=>void>}>()

function trimWorldCache(){
  const ready=[...images.keys()].filter(key=>key.startsWith('world-')&&images.get(key)!.image.naturalWidth)
  for(const old of ready.slice(0,-7))images.delete(old)
  const local=[...images.keys()].filter(key=>key.startsWith('landing-')&&images.get(key)!.image.complete)
  for(const old of local.slice(0,-22)){
    images.delete(old)
    landingRequests.delete(old)
  }
}

export function sceneImage(key:SceneImage, onReady?:()=>void) {
  let entry=images.get(key)
  if(!entry){
    const image=new Image()
    entry={image,listeners:new Set()}
    images.set(key,entry)
    const pending=entry
    image.onload=()=>{
      for(const callback of pending.listeners)callback()
      pending.listeners.clear()
      trimWorldCache()
    }
    image.onerror=()=>{pending.listeners.clear();trimWorldCache()}
    const remote=landingRequests.get(key)
    if(remote)image.crossOrigin='anonymous'
    image.src=remote??(key in urls?urls[key as BaseImage]:new URL(`${import.meta.env.BASE_URL}${key.startsWith('world-')||key.startsWith('gulf-')?'earth-detail':'planet-maps'}/${key}.webp`,document.baseURI).href)
  }
  if(key.startsWith('world-')||key.startsWith('landing-')){
    images.delete(key)
    images.set(key,entry)
  }
  if(entry.image.naturalWidth)return entry.image
  if(onReady&&!entry.image.complete)entry.listeners.add(onReady)
}

export function scenePixels(key:SceneImage,onReady?:()=>void) {
  const image=sceneImage(key,onReady)
  if(!image)return
  const entry=images.get(key)!
  if(!entry.pixels){
    const canvas=document.createElement('canvas')
    const limit=key.startsWith('world-')?2320:key==='earth'||key==='moon'||key==='mars'?5120:key==='weather'?6144:3200
    const scale=Math.min(1,limit/image.naturalWidth)
    canvas.width=Math.round(image.naturalWidth*scale);canvas.height=Math.round(image.naturalHeight*scale)
    const ctx=canvas.getContext('2d',{willReadFrequently:true})!
    ctx.drawImage(image,0,0,canvas.width,canvas.height)
    entry.pixels=ctx.getImageData(0,0,canvas.width,canvas.height)
  }
  return entry.pixels
}

export function earthTexture(onReady?:()=>void) {
  return scenePixels('earth',onReady)
}

export function earthIndex(x:number,y:number,z:number,image:ImageData) {
  const u=(Math.atan2(y,x)/(2*Math.PI)+1.5)%1
  const v=.5-Math.asin(Math.max(-1,Math.min(1,z)))/Math.PI
  return textureIndex(u,v,image)
}

export function textureIndex(u:number,v:number,image:ImageData) {
  const x=Math.min(image.width-1,Math.max(0,Math.floor(u*image.width)))
  const y=Math.min(image.height-1,Math.max(0,Math.floor(v*image.height)))
  return (y*image.width+x)*4
}
