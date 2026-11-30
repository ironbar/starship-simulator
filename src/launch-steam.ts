import * as T from 'three'

export function makeLaunchSteam() {
  const geometry=new T.BoxGeometry(1000,250,720).translate(70,125,0)
  const material=new T.ShaderMaterial({
    side:T.BackSide,transparent:true, depthWrite:false, toneMapped:false,
    uniforms:{
      time:{value:0}, amount:{value:0}, heat:{value:0}, samples:{value:28},
      eye:{value:new T.Vector3()}, sun:{value:new T.Vector3()},
    },
    vertexShader:`
      varying vec3 point;
      void main(){
        point=position;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`
      varying vec3 point;
      uniform float time,amount,heat;
      uniform int samples;
      uniform vec3 eye,sun;

      float hash(vec3 cell){
        cell=fract(cell*.3183099+.17);
        cell*=17.0;
        return fract(cell.x*cell.y*cell.z*(cell.x+cell.y+cell.z));
      }
      float noise3(vec3 p){
        vec3 i=floor(p), f=fract(p);
        f=f*f*(3.-2.*f);
        vec4 a=mix(
          vec4(hash(i),hash(i+vec3(0,1,0)),hash(i+vec3(0,0,1)),hash(i+vec3(0,1,1))),
          vec4(hash(i+vec3(1,0,0)),hash(i+vec3(1,1,0)),hash(i+vec3(1,0,1)),hash(i+vec3(1,1,1))),f.x);
        return mix(mix(a.x,a.y,f.y),mix(a.z,a.w,f.y),f.z);
      }
      float cloud(vec3 p,vec3 center,vec3 size){
        vec3 q=(p-center)/size;
        return 1.-dot(q,q);
      }
      void main(){
        vec3 direction=normalize(point-eye);
        vec3 inverseRay=1./(direction+vec3(.000001));
        vec3 a=(vec3(-430.,0.,-360.)-eye)*inverseRay;
        vec3 b=(vec3(570.,250.,360.)-eye)*inverseRay;
        vec3 exitPlane=max(a,b);
        vec3 entryPlane=min(a,b);
        float entry=max(0.,max(entryPlane.x,max(entryPlane.y,entryPlane.z)));
        float depth=min(exitPlane.x,min(exitPlane.y,exitPlane.z))-entry;
        if(depth<=0.)discard;

        float expansion=1.-exp(-max(0.,time+1.65)*.48);
        float blast=smoothstep(-1.25,2.65,time);
        float growth=1.-exp(-max(0.,time+.7)*.083);
        float drift=max(0.,time)*2.35;
        vec3 east=vec3(17.+expansion*49.+drift,1.8+expansion*5.3,-12.-expansion*22.);
        vec3 west=vec3(-15.-expansion*39.+drift,2.2+expansion*7.5,9.+expansion*16.);
        vec3 bank=vec3(14.+expansion*64.,4.+expansion*(18.+30.*blast),12.+expansion*34.);
        vec3 opposite=vec3(12.+expansion*48.,5.+expansion*(20.+34.*blast),12.+expansion*24.);
        east+=growth*vec3(92.,19.,-38.);
        west+=growth*vec3(-72.,15.,29.);
        bank+=growth*vec3(125.,81.,86.);
        opposite+=growth*vec3(103.,74.,75.);
        vec3 origin=vec3(drift*.48,2.2,-1.);
        vec3 source=vec3(12.+blast*14.,6.+blast*8.,9.+blast*13.);
        vec4 result=vec4(0.);
        float stepLength=depth/float(samples);
        vec3 p=eye+direction*(entry+stepLength*.5);
        for(int i=0;i<28;i++,p+=direction*stepLength){
          if(i>=samples)break;
          vec3 rising=p-vec3(0.,max(0.,p.x-drift)*.13,0.);
          float shape=max(cloud(rising,east,bank),cloud(p,west,opposite));
          shape=max(shape,cloud(p,origin,source));
          vec3 crown=east+growth*vec3(26.,38.,-13.);
          shape=max(shape,cloud(p,crown,bank*vec3(.64,.72,.68)));
          if(shape<-.65)continue;
          vec3 q=(p-vec3(time*1.8,time*.85,-time*1.1))*mix(.10,.045,growth);
          float n=noise3(q)*.60+noise3(q*2.15)*.27+noise3(q*4.65)*.13;
          float density=smoothstep(-.13,.65,shape+(n-.58)*1.72)*amount*smoothstep(.05,1.8,p.y);
          if(density<.008)continue;
          float top=smoothstep(0.,1.,p.y/max(5.,opposite.y));
          float lit=clamp(.33+top*.41+(n-.5)*.46+dot(normalize(vec3(p.x-drift,p.y+4.,p.z)),sun)*.18,0.,1.);
          vec3 color=mix(vec3(.49,.46,.44),vec3(1.,.98,.94),lit);
          float glow=heat*exp(-length((p-vec3(2.,3.,-2.))/vec3(31.,13.,27.))*1.07);
          color=mix(color,vec3(1.,.65,.26),glow*.79);
          float alpha=1.-exp(-density*stepLength*.129);
          result.rgb+=(1.-result.a)*alpha*color;
          result.a+=(1.-result.a)*alpha;
          if(result.a>.992)break;
        }
        if(result.a<.005)discard;
        gl_FragColor=vec4(result.rgb/result.a,result.a);
      }`,
  })
  const volume=new T.Mesh(geometry,material)
  volume.renderOrder=1
  volume.visible=false
  return volume
}
