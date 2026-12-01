import * as T from 'three'
import { smooth } from './flight-effects'

const extent=6400
const hash=(x:number,y:number)=>{
  const value=Math.sin(x*127.1+y*311.7)*43758.5453
  return value-Math.floor(value)
}
function noise(x:number,y:number){
  const i=Math.floor(x),j=Math.floor(y)
  const u=smooth(0,1,x-i),v=smooth(0,1,y-j)
  return T.MathUtils.lerp(T.MathUtils.lerp(hash(i,j),hash(i+1,j),u),T.MathUtils.lerp(hash(i,j+1),hash(i+1,j+1),u),v)
}

export function createLunarTerrain(software:boolean){
  const geometry=new T.PlaneGeometry(extent*2,extent*2,software?52:192,software?52:192)
  geometry.rotateX(-Math.PI/2)
  const positions=geometry.getAttribute('position')
  const uv=geometry.getAttribute('uv')
  for(let i=0;i<positions.count;i++){
    const x=positions.getX(i)/extent,z=positions.getZ(i)/extent
    const east=Math.sign(x)*Math.abs(x)**1.65,south=Math.sign(z)*Math.abs(z)**1.65
    positions.setX(i,east*extent);positions.setZ(i,south*extent)
    uv.setXY(i,.5+east/2,.5-south/2)
  }
  const material=new T.MeshStandardMaterial({color:0xffffff,roughness:.99})
  const mesh=new T.Mesh(geometry,material)
  mesh.visible=false
  const rockGeometry=software?undefined:new T.DodecahedronGeometry(1,0)
  const rockMaterial=software?undefined:new T.MeshStandardMaterial({color:0xffffff,roughness:1})
  const rocks=rockGeometry&&rockMaterial?new T.InstancedMesh(rockGeometry,rockMaterial,170):undefined
  if(rocks)mesh.add(rocks)
  const rockPose=new T.Object3D()
  const rockColor=new T.Color()
  const colorData=document.createElement('canvas')
  colorData.width=colorData.height=512
  const ctx=colorData.getContext('2d')!
  const pixels=ctx.createImageData(512,512)
  const texture=new T.CanvasTexture(colorData)
  texture.colorSpace=T.SRGBColorSpace
  texture.anisotropy=8
  if(!software){
    material.map=texture
    material.onBeforeCompile=shader=>{
      shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`
        #include <map_fragment>
        vec2 grains=vMapUv*24000.;
        vec2 cell=floor(grains), f=smoothstep(0.,1.,fract(grains));
        vec4 seeds=dot(cell,vec2(127.1,311.7))+vec4(0.,127.1,311.7,438.8);
        vec4 grain=fract(sin(seeds)*43758.5453);
        float speckle=mix(mix(grain.x,grain.y,f.x),mix(grain.z,grain.w,f.x),f.y);
        float detail=1.-smoothstep(.25,.95,length(fwidth(grains)));
        diffuseColor.rgb*=1.+(speckle-.5)*.32*detail;
      `)
    }
  }

  return {
    mesh,
    shape(latitude:number,longitude:number,radius:number){
      const seed=Math.round(latitude*137+longitude*197)
      const craters=Array.from({length:42},(_,i)=>{
        const angle=i*2.39996323
        const distance=i<7?135+i*105:180+extent*.86*hash(seed,i)
        const size=i<7?62+49*hash(i+17,seed):80+620*hash(i+17,seed)**2
        return {x:Math.cos(angle)*distance,z:Math.sin(angle)*distance,size}
      })
      const surface=(x:number,z:number)=>{
        const edge=1-smooth(extent*.65,extent,Math.max(Math.abs(x),Math.abs(z)))
        const relief=98*(noise(x/1650+seed,z/1650)-.5)
          +22*(noise(x/410,z/410+seed)-.5)+3*(noise(x/78,z/78)-.5)
        let craterHeight=0,deposit=0
        for(const crater of craters){
          const dx=x-crater.x,dz=z-crater.z
          const dSquared=(dx*dx+dz*dz)/(crater.size*crater.size)
          if(dSquared>2.4025)continue
          const d=Math.sqrt(dSquared)
          const rim=1-smooth(.015,.22,Math.abs(d-.93))
          craterHeight+=crater.size*(.092*rim-.16*(1-smooth(.21,.93,d)))
          deposit+=15*rim-21*(1-smooth(.18,.78,d))
        }
        const brightness=92+29*(noise(x/280,z/280+seed)-.5)
          +24*(noise(x/42+seed,z/42)-.5)+deposit
        return {height:(relief+craterHeight)*edge*smooth(18,115,Math.hypot(x,z)),brightness}
      }
      for(let i=0;i<positions.count;i++){
        const x=positions.getX(i),z=positions.getZ(i),sample=surface(x,z)
        positions.setY(i,sample.height-(x*x+z*z)/(2*radius)-.3)
      }
      for(let row=0;row<512;row++)for(let col=0;col<512;col++){
        const x=((col+.5)/512*2-1)*extent,z=((row+.5)/512*2-1)*extent
        const light=surface(x,z).brightness+(hash(col+seed,row)-.5)*25
        const at=(row*512+col)*4
        pixels.data[at]=light*1.025
        pixels.data[at+1]=light
        pixels.data[at+2]=light*.955
        pixels.data[at+3]=255
      }
      if(rocks){
        for(let i=0;i<rocks.count;i++){
          const angle=i*2.39996323
          const distance=26+990*hash(i+81,seed)**1.85
          const x=distance*Math.cos(angle),z=distance*Math.sin(angle)
          const size=.32+3.45*hash(i+36,seed)**3
          const floor=surface(x,z).height-(x*x+z*z)/(2*radius)-.3
          rockPose.position.set(x,floor+size*.14,z)
          rockPose.rotation.set(.24*Math.sin(i),i*.7,.32*Math.cos(i))
          rockPose.scale.set(size*(.88+.72*hash(i,seed)),size*.52,size)
          rockPose.updateMatrix()
          rocks.setMatrixAt(i,rockPose.matrix)
          const tint=.21+.24*hash(seed+7,i)
          rockColor.setRGB(tint,tint*.95,tint*.87,T.SRGBColorSpace)
          rocks.setColorAt(i,rockColor)
        }
        rocks.instanceMatrix.needsUpdate=true
        if(rocks.instanceColor)rocks.instanceColor.needsUpdate=true
        rocks.computeBoundingSphere()
      }
      ctx.putImageData(pixels,0,0)
      texture.needsUpdate=true
      if(software)material.userData.image=pixels
      positions.needsUpdate=true
      geometry.computeVertexNormals()
      geometry.computeBoundingSphere()
    },
    dispose(){geometry.dispose();material.dispose();texture.dispose();rockMaterial?.dispose()},
  }
}
