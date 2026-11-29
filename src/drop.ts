import { createSea, pitchForHorizon } from './glsea'
import { haptic, reducedMotion } from './motion'

/**
 * Filing a quote, as a short film.
 *
 * Letterbox bars slide in and night falls; stars come out, and the words catch the light one
 * after another. The camera pushes in as they spiral together into a single drop of gold,
 * which shines. The drop lets go, shedding gold dust; the camera tilts down after it, pulling
 * back as it falls a long way to reveal a dark ocean under the moon, where its light reaches
 * the water before it does. Impact: the camera shakes, light flashes where it went in, gold
 * spray crowns up and rings race across the water. The drop sinks, a glowing mote, and the
 * camera follows it down as the night lifts on the library, where the new drop is already
 * in its sea.
 *
 * The scene is a "world" (DOM for the words and drop, a canvas for sea and sky) seen through
 * one camera, so both move together. Everything is sized from the screen it plays on, and the
 * browser's bars go dark with it. Plain DOM on <body>, outside React, so it plays across the
 * change of screen. A tap anywhere skips to the end; so does turning the phone.
 */

const GOLD = '232, 194, 122'
const CREAM = '245, 228, 190'

let active = false
let landed: { id: string; at: number } | null = null

/** The ceremony is playing; the router should change screens without its own transition. */
export const ceremonyActive = () => active

/** This quote just arrived by ceremony, so the library's sea shouldn't drop it in again. */
export const arrivedByCeremony = (id: string) => !!landed && landed.id === id && performance.now() - landed.at < 6000

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string) => {
  const e = document.createElement(tag)
  e.className = className
  return e
}
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3)
const easeIn = (t: number) => t * t * t

interface Cam {
  x: number
  y: number
  s: number
}

/** Each word of the quote, where it is on screen and how it's styled. */
interface Word {
  text: string
  r: DOMRect
  style: Partial<CSSStyleDeclaration>
}

const TYPE_PROPS = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'color'] as const

/** The words on screen: the quote's word spans, or, for a text box, its words laid out the same way. */
function wordsIn(box: HTMLElement): Word[] {
  const styleOf = (cs: CSSStyleDeclaration) => Object.fromEntries(TYPE_PROPS.map((p) => [p, cs[p]])) as Partial<CSSStyleDeclaration>
  const spans = [...box.querySelectorAll<HTMLElement>('.quote-text .w')]
  if (spans.length) return spans.map((w) => ({ text: w.textContent ?? '', r: w.getBoundingClientRect(), style: styleOf(getComputedStyle(w)) }))

  const ta = box instanceof HTMLTextAreaElement ? box : box.querySelector('textarea')
  if (ta) {
    // A hidden twin of the text box with each word in a span, to find where each word sits.
    const cs = getComputedStyle(ta), r = ta.getBoundingClientRect()
    const twin = document.createElement('div')
    for (const p of [...TYPE_PROPS, 'lineHeight', 'wordSpacing', 'textAlign', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'boxSizing'] as const)
      twin.style[p] = cs[p]
    Object.assign(twin.style, {
      position: 'fixed', left: `${r.left}px`, top: `${r.top - ta.scrollTop}px`, width: `${r.width - 2}px`, // a text box keeps room for the caret at each line's end
      borderStyle: 'solid', borderColor: 'transparent', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', visibility: 'hidden',
    })
    const spans: HTMLSpanElement[] = []
    for (const tok of ta.value.split(/(\s+)/)) {
      if (!tok) continue
      if (/^\s+$/.test(tok)) twin.append(tok)
      else {
        const s = document.createElement('span')
        s.textContent = tok
        twin.append(s)
        spans.push(s)
      }
    }
    document.body.append(twin)
    const style = styleOf(cs)
    const words = spans
      .map((s) => ({ text: s.textContent ?? '', r: s.getBoundingClientRect(), style }))
      .filter((w) => w.r.bottom > r.top && w.r.top < r.bottom) // only what's showing in the box
    twin.remove()
    return words
  }

  const q = box.querySelector<HTMLElement>('.quote-text') ?? box
  return [{ text: q.textContent ?? '', r: q.getBoundingClientRect(), style: styleOf(getComputedStyle(q)) }]
}

/**
 * Play the ceremony for the quote shown in `source` (a filing card, or a text box),
 * then call `navigate` underneath it and lift the night.
 */
export async function fileIntoSea(source: HTMLElement, id: string, navigate: () => void): Promise<void> {
  if (reducedMotion() || active) return navigate()
  active = true
  landed = null
  const W = innerWidth, H = innerHeight
  /** One unit of size: the scene is composed on a 390 px wide phone and grows with the screen. */
  const u = Math.max(0.85, Math.min(1.7, Math.min(W, H * 0.62) / 390))
  const center = { x: W / 2, y: H * 0.4 } // where the drop forms, in world coordinates
  const surfaceY = Math.round(H * 1.3) // the sea is far below: the camera has to travel to it

  // ── A tap skips to the end. ──
  let skipped = false
  let wakers: (() => void)[] = []
  const skip = () => {
    skipped = true
    wakers.forEach((w) => w())
    wakers = []
  }
  const wait = (ms: number) =>
    skipped
      ? Promise.resolve()
      : new Promise<void>((r) => {
          const t = setTimeout(r, ms)
          wakers.push(() => (clearTimeout(t), r()))
        })
  // Turning the phone mid-film would leave the scene framed for the old screen: end it.
  const onResize = () => {
    if (Math.abs(innerWidth - W) > 2 || Math.abs(innerHeight - H) > 140) skip()
  }
  addEventListener('resize', onResize)

  // The browser's own bars go dark with the night, so the film runs edge to edge.
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  const theme = meta?.content
  if (meta) meta.content = '#000000'

  // ── The stage. ──
  const overlay = el('div', 'ceremony')
  const night = el('div', 'ceremony-night')
  const glCanvas = el('canvas', 'ceremony-sea')
  const canvas = el('canvas', 'ceremony-sea')
  const world = el('div', 'ceremony-world')
  const vignette = el('div', 'ceremony-vignette')
  const flash = el('div', 'ceremony-flash')
  const barTop = el('div', 'ceremony-bar top')
  const barBottom = el('div', 'ceremony-bar bottom')
  let barsOpen = false
  overlay.append(night, glCanvas, canvas, world, vignette, flash, barTop, barBottom)
  document.body.append(overlay)
  overlay.addEventListener('pointerdown', skip)

  // ── The camera: one transform for the DOM world and the canvas alike. ──
  const cam: Cam = { x: W / 2, y: H / 2, s: 1 }
  let tween: { from: Cam; to: Cam; t0: number; dur: number; ease: (t: number) => number } | null = null
  let follow: ((now: number) => Cam) | null = null
  let shake = { t0: 0, amp: 0 }
  const camTo = (to: Partial<Cam>, dur: number, ease = easeInOut) => {
    follow = null
    tween = { from: { ...cam }, to: { ...cam, ...to }, t0: performance.now(), dur, ease }
  }
  const view = (now: number): Cam => {
    if (follow) Object.assign(cam, follow(now))
    else if (tween) {
      const p = Math.min(1, (now - tween.t0) / tween.dur), e = tween.ease(p)
      cam.x = lerp(tween.from.x, tween.to.x, e)
      cam.y = lerp(tween.from.y, tween.to.y, e)
      cam.s = lerp(tween.from.s, tween.to.s, e)
      if (p >= 1) tween = null
    }
    const age = (now - shake.t0) / 1000, a = shake.amp * Math.exp(-age * 9)
    return a > 0.1 ? { x: cam.x + a * Math.sin(age * 83), y: cam.y + a * Math.cos(age * 71), s: cam.s } : cam
  }

  // ── The drop's fall, driven here so the camera and the sea can follow it. ──
  let dropY = center.y
  const story: Story = { falling: null, sinking: null }
  const sea = startSea(glCanvas, canvas, W, H, u, surfaceY, story)

  const drop = el('div', 'ceremony-drop')
  const light = el('div', 'ceremony-light')
  const halo = el('div', 'ceremony-halo')
  const bead = el('div', 'ceremony-bead')
  const ring = el('div', 'ceremony-ring')
  drop.append(light, halo, ring, bead)
  // Nothing shows until the words gather.
  bead.style.transform = 'scale(0)'
  for (const e of [light, halo, ring]) e.style.opacity = '0'

  let raf = 0
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame)
    const c = view(now)
    world.style.transform = `translate(${W / 2}px, ${H / 2}px) scale(${c.s}) translate(${-c.x}px, ${-c.y}px)`
    drop.style.transform = `translate(${center.x}px, ${dropY}px) scale(${u})`
    sea.draw(now, c, dropY)
  }
  raf = requestAnimationFrame(frame)

  // ── The words lift off the page into the world. ──
  // Each word is two layers: the ink as it was on the page, and a gold-lit copy over it.
  // Crossfading them lights the words without animating a shadow (which repaints every frame).
  const box = source.querySelector<HTMLElement>('.saved-quote') ?? source
  const found = wordsIn(box)
  const words = found.map((w) => {
    const place = (c: HTMLElement) => {
      Object.assign(c.style, w.style, { left: `${w.r.left}px`, top: `${w.r.top}px`, lineHeight: `${w.r.height}px` })
      world.append(c)
      return c
    }
    const ink = place(el('span', 'ceremony-word'))
    ink.textContent = w.text
    const lit = place(el('span', 'ceremony-word lit'))
    lit.textContent = w.text
    lit.style.color = ''
    lit.style.opacity = '0'
    return { ink, lit, r: w.r }
  })
  // A warm light behind the quote, as if the words gave it off.
  const aura = el('div', 'ceremony-aura')
  if (found.length) {
    const top = Math.min(...found.map((w) => w.r.top)), bottom = Math.max(...found.map((w) => w.r.bottom))
    const left = Math.min(...found.map((w) => w.r.left)), right = Math.max(...found.map((w) => w.r.right))
    Object.assign(aura.style, { left: `${left - 60}px`, top: `${top - 60}px`, width: `${right - left + 120}px`, height: `${bottom - top + 120}px`, opacity: '0' })
    world.prepend(aura)
  }
  box.style.visibility = 'hidden'
  world.append(drop)

  const fade = (e: Element, from: number, to: number, duration: number, delay = 0, easing = 'ease-in-out') =>
    e.animate([{ opacity: from }, { opacity: to }], { duration, delay, fill: 'both', easing })

  if (!skipped) {
    // 1. The bars slide in and night falls. Stars come out, and the words catch the light
    //    one after another, as if a lamp were passing along the line.
    const bars = { duration: 900, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)', fill: 'both' } as const
    barTop.animate([{ transform: 'translateY(-100%)' }, { transform: 'none' }], bars)
    barBottom.animate([{ transform: 'translateY(100%)' }, { transform: 'none' }], bars)
    fade(night, 0, 1, 700)
    fade(vignette, 0, 1, 1200, 200)
    fade(canvas, 0, 1, 1000, 250)
    // The sea stays all but invisible until the drop falls toward it, but it is on screen from
    // the start: the first time a canvas like this is shown, its shader is built, and that
    // stall belongs here, under the slow fade to night, not at the moment the drop lets go.
    fade(glCanvas, 0, 0.03, 600)
    fade(aura, 0, 1, 900, 250, 'ease-out')
    const step = Math.min(24, 520 / Math.max(1, words.length))
    words.forEach(({ ink, lit }, i) => {
      const delay = 180 + i * step
      fade(ink, 1, 0, 520, delay, 'ease')
      fade(lit, 0, 1, 520, delay, 'ease')
    })
    const quoteMid = found.length ? (Math.min(...found.map((w) => w.r.top)) + Math.max(...found.map((w) => w.r.bottom))) / 2 : center.y
    camTo({ y: lerp(H / 2, quoteMid, 0.35), s: 1.07 }, 1500, easeInOut)
    await wait(Math.max(1000, 180 + words.length * step + 540))
  }

  if (!skipped) {
    // 2. The words gather into one drop of gold, drawn in on a gentle spiral, last word first
    //    to leave. The camera dollies in on it.
    const spread = Math.min(460, words.length * 24)
    const fly = 760
    words.forEach(({ ink, lit, r }, i) => {
      ink.remove()
      const sx = r.left + r.width / 2, sy = r.top + r.height / 2
      const dx = center.x - sx, dy = center.y - sy
      // A quarter-turn swirl: the path bows to the side, all words turning the same way.
      const bow = 0.32
      const kx = dx / 2 - dy * bow, ky = dy / 2 + dx * bow
      const at = (t: number) => {
        const x = 2 * (1 - t) * t * kx + t * t * dx, y = 2 * (1 - t) * t * ky + t * t * dy
        const s = lerp(1, 0.08, Math.pow(t, 1.4))
        return `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${s.toFixed(3)})`
      }
      lit.animate(
        [
          { transform: at(0), opacity: 1 },
          { transform: at(0.3), opacity: 1, offset: 0.3 },
          { transform: at(0.6), opacity: 0.85, offset: 0.6 },
          { transform: at(0.85), opacity: 0.5, offset: 0.85 },
          { transform: at(1), opacity: 0 },
        ],
        { duration: fly, delay: words.length > 1 ? ((words.length - 1 - i) / (words.length - 1)) * spread : 0, easing: 'cubic-bezier(0.55, 0, 0.8, 0.35)', fill: 'forwards' },
      )
    })
    fade(aura, 1, 0, spread + fly, 100)
    bead.animate(
      [
        { transform: 'scale(0)' },
        { transform: 'scale(0.6)', offset: 0.6 },
        { transform: 'scale(1.22, 0.85)', offset: 0.88 },
        { transform: 'scale(0.95, 1.05)', offset: 0.95 },
        { transform: 'scale(1)' },
      ],
      { duration: spread + fly + 200, delay: 120, easing: 'ease-out', fill: 'both' },
    )
    halo.animate([{ opacity: 0, transform: 'scale(0.3)' }, { opacity: 1, transform: 'scale(1)' }], { duration: spread + fly, delay: 200, easing: 'ease-out', fill: 'both' })
    light.animate([{ opacity: 0, transform: 'scale(0.4)' }, { opacity: 1, transform: 'scale(1)' }], { duration: spread + fly + 300, delay: 200, easing: 'ease-out', fill: 'both' })
    camTo({ x: center.x, y: center.y, s: 1.45 }, spread + fly + 300, easeInOut)
    await wait(spread + fly + 260)
  }

  if (!skipped) {
    // 3. It shines: a pulse, a ring of light, and a breath of stillness.
    haptic('tap')
    ring.animate(
      [
        { opacity: 0.95, transform: 'scale(0.06)' },
        { opacity: 0, transform: 'scale(1)' },
      ],
      { duration: 1150, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)', fill: 'both' },
    )
    bead.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.25)', offset: 0.35 }, { transform: 'scale(1)' }], { duration: 560, easing: 'ease-in-out' })
    halo.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.7)', offset: 0.35 }, { transform: 'scale(1)' }], { duration: 560, easing: 'ease-in-out' })
    camTo({ s: 1.52 }, 760, easeOut)
    await wait(760)
  }

  if (!skipped) {
    // 4. It lets go. The camera tilts down after it, pulling back to show the ocean below,
    //    and the moon's water rises into view. Gold dust trails the drop, and its own light
    //    finds the water before it does.
    const drip = 220, fall = 1000
    const t0 = performance.now()
    const startCam = { ...cam }
    const endCam = { x: W / 2, y: surfaceY - H * 0.16, s: 0.92 }
    bead.animate(
      [
        { transform: 'scale(1)' },
        { transform: 'scale(1.12, 0.88)', offset: drip / (drip + fall) },
        { transform: 'scale(0.62, 1.5)', offset: 0.8 },
        { transform: 'scale(0.55, 1.7)' },
      ],
      { duration: drip + fall, easing: 'ease-in', fill: 'forwards' },
    )
    halo.animate([{ opacity: 1 }, { opacity: 0.4 }], { duration: drip + fall, fill: 'forwards' })
    light.animate([{ opacity: 1 }, { opacity: 0.25 }], { duration: drip + fall, fill: 'forwards' })
    fade(glCanvas, 0.03, 1, 700, drip + 80, 'ease-out')
    // The frame opens up: the bars draw back so the sea fills the whole screen.
    const open = { duration: 900, delay: drip + 150, easing: 'cubic-bezier(0.5, 0, 0.3, 1)', fill: 'forwards' } as const
    barTop.animate([{ transform: 'none' }, { transform: 'translateY(-100%)' }], open)
    barBottom.animate([{ transform: 'none' }, { transform: 'translateY(100%)' }], open)
    barsOpen = true
    story.falling = { t0: t0 + drip, dur: fall }
    follow = (now) => {
      const t = now - t0
      if (t < drip) {
        // Gathering itself: a small rise before the drop.
        dropY = center.y - 6 * Math.sin((t / drip) * Math.PI * 0.5)
        return startCam
      }
      const p = Math.min(1, (t - drip) / fall)
      // The drop falls under gravity, ever faster, and the camera falls with it on the same
      // curve but a shorter way, so the drop slides steadily down the frame (never back up it)
      // and strikes the water below the middle.
      dropY = lerp(center.y - 6, surfaceY, p * p)
      const e = p * p
      return { x: lerp(startCam.x, endCam.x, e), y: lerp(startCam.y, endCam.y, e), s: lerp(startCam.s, endCam.s, e) }
    }
    await wait(drip + fall)
  }

  if (!skipped) {
    // 5. Impact.
    // The drop doesn't vanish: it flattens into the surface and is gone beneath it.
    bead.animate(
      [
        { transform: 'scale(0.55, 1.7)', opacity: 1 },
        { transform: 'translateY(3px) scale(1.7, 0.4)', opacity: 1, offset: 0.45 },
        { transform: 'translateY(6px) scale(0.4, 0.15)', opacity: 0 },
      ],
      { duration: 150, easing: 'ease-out', fill: 'forwards' },
    )
    halo.animate([{ opacity: 0.4 }, { opacity: 0 }], { duration: 400, fill: 'forwards' })
    light.animate([{ opacity: 0.25 }, { opacity: 0 }], { duration: 600, fill: 'forwards' })
    story.falling = null
    sea.splash(center.x)
    shake = { t0: performance.now(), amp: 5 * u }
    // The light bursts from where it went in, not from the middle of the screen.
    flash.style.setProperty('--y', `${H / 2 + (surfaceY - cam.y) * cam.s}px`)
    flash.animate([{ opacity: 0 }, { opacity: 0.6, offset: 0.08 }, { opacity: 0 }], { duration: 1000, easing: 'ease-out' })
    haptic('success')
    // 6. A slow push in on the rings as the drop sinks, glowing, into the depths.
    camTo({ y: surfaceY - H * 0.11, s: 1.0 }, 2600, easeInOut)
    await wait(260)
    story.sinking = { t0: performance.now() }
    await wait(1700)
  }

  // ── The night lifts on the library. ──
  // The camera keeps going down after the drop while day breaks over the scene, so it
  // feels like following it in and coming up in the library, where it has already arrived.
  // Dawn is a plain sheet of the page's own white: a straight dissolve laid the sea's gold
  // dots over the library's text in a muddy grey frame.
  landed = { id, at: performance.now() }
  navigate()
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  if (skipped) {
    if (!barsOpen) {
      barTop.animate([{ transform: 'none' }, { transform: 'translateY(-100%)' }], { duration: 250, easing: 'ease-in', fill: 'forwards' })
      barBottom.animate([{ transform: 'none' }, { transform: 'translateY(100%)' }], { duration: 250, easing: 'ease-in', fill: 'forwards' })
    }
  } else {
    const dawn = el('div', 'ceremony-dawn')
    overlay.insertBefore(dawn, flash)
    camTo({ y: cam.y + H * 0.3, s: cam.s * 1.06 }, 900, easeIn)
    await fade(dawn, 0, 1, 650, 0, 'cubic-bezier(0.5, 0, 0.6, 1)').finished
  }
  if (meta && theme !== undefined) meta.content = theme
  await overlay.animate([{ opacity: 1 }, { opacity: 0 }], { duration: skipped ? 250 : 380, easing: 'ease-out', fill: 'forwards' }).finished
  cancelAnimationFrame(raf)
  removeEventListener('resize', onResize)
  overlay.remove()
  active = false
}

/** What the sea needs to know about the drop: when it is falling toward the water, and when it went under. */
interface Story {
  falling: { t0: number; dur: number } | null
  sinking: { t0: number } | null
}

/**
 * The night: a 3D sea under a low moon, printed in dots (glsea.ts), seen at the tilt that
 * puts its horizon where the scene's camera says the horizon is. Over it, on a 2D canvas
 * in the scene's own coordinates: stars, the gold dust the drop sheds as it falls, its
 * light on the water as it nears, the splash, and the drop sinking as a glowing mote.
 */
/** The moon hangs off to the left, so the drop lands in dark water where its rings show. */
const MOON: [number, number, number] = [-0.16, 0.12, 0.98]
/**
 * How brightly the sea is printed. At full weight the moon's path filled half the screen with
 * gold and the drop, a small light, was lost in it; at this weight the water is dark and quiet
 * and the drop is the brightest thing in the scene, while its rings still catch the light.
 */
const SEA_INK = 0.5

function startSea(glCanvas: HTMLCanvasElement, canvas: HTMLCanvasElement, W: number, H: number, u: number, surfaceY: number, story: Story) {
  const water = createSea(glCanvas)
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  canvas.width = W * dpr
  canvas.height = H * dpr
  const ctx = canvas.getContext('2d')!
  // The horizon sits well beyond where the drop lands, so it lands in near water where its rings are big.
  const horizonY = surfaceY - H * 0.34
  let seed = 7
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  /** Stars on the screen's lattice, far away: they drift up only a little as the camera tilts down. */
  const LATTICE = 14
  const stars = Array.from({ length: Math.round((W * H) / 9000) }, () => ({
    x: (Math.floor(rand() * (W / LATTICE)) + 0.5) * LATTICE,
    y: (Math.floor(rand() * (H / LATTICE)) + 0.5) * LATTICE,
    r: 0.5 + rand() * rand() * 1.3,
    phase: rand() * Math.PI * 2,
    speed: 0.8 + rand() * 1.6,
  }))
  const splashes: { x: number; t0: number }[] = []
  /** Droplets, in the scene's coordinates; each leaves the water at `at`. */
  const spray: { x: number; y: number; vx: number; vy: number; r: number; at: number }[] = []
  /** Gold dust shed by the falling drop, at even spacing so it reads as a dotted line. */
  const dust: { x: number; y: number; t0: number; r: number }[] = []
  let lastDustY = -Infinity
  let last = 0
  let cam: Cam = { x: W / 2, y: H / 2, s: 1 }
  const t0 = performance.now()

  const draw = (now: number, c: Cam, dropY: number) => {
    cam = c
    const dt = Math.min(0.05, (now - (last || now)) / 1000)
    last = now
    const horizon = H / 2 + (horizonY - c.y) * c.s
    water?.render({ time: (now - t0) / 1000, pitch: Math.max(-0.7, Math.min(0.9, pitchForHorizon(horizon, H))), night: 1, drift: (now - t0) / 1000 * 0.4, sun: MOON, ink: SEA_INK })

    // Stars, in screen space, only above the horizon.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, W, H)
    const rise = (c.y - H / 2) * 0.18
    for (const s of stars) {
      const y = s.y - rise
      const room = horizon - y
      if (room < 6 || y < -4) continue
      const tw = 0.55 + 0.45 * Math.sin((now / 1000) * s.speed + s.phase)
      ctx.fillStyle = `rgba(${CREAM}, ${(0.12 + 0.5 * tw * s.r) * Math.min(1, room / 60)})`
      ctx.beginPath()
      ctx.arc(s.x, y, s.r, 0, Math.PI * 2)
      ctx.fill()
    }

    ctx.setTransform(dpr * c.s, 0, 0, dpr * c.s, dpr * (W / 2 - c.x * c.s), dpr * (H / 2 - c.y * c.s))

    // The falling drop's light on the water below, growing as it nears: the sea knows it is coming.
    const falling = story.falling
    if (falling) {
      const p = Math.max(0, Math.min(1, (now - falling.t0) / falling.dur))
      const g = p * p * p * 0.42
      const rad = 70 * u * (0.5 + p)
      if (g > 0.005) glowOnWater(W / 2, rad, g)
      // Dust: one mote every few pixels of fall, each fading and settling behind.
      if (p > 0.02 && dropY - lastDustY > 9 * u) {
        dust.push({ x: W / 2 + (rand() - 0.5) * 3 * u, y: dropY - 6 * u, t0: now, r: (0.9 + rand() * 0.8) * u })
        lastDustY = dropY
      }
    }
    for (let i = dust.length - 1; i >= 0; i--) {
      const d = dust[i], a = 1 - (now - d.t0) / 650
      if (a <= 0) {
        dust.splice(i, 1)
        continue
      }
      d.y += 14 * u * dt // a little drift, as if it hung in the air
      ctx.fillStyle = `rgba(${GOLD}, ${0.85 * a * a})`
      ctx.beginPath()
      ctx.arc(d.x, d.y, d.r * (0.5 + 0.5 * a), 0, Math.PI * 2)
      ctx.fill()
    }

    // A glow where it went in.
    for (const sp of splashes) {
      const g = Math.max(0, 0.55 * Math.exp(-((now - sp.t0) / 1000) * 2.4))
      if (g >= 0.01) glowOnWater(sp.x, 64 * u, g, true)
    }

    // The drop, sunk: a glowing mote drifting down into the dark.
    const sinking = story.sinking
    if (sinking) {
      const p = Math.min(1, (now - sinking.t0) / 2400)
      const y = surfaceY + 10 * u + H * 0.22 * easeOut(p)
      const x = W / 2 + 6 * u * Math.sin(p * 5)
      const a = 1 - p * 0.6
      const R = 34 * u
      const grad = ctx.createRadialGradient(x, y, 0, x, y, R)
      grad.addColorStop(0, `rgba(${GOLD}, ${0.7 * a})`)
      grad.addColorStop(1, `rgba(${GOLD}, 0)`)
      ctx.fillStyle = grad
      ctx.fillRect(x - R, y - R, 2 * R, 2 * R)
      ctx.fillStyle = `rgba(255, 240, 205, ${a})`
      ctx.beginPath()
      ctx.arc(x, y, 2.6 * u, 0, Math.PI * 2)
      ctx.fill()
    }

    ctx.fillStyle = `rgb(${GOLD})`
    for (const s of spray) {
      if (now < s.at) continue
      s.vy += 950 * u * dt
      s.x += s.vx * dt
      s.y += s.vy * dt
      ctx.beginPath()
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2)
      ctx.fill()
    }
    for (let i = spray.length - 1; i >= 0; i--) if (spray[i].vy > 0 && spray[i].y > surfaceY) spray.splice(i, 1)
  }

  /** A pool of light lying on the water, flattened by the low angle we see it from. */
  function glowOnWater(x: number, rad: number, g: number, hot = false) {
    const grad = ctx.createRadialGradient(x, surfaceY, 0, x, surfaceY, rad)
    grad.addColorStop(0, hot ? `rgba(255, 240, 205, ${g})` : `rgba(${CREAM}, ${g})`)
    grad.addColorStop(0.4, `rgba(${GOLD}, ${g * 0.5})`)
    grad.addColorStop(1, `rgba(${GOLD}, 0)`)
    ctx.fillStyle = grad
    ctx.save()
    ctx.translate(x, surfaceY)
    ctx.scale(1, 0.35)
    ctx.translate(-x, -surfaceY)
    ctx.fillRect(x - rad, surfaceY - rad, 2 * rad, 2 * rad)
    ctx.restore()
  }

  return {
    draw,
    splash(x: number) {
      const now = performance.now()
      splashes.push({ x, t0: now })
      // Rings on the water, one after another, from where it landed on screen.
      const sx = W / 2 + (x - cam.x) * cam.s, sy = H / 2 + (surfaceY - cam.y) * cam.s
      water?.ripple(sx, sy, 0.55)
      water?.ripple(sx, sy, 0.38, 0.32)
      water?.ripple(sx, sy, 0.24, 0.7)
      // A crown: droplets thrown up and outward from a ring around the point of entry,
      // flattened by the low angle we see the water from.
      for (let i = 0; i < 38; i++) {
        const a = (i / 38) * Math.PI * 2 + rand() * 0.15
        const out = (70 + rand() * 70) * u
        spray.push({
          x: x + Math.cos(a) * 9 * u, y: surfaceY + Math.sin(a) * 2.5 * u,
          vx: Math.cos(a) * out, vy: (-(240 + rand() * 120) + Math.sin(a) * 25) * u,
          r: (0.9 + rand() * 1.4) * u, at: now,
        })
      }
      // Then the jet: a column rising from the middle as the crater closes, which throws
      // off one bright droplet at its top.
      for (let i = 0; i < 7; i++) {
        spray.push({ x: x + (rand() - 0.5) * 2 * u, y: surfaceY, vx: (rand() - 0.5) * 8 * u, vy: -(250 + i * 38) * u, r: (2.2 - i * 0.15) * u, at: now + 160 })
      }
      spray.push({ x, y: surfaceY, vx: 6 * u, vy: -560 * u, r: 2.8 * u, at: now + 175 })
      // And a few fine droplets flung wide.
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (rand() - 0.5) * 2.6
        const v = (300 + rand() * 200) * u
        spray.push({ x, y: surfaceY - 2, vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.9, r: (0.5 + rand() * 0.5) * u, at: now })
      }
    },
  }
}
