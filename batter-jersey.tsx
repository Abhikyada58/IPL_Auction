import {useEffect,useLayoutEffect,useRef} from 'react'
import {franchises,type Franchise} from './auction'

// Helmet shell and trouser fabric, in the same order as the shirt views.
const kitColors:Record<Franchise,[number,number]>={
  CSK:[0xffc400,0xffc400], MI:[0x1353bc,0x1554bd], RCB:[0x242043,0xd71932],
  GT:[0x152d46,0x152d46], KKR:[0x552486,0x552486], RR:[0xe73289,0x20398e],
  SRH:[0xff6715,0x282431], DC:[0x1948ba,0x1948ba], PBKS:[0xda1835,0xda1835],
  LSG:[0x1654a9,0x1654a9]
}
// Helmet bounds and waist path avoid tinting the bat, gloves and boot trim.
const gear=[
  [45,168,108,75,233,110,183,173,181,205],
  [49,192,110,83,220,112,177,175,178,203],
  [59,192,116,96,220,125,177,182,177,205],
  [71,195,111,94,211,118,168,171,170,190],
  [86,200,109,95,214,119,167,172,170,190],
  [112,206,112,93,212,130,165,185,170,212],
  [102,230,116,88,219,119,163,178,173,209],
  [99,227,113,95,220,115,162,173,174,210],
  [99,209,112,96,220,118,161,179,174,213]
]

// Shirt outlines in 300-unit pose coordinates. The seams at the waist and
// sleeves differ between the front illustration and each turntable view.
const shirts = [
  [95,131,110,116,143,114,141,118,126,126,123,143,132,148,169,136,172,183,113,183,99,151],
  [109,119,143,114,162,116,154,120,150,143,156,148,176,142,174,178,113,178],
  [124,122,151,114,184,118,181,178,126,177],
  [103,113,149,110,182,106,198,124,188,140,178,141,172,171,119,168,120,141,103,135],
  [100,119,118,105,174,105,187,119,171,148,171,170,119,167,116,141,102,138],
  [111,115,130,105,190,109,196,131,184,141,184,170,130,165,126,141,113,136],
  [110,116,135,105,183,114,177,173,119,163,119,144,109,133],
  [113,134,152,106,177,114,173,174,115,162],
  [104,134,126,137,149,124,143,108,188,113,179,174,118,161,117,140]
]

export function BatterJersey({team,frame}:{team:string;frame:number}){
  const canvas=useRef<HTMLCanvasElement>(null)
  const textures=useRef(new Map<number,ImageData>())
  const poseIndex=useRef(frame)
  function updateFrame(){
    const layer=textures.current.get(poseIndex.current)
    if(layer)canvas.current?.getContext('2d')?.putImageData(layer,0,0)
  }
  useLayoutEffect(()=>{
    poseIndex.current=frame
    updateFrame()
  },[frame])
  useEffect(()=>{
    const node=canvas.current!
    const context=node.getContext('2d')
    const code=franchises.find(value=>value===team)
    if(!context || !code)return
    const [helmet,pants]=kitColors[code]
    let current=true

    const images=['/lobby-batter.png','/batter-turn.png','/kits/'+team+'-front.webp','/kits/'+team+'-back.webp'].map(src=>{
      const img=new Image()
      img.src=src
      return img
    })
    const scratch=document.createElement('canvas')
    scratch.width=scratch.height=300
    const ctx=scratch.getContext('2d',{willReadFrequently:true})!
    function paint(index:number){
      const outline=shirts[index]
      const xs=outline.filter((_,i)=>i%2===0),ys=outline.filter((_,i)=>i%2===1)
      const x=Math.min(...xs),y=Math.min(...ys),w=Math.max(...xs)-x,h=Math.max(...ys)-y
      ctx.clearRect(0,0,300,300)
      const kit=images[index>=3 && index<=6?3:2]
      // Widen the lower fabric to cover the bent waist below the sleeves.
      for(let row=0;row<h;row++){
        const inset=Math.min(.23,Math.max(.07,(row/h-.24)*1.6))
        ctx.drawImage(kit,kit.width*inset,kit.height*(.06+.9*row/h),
          kit.width*(1-2*inset),kit.height*.9/h,x,y+row,w,1)
      }
      const layer=ctx.getImageData(0,0,300,300)
      ctx.clearRect(0,0,300,300)
      ctx.save()
      ctx.beginPath()
      for(let i=0;i<outline.length;i+=2)ctx.lineTo(outline[i],outline[i+1])
      ctx.clip()
      const source=images[index?1:0],size=source.width/(index?3:1)
      ctx.drawImage(source,index%3*size,Math.floor(index/3)*size,size,size,0,0,300,300)
      ctx.restore()
      const pose=ctx.getImageData(0,0,300,300).data
      const pixels=layer.data
      for(let i=0;i<pixels.length;i+=4){
        const r=pose[i],g=pose[i+1],b=pose[i+2]
        // Keep skin, straps and equipment in front of the fabric.
        const yellow=Math.min(1,Math.max(0,(g-.52*r-5)/22),Math.max(0,(g-b-8)/20))
        pixels[i+3]*=yellow*pose[i+3]/255
        const light=.36+.7*g/200
        for(let channel=0;channel<3;channel++)pixels[i+channel]*=light
      }
      const [left,right,bottom,leg,hem,x1,y1,x2,y2,edge]=gear[index]
      ctx.clearRect(0,0,300,300)
      ctx.save()
      ctx.beginPath()
      ctx.rect(left,0,right-left,bottom)
      ctx.moveTo(leg,hem)
      ctx.lineTo(x1,y1)
      ctx.lineTo(x2,y2)
      ctx.lineTo(edge,hem)
      ctx.clip()
      ctx.drawImage(source,index%3*size,Math.floor(index/3)*size,size,size,0,0,300,300)
      ctx.restore()
      const fabric=ctx.getImageData(0,0,300,300).data
      for(let i=0;i<pixels.length;i+=4){
        if(!fabric[i+3])continue
        const r=fabric[i],g=fabric[i+1],b=fabric[i+2]
        const mask=Math.min(1,(g-.54*r)/24,(g-b-6)/22,(g-1.55*b)/28)
        if(mask<=0)continue
        const color=i<bottom*300*4?helmet:pants
        // Retain the original folds, shade and white specular highlights.
        const light=(g+.2*r)/240
        const gloss=Math.max(0,b-18)*.85
        for(let c=0;c<3;c++){
          const base=(color>>((2-c)*8))&255
          pixels[i+c]=base*light+gloss*(1-base/255)
        }
        pixels[i+3]=fabric[i+3]*mask
      }
      textures.current.set(index,layer)
    }
    Promise.all(images.map(img=>img.decode())).then(()=>{
      if(!current)return
      for(let i=0;i<shirts.length;i++)paint(i)
      updateFrame()
    }).catch(()=>{}) // Keep the original illustration when a kit is unavailable.
    return ()=>{current=false; textures.current.clear();context.clearRect(0,0,300,300)}
  },[team])
  return <canvas ref={canvas} aria-hidden="true" width={300} height={300} data-frame={frame} data-kit={team}/>
}
