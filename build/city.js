/* The builder's opening: Dubai at night with an empty plot. The blueprint tower fills with floors as the
 * visitor describes their project and lights up when the build starts. Decoration only: if 3D is not
 * available a still picture is shown, and the builder works the same without this file. */
const $ = (s) => document.querySelector(s);
const home = $('#home'), box = $('#city'), prompt = $('#prompt');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
let city = null;

const script = (src) => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
const onHome = () => !home.hidden;
const grow = () => { if (city) city.grow(Math.min(0.93, 0.10 + prompt.value.trim().length / 130 * 0.83)); };

function still() {
  const i = $('#city-still');
  i.src = innerWidth < innerHeight ? '/assets/home/plot-s.jpg' : '/assets/home/plot.jpg';
  i.hidden = false;
}

async function start() {
  try {
    if (!window.createCity) { await script('/assets/home/three.min.js'); await script('/assets/home/scene.js?v=2'); }
    const cv = document.createElement('canvas'), small = innerWidth < 720;
    city = window.createCity(cv, { site: true, small, portrait: innerWidth < innerHeight, calm, ground: `/assets/home/ground${small ? '-s' : ''}.jpg`, data: '/assets/home/city.json' });
    box.appendChild(cv);
    const size = () => { const w = box.clientWidth, h = box.clientHeight; if (w && h) city.resize(w, h, Math.min(devicePixelRatio || 1, small ? 2 : 1.5, Math.sqrt(3.2e6 / (w * h)))); };
    size();
    new ResizeObserver(size).observe(box);
    await city.ready;
    grow();
    city.begin();
    if (onHome()) city.start();
    cv.classList.add('on');
    if (!calm && matchMedia('(hover: hover)').matches) addEventListener('pointermove', (e) => city.pointer(e.clientX / innerWidth * 2 - 1, e.clientY / innerHeight * 2 - 1), { passive: true });
  } catch { city = null; still(); }
}

prompt.addEventListener('input', grow);
// app.js says when a build starts and when the visitor comes back
addEventListener('kb:launch', () => { if (city) city.finish(true); });
addEventListener('kb:home', () => { if (city) { city.finish(false); grow(); city.start(); } else if (!window.createCity) start(); });
addEventListener('kb:studio', () => { if (city) city.stop(); });

// opening a saved preview goes straight to the studio: no need to draw a city behind it
if (!new URLSearchParams(location.search).get('project')) (window.requestIdleCallback || setTimeout)(start, { timeout: 600 });
