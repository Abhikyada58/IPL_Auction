import { useEffect, useRef } from 'react'
import './auction-gallery.css'

// TATA IPL Auction 2027, CREIMAS for IPL. Keep the gallery IDs for attribution.
const photos = [
  '83a2461b1434ecbe18e7b554',
  '008622e6956814559f5d95b9',
  '81da8c9e4d7a4e109bfdca66',
  '2b63fdd09ec02e50fa0147ff',
  '3c98a4f6159abbcb7e26714e',
  'fd0d4133173ddc987e18f991',
  '09663928aded619314cc5148',
  'bca15e44cf26763192219dc5',
].map(id => '/auction/' + id + '.webp')

export function AuctionGallery() {
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const element = canvas.current!
    let disposed = false
    let cleanup = () => {}
    async function setup() {
      const THREE = await import('three')
      if (disposed || !element.getContext('webgl2', { alpha: true, antialias: true })) return
      const renderer = new THREE.WebGLRenderer({ canvas: element, alpha: true, antialias: true })
      const scene = new THREE.Scene()
      const camera = new THREE.Camera()
      const loader = new THREE.TextureLoader()
      const geometry = new THREE.PlaneGeometry(1, 1, 64, 1)
      const cards = photos.map(src => {
        const photo = loader.load(src, () => { dirty = true })
        const material = new THREE.ShaderMaterial({
          uniforms: { photo: { value: photo }, offset: { value: 0 } },
          vertexShader: `
            uniform float offset;
            varying vec2 coord;
            varying float edge;
            void main() {
              coord = uv;
              // Project each vertical strip separately so even the top and bottom bow.
              float t = (offset + position.x * .96) * .70;
              float x = .26 * (exp(t) - exp(-t));
              float scale = sqrt(1. + 4. * x*x);
              edge = abs(x);
              gl_Position = vec4(2.*x, position.y * 1.2 * scale, 0., 1.);
            }`,
          fragmentShader: `
            uniform sampler2D photo;
            varying vec2 coord;
            varying float edge;
            void main() {
              vec2 q = abs(coord - .5) * vec2(1.78, 1.) - vec2(.827, .437);
              float d = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - .063;
              float aa = max(fwidth(d), .001);
              float alpha = 1. - smoothstep(-aa, aa, d);
              vec3 rgb = texture2D(photo, (coord - .5)*vec2(1., .844) + .5).rgb;
              // Frosted rim and a soft diagonal reflection across the glass.
              float rim = smoothstep(-.025, -.006, d);
              float glint = 1. - smoothstep(.0, .17, abs(coord.x + .36*coord.y - .55 + edge*.32));
              float light = .16*pow(coord.y, 4.) + .09*glint + .62*rim;
              gl_FragColor = vec4(mix(rgb, vec3(.94,.98,1.), light), alpha);
            }`,
          transparent: true, depthTest: false
        })
        const mesh = new THREE.Mesh(geometry, material)
        mesh.frustumCulled = false
        scene.add(mesh)
        return mesh
      })
      const reduced = matchMedia('(prefers-reduced-motion: reduce)')
      let dirty = true, visible = true, phase = 0, previous = 0
      const resize = new ResizeObserver(() => {
        renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
        renderer.setSize(element.clientWidth, element.clientHeight, false)
        dirty = true
      })
      resize.observe(element)
      const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting })
      observer.observe(element)
      renderer.setAnimationLoop(now => {
        const elapsed = Math.min(64, now - previous)
        previous = now
        if (!visible) return
        if (!reduced.matches) {
          phase = (phase + elapsed / 3700) % cards.length
        } else if (!dirty) return
        cards.forEach((card, i) => {
          const offset = (i - phase + cards.length * 1.5) % cards.length - cards.length / 2
          card.visible = Math.abs(offset) < 2.3
          card.material.uniforms.offset.value = offset
        })
        renderer.render(scene, camera)
        element.parentElement?.classList.add('is-rendering')
        dirty = false
      })
      cleanup = () => {
        element.parentElement?.classList.remove('is-rendering')
        renderer.setAnimationLoop(null)
        observer.disconnect()
        resize.disconnect()
        geometry.dispose()
        cards.forEach(({ material }) => {
          material.uniforms.photo.value.dispose()
          material.dispose()
        })
        renderer.dispose()
      }
    }
    void setup()
    return () => { disposed = true; cleanup() }
  }, [])
  return <div className="auction-gallery" title="TATA IPL Auction 2027 • CREIMAS for IPL">
    <div className="auction-lens" aria-hidden="true">
      {[photos.at(-1), ...photos.slice(0, 2)].map(src => <img key={src} src={src} alt="" />)}
      <canvas ref={canvas} />
    </div>
  </div>
}


export function FixtureFilmstrip({home, away}: {home:string; away:string}) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current!
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    let frame = 0, last = 0, phase = 0, visible = false
    const images = [home, away].map(team => {
      const image = new Image()
      image.onload = restart
      image.src = '/fixture-teams/' + team + '.png'
      return image
    })
    function restart() {
      cancelAnimationFrame(frame)
      last = 0
      if (visible && !document.hidden) frame = requestAnimationFrame(draw)
    }
    function draw(time:number) {
      if (!ctx) return
      if (!reduced.matches && last) phase = (phase + Math.min(time-last,60)/3900) % images.length
      last = time
      const w = canvas.width, h = canvas.height
      ctx.clearRect(0,0,w,h)
      // Project the passing filmstrip onto the inside of a curved wall.
      const stride = Math.max(2,Math.ceil(w/540))
      for (let x=0;x<w;x+=stride) {
        const u = 2*x/w-1
        const bend = u*u
        const pos = images.length + phase + u*(1.32-.30*bend)
        const tile = pos%1
        const image = images[Math.floor(pos)%images.length]
        if (!image.naturalWidth || tile<.016 || tile>.984) continue
        const corner = Math.max(0,1-(Math.min(tile,1-tile)-.016)/.045)
        const height = h*(.62+.56*bend-.09*corner*corner)
        const sx = tile*image.naturalWidth
        ctx.drawImage(image,sx,0,Math.max(1,image.naturalWidth*stride/w*(2.64-1.80*bend)),image.naturalHeight,
          x, (h-height)/2,stride,height)
      }
      if (!reduced.matches) frame = requestAnimationFrame(draw)
    }
    const resize = new ResizeObserver(()=>{
      const ratio = Math.min(1.5,devicePixelRatio)
      canvas.width = Math.round(canvas.clientWidth*ratio)
      canvas.height = Math.round(canvas.clientHeight*ratio)
      restart()
    })
    const view = new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;restart()})
    resize.observe(canvas)
    view.observe(canvas)
    reduced.addEventListener('change',restart)
    document.addEventListener('visibilitychange',restart)
    return ()=>{
      cancelAnimationFrame(frame)
      images.forEach(image=>image.onload=null)
      resize.disconnect()
      view.disconnect()
      reduced.removeEventListener('change',restart)
      document.removeEventListener('visibilitychange',restart)
    }
  },[home, away])
  return <canvas className="fixture-filmstrip" ref={ref} aria-hidden="true"/>
}
