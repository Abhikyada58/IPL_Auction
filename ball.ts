import {WebGLRenderer,Scene,PerspectiveCamera,Mesh,SphereGeometry,TorusGeometry,MeshStandardMaterial,DirectionalLight,AmbientLight} from 'three'

export function mount(canvas:HTMLCanvasElement, red=false){
 if(!canvas.getContext('webgl2'))return
 const renderer=new WebGLRenderer({canvas,alpha:true,antialias:true})
 renderer.setSize(96,96,false)
 const scene=new Scene(),camera=new PerspectiveCamera(38,1,.1,10)
 camera.position.z=3.3
 const light=new DirectionalLight(0xffeee0,4)
 light.position.set(-3,4,2)
 const leather=new MeshStandardMaterial({color:red?0xdc1925:0xf1f7ff,roughness:.34})
 const thread=new MeshStandardMaterial({color:red?0xffefcd:0x234ae7})
 const ball=new Mesh(new SphereGeometry(1,40,32),leather)
 const ring=new TorusGeometry(1,.012,6,96)
 for(const y of [-.06,-.02,.02,.06]){
 const seam=new Mesh(ring,thread)
 seam.rotation.x=Math.PI/2
 seam.position.y=y
 ball.add(seam)
 }
 scene.add(ball,light,new AmbientLight(0xb1ceff,.55))
 const draw=(t:number)=>{
 ball.rotation.set(red ? .36 + .25*Math.sin(t*.001) : .35,t*.00034,.85)
 renderer.render(scene,camera)
 }
 draw(0)
 const observer=new IntersectionObserver(([entry])=>renderer.setAnimationLoop(entry.isIntersecting&&!matchMedia('(prefers-reduced-motion: reduce)').matches?draw:null))
 observer.observe(canvas)
 return ()=>{observer.disconnect();renderer.setAnimationLoop(null);ring.dispose();ball.geometry.dispose();thread.dispose();leather.dispose();renderer.dispose()}
}
