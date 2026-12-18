import './account-ice.css'

type Point = [number,number]
const motion = () => !matchMedia('(prefers-reduced-motion: reduce)').matches

function surface(canvas: HTMLCanvasElement) {
  const w=innerWidth, h=innerHeight
  const d=Math.min(devicePixelRatio,1.5,1800/Math.max(w,h))
  canvas.width=Math.round(w*d)
  canvas.height=Math.round(h*d)
  const ctx=canvas.getContext('2d')
  ctx?.scale(d,d)
  return {ctx,w,h}
}

export function frost(canvas: HTMLCanvasElement, panel: HTMLElement) {
  if(!motion()) return
  const {ctx,w,h}=surface(canvas)
  if(!ctx)return
  const size=Math.min(w,h)
  function branch(x:number,y:number,angle:number,len:number,depth:number) {
    if(!ctx)return
    const dx=Math.cos(angle)*len,dy=Math.sin(angle)*len
    ctx.moveTo(x,y)
    ctx.lineTo(x+dx,y+dy)
    if(!depth)return
    for(let i=1;i<6;i++){
      const t=i/6
      branch(x+dx*t,y+dy*t,angle+(i%2?1:-1)*.86,len*(.5-.34*t),depth-1)
    }
  }
  for(const [x,y,angle] of [[0,0,0],[w,0,Math.PI/2],[w,h,Math.PI],[0,h,-Math.PI/2]]){
    const glow=ctx.createRadialGradient(x,y,0,x,y,size*.38)
    glow.addColorStop(0,'#fff')
    glow.addColorStop(.35,'#e1f2ff99')
    glow.addColorStop(1,'#dcefff00')
    ctx.fillStyle=glow
    ctx.fillRect(0,0,w,h)
    for(let i=0;i<46;i++){
      ctx.beginPath()
      branch(x,y,angle+Math.random()*Math.PI/2,size*(.08+Math.random()*.34),3)
      ctx.lineWidth=.4+Math.random()*.65
      ctx.strokeStyle='rgba(255,255,255,'+(.22+Math.random()*.55)+')'
      ctx.stroke()
    }
  }
  // Short needles fill the gaps between the longer corner crystals.
  function fringe(x:number,y:number,angle:number,length:number,count:number) {
    if(!ctx)return
    for(let i=0;i<count;i++){
      ctx.beginPath()
      branch(x,y,angle+(Math.random()-.5)*1.4,length*(.35+Math.random()*.65),2)
      ctx.strokeStyle='rgba(255,255,255,'+(.3+Math.random()*.52)+')'
      ctx.lineWidth=.65
      ctx.stroke()
    }
  }
  for(let x=0;x<w;x+=18){
    fringe(x,0,Math.PI/2,size*.12,4)
    fringe(x,h,-Math.PI/2,size*.15,4)
  }
  for(let y=0;y<h;y+=20){
    fringe(0,y,0,size*.09,3)
    fringe(w,y,Math.PI,size*.09,3)
  }
  const box=panel.getBoundingClientRect()
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(box.x,box.y,box.width,box.height,16)
  ctx.clip()
  for(const [x,y,a] of [[box.left,box.top,1],[box.right,box.top,2],[box.left,box.bottom,-1],[box.right,box.bottom,-2]]){
    fringe(x,y,a,Math.min(100,box.width*.22),65)
  }
  ctx.restore()
}

// Clip each cell to the half-plane nearest its seed, forming interlocking shards.
function fragments(w:number,h:number,x:number,y:number){
  const seeds:Point[]=Array.from({length:w<650?56:88},(_,i)=>{
    const a=i*2.4,r=Math.random()**2*Math.min(w,h)*.34
    return i<26?[x+Math.cos(a)*r,y+Math.sin(a)*r]:[Math.random()*w,Math.random()*h]
  })
  return seeds.map(([cx,cy])=>{
    let polygon:Point[]=[[0,0],[w,0],[w,h],[0,h]]
    for(const [u,v] of seeds){
      const dist=([a,b]:Point)=>(a-(cx+u)/2)*(u-cx)+(b-(cy+v)/2)*(v-cy)
      const next:Point[]=[]
      polygon.forEach((a,i)=>{
        const b=polygon[(i+1)%polygon.length],p=dist(a),q=dist(b)
        if(p<=0)next.push(a)
        if((p>0)!==(q>0)){
          const t=p/(p-q)
          next.push([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t])
        }
      })
      polygon=next
    }
    const path=new Path2D()
    polygon.forEach(([a,b],i)=>i?path.lineTo(a-cx,b-cy):path.moveTo(a-cx,b-cy))
    path.closePath()
    return {path,cx,cy,spin:Math.random()*3-1.5,delay:Math.hypot(cx-x,cy-y)/Math.hypot(w,h),shade:Math.random()}
  })
}

export function breakIce(dialog:HTMLElement){
  if(!dialog.isConnected || !motion() || dialog.dataset.thawing)return
  dialog.dataset.thawing='true'
  const rect=dialog.getBoundingClientRect()
  const canvas=document.createElement('canvas')
  const {ctx,w,h}=surface(canvas)
  if(!ctx)return
  const x=rect.left+rect.width/2,y=rect.top+rect.height*.69
  const pieces=fragments(w,h,x,y)
  const crystals=document.querySelector<HTMLCanvasElement>('.ice-frost')
  canvas.className='ice-break'
  canvas.setAttribute('aria-hidden','true')
  document.body.append(canvas)
  let start: number | undefined
  function draw(now:number){
    if(!ctx)return
    start ??= now
    const t=(now-start)/1000
    if(t>=1.2){canvas.remove();return}
    ctx.clearRect(0,0,w,h)
    if(crystals && t<.65){
      ctx.globalAlpha=Math.max(0,1-t/.65)
      ctx.drawImage(crystals,0,0,w,h)
      ctx.globalAlpha=1
    }
    for(const p of pieces){
      const k=Math.min(1,Math.max(0,(t-.14-p.delay*.25)/.8))
      ctx.save()
      ctx.translate(p.cx+(p.cx-x)*k*.7,p.cy+(p.cy-y)*k*.5+h*k*k)
      ctx.rotate(p.spin*k)
      ctx.scale(1-.32*k,Math.cos(k*(2.5+p.shade*3)))
      ctx.globalAlpha=1-k
      const inside= p.cx>rect.left && p.cx<rect.right && p.cy>rect.top && p.cy<rect.bottom
      ctx.fillStyle='rgba(221,239,255,'+(inside ? .92:.28+p.shade*.38)+')'
      ctx.fill(p.path)
      if(t>p.delay*.24){
        ctx.strokeStyle='#7692ad99'
        ctx.stroke(p.path)
        ctx.translate(1,1)
        ctx.strokeStyle='white'
        ctx.stroke(p.path)
      }
      ctx.restore()
    }
    requestAnimationFrame(draw)
  }
  requestAnimationFrame(draw)
}
