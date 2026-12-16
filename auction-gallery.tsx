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
              float t = (offset + position.x * .96) * .84;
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

