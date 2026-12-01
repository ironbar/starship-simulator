import * as T from 'three'
import { vehicle } from './physics'

const radius=4.48
const shoulder=35.1
const noseLength=vehicle.ship.height-shoulder

function hullRadius(y:number){
  const t=T.MathUtils.clamp((y-shoulder)/noseLength,0,1)
  return radius*Math.cos(t*Math.PI/2)**.71
}

const steel=new T.MeshStandardMaterial({color:0xc2c5c6,metalness:.78,roughness:.36})
steel.onBeforeCompile=shader=>{
  shader.vertexShader='varying vec3 skinPoint;\n'+shader.vertexShader.replace(
    '#include <begin_vertex>','#include <begin_vertex>\nskinPoint=position;')
  shader.fragmentShader='varying vec3 skinPoint;\n'+shader.fragmentShader.replace('#include <color_fragment>',`
    #include <color_fragment>
    float y=skinPoint.y;
    float seam=abs(fract(y/1.82+.5)-.5);
    float seamWidth=max(fwidth(y/1.82),.009);
    float weld=(1.-smoothstep(.007,.007+seamWidth,seam))*(1.-smoothstep(.045,.15,seamWidth));
    float azimuth=atan(skinPoint.z,skinPoint.x);
    float brushing=sin(azimuth*135.+sin(azimuth*71.)*2.);
    brushing*=1.-smoothstep(.4,2.,fwidth(azimuth)*135.);
    diffuseColor.rgb*=1.-weld*.13+brushing*.023;
  `)
}
steel.customProgramCacheKey=()=>'starship-steel-skin'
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
export function createStarshipSkin(software:boolean){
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
  for(const [start,material] of [[0,steel],[Math.PI,ceramicSkin()]] as const){
    const skin=new T.LatheGeometry(points,segments,start,Math.PI)
    const uv=skin.getAttribute('uv')
    const position=skin.getAttribute('position')
    for(let i=0;i<uv.count;i++){
      uv.setY(i,position.getY(i)/vehicle.ship.height)
    }
    shell.add(new T.Mesh(skin,material))
  }
  // Small glazed windows follow the curve of the nose with clearance from the shell.
  for(const offset of [-.21,0,.21]){
    const outline=[39.25,39.56,39.90].map(y=>new T.Vector2(hullRadius(y)+.026,y))
    const panel=new T.LatheGeometry(outline,8,Math.PI/2+offset-.064,.128)
    shell.add(new T.Mesh(panel,glass))
  }
  return shell
}
