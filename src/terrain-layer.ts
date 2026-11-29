import * as T from 'three'
import { terrainDepth, terrainWidth, regions } from './geography'
import { earth, rad } from './physics'

const images:Record<string,string>={
  starbase:new URL('./assets/earth/starbase.webp',import.meta.url).href,
  cape:new URL('./assets/earth/cape.webp',import.meta.url).href,
  pamplona:new URL('./assets/earth/pamplona.webp',import.meta.url).href,
}

const cityPhoto=new URL('./assets/earth/pamplona-close.webp',import.meta.url).href
// Fraction of the 0.52° regional image covered by the centered city photo.
const citySpan=[.074/.52,.054/.52] as const

export function terrainLayers(software:boolean,onReady:()=>void) {
  return regions.map(region=>{
    const depth=terrainDepth(region)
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
      pos.setY(i,height-curvature+.8)
    }
    geometry.computeVertexNormals()
    const material=new T.MeshStandardMaterial({color:0xe4e5df,roughness:1,metalness:0})
    material.userData.soil=true
    const mesh=new T.Mesh(geometry,material)
    mesh.visible=false
    let loaded=false, loading=false
    let detail:T.Texture|undefined
    return {
      region,mesh,
      load(){
        if(loading)return
        loading=true
        if(region.name==='pamplona')new T.TextureLoader().load(cityPhoto,photo=>{
          detail=photo
          photo.colorSpace=T.SRGBColorSpace
          photo.anisotropy=8
          material.userData.detailPhoto={image:photo.image,span:citySpan}
          if(!software){
            material.onBeforeCompile=shader=>{
              shader.uniforms.cityPhoto={value:photo}
              shader.uniforms.citySpan={value:new T.Vector2(...citySpan)}
              shader.fragmentShader='uniform sampler2D cityPhoto; uniform vec2 citySpan;\n'+shader.fragmentShader
              shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`
                #include <map_fragment>
                vec2 cityUV=(vMapUv-.5)/citySpan+.5;
                vec4 cityColor=texture2D(cityPhoto,clamp(cityUV,0.,1.));
                diffuseColor.rgb=mix(diffuseColor.rgb,cityColor.rgb,cityColor.a);
              `)
            }
            material.needsUpdate=true
          }
          onReady()
        })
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
      dispose(){detail?.dispose();material.map?.dispose();material.dispose();geometry.dispose()},
    }
  })
}
