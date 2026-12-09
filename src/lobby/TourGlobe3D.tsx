import {
  BufferGeometry, CanvasTexture, Color, Group, Line, LineBasicMaterial, Matrix4, Mesh,
  MeshBasicMaterial, PerspectiveCamera, Points, PointsMaterial, Float32BufferAttribute,
  QuadraticBezierCurve3, Quaternion, Raycaster, RepeatWrapping, Scene, SphereGeometry, SRGBColorSpace,
  Vector2, Vector3, WebGLRenderer,
} from 'three';
import type {StadiumId} from '../ui/stadiums';
import land from './land.json';

export const TOUR_CITIES = [
  {id:'xmas',lat:30.27,lon:121.45,color:'#ff542e'},
  {id:'shenzhen',lat:22.54,lon:114.06,color:'#ffad14'},
  {id:'sydney',lat:-33.87,lon:151.21,color:'#16e4da'},
  {id:'shanghai',lat:31.23,lon:121.47,color:'#ff6fd2'},
  {id:'beijing',lat:39.90,lon:116.41,color:'#fcda19'},
  {id:'hangzhou',lat:30.27,lon:120.16,color:'#a776ff'},
  {id:'melbourne',lat:-37.81,lon:144.96,color:'#5affac'},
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
  ctx.fillStyle='#fff8e9';ctx.fillRect(0,0,1024,512);
  ctx.strokeStyle='#15122528';
  for(let x=0;x<1024;x+=51){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,512);ctx.stroke();}
  for(let y=0;y<512;y+=32){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(1024,y);ctx.stroke();}
  for(const polygon of land.coordinates){
    ctx.beginPath();
    for(const ring of polygon){
      for(const [i,[lon,lat]] of ring.entries()){
        const x=(lon+180)/360*1024,y=(90-lat)/180*512;
        if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
      }
      ctx.closePath();
    }
    ctx.fillStyle='#2563eb';ctx.fill('evenodd');ctx.strokeStyle='#112764';ctx.lineWidth=1.1;ctx.stroke();
  }
  ctx.textBaseline='middle';ctx.textAlign='center';ctx.lineJoin='round';
  for(const x of [150,493,836]){
    for(const [i,label] of ['WORLD TOUR','FF-HUDDLE','FLAG FOOTBALL'].entries()){
      ctx.font=i===1?'italic 1000 54px Arial Black, sans-serif':'italic 1000 36px Arial Black, sans-serif';
      ctx.lineWidth=6;ctx.strokeStyle='#fff8e9';ctx.strokeText(label,x,152+i*74,315);
      ctx.fillStyle='#14121f';ctx.fillText(label,x,152+i*74,315);
    }
  }
  const result=new CanvasTexture(canvas);result.colorSpace=SRGBColorSpace;return result;
}
function tapeTexture(label:string,color:string){
  const canvas=document.createElement('canvas');canvas.width=512;canvas.height=32;
  const ctx=canvas.getContext('2d')!;
  ctx.fillStyle='#14121f';ctx.fillRect(0,0,512,32);
  ctx.fillStyle=color;ctx.font='900 16px monospace';ctx.textBaseline='middle';
  ctx.fillText(label,18,16,474);
  const tape=new CanvasTexture(canvas);
  tape.wrapS=RepeatWrapping;tape.repeat.x=4;tape.colorSpace=SRGBColorSpace;
  return tape;
}
export class TourGlobe {
  private readonly renderer:WebGLRenderer;
  private readonly scene=new Scene();
  private readonly group=new Group();
  private readonly camera=new PerspectiveCamera(37,1,.1,40);
  private readonly abort=new AbortController();
  private readonly resize:ResizeObserver;
  private readonly map=texture();
  private readonly tapes:CanvasTexture[]=[];
  private readonly body:Mesh<SphereGeometry,MeshBasicMaterial>;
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
  private raf=0;
  private last=0;
  private disposed=false;

  constructor(private readonly host:HTMLElement,private readonly select:(id:StadiumId)=>void){
    try{this.renderer=new WebGLRenderer({alpha:true,antialias:true,powerPreference:'low-power'});}
    catch(error){this.map.dispose();throw error;}
    this.renderer.setPixelRatio(Math.min(devicePixelRatio,(matchMedia('(any-pointer:coarse)').matches||/iPhone|iPad|Android/i.test(navigator.userAgent))?1.35:1.75));
    this.renderer.shadowMap.enabled=false;
    this.renderer.domElement.setAttribute('aria-label','可拖拽的 3D 世界巡回地球');
    host.append(this.renderer.domElement);
    this.camera.position.z=4.5;
    this.scene.add(this.group);
    this.body=new Mesh(new SphereGeometry(1,64,40),new MeshBasicMaterial({map:this.map}));
    this.group.add(this.body);
    for(const [i,latitude] of [20,-32].entries()){
      const tape=tapeTexture(i?'● STREET FLAG FOOTBALL  /  WORLD TOUR':'★ XMAS SPECIAL LIVE  /  SHENZHEN ↔ SYDNEY',i?'#ecff73':'white');
      this.tapes.push(tape);
      this.group.add(new Mesh(new SphereGeometry(1.004,64,3,0,Math.PI*2,(90-latitude)*radians,6*radians),
        new MeshBasicMaterial({map:tape,polygonOffset:true,polygonOffsetFactor:-1})));
    }
    const pointGeometry=new SphereGeometry(1,12,8);
    const positions=TOUR_CITIES.map(city=>surface(city.lat,city.lon));
    for(const [i,city] of TOUR_CITIES.entries()){
      const pin=new Mesh(pointGeometry,new MeshBasicMaterial({color:city.color}));
      pin.position.copy(positions[i]).multiplyScalar(city.id==='xmas'?1.106:1.065);
      pin.scale.setScalar(city.id==='xmas'?.033:.020);
      pin.userData.city=city.id;
      this.anchors.push(pin);this.group.add(pin);
      const coords=[positions[i].clone().multiplyScalar(1.003),pin.position];
      this.group.add(new Line(new BufferGeometry().setFromPoints(coords),new LineBasicMaterial({color:city.color})));
    }
    const colors=['#08e9de','#ff60c5','#ff8233','#f8ed47'];
    const lines=positions.flatMap((_,i)=>positions.map((_,j)=>[i,j] as const).filter(([a,b])=>a<b&&!(a===0&&(b===3||b===5))));
    const routes=lines.filter(([a,b])=>a<3||b>=5).slice(0,16);
    const sparks=new BufferGeometry();
    const pointColors=new Float32Array(routes.length*3);
    for(const [i,[a,b]] of routes.entries()){
      const start=positions[a].clone().multiplyScalar(1.055),end=positions[b].clone().multiplyScalar(1.055);
      const mid=start.clone().add(end).normalize().multiplyScalar(1.32+(i%4)*.105);
      const curve=new QuadraticBezierCurve3(start,mid,end);this.curves.push(curve);
      const color=new Color(colors[i%colors.length]);color.toArray(pointColors,i*3);
      this.group.add(new Line(new BufferGeometry().setFromPoints(curve.getPoints(28)),
        new LineBasicMaterial({color,transparent:true,opacity:.8,depthWrite:false})));
    }
    this.particles=new Float32BufferAttribute(new Float32Array(routes.length*3),3);
    sparks.setAttribute('position',this.particles);
    sparks.setAttribute('color',new Float32BufferAttribute(pointColors,3));
    const points=new Points(sparks,new PointsMaterial({size:.045,vertexColors:true}));points.frustumCulled=false;
    this.group.add(points);
    this.group.quaternion.copy(cityOrientation(0,137));
    this.resize=new ResizeObserver(()=>this.fit());this.resize.observe(host);this.fit();
    this.bind();
    this.raf=requestAnimationFrame(this.render);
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
      this.focus=undefined;this.vx=this.vy=0;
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
    for(const type of ['pointercancel','lostpointercapture'] as const)canvas.addEventListener(type,()=>{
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
    this.vx=this.vy=0;this.idleSince=performance.now();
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
    }else if(!this.drag&&!this.reduced){
      this.rotate(this.vx*dt/16+((now-this.idleSince>2000)?dt*.00015:0),this.vy*dt/16);
      const friction=Math.exp(-dt/160);this.vx*=friction;this.vy*=friction;
    }
    for(const [i,curve] of this.curves.entries()){
      curve.getPoint(this.reduced?.5:(now*.00041+i*.63)%1,this.sample);
      this.particles.setXYZ(i,this.sample.x,this.sample.y,this.sample.z);
    }
    this.particles.needsUpdate=true;
    if(!this.reduced)for(const [i,tape] of this.tapes.entries())tape.offset.x=(now*.00012*(i?-1:1))%1;
    for(const [i,pin] of this.anchors.entries())pin.scale.setScalar((i===0?.035:.023)*(this.reduced?1:1+.24*Math.sin(now*.006+i)));
    this.renderer.render(this.scene,this.camera);
  };
  dispose(){
    if(this.disposed)return;
    this.disposed=true;cancelAnimationFrame(this.raf);this.resize.disconnect();this.abort.abort();
    const geometries=new Set<BufferGeometry>(),materials=new Set<MeshBasicMaterial|LineBasicMaterial|PointsMaterial>();
    this.scene.traverse(object=>{
      if(object instanceof Mesh||object instanceof Line||object instanceof Points){
        geometries.add(object.geometry);materials.add(object.material);
      }
    });
    geometries.forEach(item=>item.dispose());materials.forEach(item=>item.dispose());this.map.dispose();this.tapes.forEach(tape=>tape.dispose());
    this.scene.clear();this.renderer.dispose();this.renderer.forceContextLoss();this.renderer.domElement.remove();
  }
}
