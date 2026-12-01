import * as T from 'three'
import { bodyImage, globalTileSlots, surfaceImagery, terrainCoverage, sceneImage, type EarthTile, type SceneImage } from './earth-image'
import { earth, plus, scale, siteFrame, unit, type Vector } from './physics'

// Set the simulation epoch to a morning launch. The inertial Sun also lights
// the vehicle, cloud top and terrain as the camera moves into orbital night.
const base=siteFrame(0)
const earlySun=unit(plus(plus(scale(base.east,.84),scale(base.north,-.33)),scale(base.up,.42)))
export function solarDirection(time:number):Vector {
  const annual=time*earth.rotation/366.25
  return [earlySun[0]*Math.cos(annual)-earlySun[1]*Math.sin(annual),earlySun[0]*Math.sin(annual)+earlySun[1]*Math.cos(annual),earlySun[2]]
}

export type PlanetFrame = {
  body:string
  radius:number
  center:T.Vector3
  basis:T.Matrix3
  sun:T.Vector3
  moon:T.Vector3
  moonRadius:number
  distantEarth:T.Vector3
  earthBasis:T.Matrix3
  earthRadius:number
  earth:boolean
  lunarSurface:boolean
  martianSurface:boolean
  atmosphere:boolean
  color:T.Color
}
export const cloudHeights=[1900,3950,7100] as const

export function createPlanetBackdrop(onReady:()=>void, anisotropy=1) {
  const blank=document.createElement('canvas')
  blank.width=blank.height=1
  const textureFor=(repeat=false)=>{
    const texture=new T.Texture<HTMLCanvasElement|HTMLImageElement>(blank)
    texture.wrapS=repeat?T.RepeatWrapping:T.ClampToEdgeWrapping
    texture.anisotropy=Math.min(8,anisotropy)
    texture.colorSpace=T.NoColorSpace
    return texture
  }
  function assignImage(slot:{value:ReturnType<typeof textureFor>},image:HTMLImageElement,repeat=false){
    const current=slot.value.image
    // WebGL uses immutable texture storage. Reallocate when a slot changes image size.
    const width='naturalWidth' in current?current.naturalWidth:current.width
    const height='naturalHeight' in current?current.naturalHeight:current.height
    if(width!==image.naturalWidth||height!==image.naturalHeight){
      slot.value.dispose()
      slot.value=textureFor(repeat)
    }
    slot.value.image=image
    slot.value.needsUpdate=true
  }
  const maps=new Map((['earth','weather','orbitCloudDetail','moon',...terrainCoverage.map(tile=>tile.key)] as SceneImage[]).map(key=>{
    const texture=textureFor(!terrainCoverage.some(tile=>tile.key===key))
    if(key==='orbitCloudDetail')texture.wrapT=T.RepeatWrapping
    const ready={value:0}
    let requested=false
    const assign=()=>{
      const source=sceneImage(key)
      if(!source)return
      texture.image=source
      texture.needsUpdate=true
      ready.value=1
      onReady()
    }
    const load=()=>{
      if(requested)return
      requested=true
      if(sceneImage(key,assign))assign()
    }
    return [key,{texture,ready,load}]
  }))
  const map=(key:SceneImage)=>maps.get(key)!
  const slotIndices=Array.from({length:globalTileSlots},(_,i)=>i)
  const slots=slotIndices.map(()=>({
    requested:undefined as SceneImage|undefined,
    texture:{value:textureFor()}, bounds:{value:new T.Vector4()}, ready:{value:0}, feather:{value:0}, range:{value:0},
  }))
  function useWorldTile(slot:typeof slots[number],tile:EarthTile){
    if(slot.requested===tile.key)return
    slot.requested=tile.key
    const assign=()=>{
      const image=sceneImage(tile.key)
      if(slot.requested!==tile.key||!image)return
      slot.bounds.value.set(tile.west,tile.south,tile.east,tile.north)
      slot.feather.value=tile.feather
      slot.range.value=tile.range
      assignImage(slot.texture,image)
      slot.ready.value=1
      onReady()
    }
    if(sceneImage(tile.key,assign))assign()
  }
  const surfaceDetail={value:textureFor(true)}
  const surfaceReady={value:0}
  let surfaceKey:SceneImage|undefined
  function loadSurface(key:SceneImage|undefined){
    if(key===surfaceKey)return
    surfaceKey=key
    surfaceReady.value=0
    if(!key)return
    const assign=()=>{
      const source=sceneImage(key)
      if(surfaceKey!==key||!source)return
      assignImage(surfaceDetail,source,true)
      surfaceReady.value=1
      onReady()
    }
    if(sceneImage(key,assign))assign()
  }
  const look=new T.Vector3()
  const eye=new T.Vector3()
  const material=new T.ShaderMaterial({
    depthTest:false,depthWrite:false,toneMapped:false,
    uniforms:{
      uEye:{value:new T.Vector3()},uView:{value:new T.Matrix3()},uBasis:{value:new T.Matrix3()},
      uHeight:{value:0},uAspect:{value:1},uTan:{value:.34},uRadius:{value:1},uEarth:{value:1},uAtmos:{value:1},uLunar:{value:0},uMars:{value:0},
      uDistantEarth:{value:new T.Vector3()},uEarthBasis:{value:new T.Matrix3()},uEarthRadius:{value:0},
      uSun:{value:new T.Vector3()},uMoon:{value:new T.Vector3()},uMoonRadius:{value:0},uSurface:{value:new T.Color()},
      uMap:{value:map('earth').texture},uCloud:{value:map('weather').texture},uLunarMap:{value:map('moon').texture},uBodyMap:surfaceDetail,
      uCloudDetail:{value:map('orbitCloudDetail').texture},uCloudDetailReady:map('orbitCloudDetail').ready,
      uMapReady:map('earth').ready,uWeatherReady:map('weather').ready,uLunarReady:map('moon').ready,uBodyReady:surfaceReady,uSolarBody:{value:0},
      ...Object.fromEntries(terrainCoverage.flatMap(({key,west,south,east,north,feather,range},i)=>[
        ['tile'+i,{value:map(key).texture}],['bounds'+i,{value:new T.Vector4(west,south,east,north)}],
        ['feather'+i,{value:feather}],['range'+i,{value:range}],['ready'+i,map(key).ready],
      ])),
      ...Object.fromEntries(slots.flatMap(({texture,bounds,ready,feather,range},i)=>[['world'+i,texture],['worldBounds'+i,bounds],['worldReady'+i,ready],['worldFeather'+i,feather],['worldRange'+i,range]])),
    },
    vertexShader:'varying vec2 screen; void main(){screen=position.xy;gl_Position=vec4(position.xy, .9999, 1.);}',
    fragmentShader:`
      varying vec2 screen;
      uniform mat3 uView,uBasis,uEarthBasis;
      uniform vec3 uEye,uSurface,uSun,uMoon,uDistantEarth;
      uniform float uRadius,uHeight,uEarth,uAtmos,uLunar,uMars,uAspect,uTan,uMoonRadius,uEarthRadius,uSolarBody;
      uniform float uMapReady,uWeatherReady,uLunarReady,uBodyReady,uCloudDetailReady;
      uniform sampler2D uMap,uCloud,uCloudDetail,uLunarMap,uBodyMap;
      ${terrainCoverage.map((_,i)=>`uniform sampler2D tile${i}; uniform vec4 bounds${i}; uniform float feather${i},range${i},ready${i};`).join(String.fromCharCode(10))}
      ${slotIndices.map(i=>`uniform sampler2D world${i}; uniform vec4 worldBounds${i}; uniform float worldReady${i},worldFeather${i},worldRange${i};`).join(String.fromCharCode(10))}
      vec3 blendTile(vec3 base,sampler2D map,vec4 bounds,vec2 location,vec2 dx,vec2 dy,float feather,float weight){
        vec2 span=bounds.zw-bounds.xy;
        vec2 uv=(location-bounds.xy)/span;
        float edge=min(min(uv.x,uv.y),min(1.-uv.x,1.-uv.y));
        if(edge<=0.)return base;
        vec4 photo=textureGrad(map,uv,dx/span,dy/span);
        return mix(base,photo.rgb,smoothstep(0.,feather,edge)*weight*photo.a);
      }
      vec2 wrapped(vec2 delta){
        delta.x-=floor(delta.x+.5);
        return delta;
      }
      float hash(vec2 p){
        vec3 q=fract(vec3(p.xyx)*.1031);
        q+=dot(q,q.yzx+33.33);
        return fract((q.x+q.y)*q.z);
      }
      float noise(vec2 p){
        vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
        return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
      }
      float fbm(vec2 p){return .53*noise(p)+.27*noise(p*2.11+3.)+.13*noise(p*4.21-7.)+.07*noise(p*8.28);}
      vec2 crossings(vec3 rd,float r){
        float b=dot(uEye,rd);
        float d=length(cross(rd,uEye));
        float h=(r-d)*(r+d);
        if(h<0.)return vec2(-1.);
        float root=sqrt(h);
        return vec2(-b-root,-b+root);
      }
      float hit(vec3 rd,float r){
        vec2 edges=crossings(rd,r);
        return edges.x>1e-8?edges.x:(edges.y>1e-8?edges.y:-1.);
      }
      vec2 uv(vec3 n){return vec2(atan(n.y,n.x)/6.28318531+.5,asin(clamp(n.z,-1.,1.))/3.14159265+.5);}
      vec2 cloudDeckUV(vec2 coord,float deck) {
        // The three levels use independent patches of the cloud atlas.
        vec2 origin=deck<.5?vec2(.296,.724):deck<1.5?vec2(.826,.602):vec2(.706,.256);
        vec2 local=(coord-vec2(.230122,.644428))*vec2(49.,40.)+origin;
        local.y=1.-abs(fract(local.y*.5)*2.-1.);
        return local;
      }
      vec3 orbitalCloudDetail(vec3 direction,float scale){
        // A triplanar lookup keeps the observed detail continuous across the
        // date line and prevents stretching at high latitudes.
        vec3 pos=direction*scale+.31*sin(direction.zxy*16.+vec3(.12,.91,2.7));
        vec3 dx=dFdx(pos),dy=dFdy(pos);
        vec3 weights=pow(abs(direction),vec3(5.));
        weights/=dot(weights,vec3(1.));
        vec3 x=textureGrad(uCloudDetail,pos.yz+vec2(.39,.13),dx.yz,dy.yz).rgb;
        vec3 y=textureGrad(uCloudDetail,pos.zx+vec2(.11,.53),dx.zx,dy.zx).rgb;
        vec3 z=textureGrad(uCloudDetail,pos.xy+vec2(.67,.32),dx.xy,dy.xy).rgb;
        return x*weights.x+y*weights.y+z*weights.z;
      }
      float stars(vec3 ray){
        vec2 p=uv(normalize(uBasis*ray))*vec2(2050.,1025.);
        vec2 id=floor(p), f=fract(p);
        float rarity=hash(id);
        vec2 center=.24+.52*vec2(hash(id+13.1),hash(id+5.9));
        float distance=length(center-f);
        return step(.9965,rarity)*(1.-smoothstep(.030,.22,distance))*(.5+hash(id+2.));
      }
      void main(){
        vec3 ray=normalize(uView*vec3(screen.x*uAspect*uTan,screen.y*uTan,-1.));
        vec3 up=normalize(uEye);
        float altitude=max(0.,uHeight);
        float beta=dot(ray,up);
        // The near root loses precision at launch-pad altitude if it is computed
        // by subtracting two nearly equal numbers. Factor the surface clearance.
        float heightRatio=uHeight/uRadius;
        float c=heightRatio*(2.+heightRatio);
        float b=dot(uEye,ray);
        float discriminant=b*b-c;
        float t=discriminant>=0.&&b<0.?c/(-b+sqrt(discriminant)):-1.;
        float solar=dot(up,uSun);
        float alignment=dot(ray,uSun);
        float air=uAtmos*exp(-altitude/mix(13800.,10600.,uMars))*mix(1.,.70,uMars);
        float sunUp=smoothstep(-.13,.21,solar);
        float twilight=exp(-abs(solar+.028)*11.)*pow(max(0.,alignment*.78+.22),3.);
        float horizon=exp(-max(beta,0.)*7.);
        vec3 clear=mix(vec3(.10,.29,.51),vec3(.57,.73,.82),horizon);
        clear=mix(clear,mix(vec3(.37,.22,.15),vec3(.67,.40,.26),horizon),uMars);
        vec3 sky=clear*sunUp+twilight*mix(vec3(.09,.055,.093),vec3(.99,.37,.108),horizon)*.7;
        vec3 space=vec3(.002,.004,.009)+vec3(.60,.72,.91)*stars(ray)*.75;
        vec3 result=mix(space,sky,air);
        float rayClearance=(length(cross(ray,uEye))-1.)*uRadius;
        float limbPixel=max(45.,fwidth(rayClearance));
        float earthVisibility=1.-smoothstep(-limbPixel,limbPixel,rayClearance);
        // Extend the surface lookup to the tangent on misses so ray-edge pixels
        // share valid derivatives with their neighbors instead of sampling a coarse mip stripe.
        vec3 p=normalize(uEye+max(0.,t>0.?t:-dot(uEye,ray))*ray);
        vec3 fixedP=normalize(uBasis*p);
        vec2 coord=uv(fixedP);
        vec2 dx=wrapped(dFdx(coord)),dy=wrapped(dFdy(coord));
        float distanceMeters=max(0.,t)*uRadius;
        if(beta<0.&&earthVisibility>0.){
          vec3 raw=mix(uSurface,textureGrad(uMap,coord,dx,dy).rgb,uEarth*uMapReady);
          raw=mix(raw,textureGrad(uLunarMap,coord,dx,dy).rgb,uLunar*uLunarReady);
          raw=mix(raw,textureGrad(uBodyMap,coord,dx,dy).rgb,uBodyReady);
          vec2 location=(coord-.5)*vec2(360.,180.);
          vec2 degrees=vec2(360.,180.);
          if(uEarth>.5){
            ${slotIndices.map(i=>`if(worldReady${i}>.5&&worldRange${i}<1.)raw=blendTile(raw,world${i},worldBounds${i},location,dx*degrees,dy*degrees,worldFeather${i},1.);`).join(String.fromCharCode(10))}
            ${terrainCoverage.map((tile,i)=>tile.range===0?`if(ready${i}>.5)raw=blendTile(raw,tile${i},bounds${i},location,dx*degrees,dy*degrees,feather${i},1.);`:'').join(String.fromCharCode(10))}
            ${slotIndices.map(i=>`if(worldReady${i}>.5&&worldRange${i}>1.)raw=blendTile(raw,world${i},worldBounds${i},location,dx*degrees,dy*degrees,worldFeather${i},1.-smoothstep(worldRange${i}*.43,worldRange${i},distanceMeters));`).join(String.fromCharCode(10))}
            ${terrainCoverage.map((tile,i)=>tile.range>0?`if(ready${i}>.5)raw=blendTile(raw,tile${i},bounds${i},location,dx*degrees,dy*degrees,feather${i},1.-smoothstep(range${i}*.43,range${i},distanceMeters));`:'').join(String.fromCharCode(10))}
            float water=smoothstep(.013,.066,raw.b-raw.r)*(1.-smoothstep(.12,.26,raw.r));
            if(water>.01){
              float w=fbm(location*vec2(263.,340.));
              float glint=pow(max(0.,dot(reflect(ray,p),uSun)),38.);
              float ripples=1.-smoothstep(2500.,26000.,t*uRadius);
              raw+=water*(vec3(.23,.19,.13)*glint+vec3(.043,.065,.078)*w*ripples+vec3(.005,.021,.048));
            }
          }
          float lit=dot(p,uSun), day=smoothstep(-.16,.12,lit);
          float relief=.60+.40*pow(max(0.,lit),.42);
          vec3 ground=raw*mix(vec3(.030,.043,.075),vec3(relief),day);
          if(uSolarBody>.5)ground=raw;
          if(uLunar>.5)ground=raw*max(.016,pow(max(0.,lit),.58));
          if(uEarth>.5&&uWeatherReady>.5){
            float shadow=textureGrad(uCloud,uv(normalize(fixedP+normalize(uBasis*uSun)*.0011)),dx,dy).r;
            ground*=1.-shadow*.21*day;
          }
          float incidence=max(.009,-dot(ray,p));
          float column=(1.-exp(-distanceMeters/17000.))*uAtmos;
          float haze=column*clamp(.032/(.052+incidence),.0,.60);
          vec3 washed=mix(vec3(.015,.028,.060),mix(vec3(.30,.55,.81),vec3(.59,.30,.16),uMars),day);
          haze*=mix(1.,.42,uMars);
          washed+=vec3(.28,.065,.006)*exp(-abs(lit)*13.)*.7;
          result=mix(result,mix(ground,washed,haze),earthVisibility);
        }
        if(beta<0.&&uAtmos>.5){
          vec3 tangent=normalize(uEye-dot(uEye,ray)*ray);
          float lit=dot(tangent,uSun), day=smoothstep(-.20,.14,lit);
          vec3 veil=mix(vec3(.026,.058,.16),mix(vec3(.13,.43,.91),vec3(.74,.28,.09),uMars),day);
          veil+=vec3(.68,.21,.055)*exp(-abs(lit+.038)*16.)*.62;
          result+=veil*exp(-abs(rayClearance)/7900.)*(1.-air)*.54*smoothstep(0.,.09,-beta);
        }


        if(uEarth>.5&&uWeatherReady>.5&&altitude>12000.&&beta<0.){
          float fade=smoothstep(12000.,25800.,altitude)*smoothstep(0.,3900.,-rayClearance);
          vec3 fixedSun=normalize(uBasis*uSun);
          // Composite boundary-layer clouds and high cloud in depth order.
          // Derivatives use the nearest point on each shell, even at the limb.
          for(int layer=0;layer<2;layer++){
            float high=float(layer);
            float height=mix(2900.,8700.,high);
            float at=hit(ray,1.+height/uRadius);
            vec3 normal=normalize(uEye+ray*(at>0.?at:max(0.,-dot(uEye,ray))));
            vec3 fixedNormal=normalize(uBasis*normal);
            vec2 over=uv(fixedNormal);
            vec2 gx=wrapped(dFdx(over)),gy=wrapped(dFdy(over));
            float density=textureGrad(uCloud,over,gx,gy).r;
            vec3 relief=orbitalCloudDetail(fixedNormal,mix(12.,7.,high));
            vec3 tangentSun=fixedSun-fixedNormal*dot(fixedSun,fixedNormal);
            float largeShade=textureGrad(uCloud,uv(normalize(fixedNormal+tangentSun*.00052)),gx,gy).r;
            vec3 nearSun=orbitalCloudDetail(fixedNormal+tangentSun*mix(.00042,.00085,high),mix(12.,7.,high));
            float storm=smoothstep(.35,.76,density);
            float textureDensity=mix(mix(relief.g,relief.r,storm),relief.b,high);
            float textureShade=mix(mix(nearSun.g,nearSun.r,storm),nearSun.b,high);
            float extent=mix(smoothstep(.043,.265,density),smoothstep(.21,.67,density),high);
            float structure=mix(density,textureDensity,uCloudDetailReady*mix(.88,.73,high));
            float opacity=extent*smoothstep(mix(.12,.26,high),mix(.58,.80,high),structure+density*.20);
            opacity*=mix(.94,.72,high)*fade;
            float gradient=(textureDensity-textureShade)*uCloudDetailReady;
            float lit=dot(normal,uSun);
            float day=smoothstep(-.095,.15,lit);
            float thickness=smoothstep(.24,.83,structure);
            float silver=clamp(.50+.45*thickness+.55*gradient+.31*(density-largeShade),.40,.98);
            vec3 sunTint=mix(vec3(1.,.71,.50),vec3(.975,.984,1.),smoothstep(-.015,.31,lit));
            float grazing=1.-smoothstep(.09,.51,-dot(normal,ray));
            vec3 albedo=mix(sunTint*silver,vec3(.54,.68,.82)*silver,grazing*.16);
            vec3 cloud=mix(vec3(.010,.015,.027),albedo,day);
            result=mix(result,cloud,opacity);
          }
        }
        if(uEarth>.5&&uWeatherReady>.5&&altitude<26000.){
          vec3 scatter=vec3(0.);
          float transmission=1.;
          float localFade=1.-smoothstep(11500.,24500.,altitude);
          // Intersect three georeferenced decks and shade each from filtered
          // satellite density. A soft in-cloud veil bridges each deck crossing.
          for(int i=0;i<3;i++){
            float band=float(i);
            float deck=(beta>=0.?band:2.-band);
            float level=deck<.5?1900.:(deck<1.5?3950.:7100.);
            float radius=1.+level/uRadius;
            float depth=(length(uEye)-radius)*uRadius;
            float at=hit(ray,radius);
            vec3 pos=normalize(uEye+max(0.,at)*ray);
            vec2 coord=uv(normalize(uBasis*pos));
            vec2 local=cloudDeckUV(coord,deck);
            vec2 gx=wrapped(dFdx(coord))*vec2(49.,40.);
            vec2 gy=wrapped(dFdy(coord))*vec2(49.,40.);
            float ink=textureGrad(uCloud,local,gx,gy).r;
            float relief=textureGrad(uCloud,local+vec2(.0011,.0008),gx,gy).r;
            float day=smoothstep(-.16,.19,dot(pos,uSun));
            float density=smoothstep(.16,.84,ink);
            float facing=smoothstep(.0,.27,abs(dot(pos,ray)));
            float distanceFade=1.-smoothstep(23000.,67000.,at*uRadius);
            float feather=smoothstep(100.,740.,abs(depth));
            float visible=step(0.,at)*step(at,t>0.?t:1e6);
            float alpha=visible*density*distanceFade*feather*mix(.7,1.,facing)*(.79-deck*.095);
            float silver=clamp(.64+.22*density+.68*(ink-relief)+(depth>0.?.09:0.),.40,1.);
            vec3 shade=mix(vec3(.036,.056,.089),vec3(.88,.94,1.)*silver,day);
            scatter+=shade*transmission*alpha;
            transmission*=1.-alpha;
            vec2 overhead=cloudDeckUV(uv(normalize(uBasis*up)),deck);
            float fog=textureLod(uCloud,overhead,1.).r;
            float mist=pow(fog,2.)*exp(-abs(depth)/320.)*.65;
            scatter+=shade*transmission*mist;
            transmission*=1.-mist;
          }
          result=mix(result,result*transmission+scatter,localFade);
        }
        if(t<0.){
          float plume=max(0.,alignment);
          float solarEdge=.9999892;
          float width=max(1.5e-6,fwidth(alignment));
          float sunDisc=smoothstep(solarEdge-width,solarEdge+width,alignment);
          vec3 sunColor=mix(vec3(1.,.49,.17),vec3(1.,.94,.82),smoothstep(.001,.24,beta));
          result+=sunColor*(sunDisc*1.2+pow(plume,1400.)*.15+pow(plume,75.)*.04)*mix(1.,.82,air);
          if(uEarthRadius>0.&&dot(ray,uDistantEarth)>0.){
            vec3 perp=cross(ray,cross(ray,uDistantEarth))/sin(uEarthRadius);
            float disk=dot(perp,perp);
            if(disk<1.){
              float depth=sqrt(1.-disk);
              vec3 normal=normalize(perp-ray*depth);
              vec2 earthUV=uv(normalize(uEarthBasis*normal));
              vec3 albedo=mix(vec3(.08,.26,.45),textureLod(uMap,earthUV,2.).rgb,uMapReady);
              float clouds=textureLod(uCloud,earthUV,2.).r*uWeatherReady;
              albedo=mix(albedo,vec3(.86,.91,.98),smoothstep(.20,.75,clouds)*.8);
              float day=smoothstep(-.075,.18,dot(normal,uSun));
              vec3 color=albedo*(.025+.94*day)+vec3(.20,.45,.82)*day*pow(1.-depth,9.)*.45;
              result=mix(result,color,(1.-air*.43)*(1.-smoothstep(.985,1.,disk)));
            }
          }
          float moonDot=dot(ray,uMoon);
          if(uMoonRadius>0.&&moonDot>cos(uMoonRadius)){
            vec3 east=normalize(cross(uMoon,vec3(0.,1.,.001)));
            vec3 north=cross(east,uMoon);
            vec2 disc=vec2(dot(ray,east),dot(ray,north))/sin(uMoonRadius);
            float z=sqrt(max(0.,1.-dot(disc,disc)));
            vec3 n=east*disc.x+north*disc.y-uMoon*z;
            vec3 albedo=texture2D(uLunarMap,uv(vec3(z,disc.x,disc.y))).rgb;
            vec3 moon=pow(mix(vec3(.62),albedo,uLunarReady),vec3(.68))*(.065+.935*sqrt(max(0.,dot(n,uSun))));
            result=mix(result,moon,1.-air*.43);
          }
        }
        gl_FragColor=vec4(result,1.);
      }`,
  })
  const mesh=new T.Mesh(new T.PlaneGeometry(2,2),material)
  mesh.frustumCulled=false
  mesh.renderOrder=-100
  return {
    mesh,
    update(camera:T.PerspectiveCamera,frame:PlanetFrame) {
      camera.updateMatrixWorld()
      const u=material.uniforms
      u.uEye.value.copy(camera.position).sub(frame.center)
      u.uHeight.value=u.uEye.value.length()-frame.radius
      u.uEye.value.multiplyScalar(1/frame.radius)
      if(frame.earth){
        map('earth').load();map('weather').load()
        eye.copy(u.uEye.value).applyMatrix3(frame.basis).normalize()
        const lat=Math.asin(eye.z)*180/Math.PI
        const lon=Math.atan2(eye.y,eye.x)*180/Math.PI
        const horizon=Math.acos(Math.min(1,1/u.uEye.value.length()))*180/Math.PI
        const altitude=(u.uEye.value.length()-1)*frame.radius
        if(altitude>11500)map('orbitCloudDetail').load()
        for(const {key,west,east,south,north,range} of terrainCoverage){
          const initialGulfView=lat>24.8&&lat<27.2&&lon>-98.35&&lon<-95.95
          const needed=range===0?altitude>5700||!initialGulfView:altitude<range
          if(needed&&lat>south-horizon&&lat<north+horizon&&lon>west-horizon*1.5&&lon<east+horizon*1.5)map(key).load()
        }
        if(u.uEye.value.length()<1.30){
          const tiles=surfaceImagery(lat,lon,altitude)
          tiles.forEach((tile,index)=>useWorldTile(slots[index],tile))
        }
      }
      if(frame.earthRadius>0&&camera.getWorldDirection(look).dot(frame.distantEarth)>.75){
        map('earth').load();map('weather').load()
      }
      if(frame.lunarSurface||frame.moonRadius>0&&camera.getWorldDirection(look).dot(frame.moon)>.75)map('moon').load()
      loadSurface(frame.earth||frame.lunarSurface?undefined:bodyImage(frame.body))
      u.uSolarBody.value=Number(frame.body==='Sun')
      u.uView.value.setFromMatrix4(camera.matrixWorld)
      u.uBasis.value.copy(frame.basis)
      u.uDistantEarth.value.copy(frame.distantEarth);u.uEarthBasis.value.copy(frame.earthBasis);u.uEarthRadius.value=frame.earthRadius
      u.uSun.value.copy(frame.sun);u.uMoon.value.copy(frame.moon);u.uMoonRadius.value=frame.moonRadius
      u.uRadius.value=frame.radius;u.uEarth.value=Number(frame.earth);u.uAtmos.value=Number(frame.atmosphere);u.uLunar.value=Number(frame.lunarSurface);u.uMars.value=Number(frame.martianSurface)
      u.uAspect.value=camera.aspect;u.uTan.value=Math.tan(T.MathUtils.degToRad(camera.fov*.5))
      frame.color.getRGB(u.uSurface.value,T.SRGBColorSpace)
    },
    dispose(){for(const item of maps.values())item.texture.dispose();for(const slot of slots)slot.texture.value.dispose()},
  }
}

export function sphereRay(x:number,y:number,z:number,a:number,b:number,c:number,radius:number) {
  const p=x*a+y*b+z*c
  const discriminant=p*p-(x*x+y*y+z*z-radius*radius)
  if(discriminant<0)return -1
  const near=-p-Math.sqrt(discriminant)
  const far=-p+Math.sqrt(discriminant)
  return near>.1?near:far>.1?far:-1
}
