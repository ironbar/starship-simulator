import * as T from 'three'
import { terrainDepth, terrainWidth, type Region, regions } from './geography'
import { earth, rad } from './physics'

const images:Record<string,string>={
  starbase:new URL('./assets/earth/starbase.webp',import.meta.url).href,
  cape:new URL('./assets/earth/cape.webp',import.meta.url).href,
  pamplona:new URL('./assets/earth/pamplona.webp',import.meta.url).href,
  navarra:new URL('./assets/earth/navarra.webp',import.meta.url).href,
}

export function terrainLayers(software:boolean,onReady:()=>void) {
  const available=[...regions,{...regions.find(v=>v.name==='pamplona')!,name:'navarra',span:2,heights:[0,0,0,0],grid:2}]
  return available.map(region=>{
    const span=region.name==='navarra'?1.5:region.span
    const depth=region.name==='navarra'?terrainDepth({...region,span}):terrainDepth(region)
    const width=terrainWidth(region)
    const count=region.grid>2&&software?16:region.grid-1
    const geometry=new T.PlaneGeometry(width,depth,count,count)
    geometry.rotateX(-Math.PI/2)
    const pos=geometry.getAttribute('position')
    for(let i=0;i<pos.count;i++){
      const x=i%(count+1),y=Math.floor(i/(count+1))
      const stride=(region.grid-1)/count
      const height=region.heights[(y*stride)*region.grid+x*stride]
      const curvature=(pos.getX(i)**2+pos.getZ(i)**2)/(2*earth.radius)
      pos.setY(i,height-curvature+(region.name==='navarra'?-4:.8))
    }
    geometry.computeVertexNormals()
    const material=new T.MeshStandardMaterial({color:0xe4e5df,roughness:1,metalness:0})
    material.userData.soil=true
    const mesh=new T.Mesh(geometry,material)
    mesh.visible=false
    let loaded=false, loading=false
    return {
      region,mesh,
      load(){
        if(loading)return
        loading=true
        new T.TextureLoader().load(images[region.name],texture=>{
          texture.colorSpace=T.SRGBColorSpace
          texture.anisotropy=4
          material.map=texture
          material.needsUpdate=true
          if(software){
            const source=texture.image as HTMLImageElement
            const canvas=document.createElement('canvas')
            canvas.width=canvas.height=144
            const ctx=canvas.getContext('2d')!
            ctx.drawImage(source,0,0,144,144)
            material.userData.image=ctx.getImageData(0,0,144,144)
            material.userData.photo=source
          }
          loaded=true
          onReady()
        })
      },
      ready:()=>loaded,
    }
  })
}
