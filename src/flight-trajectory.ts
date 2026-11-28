import { Matrix4, PerspectiveCamera, Vector3 } from 'three'
import { coast, orbitPoints } from './orbit'
import { dot, minus, norm, plus, scale, vehicle, type Vector } from './physics'
import { bodyFor, type Craft } from './session'

type FlightFrame={east:Vector;up:Vector;north:Vector}
export type TrajectoryOverlay={element:SVGSVGElement;craft:Craft;clock:number}

export function createTrajectoryRenderer(){
  const projection=new Matrix4()
  const cameraOffset=new Vector3()
  const viewPoint=new Vector3()
  const forward=new Vector3()
  const projected=new Vector3()
  const local=new Vector3()
  let lastTime=-Infinity, lastId=-1, lastPrimary='', lastBurn:Craft['burn']
  let tracks:Vector[][]=[]

  return ({element,craft,clock}:TrajectoryOverlay, observer:Craft, camera:PerspectiveCamera, frame:FlightFrame)=>{
    const body=bodyFor(craft)
    const width=element.clientWidth,height=element.clientHeight
    const paths=element.querySelectorAll('path')
    if(!width||!height||craft.primary!==observer.primary||['caught','landed','impact','ready','countdown','ignition'].includes(craft.status)){
      for(const path of paths)path.removeAttribute('d')
      return
    }
    if(craft.id!==lastId||craft.primary!==lastPrimary||Math.abs(clock-lastTime)>.25||craft.burn!==lastBurn){
      tracks=[orbitPoints(craft.position,craft.velocity,body,320)]
      if(craft.burn){
        const at=coast(craft.position,craft.velocity,body,Math.max(0,craft.burn.at-clock))
        tracks.push(orbitPoints(at.position,plus(at.velocity,craft.burn.remaining),body,320))
      }
      lastTime=clock;lastId=craft.id;lastPrimary=craft.primary;lastBurn=craft.burn
    }
    // Add points immediately around the craft, where the conic samples are
    // farther apart than the chase camera's near field.
    const near=[-40,-16,-6,-2,-.5,-.12,-.04,0,.04,.12,.5,2,6,16,40]
      .map(seconds=>coast(craft.position,craft.velocity,body,seconds).position)
    camera.updateMatrixWorld()
    camera.getWorldDirection(forward)
    projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
    cameraOffset.copy(camera.position)
    const eye:Vector=observer.position.map((value,i)=>value+
      frame.east[i]*cameraOffset.x+frame.up[i]*cameraOffset.y-frame.north[i]*cameraOffset.z) as Vector
    const eyeDistance=norm(eye)
    const horizon=Math.sqrt(Math.max(0,eyeDistance**2-body.radius**2))
    const draw=(points:Vector[])=>{
      let path='',connected=false
      for(const point of points){
        const range=norm(point)
        const delta=minus(point,observer.position)
        const fromEye=minus(point,eye)
        const visible=range>=body.radius&&norm(fromEye)<=horizon+Math.sqrt(Math.max(0,range**2-body.radius**2))+20
        local.set(dot(delta,frame.east),dot(delta,frame.up),-dot(delta,frame.north))
        if(!visible||viewPoint.copy(local).sub(cameraOffset).dot(forward)<camera.near*2){
          connected=false
          continue
        }
        projected.copy(local).applyMatrix4(projection)
        const x=(projected.x*.5+.5)*width,y=(.5-projected.y*.5)*height
        if(!Number.isFinite(x)||!Number.isFinite(y)||Math.abs(projected.x)>50||Math.abs(projected.y)>50){
          connected=false
          continue
        }
        path+=(connected?'L':'M')+x.toFixed(1)+' '+y.toFixed(1)
        connected=true
      }
      return path
    }
    function projectHull(point:Vector){
      const delta=minus(point,observer.position)
      return new Vector3(dot(delta,frame.east),dot(delta,frame.up),-dot(delta,frame.north)).applyMatrix4(projection)
    }
    const silhouette=element.querySelector('line')
    if(silhouette){
      const vehicleHeight=observer.kind==='stack'?vehicle.booster.height+vehicle.ship.height:vehicle[observer.kind].height
      const base=projectHull(observer.position),top=projectHull(plus(observer.position,scale(observer.forward,vehicleHeight)))
      const center=projectHull(plus(observer.position,scale(observer.forward,vehicleHeight*.5)))
      local.set(dot(observer.forward,frame.east),dot(observer.forward,frame.up),-dot(observer.forward,frame.north)).multiplyScalar(vehicleHeight*.5)
      const centerDepth=cameraOffset.distanceTo(local)
      const focal=height/(2*Math.tan(camera.fov*Math.PI/360))
      silhouette.setAttribute('x1',String((base.x*.5+.5)*width))
      silhouette.setAttribute('y1',String((.5-base.y*.5)*height))
      silhouette.setAttribute('x2',String((top.x*.5+.5)*width))
      silhouette.setAttribute('y2',String((.5-top.y*.5)*height))
      silhouette.setAttribute('stroke-width',String(Math.min(height,13*focal/Math.max(1,centerDepth))))
      silhouette.setAttribute('visibility',Math.abs(center.x)<2&&Math.abs(center.y)<2?'visible':'hidden')
    }
    element.setAttribute('viewBox',`0 0 ${width} ${height}`)
    paths[0]?.setAttribute('d',draw(tracks[0]??[])+draw(near))
    paths[1]?.setAttribute('d',draw(tracks[1]??[]))
  }
}
