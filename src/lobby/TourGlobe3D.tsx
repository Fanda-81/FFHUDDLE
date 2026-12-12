import {
  BufferGeometry, CanvasTexture, Color, DirectionalLight, Group, HemisphereLight, Line, LineBasicMaterial, Matrix4, Mesh,
  MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera, Points, PointsMaterial, Float32BufferAttribute,
  QuadraticBezierCurve3, Quaternion, Raycaster, Scene, SphereGeometry, SRGBColorSpace,
  Vector2, Vector3, WebGLRenderer,
} from 'three';
import {getStadiumMeta,type StadiumId} from '../ui/stadiums';
import {MOBILE_DPR_MAX,mobileDevice} from '../app/mobile_quality';
import {uprightLongitude} from './globe_orientation';
import land from './land.json';

export const TOUR_CITIES = [
  {id:'xmas',lat:30.27,lon:121.45},
  {id:'shenzhen',lat:22.54,lon:114.06},
  {id:'montreal',lat:45.50,lon:-73.57},
  {id:'sydney',lat:-33.87,lon:151.21},
  {id:'shanghai',lat:31.23,lon:121.47},
  {id:'beijing',lat:39.90,lon:116.41},
  {id:'hangzhou',lat:30.27,lon:120.16},
  {id:'melbourne',lat:-37.81,lon:144.96},
] as const;
const radians=Math.PI/180;
function surface(lat:number,lon:number,radius=1){
  const phi=(lon+180)*radians, theta=(90-lat)*radians;
  return new Vector3(-Math.cos(phi)*Math.sin(theta),Math.cos(theta),Math.sin(phi)*Math.sin(theta)).multiplyScalar(radius);
}
function cityOrientation(lat:number,lon:number){
  const outward=surface(lat,lon);
  const east=new Vector3(Math.sin((lon+180)*radians),0,Math.cos((lon+180)*radians));
  const north=new Vector3().crossVectors(outward,east).normalize();
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(east,north,outward)).invert();
}
function texture(){
  const canvas=document.createElement('canvas');canvas.width=1024;canvas.height=512;
  const ctx=canvas.getContext('2d')!;
  const ocean=ctx.createLinearGradient(0,0,0,512);
  ocean.addColorStop(0,'#f2f5f9');ocean.addColorStop(.5,'#ffffff');ocean.addColorStop(1,'#edf2f7');
  ctx.fillStyle=ocean;ctx.fillRect(0,0,1024,512);
  ctx.strokeStyle='rgba(30, 45, 65, 0.08)';ctx.lineWidth=1;
  for(let x=0;x<1024;x+=51){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,512);ctx.stroke();}
  for(let y=0;y<512;y+=32){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(1024,y);ctx.stroke();}
  const continents=new Path2D();
  for(const polygon of land.coordinates){
    for(const ring of polygon){
      for(const [i,[lon,lat]] of ring.entries()){
        const x=(lon+180)/360*1024,y=(90-lat)/180*512;
        if(i===0)continents.moveTo(x,y);else continents.lineTo(x,y);
      }
      continents.closePath();
    }
  }
  ctx.fillStyle='#9adca0';ctx.fill(continents,'evenodd');
  ctx.strokeStyle='#5ca866';ctx.lineWidth=1.0;ctx.stroke(continents);
  const result=new CanvasTexture(canvas);result.colorSpace=SRGBColorSpace;
  return {result,ctx,continents};
}
export class TourGlobe {
  private readonly renderer:WebGLRenderer;
  private readonly scene=new Scene();
  private readonly group=new Group();
  private readonly camera=new PerspectiveCamera(37,1,.1,40);
  private readonly abort=new AbortController();
  private readonly resize:ResizeObserver;
  private readonly artwork=texture();
  private readonly map=this.artwork.result;
  private readonly body:Mesh<SphereGeometry,MeshStandardMaterial>;
  private readonly anchors:Mesh<SphereGeometry,MeshBasicMaterial>[]=[];
  private readonly curves:QuadraticBezierCurve3[]=[];
  private readonly particles:Float32BufferAttribute;
  private readonly picker=new Raycaster();
  private readonly pointer=new Vector2();
  private readonly sample=new Vector3();
  private readonly spinX=new Quaternion();
  private readonly spinY=new Quaternion();
  private readonly axisX=new Vector3(1,0,0);
  private readonly axisY=new Vector3(0,1,0);
  private readonly reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  private drag?:{id:number;x:number;y:number;distance:number};
  private vx=0;
  private vy=0;
  private idleSince=performance.now();
  private focus?:{from:Quaternion;to:Quaternion;at:number};
  private upright?:{from:Quaternion;to:Quaternion;at:number};
  private readonly northUp=new Quaternion();
  private yaw=0;
  private aligned=false;
  private raf=0;
  private last=0;
  private disposed=false;

  constructor(private readonly host:HTMLElement,private readonly select:(id:StadiumId)=>void){
    try{this.renderer=new WebGLRenderer({alpha:true,antialias:true,powerPreference:'low-power'});}
    catch(error){this.map.dispose();throw error;}
    this.renderer.setPixelRatio(Math.min(devicePixelRatio,mobileDevice()||matchMedia('(any-pointer:coarse)').matches?MOBILE_DPR_MAX:1.75));
    this.renderer.shadowMap.enabled=false;
    this.renderer.domElement.setAttribute('aria-label','可拖拽的 3D 世界巡回地球');
    host.append(this.renderer.domElement);
    this.camera.position.z=4.5;
    this.scene.add(new HemisphereLight(0xffffff,0xcfdbe8,2.15));
    const keyLight=new DirectionalLight(0xffffff,0.95);
    keyLight.position.set(2.8,3.2,4.4);
    this.scene.add(keyLight);
    this.scene.add(this.group);
    this.body=new Mesh(new SphereGeometry(1,64,40),new MeshStandardMaterial({map:this.map,roughness:0.9,metalness:0.02}));
    this.group.add(this.body);
    this.loadWatermark();
    const pointGeometry=new SphereGeometry(1,12,8);
    const positions=TOUR_CITIES.map(city=>surface(city.lat,city.lon));
    for(const [i,city] of TOUR_CITIES.entries()){
      const open=!getStadiumMeta(city.id).locked;
      const color=open?'#ff9818':'#98a2ad';
      const pin=new Mesh(pointGeometry,new MeshBasicMaterial({color}));
      pin.position.copy(positions[i]).multiplyScalar(open?1.12:1.018);
      pin.scale.setScalar(open?.032:.019);
      pin.userData.city=city.id;
      this.anchors.push(pin);this.group.add(pin);
      if(open){
        const coords=[positions[i].clone().multiplyScalar(1.003),pin.position];
        this.group.add(new Line(new BufferGeometry().setFromPoints(coords),new LineBasicMaterial({color})));
      }
    }
    const openPins=TOUR_CITIES.map((city,i)=>getStadiumMeta(city.id).locked?-1:i).filter(i=>i>=0);
    const routes=openPins.flatMap((a,i)=>openPins.slice(i+1).map(b=>[a,b] as const));
    const sparks=new BufferGeometry();
    const pointColors=new Float32Array(routes.length*3);
    for(const [i,[a,b]] of routes.entries()){
      const start=positions[a].clone().multiplyScalar(1.055),end=positions[b].clone().multiplyScalar(1.055);
      const mid=start.clone().add(end).normalize().multiplyScalar(1.25);
      const curve=new QuadraticBezierCurve3(start,mid,end);this.curves.push(curve);
      const color=new Color('#ffb34b');color.toArray(pointColors,i*3);
      this.group.add(new Line(new BufferGeometry().setFromPoints(curve.getPoints(28)),
        new LineBasicMaterial({color,transparent:true,opacity:.8,depthWrite:false})));
    }
    this.particles=new Float32BufferAttribute(new Float32Array(routes.length*3),3);
    sparks.setAttribute('position',this.particles);
    sparks.setAttribute('color',new Float32BufferAttribute(pointColors,3));
    const points=new Points(sparks,new PointsMaterial({size:.045,vertexColors:true}));points.frustumCulled=false;
    this.group.add(points);
    this.group.quaternion.copy(cityOrientation(0,137));
    this.yaw=uprightLongitude(this.group.quaternion,0,this.northUp);
    this.aligned=true;
    this.resize=new ResizeObserver(()=>this.fit());this.resize.observe(host);this.fit();
    this.bind();
    this.raf=requestAnimationFrame(this.render);
  }
  private loadWatermark(){
    const image=new Image();
    const {signal}=this.abort;
    image.addEventListener('load',()=>{
      if(this.disposed)return;
      const mark=document.createElement('canvas');mark.width=mark.height=96;
      const ink=mark.getContext('2d')!;
      ink.drawImage(image,0,0,96,96);
      ink.globalCompositeOperation='source-in';ink.fillStyle='#142032';ink.fillRect(0,0,96,96);
      const {ctx,continents}=this.artwork;
      const ocean=new Path2D();ocean.rect(0,0,1024,512);ocean.addPath(continents);
      ctx.save();ctx.clip(ocean,'evenodd');ctx.globalAlpha=.09;ctx.fillStyle='#142032';
      ctx.font='600 12px monospace';ctx.textAlign='center';
      for(const [x,y] of [[240,238],[460,303],[672,312],[953,247]]){
        ctx.drawImage(mark,x-38,y-38,76,76);ctx.fillText('FF-HUDDLE',x,y+48);
      }
      ctx.restore();this.map.needsUpdate=true;
    },{signal});
    image.src=import.meta.env.BASE_URL+'brand/ff-logo.svg';
  }
  private fit(){
    const w=this.host.clientWidth,h=this.host.clientHeight;
    if(!w||!h)return;
    this.camera.aspect=w/h;this.camera.position.z=4.08*Math.max(1,.94/this.camera.aspect);
    this.camera.updateProjectionMatrix();this.renderer.setSize(w,h,false);
  }
  private bind(){
    const canvas=this.renderer.domElement,signal=this.abort.signal;
    canvas.addEventListener('pointerdown',event=>{
      if(this.drag||event.button!==0)return;
      this.focus=this.upright=undefined;this.aligned=false;this.vx=this.vy=0;
      this.drag={id:event.pointerId,x:event.clientX,y:event.clientY,distance:0};
      canvas.setPointerCapture(event.pointerId);
    },{signal});
    canvas.addEventListener('pointermove',event=>{
      const drag=this.drag;if(drag?.id!==event.pointerId)return;
      const dx=event.clientX-drag.x,dy=event.clientY-drag.y;
      drag.distance+=Math.hypot(dx,dy);drag.x=event.clientX;drag.y=event.clientY;
      this.vx=dx*.007;this.vy=dy*.007;this.rotate(this.vx,this.vy);
    },{signal});
    canvas.addEventListener('pointerup',event=>{
      if(this.drag?.id!==event.pointerId)return;
      if(this.drag.distance<7)this.pick(event);
      this.drag=undefined;this.idleSince=performance.now();
    },{signal});
    for(const type of ['pointercancel','lostpointercapture'] as const)canvas.addEventListener(type,event=>{
      if(this.drag?.id!==(event as PointerEvent).pointerId)return;
      this.drag=undefined;this.idleSince=performance.now();
    },{signal});
  }
  private pick(event:PointerEvent){
    const box=this.renderer.domElement.getBoundingClientRect();
    this.pointer.set((event.clientX-box.left)/box.width*2-1,1-(event.clientY-box.top)/box.height*2);
    this.scene.updateMatrixWorld(true);this.picker.setFromCamera(this.pointer,this.camera);
    const shell=this.picker.intersectObject(this.body)[0]?.distance??Infinity;
    for(const hit of this.picker.intersectObjects(this.anchors)){
      if(hit.distance<shell&&hit.object.getWorldPosition(this.sample).z>0){this.select(hit.object.userData.city as StadiumId);return;}
    }
  }
  focusCity(id:StadiumId){
    const city=TOUR_CITIES.find(item=>item.id===id);if(!city)return;
    this.vx=this.vy=0;this.upright=undefined;this.aligned=false;this.idleSince=performance.now();
    const from=this.group.quaternion.clone();
    const to=cityOrientation(city.lat,city.lon);
    if(this.reduced)this.group.quaternion.copy(to);else this.focus={from,to,at:this.idleSince};
  }
  private rotate(x:number,y:number){
    this.spinX.setFromAxisAngle(this.axisX,y);this.spinY.setFromAxisAngle(this.axisY,x);
    this.group.quaternion.premultiply(this.spinX).premultiply(this.spinY);
  }
  private render=(now:number)=>{
    if(this.disposed)return;
    this.raf=requestAnimationFrame(this.render);
    if(document.hidden)return;
    const dt=this.last?Math.min(50,now-this.last):16;this.last=now;
    if(this.focus){
      const t=Math.min(1,(now-this.focus.at)/600);
      this.group.quaternion.slerpQuaternions(this.focus.from,this.focus.to,1-(1-t)**3);
      if(t===1)this.focus=undefined;
    }else if(this.upright){
      const t=Math.min(1,(now-this.upright.at)/900);
      this.group.quaternion.slerpQuaternions(this.upright.from,this.upright.to,t*t*(3-2*t));
      if(t===1){this.upright=undefined;this.aligned=true;}
    }else if(!this.drag&&now-this.idleSince>=2000&&!this.aligned){
      this.vx=this.vy=0;this.yaw=uprightLongitude(this.group.quaternion,this.yaw,this.northUp);
      if(this.reduced){this.group.quaternion.copy(this.northUp);this.aligned=true;}
      else this.upright={from:this.group.quaternion.clone(),to:this.northUp,at:now};
    }else if(!this.drag&&!this.reduced){
      this.rotate(this.vx*dt/16+(this.aligned&&now-this.idleSince>=2000?dt*.00015:0),this.vy*dt/16);
      const friction=Math.exp(-dt/160);this.vx*=friction;this.vy*=friction;
      this.yaw=uprightLongitude(this.group.quaternion,this.yaw,this.northUp);
    }
    for(const [i,curve] of this.curves.entries()){
      curve.getPoint(this.reduced?.5:(now*.00041+i*.63)%1,this.sample);
      this.particles.setXYZ(i,this.sample.x,this.sample.y,this.sample.z);
    }
    this.particles.needsUpdate=true;
    if(!this.reduced)for(const [i,pin] of this.anchors.entries()){
      if(!getStadiumMeta(TOUR_CITIES[i].id).locked)pin.scale.setScalar(.032*(1+.24*Math.sin(now*.006+i)));
    }
    this.renderer.render(this.scene,this.camera);
  };
  dispose(){
    if(this.disposed)return;
    this.disposed=true;cancelAnimationFrame(this.raf);this.resize.disconnect();this.abort.abort();
    const geometries=new Set<BufferGeometry>(),materials=new Set<MeshBasicMaterial|MeshStandardMaterial|LineBasicMaterial|PointsMaterial>();
    this.scene.traverse(object=>{
      if(object instanceof Mesh||object instanceof Line||object instanceof Points){
        geometries.add(object.geometry);materials.add(object.material);
      }
    });
    geometries.forEach(item=>item.dispose());materials.forEach(item=>item.dispose());this.map.dispose();
    this.scene.clear();this.renderer.dispose();this.renderer.forceContextLoss();this.renderer.domElement.remove();
  }
}
