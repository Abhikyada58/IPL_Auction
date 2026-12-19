// Stable React ref callback. Room updates keep the same DOM node and don't replay the intro.
export function enterLobby(lobby:HTMLDivElement|null){
  if(!lobby || !lobby.animate || matchMedia('(prefers-reduced-motion: reduce)').matches)return
  const title=lobby.querySelector('h1')
  if(!title)return
  const bounds=title.getBoundingClientRect()
  const room=lobby.getBoundingClientRect()
  const x=room.left+room.width/2-bounds.left-bounds.width/2
  const y=room.top+Math.min(room.height,innerHeight)/2-bounds.top-bounds.height/2
  const scale=Math.min(2.6,room.width*.75/Math.max(bounds.width,1))
  const center='translate('+x+'px,'+y+'px) scale('+scale+')'
  const ease='cubic-bezier(.2,.8,.2,1)'
  const animations:Animation[]=[]
  function reveal(selector:string,delay:number,transform:string,duration=460){
    lobby?.querySelectorAll(selector).forEach(el=>{
      animations.push(el.animate([{opacity:0,transform},{opacity:1,transform:'none'}],
        {delay,duration,easing:ease,fill:'backwards'}))
    })
  }
  animations.push(title.animate([
    {offset:0,transform:center,clipPath:'inset(0 100% 0 0)',color:'#e8af00',easing:ease},
    {offset:.38,transform:center,clipPath:'inset(0 0 0 0)',color:'#171717'},
    {offset:.54,transform:center,clipPath:'inset(0 0 0 0)',easing:'cubic-bezier(.65,0,.18,1)'},
    {offset:1,transform:'translate(0,0) scale(1)',clipPath:'inset(0 0 0 0)'}
  ],{duration:1300}))
  reveal('.auction-room-header .controls',650,'translateY(-16px)')
  reveal('.auction-room-header p',1080,'translateY(-6px)')
  reveal('.lobby-hero > div:first-child > span',1070,'translateY(12px)')
  reveal('.lobby-hero h2',1130,'translateY(28px)')
  reveal('.lobby-art',1140,'translateY(36%) scale(.84)',640)
  reveal('.lobby-hero p',1320,'translateY(20px)')
  reveal('.panel.lobby, :scope > .eyebrow',1450,'translateY(32px)')
  function finish(){
    animations.forEach(animation=>animation.cancel())
    lobby?.removeEventListener('pointerdown',finish,true)
    lobby?.removeEventListener('focusin',finish)
    window.removeEventListener('keydown',finish)
    window.removeEventListener('resize',finish)
  }
  lobby.addEventListener('pointerdown',finish,true)
  lobby.addEventListener('focusin',finish)
  window.addEventListener('keydown',finish)
  window.addEventListener('resize',finish)
  Promise.allSettled(animations.map(animation=>animation.finished)).then(finish)
  return finish
}
