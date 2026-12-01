import * as T from 'three'
import { vehicle } from './physics'

const radius=4.48
const shoulder=35.1
const noseLength=vehicle.ship.height-shoulder

function hullRadius(y:number){
  const t=T.MathUtils.clamp((y-shoulder)/noseLength,0,1)
  return radius*Math.cos(t*Math.PI/2)**.71
}

const glass=new T.MeshStandardMaterial({color:0x142230,metalness:.26,roughness:.22})
let ceramic:T.MeshStandardMaterial|undefined

function ceramicSkin(){
  if(ceramic)return ceramic
  const image=document.createElement('canvas')
  const rows=156, columns=52, tileWidth=16, rowHeight=13
  image.width=columns*tileWidth
  image.height=rows*rowHeight
  const texture=new T.CanvasTexture(image)
  texture.colorSpace=T.SRGBColorSpace
  texture.anisotropy=8
  const ctx=image.getContext('2d')!
  ctx.fillStyle='#24282e'
  ctx.fillRect(0,0,image.width,image.height)
  for(let row=-1;row<=rows;row++){
    for(let column=-1;column<=columns;column++){
      const x=(column+((row&1)?.5:0))*tileWidth,y=row*rowHeight
      const value=23+((row*43+column*31+row*column*7)&7)
      ctx.fillStyle=`rgb(${value},${value+2},${value+5})`
      ctx.beginPath()
      for(let i=0;i<6;i++){
        const angle=(i*60+30)*Math.PI/180
        const dx=(tileWidth/2-.65)*Math.cos(angle)/Math.cos(Math.PI/6)
        const dy=(rowHeight*2/3-.85)*Math.sin(angle)
        if(i===0)ctx.moveTo(x+dx,y+dy)
        else ctx.lineTo(x+dx,y+dy)
      }
      ctx.closePath()
      ctx.fill()
    }
  }
  texture.needsUpdate=true
  ceramic=new T.MeshStandardMaterial({color:0xffffff,map:texture,metalness:.07,roughness:.78})
  ceramic.userData.image=ctx.getImageData(0,0,image.width,image.height)
  ceramic.userData.inspectionPhoto=image
  return ceramic
}

/** Two surfaces share exactly the same profile and meet at their edge. */
export function createStarshipSkin(software:boolean,steel:T.MeshStandardMaterial){
  const shell=new T.Group()
  const points=[new T.Vector2(4.34,0),new T.Vector2(radius,.58)]
  for(let y=2;y<shoulder;y+=2)points.push(new T.Vector2(radius,y))
  points.push(new T.Vector2(radius,shoulder))
  for(let i=1;i<=32;i++){
    const y=shoulder+noseLength*i/32
    points.push(new T.Vector2(i===32?0:hullRadius(y),y))
  }
  const segments=software?28:96
  // The windward side faces -X. Both halves have matched edge vertices and normals.
  const steelSkin=new T.Mesh(new T.LatheGeometry(points,segments,0,Math.PI),steel)
  const heatShield=new T.Mesh(new T.LatheGeometry(points,segments,Math.PI,Math.PI),ceramicSkin())
  for(const part of [steelSkin,heatShield]){
    const skin=part.geometry
    const uv=skin.getAttribute('uv')
    const position=skin.getAttribute('position')
    for(let i=0;i<uv.count;i++){
      const height=position.getY(i)/vehicle.ship.height
      if(part===steelSkin){
        // Use the range covering the main tank finish in the booster material atlas.
        uv.setXY(i,.375+.25*uv.getX(i),.25+.5*height)
      }else uv.setY(i,height)
    }
    shell.add(part)
  }
  // Small glazed windows follow the curve of the nose with clearance from the shell.
  for(const offset of [-.21,0,.21]){
    const outline=[39.25,39.56,39.90].map(y=>new T.Vector2(hullRadius(y)+.026,y))
    const panel=new T.LatheGeometry(outline,8,Math.PI/2+offset-.064,.128)
    shell.add(new T.Mesh(panel,glass))
  }
  return {shell,steelSkin}
}
