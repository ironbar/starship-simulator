import type { QualityLevel } from './scene'
import * as T from 'three'

import { smooth } from './flight-effects'
import { jetRadiusAt, type EngineJet, type VehicleExhaust } from './engine-plume'
import { earthTileOrder, terrainCoverage, surfaceImagery, bodyImage, earthIndex, textureIndex, sceneImage, scenePixels } from './earth-image'
import { cloudHeights, sphereRay, type PlanetFrame } from './planet-view'
const sun = new T.Vector3(.6,.47,.59).normalize()
const fill = new T.Vector3(.4,.13,.8).normalize()
const highlight = new T.Vector3(-.60,.17,.80).normalize()

type Face = {
  offsets: [number, number, number]
  normal: T.Vector3
  uv?:[number,number]
  corners?:[number,number,number,number,number,number]
}
type MeshData = {
  vertices: T.Vector3[]
  faces: Face[]
  projected: Float64Array
}
type Fragment = {
  points: Float64Array
  offsets: [number,number,number]
  z: number
  color: string
  photo?:CanvasImageSource
  uv?:Face['corners']
  detail?:{image:HTMLImageElement;span:readonly [number,number]}
}

/** Compatibility renderer for browsers without WebGL2. The camera and meshes are
 * shared with Three's renderer. Canvas fills perspective-projected mesh faces. */
export function createSoftwareRenderer(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('2d', { alpha: false })
  if (!context) throw new Error('The browser has no available canvas renderer.')
  const ctx = context
  const sky=document.createElement('canvas')
  const skyPixels=sky.getContext('2d')!
  let imageDirty=false
  const imageLoaded=()=>{imageDirty=true}
  for(const name of ['earth','weather','coast','region','aerial'] as const)sceneImage(name,imageLoaded)
  const random=(x:number,y:number)=>{const f=Math.sin(x*127.1+y*311.7)*43758.5453;return f-Math.floor(f)}
  const cached = new WeakMap<T.BufferGeometry, MeshData>()
  const colorCache = new Map<number, string[]>()
  const matrix = new T.Matrix4()
  const normalMatrix = new T.Matrix3()
  const viewProjection = new T.Matrix4()
  const vertex = new T.Vector3()
  const normal = new T.Vector3()
  const rotation = new T.Vector3()
  const cameraDirection = new T.Vector3()
  const rgb = new T.Color()
  const stacks: Fragment[] = []
  let pixelRatio = 1
  let inspection=false

  function paletteFor(material: T.MeshStandardMaterial) {
    let colors = colorCache.get(material.id)
    if (colors) return colors
    rgb.copy(material.color).convertLinearToSRGB()
    const emissive = material.emissiveIntensity > 1 ? 1 : 0
    colors = Array.from({length: 49}, (_, index) => {
      if (emissive) return material.emissiveIntensity>3?'#fff2d5':'#ffb071'
      const light = index / 48 * 1.76
      const channel = (value: number, tint: number) => Math.min(255, Math.round((value * light + tint) * 255))
      return 'rgb(' + channel(rgb.r,.028+light*.035) + ',' + channel(rgb.g,.033+light*.008) + ',' + channel(rgb.b,.05) + ')'
    })
    colorCache.set(material.id, colors)
    return colors
  }

  function prepare(geometry: T.BufferGeometry) {
    const existing = cached.get(geometry)
    if (existing) return existing
    const position = geometry.getAttribute('position')
    const vertices: T.Vector3[] = []
    const offsets = new Map<string, number>()
    const indices = Array.from({ length: position.count }, (_, i) => {
      const value = new T.Vector3().fromBufferAttribute(position, i)
      const key = [value.x,value.y,value.z].map(n=>Math.round(n*10000)).join()
      const match = offsets.get(key)
      if (match !== undefined) return match
      const offset = vertices.length * 3
      vertices.push(value)
      offsets.set(key, offset)
      return offset
    })
    const meshIndices = geometry.index
    const uv=geometry.getAttribute('uv')
    const length = meshIndices?.count ?? position.count
    const faces: Face[] = []
    for (let i=0;i<length;i+=3) {
      const old=[0,1,2].map(j=>meshIndices?.getX(i+j)??i+j)
      const face = old.map(j=>indices[j]) as Face['offsets']
      const [a,b,c] = face.map(j=>vertices[j/3])
      const direction = new T.Vector3().subVectors(b,a).cross(new T.Vector3().subVectors(c,a))
      if(direction.lengthSq()>1e-16) {
        const parameter:Face['uv']=uv?[old.reduce((sum,j)=>sum+uv.getX(j),0)/3,old.reduce((sum,j)=>sum+uv.getY(j),0)/3]:undefined
        const corners:Face['corners']=uv?[uv.getX(old[0]),1-uv.getY(old[0]),uv.getX(old[1]),1-uv.getY(old[1]),uv.getX(old[2]),1-uv.getY(old[2])]:undefined
        faces.push({offsets:face,normal:direction.normalize(),uv:parameter,corners})
      }
    }
    const data={vertices,faces,projected:new Float64Array(vertices.length*3)}
    cached.set(geometry,data)
    return data
  }

  function transform(mesh: T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>, width: number, height: number) {
    const {vertices,faces,projected}=prepare(mesh.geometry)
    const colors=paletteFor(mesh.material)
    matrix.multiplyMatrices(viewProjection,mesh.matrixWorld)
    normalMatrix.getNormalMatrix(mesh.matrixWorld)
    for (let i=0;i<vertices.length;i++) {
      vertex.copy(vertices[i]).applyMatrix4(matrix)
      const j=i*3
      projected[j]=(vertex.x*.5+.5)*width
      projected[j+1]=(.5-vertex.y*.5)*height
      projected[j+2]=vertex.z
    }
    for (const face of faces) {
      const [a,b,c]=face.offsets
      if(projected[a+2]<-1 || projected[a+2]>1 || projected[b+2]<-1 || projected[b+2]>1 || projected[c+2]<-1 || projected[c+2]>1) continue
      const ax=projected[a], ay=projected[a+1]
      const bx=projected[b], by=projected[b+1]
      const cx=projected[c], cy=projected[c+1]
      if ((bx-ax)*(cy-ay)-(by-ay)*(cx-ax)>=0) continue
      if ((ax<0 && bx<0 && cx<0) || (ax>width && bx>width && cx>width) || (ay<0 && by<0 && cy<0) || (ay>height && by>height && cy>height)) continue
      normal.copy(face.normal).applyNormalMatrix(normalMatrix)
      const reflecting = mesh.material.metalness
      const warmth=Math.max(0,normal.dot(sun))
      const specular=Math.pow(Math.max(0,normal.dot(highlight)),19)*reflecting*.80
      const secondary=Math.pow(Math.max(0,normal.dot(fill)),8)*reflecting*.55
      const light=.28+.40*warmth+.36*Math.max(0,normal.dot(fill))+specular+secondary+Math.max(0,normal.y)*.14
      let color=colors[Math.min(48,Math.round(light/1.76*48))]
      const photo=mesh.material.userData.image as ImageData | undefined
      if(photo&&face.uv){
        const x=Math.min(photo.width-1,Math.max(0,Math.floor(face.uv[0]*photo.width)))
        const y=Math.min(photo.height-1,Math.max(0,Math.floor((1-face.uv[1])*photo.height)))
        const i=(y*photo.width+x)*4
        const l=Math.min(1.37,.68+light*.68)
        color='rgb('+Math.round(photo.data[i]*l+14)+','+Math.round(photo.data[i+1]*l+15)+','+Math.round(photo.data[i+2]*l+19)+')'
      }
      stacks.push({
        points:projected,offsets:face.offsets,z:(projected[a+2]+projected[b+2]+projected[c+2])/3,color,
        photo:mesh.material.userData.photo??(inspection?mesh.material.userData.inspectionPhoto:undefined),uv:face.corners,detail:mesh.material.userData.detailPhoto,
      })
    }
  }

  function drawPhoto(photo:CanvasImageSource,uv:NonNullable<Face['corners']>,x0:number,y0:number,x1:number,y1:number,x2:number,y2:number,opacity=.68) {
    const [u0,v0,u1,v1,u2,v2]=uv
    const du1=u1-u0,du2=u2-u0,dv1=v1-v0,dv2=v2-v0
    const determinant=du1*dv2-du2*dv1
    if(Math.abs(determinant)<1e-10)return
    const dx1=x1-x0,dx2=x2-x0,dy1=y1-y0,dy2=y2-y0
    const a=(dx1*dv2-dx2*dv1)/determinant
    const b=(dy1*dv2-dy2*dv1)/determinant
    const c=(dx2*du1-dx1*du2)/determinant
    const d=(dy2*du1-dy1*du2)/determinant
    ctx.save()
    ctx.clip()
    ctx.setTransform(a,b,c,d,x0-a*u0-c*v0,y0-b*u0-d*v0)
    ctx.globalAlpha=opacity
    ctx.drawImage(photo,0,0,1,1)
    ctx.restore()
  }

  function sample(image:ImageData,u:number,v:number,out:Float32Array,channels=3,repeat=true){
    const w=image.width,h=image.height
    const x=Math.max(0,Math.min(w-1,u*w-.5)),y=Math.max(0,Math.min(h-1,v*h-.5))
    const ix=Math.floor(x),iy=Math.floor(y),f=x-ix,g=y-iy
    const nx=ix+1<w?ix+1:repeat?0:ix,ny=Math.min(h-1,iy+1)
    const a=(iy*w+ix)*4,b=(iy*w+nx)*4,c=(ny*w+ix)*4,d=(ny*w+nx)*4
    const p=image.data
    for(let i=0;i<channels;i++)out[i]=(p[a+i]*(1-f)+p[b+i]*f)*(1-g)+(p[c+i]*(1-f)+p[d+i]*f)*g
  }
  const sampleColor=new Float32Array(4)
  const wrap=(u:number)=>u-Math.floor(u)
  function orbitalCloudSample(photo:ImageData,x:number,y:number,z:number,frequency:number,storm:number,high:boolean){
    const sx=Math.abs(x)**5,sy=Math.abs(y)**5,sz=Math.abs(z)**5
    const a=x*frequency+.31*Math.sin(z*16+.12)
    const b=y*frequency+.31*Math.sin(x*16+.91)
    const c=z*frequency+.31*Math.sin(y*16+2.7)
    const mixSample=high?0:storm
    const primary=high?2:1
    sample(photo,wrap(b+.39),1-wrap(c+.13),sampleColor)
    let brightness=(sampleColor[primary]+(sampleColor[0]-sampleColor[primary])*mixSample)*sx
    sample(photo,wrap(c+.11),1-wrap(a+.53),sampleColor)
    brightness+=(sampleColor[primary]+(sampleColor[0]-sampleColor[primary])*mixSample)*sy
    sample(photo,wrap(a+.67),1-wrap(b+.32),sampleColor)
    return (brightness+(sampleColor[primary]+(sampleColor[0]-sampleColor[primary])*mixSample)*sz)/(255*(sx+sy+sz))
  }

  const degrees=180/Math.PI
  const longitude=(x:number,y:number)=>(Math.atan2(y,x)/(2*Math.PI)+1.5)%1
  const latitude=(z:number)=>.5-Math.asin(Math.max(-1,Math.min(1,z)))/Math.PI

  function background(width:number,height:number,camera:T.PerspectiveCamera,planet:PlanetFrame,quality:QualityLevel) {
    const w=Math.min(quality==='High'?1450:quality==='Medium'?900:620,width),h=Math.max(1,Math.round(w*height/width))
    if(sky.width!==w||sky.height!==h){sky.width=w;sky.height=h}
    const bitmap=skyPixels.createImageData(w,h), pixel=bitmap.data
    const m=camera.matrixWorld.elements, basis=planet.basis.elements
    const x=camera.position.x-planet.center.x,y=camera.position.y-planet.center.y,z=camera.position.z-planet.center.z
    const radial=Math.hypot(x,y,z)
    const heightAbove=Math.max(0,radial-planet.radius)
    const skyAmount=planet.atmosphere?Math.exp(-heightAbove/13800):0
    const vf=Math.tan(T.MathUtils.degToRad(camera.fov/2))
    const hf=vf*camera.aspect
    const distantEarth=planet.distantEarth
    const seesEarth=planet.earthRadius>0&&-(m[8]*distantEarth.x+m[9]*distantEarth.y+m[10]*distantEarth.z)>.75
    const earthBasis=planet.earthBasis.elements
    const earthCos=Math.cos(planet.earthRadius)
    const earthCenter=distantEarth.clone().multiplyScalar(seesEarth?1/Math.sin(planet.earthRadius):0)
    const image=planet.earth||seesEarth?scenePixels('earth',imageLoaded):undefined
    const weather=planet.earth||seesEarth?scenePixels('weather',imageLoaded):undefined
    const orbitDetail=planet.earth&&heightAbove>12000?scenePixels('orbitCloudDetail',imageLoaded):undefined
    const moonInView=planet.moonRadius>0 && -(m[8]*planet.moon.x+m[9]*planet.moon.y+m[10]*planet.moon.z)>.75
    const lunar=planet.lunarSurface||moonInView?scenePixels('moon',imageLoaded):undefined
    const surfaceKey=bodyImage(planet.body)
    const bodyImageData=!planet.earth&&!planet.lunarSurface&&surfaceKey?scenePixels(surfaceKey,imageLoaded):undefined
    const mars=planet.martianSurface
    const fx=basis[0]*x+basis[3]*y+basis[6]*z,fy=basis[1]*x+basis[4]*y+basis[7]*z,fz=basis[2]*x+basis[5]*y+basis[8]*z
    const subLongitude=Math.atan2(fy,fx)*degrees,subLatitude=Math.asin(Math.max(-1,Math.min(1,fz/radial)))*degrees
    const radiusOfView=Math.acos(Math.min(1,planet.radius/radial))*degrees+.04
    const layers=planet.earth?[...surfaceImagery(subLatitude,subLongitude,heightAbove),...terrainCoverage]
      .filter(layer=>(layer.range===0||heightAbove<layer.range)&&subLatitude>=layer.south-radiusOfView&&subLatitude<=layer.north+radiusOfView&&
        subLongitude>=layer.west-radiusOfView*1.5&&subLongitude<=layer.east+radiusOfView*1.5)
      .sort((a,b)=>earthTileOrder(a)-earthTileOrder(b))
      .map(layer=>({...layer,photo:scenePixels(layer.key,imageLoaded)})):[]
    const {x:sx,y:sy,z:sz}=planet.sun
    sun.copy(planet.sun)
    const solar=(sx*x+sy*y+sz*z)/radial
    const daylight=smooth(-.13,.21,solar)
    const cloudBlend=smooth(12000,26000,heightAbove)
    const limbElevation=-Math.sqrt(Math.max(0,1-(planet.radius/radial)**2))
    const landColor=planet.color.getRGB(new T.Color(),T.SRGBColorSpace)
    for(let j=0;j<h;j++)for(let i=0;i<w;i++){
      const u=((i+.5)/w*2-1)*hf,v=(1-(j+.5)/h*2)*vf,k=1/Math.sqrt(1+u*u+v*v)
      const a=(m[0]*u+m[4]*v-m[8])*k,b=(m[1]*u+m[5]*v-m[9])*k,c=(m[2]*u+m[6]*v-m[10])*k
      const t=sphereRay(x,y,z,a,b,c,planet.radius)
      const elevation=(x*a+y*b+z*c)/radial
      const sunAhead=a*sx+b*sy+c*sz
      const horizon=Math.exp(-Math.max(0,elevation)*7)
      const sky=skyAmount*daylight
      const twilight=skyAmount*Math.exp(-Math.abs(solar+.028)*11)*Math.pow(Math.max(0,sunAhead*.78+.22),3)*horizon
      let star=0
      if(skyAmount<.1&&t<0){
        const px=longitude(basis[0]*a+basis[3]*b+basis[6]*c,basis[1]*a+basis[4]*b+basis[7]*c)*2050
        const py=latitude(basis[2]*a+basis[5]*b+basis[8]*c)*1025
        const ix=Math.floor(px),iy=Math.floor(py)
        const size=random(ix,iy)
        if(size>.9965){
          const ox=px-ix-(.21+.58*random(ix+7,iy-11))
          const oy=py-iy-(.21+.58*random(ix-18,iy+3))
          star=(1-smooth(.05,.24,Math.hypot(ox,oy)))*(52+random(ix-3,iy-9)*75)
        }
      }
      let r=2+(25+111*horizon)*sky+190*twilight+star,g=4+(74+104*horizon)*sky+63*twilight+star,bl=11+(126+75*horizon)*sky+26*twilight+star
      if(planet.atmosphere&&elevation<0){
        const limb=radial*Math.sqrt(Math.max(0,1-elevation*elevation))-planet.radius
        const halo=(1-skyAmount)*Math.exp(-Math.abs(limb)/8200)*smooth(0,.09,-elevation)
        const lit=solar-elevation*sunAhead
        const day=smooth(-.20,.14,lit), ember=Math.exp(-Math.abs(lit+.038)*16)
        r+=(4+(mars?142:25)*day+87*ember)*halo;g+=(9+(mars?45:65)*day+27*ember)*halo;bl+=(24+(mars?18:132)*day)*halo
      }
      const skyR=r,skyG=g,skyB=bl
      if(t>0){
        const xx=(x+a*t)/planet.radius,yy=(y+b*t)/planet.radius,zz=(z+c*t)/planet.radius
        const fixedX=basis[0]*xx+basis[3]*yy+basis[6]*zz,fixedY=basis[1]*xx+basis[4]*yy+basis[7]*zz,fixedZ=basis[2]*xx+basis[5]*yy+basis[8]*zz
        const texture=planet.earth?image:planet.lunarSurface?lunar:bodyImageData
        if(texture){
          sample(texture,longitude(fixedX,fixedY),latitude(fixedZ),sampleColor)
          r=sampleColor[0];g=sampleColor[1];bl=sampleColor[2]
        }else{r=landColor.r*255;g=landColor.g*255;bl=landColor.b*255}
        if(planet.earth){
          const lon=Math.atan2(fixedY,fixedX)*degrees,lat=Math.asin(Math.max(-1,Math.min(1,fixedZ)))*degrees
          for(const tile of layers){
            if(!tile.photo||lon<=tile.west||lon>=tile.east||lat<=tile.south||lat>=tile.north)continue
            const u=(lon-tile.west)/(tile.east-tile.west),v=(tile.north-lat)/(tile.north-tile.south)
            sample(tile.photo,u,v,sampleColor,4,false)
            const strength=sampleColor[3]/255*smooth(0,tile.feather,Math.min(u,v,1-u,1-v))*(tile.range===0?1:1-smooth(tile.range*.43,tile.range,t))
            r+=(sampleColor[0]-r)*strength;g+=(sampleColor[1]-g)*strength;bl+=(sampleColor[2]-bl)*strength
          }
          if(bl>r+6&&r<45){r+=1.5;g+=5.5;bl+=12}
        }
        const lit=xx*sx+yy*sy+zz*sz
        const day=smooth(-.16,.12,lit)
        const light=planet.body==='Sun'?1:planet.lunarSurface?Math.max(.015,Math.sqrt(Math.max(0,lit))):.045+day*(.56+.395*Math.sqrt(Math.max(0,lit)))
        const incidence=Math.max(.009,-(xx*a+yy*b+zz*c))
        const haze=planet.atmosphere?Math.min(.64,.063/(.056+incidence))*(1-Math.exp(-t/16000))*(mars?.42:1):0
        r=r*light*(1-haze)+(4+day*(mars?153:72))*haze;g=g*light*(1-haze)+(9+day*(mars?70:134))*haze;bl=bl*light*(1-haze)+(19+day*(mars?23:190))*haze
      }
      if(t>0&&limbElevation<-.035){
        const antialias=smooth(-vf/h*.32,vf/h*1.7,limbElevation-elevation)
        r=skyR+(r-skyR)*antialias;g=skyG+(g-skyG)*antialias;bl=skyB+(bl-skyB)*antialias
      }
      if(planet.earth&&weather){
        const orbitalLayers=cloudBlend>0&&t>0?2:0
        const localLayers=cloudBlend<1?3:0
        for(let layer=0;layer<orbitalLayers+localLayers;layer++){
          const orbital=layer<orbitalLayers
          const high=orbital&&layer===1
          const deck=orbitalLayers+localLayers-layer-1
          const hgt=orbital?(high?8700:2900):cloudHeights[deck]
          const radius=planet.radius+hgt
          const ct=sphereRay(x,y,z,a,b,c,radius)
          if(ct<=0||(!orbital&&ct>92000)||(t>0&&ct>t))continue
          const xx=(x+a*ct)/radius,yy=(y+b*ct)/radius,zz=(z+c*ct)/radius
          const fx=basis[0]*xx+basis[3]*yy+basis[6]*zz,fy=basis[1]*xx+basis[4]*yy+basis[7]*zz,fz=basis[2]*xx+basis[5]*yy+basis[8]*zz
          const cloudU=longitude(fx,fy),cloudV=latitude(fz)
          const lit=xx*sx+yy*sy+zz*sz
          if(!orbital){
            const u=((cloudU-.230122)*49+[.296,.826,.706][deck]+64)%1
            const north=(1-cloudV-.644428)*40+[.724,.602,.256][deck]
            const v=Math.abs(((north*.5%1+1)%1)*2-1)
            sample(weather,u,v,sampleColor,1)
            const ink=sampleColor[0]/255
            const density=smooth(.16,.84,ink)
            const fade=smooth(100,740,Math.abs(heightAbove-hgt))
            const opacity=density*(1-smooth(23000,67000,ct))*(1-cloudBlend)*fade*(.79-deck*.095)
            const day=smooth(-.18,.17,lit)
            const shade=.64+.22*density+(heightAbove>hgt?.09:0)
            r+=(10+day*225*shade-r)*opacity
            g+=(14+day*237*shade-g)*opacity
            bl+=(22+day*248*shade-bl)*opacity
            continue
          }
          sample(weather,cloudU,cloudV,sampleColor,1)
          const density=sampleColor[0]/255
          const extent=high?smooth(.21,.67,density):smooth(.043,.265,density)
          if(extent===0)continue
          const detailAmount=(high?.73:.88)*(1-smooth(750000,2400000,ct))
          const detail=orbitDetail&&detailAmount>0?orbitalCloudSample(orbitDetail,fx,fy,fz,high?7:12,smooth(.35,.76,density),high):density
          const structure=density+(detail-density)*detailAmount
          const opacity=extent*smooth(high?.26:.12,high?.80:.58,structure+density*.20)*
            (high?.72:.94)*cloudBlend*smooth(0,Math.max(vf/h*2.5,.003),limbElevation-elevation)
          const day=smooth(-.095,.15,lit)
          const shade=day*(.50+.45*smooth(.24,.83,structure))
          const tint=smooth(-.015,.31,lit)
          r+=(3+245*shade-r)*opacity
          g+=(4+(177+65*tint)*shade-g)*opacity
          bl+=(7+(123+125*tint)*shade-bl)*opacity
        }
      }
      if(t<0){
        const glare=Math.pow(Math.max(0,sunAhead),800)*24
        const solarDisc=smooth(.999984,.999992,sunAhead)*255
        r+=solarDisc+glare;g+=(solarDisc+glare)*(.6+.4*daylight);bl+=(solarDisc+glare)*(.34+.63*daylight)
        if(seesEarth&&a*distantEarth.x+b*distantEarth.y+c*distantEarth.z>earthCos){
          const along=a*earthCenter.x+b*earthCenter.y+c*earthCenter.z
          const px=a*along-earthCenter.x,py=b*along-earthCenter.y,pz=c*along-earthCenter.z
          const depth=Math.sqrt(Math.max(0,1-px*px-py*py-pz*pz))
          const nx=px-a*depth,ny=py-b*depth,nz=pz-c*depth
          const u=longitude(earthBasis[0]*nx+earthBasis[3]*ny+earthBasis[6]*nz,earthBasis[1]*nx+earthBasis[4]*ny+earthBasis[7]*nz)
          const v=latitude(earthBasis[2]*nx+earthBasis[5]*ny+earthBasis[8]*nz)
          const day=smooth(-.075,.18,nx*sx+ny*sy+nz*sz)
          const rim=day*(1-depth)**9*.62
          const clouds=weather?smooth(51,191,weather.data[textureIndex(u,v,weather)])*.8:0
          if(image)sample(image,u,v,sampleColor)
          else sampleColor.set([20,66,114])
          const brightness=(.025+.94*day)*(1-clouds)
          const overcast=255*clouds*day
          r=brightness*sampleColor[0]+overcast*.86+37*rim
          g=brightness*sampleColor[1]+overcast*.91+83*rim
          bl=brightness*sampleColor[2]+overcast*.98+150*rim
        }
        const md=planet.moon, moonDot=a*md.x+b*md.y+c*md.z
        if(planet.moonRadius>0&&moonDot>Math.cos(planet.moonRadius)){
          const ex=-md.z/Math.max(.001,Math.hypot(md.x,md.z)),ez=md.x/Math.max(.001,Math.hypot(md.x,md.z))
          const east=(a*ex+c*ez)/planet.moonRadius
          const nx=-ez*md.y,ny=ez*md.x-ex*md.z,nz=ex*md.y
          const north=(a*nx+b*ny+c*nz)/planet.moonRadius
          const disk=Math.sqrt(Math.max(0,1-east*east-north*north))
          const q=lunar?lunar.data[earthIndex(disk,east,north,lunar)]/255:.62
          const phase=Math.sqrt(Math.max(0,(ex*east+nx*north-md.x*disk)*sx+(ny*north-md.y*disk)*sy+(ez*east+nz*north-md.z*disk)*sz))
          const lum=255*Math.pow(q,.68)*(.065+.935*phase)
          const opacity=1-skyAmount*.43
          r+=(lum-r)*opacity;g+=(lum*.99-g)*opacity;bl+=(lum*.98-bl)*opacity
        }
      }
      const out=(j*w+i)*4
      pixel[out]=r;pixel[out+1]=g;pixel[out+2]=bl;pixel[out+3]=255
    }
    skyPixels.putImageData(bitmap,0,0)
    ctx.drawImage(sky,0,0,width,height)

  }

  function drawJet(stage:T.Group,jet:EngineJet,width:number,height:number,camera:T.PerspectiveCamera,clock:number) {
    if(jet.length<=0)return
    const origin=rotation.copy(jet.origin).applyMatrix4(stage.matrixWorld)
    const startDepth=vertex.copy(origin).applyMatrix4(camera.matrixWorldInverse).z
    if(startDepth>=-camera.near)return
    const endDepth=vertex.copy(jet.origin).addScaledVector(jet.axis,-jet.length)
      .applyMatrix4(stage.matrixWorld).applyMatrix4(camera.matrixWorldInverse).z
    const cutoff=endDepth>-camera.near&&endDepth>startDepth?
      Math.max(.02,(-camera.near-startDepth)/(endDepth-startDepth)*.75):1
    const tip=vertex.copy(jet.origin).addScaledVector(jet.axis,-jet.length*cutoff)
      .applyMatrix4(stage.matrixWorld).applyMatrix4(viewProjection)
    const base=origin.applyMatrix4(viewProjection)
    if(base.z< -1||base.z>=1||tip.z< -1||tip.z>=1)return
    const dx=(tip.x-base.x)*width*.5,dy=(base.y-tip.y)*height*.5
    const length=Math.min(height*1.5,Math.hypot(dx,dy))
    if(length<.5)return
    // Perspective foreshortens an expanding jet differently near the nozzle and tip.
    const focal=height/(2*Math.tan(T.MathUtils.degToRad(camera.fov/2)))
    const tipDepth=T.MathUtils.lerp(startDepth,endDepth,cutoff)
    const widthAt=(t:number)=>jetRadiusAt(jet,jet.length*cutoff*t)*focal/-T.MathUtils.lerp(startDepth,tipDepth,t)
    const positionAt=(t:number)=>length*t*tipDepth/T.MathUtils.lerp(startDepth,tipDepth,t)
    const mix=jet.mixed?0:smooth(0,jet.length*.45,jet.length*cutoff-jet.mixing)
    const flicker=.89+.11*Math.sin(clock*23+jet.seed*2.2)
    const warm=jet.warmth
    ctx.save()
    ctx.translate((base.x*.5+.5)*width,(.5-base.y*.5)*height)
    ctx.rotate(Math.atan2(dy,dx)-Math.PI/2)
    const layers=jet.mixed?5:2
    for(let layer=0;layer<layers;layer++){
      const core=layer/(layers-1)
      const scale=T.MathUtils.lerp(1.18,.30,core)*flicker
      const alpha=jet.power*(jet.mixed?T.MathUtils.lerp(.13,.34,core):T.MathUtils.lerp(.31,.71,core))
      const green=Math.round(core*32)
      const glow=ctx.createLinearGradient(0,0,0,length)
      glow.addColorStop(0,jet.mixed?'transparent':`rgba(255,247,255,${alpha})`)
      glow.addColorStop(jet.mixed?.09:.14,`rgba(221,191,255,${alpha*.81})`)
      glow.addColorStop(.32,`rgba(${232+Math.round(warm*23)},${177+green},${255-Math.round(warm*23)},${alpha*(1-.42*mix)})`)
      glow.addColorStop(.69,`rgba(255,${143+green},${229-Math.round(warm*37)},${alpha*(.65-.37*mix)})`)
      glow.addColorStop(1,'transparent')
      ctx.fillStyle=glow
      ctx.beginPath()
      const halfWidth=(t:number)=>Math.max(.28,widthAt(t)*scale)
      const mid=.54,midY=positionAt(mid),midWidth=halfWidth(mid)
      const sway=Math.sin(clock*5+jet.seed)*midWidth*.26
      ctx.moveTo(-halfWidth(0),0)
      ctx.quadraticCurveTo(sway-midWidth,midY,-halfWidth(1),length)
      ctx.lineTo(halfWidth(1),length)
      ctx.quadraticCurveTo(sway+midWidth,midY,halfWidth(0),0)
      ctx.fill()
    }
    const cells=jet.cells*cutoff
    if(jet.rings>.08&&cells>0){
      for(let i=0;i<Math.min(6,cells*.74);i++){
        const t=(i+.54)/cells
        if(t>=1)break
        const spacing=positionAt(Math.min(1,t+.5/cells))-positionAt(Math.max(0,t-.5/cells))
        const spread=widthAt(t)
        if(spacing<3||spread<.65)continue
        const y=positionAt(t),cellWidth=spread*(.59+i*.042)
        const distance=t*cutoff*jet.length
        const overlap=distance>jet.mixing?smooth(jet.mixing,jet.mixing+jet.length*.29,distance):0
        const hot=jet.power*jet.rings*(.79-i*.09)*(1-.90*overlap)
        const glow=ctx.createLinearGradient(0,y-spacing*.4,0,y+spacing*.4)
        glow.addColorStop(0,'transparent')
        glow.addColorStop(.5,`rgba(255,233,255,${hot})`)
        glow.addColorStop(1,'transparent')
        ctx.fillStyle=glow
        ctx.beginPath()
        ctx.moveTo(0,y-spacing*.4)
        ctx.lineTo(cellWidth,y)
        ctx.lineTo(0,y+spacing*.4)
        ctx.lineTo(-cellWidth,y)
        ctx.fill()
      }
    }
    ctx.restore()
  }

  function drawSprites(points:T.Sprite[],width:number,height:number,camera:T.PerspectiveCamera){
    const projected=points.filter(sprite=>sprite.visible).map(sprite=>({sprite,z:vertex.copy(sprite.position).applyMatrix4(viewProjection).z})).sort((a,b)=>b.z-a.z)
    const factor=height/(2*Math.tan(T.MathUtils.degToRad(camera.fov*.5)))
    for(const {sprite,z} of projected) {
      if(z < -1 || z > 1) continue
      vertex.copy(sprite.position).applyMatrix4(viewProjection)
      const x=(vertex.x*.5+.5)*width,y=(.5-vertex.y*.5)*height
      const multiplier=factor/camera.position.distanceTo(sprite.position)
      const widthPixels=Math.min(height*1.45,sprite.scale.x*multiplier)
      const size=Math.min(height*1.5,sprite.scale.y*multiplier)
      const image=sprite.material.map?.image as HTMLCanvasElement|undefined
      if(size<1||!image||x+size<0||x-size>width||y+size<0||y-size>height)continue
      ctx.save();ctx.translate(x,y);ctx.rotate(sprite.material.rotation)
      ctx.globalAlpha=sprite.material.opacity
      if(sprite.renderOrder===4){
        ctx.globalCompositeOperation='lighter'
        ctx.scale(widthPixels*.5,size*.5)
        const light=sprite.material.color.getStyle()
        const gradient=ctx.createRadialGradient(0,0,.02,0,0,1)
        gradient.addColorStop(0,light)
        gradient.addColorStop(1,'transparent')
        ctx.fillStyle=gradient
        ctx.fillRect(-1,-1,2,2)
        ctx.restore()
        continue
      }
      ctx.drawImage(image,-widthPixels*.5,-size*.5,widthPixels,size)
      ctx.restore()
    }
  }

  function drawMeshes(){
    stacks.sort((a,b)=>b.z-a.z)
    for(const fragment of stacks) {
      const [a,b,c]=fragment.offsets
      const p=fragment.points
      ctx.fillStyle=ctx.strokeStyle=fragment.color
      ctx.beginPath()
      ctx.moveTo(p[a],p[a+1])
      ctx.lineTo(p[b],p[b+1])
      ctx.lineTo(p[c],p[c+1])
      ctx.closePath()
      ctx.lineWidth=.55
      ctx.stroke()
      ctx.fill()
      if(fragment.photo&&fragment.uv)drawPhoto(fragment.photo,fragment.uv,p[a],p[a+1],p[b],p[b+1],p[c],p[c+1])
      if(fragment.uv&&fragment.detail){
        const {image,span}=fragment.detail
        const cityUV=fragment.uv.map((value,index)=>(value-.5)/span[index%2]+.5) as NonNullable<Face['corners']>
        const [u0,v0,u1,v1,u2,v2]=cityUV
        if(Math.max(u0,u1,u2)>0&&Math.min(u0,u1,u2)<1&&Math.max(v0,v1,v2)>0&&Math.min(v0,v1,v2)<1)
          drawPhoto(image,cityUV,p[a],p[a+1],p[b],p[b+1],p[c],p[c+1],.94)
      }
    }
  }

  return {
    inspect(camera:T.PerspectiveCamera,model:T.Object3D){
      const {width,height}=canvas
      camera.updateMatrixWorld()
      viewProjection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
      ctx.fillStyle='#111721'
      ctx.fillRect(0,0,width,height)
      stacks.length=0
      model.updateMatrixWorld(true)
      inspection=true
      model.traverseVisible(object=>{
        if(object instanceof T.Mesh&&object.material instanceof T.MeshStandardMaterial)transform(object,width,height)
      })
      drawMeshes()
      inspection=false
    },
    backdropChanged() { return imageDirty },
    setPixelRatio(value:number) { pixelRatio = Math.min(value, 1.25) },
    setSize(width:number,height:number) { canvas.width=Math.floor(width*pixelRatio); canvas.height=Math.floor(height*pixelRatio) },
    render(camera:T.PerspectiveCamera, pad:T.Group, smoke:T.Sprite[], planet:PlanetFrame,terrain:T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>[],plumes:VehicleExhaust[],quality:QualityLevel,clock:number) {
      const width=canvas.width, height=canvas.height
      camera.updateMatrixWorld()
      pad.updateMatrixWorld(true)
      viewProjection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
      background(width,height,camera,planet,quality)
      imageDirty = false
      stacks.length=0
      function collect(object:T.Object3D) {
        if(object instanceof T.Mesh && object.material instanceof T.MeshStandardMaterial) transform(object,width,height)
      }
      for(const tile of terrain){tile.updateMatrixWorld(true);transform(tile,width,height)}
      if(pad.visible) pad.traverseVisible(collect)
      for(const {stage} of plumes){stage.updateMatrixWorld(true);stage.traverseVisible(collect)}
      drawMeshes()
      for(const {stage,jets,elapsed} of plumes)for(const jet of jets)drawJet(stage,jet,width,height,camera,elapsed)
      drawSprites(smoke,width,height,camera)
    },
  }
}
