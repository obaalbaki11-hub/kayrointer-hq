/* Kayro Build: mock mode (KB_MOCK=1). Streams a built-in sample page and canned edits instead of calling
 * Claude, so the whole flow can be tested and demoed without spending API money. */

export function call(purpose) {
  return { purpose, model: 'mock', speed: 'standard', input_tokens: 0, output_tokens: 0, cache_read: 0, cache_write: 0, cost_usd: 0, ms: 5, stop_reason: 'end_turn' };
}

export function plan(prompt) {
  const ar = /[؀-ۿ]/.test(prompt);
  if (/phish|bank login|paypal login|chase login|steal password/i.test(prompt)) {
    return { ...PLAN, allowed: false, refusal: 'I can’t build a page that imitates another company’s login or payment screens, but I can build a sign-in page for your own brand.' };
  }
  if (/\baudit\b|review my (site|website|store)/i.test(prompt)) return { ...PLAN, service: 'audit', layout: 'site' };
  return { ...PLAN, language: ar ? 'ar' : 'en', dir: ar ? 'rtl' : 'ltr' };
}

export function route(user) {
  const m = /<message>\n([\s\S]*?)\n<\/message>/.exec(user);
  const text = (m ? m[1] : '').toLowerCase();
  if (/\?$/.test(text.trim()) || /how much|price of kayro/.test(text)) return { route: 'answer', targets: [], label: '', reply: 'Kayro can build the real version of this from AED 999. Press “Make this real” to start.' };
  if (/pricing|section|darker|redesign/.test(text)) return { route: 'large', targets: ['hero'], label: 'Large mock edit', reply: '' };
  return { route: 'small', targets: ['hero'], label: 'Shorter headline', reply: '' };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Streams canned output in small chunks, like a model would. */
export async function stream(env, { purpose, user, onText, signal }) {
  let out;
  if (purpose === 'generate') out = PAGE;
  else if (/<message>|<request>/.test(user) && /pricing section/i.test(user)) out = ADD_PRICING;
  else if (purpose === 'repair') out = `<!--kb:say-->Fixed.<!--/kb:say-->`;
  else out = SHORTER_HEADLINE;
  const delay = Number(env.KB_MOCK_DELAY ?? 18);
  for (let i = 0; i < out.length; i += 240) {
    if (signal?.aborted) break;
    onText?.(out.slice(i, i + 240));
    if (delay) await sleep(delay);
  }
  return { text: out, call: call(purpose), stop: 'end_turn' };
}

const PLAN = {
  allowed: true,
  refusal: '',
  service: 'website',
  layout: 'site',
  language: 'en',
  dir: 'ltr',
  business_name: 'Kestrel Auto Care',
  kind: 'booking',
  summary: 'A booking site for an independent car garage in Al Quoz serving Dubai drivers.',
  currency: 'AED',
  city: 'Dubai',
  palette: { background: '#ffffff', surface: '#f2f4f6', ink: '#0d1b2a', muted: '#4a5868', accent: '#d9531e', accent_ink: '#ffffff' },
  fonts: { heading: 'Manrope', body: 'Inter' },
  sections: [
    { id: 'nav', label: 'Navigation' },
    { id: 'hero', label: 'Hero' },
    { id: 'services', label: 'Services' },
    { id: 'booking', label: 'Booking' },
    { id: 'reviews', label: 'Reviews' },
    { id: 'faq', label: 'Questions' },
    { id: 'footer', label: 'Footer' },
  ],
  style_notes: 'Workshop-clean: white space, steel greys and one burnt-orange accent. Show the booking flow itself as the hero visual instead of car photos.',
};

const SHORTER_HEADLINE = `<!--kb:op patch id="hero"-->
<<<<<<< FIND
Honest car care in Al Quoz, booked in a minute.
=======
Car care in Al Quoz, booked in a minute.
>>>>>>> REPLACE
<!--/kb:op-->
<!--kb:say-->I shortened the hero headline.<!--/kb:say-->`;

const ADD_PRICING = `<!--kb:op insert id="pricing" label="Pricing" after="services"-->
<section id="pricing" class="bg-surface py-14 md:py-24">
  <div class="max-w-6xl mx-auto px-5 sm:px-8">
    <h2 class="font-display text-3xl md:text-4xl font-bold tracking-tight text-ink">Service plans</h2>
    <p class="mt-3 text-muted max-w-xl">Fixed prices, parts and labour included. Pay at pickup.</p>
    <div class="mt-10 grid gap-5 md:grid-cols-3">
      <div class="rounded-xl bg-white border border-line p-6"><h3 class="font-semibold text-ink">Minor service</h3><p class="mt-2 text-3xl font-bold text-ink">AED 349</p><p class="mt-3 text-sm text-muted">Oil, filter, 25-point check.</p></div>
      <div class="rounded-xl bg-ink text-white p-6"><h3 class="font-semibold">Major service</h3><p class="mt-2 text-3xl font-bold">AED 899</p><p class="mt-3 text-sm text-white/70">Everything in minor, plus plugs, fluids and brakes inspection.</p></div>
      <div class="rounded-xl bg-white border border-line p-6"><h3 class="font-semibold text-ink">Pre-purchase check</h3><p class="mt-2 text-3xl font-bold text-ink">AED 450</p><p class="mt-3 text-sm text-muted">120 points and a written report the same day.</p></div>
    </div>
  </div>
</section>
<!--/kb:op-->
<!--kb:say-->I added a pricing section after your services.<!--/kb:say-->`;

const PAGE = `<!--kb:meta {"title":"Kestrel Auto Care · Al Quoz, Dubai","lang":"en","dir":"ltr"}-->
<!--kb:head-->
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Manrope:wght@500;600;700;800&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
<script>tailwind.config={theme:{extend:{colors:{ink:'#0d1b2a',muted:'#4a5868',surface:'#f2f4f6',line:'#e2e6ea',accent:{DEFAULT:'#d9531e',dark:'#b9431a'}},fontFamily:{display:['Manrope','sans-serif'],body:['Inter','sans-serif']}}}}</script>
<style>html{scroll-behavior:smooth}body{font-family:Inter,sans-serif;color:#0d1b2a;-webkit-font-smoothing:antialiased}.slot[aria-pressed=true]{background:#0d1b2a;color:#fff;border-color:#0d1b2a}</style>
<!--/kb:head-->
<!--kb:section id="nav" label="Navigation"-->
<header id="nav" class="sticky top-0 z-40 bg-white/90 backdrop-blur border-b border-line">
  <div class="max-w-6xl mx-auto px-5 sm:px-8 h-16 flex items-center justify-between">
    <a href="#hero" class="flex items-center gap-2.5 font-display font-bold text-lg text-ink">
      <span class="grid place-items-center w-8 h-8 rounded-lg bg-ink text-white"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/></svg></span>
      Kestrel Auto Care
    </a>
    <nav class="hidden md:flex items-center gap-8 text-sm font-medium text-muted" aria-label="Main">
      <a href="#services" class="hover:text-ink">Services</a><a href="#booking" class="hover:text-ink">Book</a><a href="#reviews" class="hover:text-ink">Reviews</a><a href="#faq" class="hover:text-ink">Questions</a>
    </nav>
    <div class="flex items-center gap-3">
      <a href="tel:+97140000000" class="hidden sm:inline text-sm font-semibold text-ink">+971 4 000 0000</a>
      <a href="#booking" class="inline-flex items-center min-h-[44px] px-4 rounded-lg bg-accent text-white text-sm font-semibold hover:bg-accent-dark focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2">Book a slot</a>
    </div>
  </div>
</header>
<!--/kb:section-->
<!--kb:section id="hero" label="Hero"-->
<section id="hero" class="relative overflow-hidden">
  <div class="absolute inset-0 -z-10 bg-[radial-gradient(60rem_30rem_at_85%_-10%,#fde7dc,transparent),linear-gradient(#fff,#f7f8fa)]"></div>
  <div class="absolute inset-0 -z-10 opacity-[.35] bg-[linear-gradient(#e2e6ea_1px,transparent_1px),linear-gradient(90deg,#e2e6ea_1px,transparent_1px)] bg-[size:48px_48px] [mask-image:linear-gradient(to_bottom,#000,transparent_70%)]"></div>
  <div class="max-w-6xl mx-auto px-5 sm:px-8 py-14 md:py-24 grid lg:grid-cols-[1.1fr_.9fr] gap-12 items-center">
    <div>
      <p class="inline-flex items-center gap-2 text-sm font-medium text-muted"><span class="w-2 h-2 rounded-full bg-emerald-500"></span>Open today until 9 pm · Al Quoz Industrial 3</p>
      <h1 class="mt-5 font-display text-4xl md:text-5xl font-extrabold tracking-tight leading-[1.08] text-ink">Honest car care in Al Quoz, booked in a minute.</h1>
      <p class="mt-5 text-lg leading-relaxed text-muted max-w-xl">Fixed prices before we touch a bolt, photos of every worn part, and your car back the same day for most jobs. Free pickup anywhere between Marina and Downtown.</p>
      <div class="mt-8 flex flex-wrap gap-3">
        <a href="#booking" class="inline-flex items-center gap-2 min-h-[48px] px-6 rounded-lg bg-accent text-white font-semibold hover:bg-accent-dark">Book a service <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg></a>
        <a href="#services" class="inline-flex items-center min-h-[48px] px-6 rounded-lg border border-line bg-white font-semibold text-ink hover:bg-surface">See prices</a>
      </div>
      <dl class="mt-10 grid grid-cols-3 max-w-md gap-6">
        <div><dt class="text-sm text-muted">Rating</dt><dd class="font-display text-2xl font-bold">4.9</dd></div>
        <div><dt class="text-sm text-muted">Cars a month</dt><dd class="font-display text-2xl font-bold">620</dd></div>
        <div><dt class="text-sm text-muted">Warranty</dt><dd class="font-display text-2xl font-bold">12 mo</dd></div>
      </dl>
    </div>
    <div class="rounded-2xl bg-white border border-line shadow-[0_30px_60px_-30px_rgba(13,27,42,.35)] p-6">
      <div class="flex items-center justify-between"><p class="font-semibold">Your booking</p><span class="text-xs font-semibold text-emerald-700 bg-emerald-50 px-2 py-1 rounded-md">3 slots left today</span></div>
      <div class="mt-5 space-y-3 text-sm">
        <div class="flex justify-between rounded-lg bg-surface px-4 py-3"><span class="text-muted">Car</span><span class="font-medium">Toyota Land Cruiser 2021</span></div>
        <div class="flex justify-between rounded-lg bg-surface px-4 py-3"><span class="text-muted">Service</span><span class="font-medium">Major service</span></div>
        <div class="flex justify-between rounded-lg bg-surface px-4 py-3"><span class="text-muted">Drop-off</span><span class="font-medium">Tue 14 Jan, 8:30 am</span></div>
      </div>
      <div class="mt-5 flex items-end justify-between border-t border-line pt-5"><div><p class="text-sm text-muted">Fixed price</p><p class="font-display text-3xl font-bold">AED 899</p></div><p class="text-xs text-muted text-right">Parts, labour<br>and VAT included</p></div>
    </div>
  </div>
</section>
<!--/kb:section-->
<!--kb:section id="services" label="Services"-->
<section id="services" class="py-14 md:py-24">
  <div class="max-w-6xl mx-auto px-5 sm:px-8">
    <div class="flex flex-wrap items-end justify-between gap-4">
      <div><h2 class="font-display text-3xl md:text-4xl font-bold tracking-tight">What we fix, and what it costs</h2><p class="mt-3 text-muted max-w-xl">Prices for most sedans and SUVs. Anything extra is sent to your phone with a photo before we start.</p></div>
      <div role="tablist" class="inline-flex rounded-lg bg-surface p-1 text-sm font-semibold">
        <button role="tab" aria-selected="true" data-tab="routine" class="min-h-[40px] px-4 rounded-md aria-selected:bg-white aria-selected:shadow-sm">Routine</button>
        <button role="tab" aria-selected="false" data-tab="repairs" class="min-h-[40px] px-4 rounded-md aria-selected:bg-white aria-selected:shadow-sm">Repairs</button>
      </div>
    </div>
    <div data-panel="routine" class="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
      <article class="rounded-xl border border-line p-6 hover:border-ink/30 transition-colors"><h3 class="font-semibold text-lg">Oil and filter</h3><p class="mt-2 text-sm text-muted leading-relaxed">Fully synthetic oil to your maker's spec, filter, and a 25-point check.</p><p class="mt-5 font-display text-xl font-bold">AED 249</p></article>
      <article class="rounded-xl border border-line p-6 hover:border-ink/30 transition-colors"><h3 class="font-semibold text-lg">Major service</h3><p class="mt-2 text-sm text-muted leading-relaxed">Oil, all filters, plugs, fluids, brake inspection and a road test.</p><p class="mt-5 font-display text-xl font-bold">AED 899</p></article>
      <article class="rounded-xl border border-line p-6 hover:border-ink/30 transition-colors"><h3 class="font-semibold text-lg">AC regas</h3><p class="mt-2 text-sm text-muted leading-relaxed">Leak test and regas, so the cabin is cold again before July.</p><p class="mt-5 font-display text-xl font-bold">AED 199</p></article>
    </div>
    <div data-panel="repairs" hidden class="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
      <article class="rounded-xl border border-line p-6"><h3 class="font-semibold text-lg">Brake pads, front</h3><p class="mt-2 text-sm text-muted leading-relaxed">OEM-grade pads, disc check and a brake fluid top-up.</p><p class="mt-5 font-display text-xl font-bold">from AED 380</p></article>
      <article class="rounded-xl border border-line p-6"><h3 class="font-semibold text-lg">Battery</h3><p class="mt-2 text-sm text-muted leading-relaxed">Tested on the spot, replaced with a two-year warranty battery.</p><p class="mt-5 font-display text-xl font-bold">from AED 420</p></article>
      <article class="rounded-xl border border-line p-6"><h3 class="font-semibold text-lg">Diagnostics</h3><p class="mt-2 text-sm text-muted leading-relaxed">Warning light on? A full scan and a plain-English report.</p><p class="mt-5 font-display text-xl font-bold">AED 150</p></article>
    </div>
  </div>
  <script>(()=>{const r=document.querySelector('[data-kb-section="services"]');if(!r)return;const tabs=r.querySelectorAll('[role=tab]');tabs.forEach(t=>t.addEventListener('click',()=>{tabs.forEach(x=>x.setAttribute('aria-selected',x===t));r.querySelectorAll('[data-panel]').forEach(p=>p.hidden=p.dataset.panel!==t.dataset.tab);}));})();</script>
</section>
<!--/kb:section-->
<!--kb:section id="booking" label="Booking"-->
<section id="booking" class="py-14 md:py-24 bg-ink text-white">
  <div class="max-w-6xl mx-auto px-5 sm:px-8 grid lg:grid-cols-2 gap-12">
    <div>
      <h2 class="font-display text-3xl md:text-4xl font-bold tracking-tight">Pick a time that suits you</h2>
      <p class="mt-3 text-white/70 max-w-md">Drop the car before work or let us collect it. You get a text with photos and a price before any extra work.</p>
      <ul class="mt-8 space-y-4 text-white/85">
        <li class="flex gap-3"><svg aria-hidden="true" class="mt-0.5 flex-none text-accent" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12l5 5 9-10"/></svg>Free pickup between Marina and Downtown</li>
        <li class="flex gap-3"><svg aria-hidden="true" class="mt-0.5 flex-none text-accent" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12l5 5 9-10"/></svg>12-month warranty on parts and labour</li>
        <li class="flex gap-3"><svg aria-hidden="true" class="mt-0.5 flex-none text-accent" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12l5 5 9-10"/></svg>Pay at pickup, card or cash</li>
      </ul>
    </div>
    <form class="rounded-2xl bg-white text-ink p-6 sm:p-8" novalidate>
      <div data-step="form" class="space-y-5">
        <div><label for="bk-service" class="text-sm font-semibold">Service</label>
          <select id="bk-service" class="mt-2 w-full min-h-[46px] rounded-lg border border-line px-3 bg-white"><option>Oil and filter · AED 249</option><option selected>Major service · AED 899</option><option>AC regas · AED 199</option><option>Diagnostics · AED 150</option></select></div>
        <fieldset><legend class="text-sm font-semibold">Day</legend><div class="mt-2 grid grid-cols-4 gap-2" data-group="day">
          <button type="button" class="slot min-h-[46px] rounded-lg border border-line text-sm font-medium" aria-pressed="true">Mon 13</button><button type="button" class="slot min-h-[46px] rounded-lg border border-line text-sm font-medium" aria-pressed="false">Tue 14</button><button type="button" class="slot min-h-[46px] rounded-lg border border-line text-sm font-medium" aria-pressed="false">Wed 15</button><button type="button" class="slot min-h-[46px] rounded-lg border border-line text-sm font-medium" aria-pressed="false">Thu 16</button></div></fieldset>
        <fieldset><legend class="text-sm font-semibold">Drop-off</legend><div class="mt-2 grid grid-cols-3 gap-2" data-group="time">
          <button type="button" class="slot min-h-[46px] rounded-lg border border-line text-sm font-medium" aria-pressed="true">8:30 am</button><button type="button" class="slot min-h-[46px] rounded-lg border border-line text-sm font-medium" aria-pressed="false">11:00 am</button><button type="button" class="slot min-h-[46px] rounded-lg border border-line text-sm font-medium" aria-pressed="false">2:30 pm</button></div></fieldset>
        <div class="grid sm:grid-cols-2 gap-4">
          <div><label for="bk-name" class="text-sm font-semibold">Name</label><input id="bk-name" required class="mt-2 w-full min-h-[46px] rounded-lg border border-line px-3" autocomplete="name"><p class="err mt-1 text-sm text-red-600" hidden>Add your name.</p></div>
          <div><label for="bk-phone" class="text-sm font-semibold">Mobile</label><input id="bk-phone" required inputmode="tel" placeholder="05X XXX XXXX" class="mt-2 w-full min-h-[46px] rounded-lg border border-line px-3"><p class="err mt-1 text-sm text-red-600" hidden>Use a UAE mobile, like 050 123 4567.</p></div>
        </div>
        <button type="submit" class="w-full min-h-[50px] rounded-lg bg-accent text-white font-semibold hover:bg-accent-dark">Confirm booking</button>
      </div>
      <div data-step="done" hidden class="text-center py-8" aria-live="polite">
        <div class="mx-auto w-12 h-12 grid place-items-center rounded-full bg-emerald-50 text-emerald-600"><svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12l5 5 9-10"/></svg></div>
        <p class="mt-4 font-display text-2xl font-bold">You're booked in</p><p class="mt-2 text-muted" data-summary></p>
      </div>
    </form>
  </div>
  <script>(()=>{const r=document.querySelector('[data-kb-section="booking"]');if(!r)return;r.querySelectorAll('[data-group]').forEach(g=>g.addEventListener('click',e=>{const b=e.target.closest('.slot');if(!b)return;g.querySelectorAll('.slot').forEach(x=>x.setAttribute('aria-pressed',x===b));}));const f=r.querySelector('form');f.addEventListener('submit',e=>{e.preventDefault();const n=f.querySelector('#bk-name'),p=f.querySelector('#bk-phone');const okN=n.value.trim().length>1,okP=/^(\\+?971|0)?5\\d[\\s-]?\\d{3}[\\s-]?\\d{4}$/.test(p.value.trim());n.nextElementSibling.hidden=okN;p.nextElementSibling.hidden=okP;n.setAttribute('aria-invalid',!okN);p.setAttribute('aria-invalid',!okP);if(!okN||!okP)return;const pick=s=>f.querySelector('[data-group='+s+'] [aria-pressed=true]').textContent;f.querySelector('[data-summary]').textContent=f.querySelector('#bk-service').value.split(' · ')[0]+', '+pick('day')+' at '+pick('time')+'. We will text '+p.value.trim()+' to confirm.';f.querySelector('[data-step=form]').hidden=true;f.querySelector('[data-step=done]').hidden=false;});})();</script>
</section>
<!--/kb:section-->
<!--kb:section id="reviews" label="Reviews"-->
<section id="reviews" class="py-14 md:py-24">
  <div class="max-w-6xl mx-auto px-5 sm:px-8">
    <h2 class="font-display text-3xl md:text-4xl font-bold tracking-tight">Drivers who came back</h2>
    <div class="mt-10 grid gap-5 md:grid-cols-3">
      <figure class="rounded-xl bg-surface p-6"><blockquote class="text-ink leading-relaxed">“They sent a photo of the worn brake disc before replacing it. Price matched the quote to the dirham.”</blockquote><figcaption class="mt-5 text-sm text-muted">Rania K. · Jumeirah · Nissan Patrol</figcaption></figure>
      <figure class="rounded-xl bg-surface p-6"><blockquote class="text-ink leading-relaxed">“Picked the car up from my office in DIFC at 8 and had it back by 4. AC is freezing again.”</blockquote><figcaption class="mt-5 text-sm text-muted">Omar S. · Business Bay · BMW X5</figcaption></figure>
      <figure class="rounded-xl bg-surface p-6"><blockquote class="text-ink leading-relaxed">“First garage in Dubai that explained what was optional and what wasn't. I've sent my whole family.”</blockquote><figcaption class="mt-5 text-sm text-muted">Priya M. · Al Barsha · Honda Accord</figcaption></figure>
    </div>
  </div>
</section>
<!--/kb:section-->
<!--kb:section id="faq" label="Questions"-->
<section id="faq" class="py-14 md:py-24 bg-surface">
  <div class="max-w-3xl mx-auto px-5 sm:px-8">
    <h2 class="font-display text-3xl md:text-4xl font-bold tracking-tight">Questions</h2>
    <div class="mt-8 divide-y divide-line border-y border-line">
      <details class="group py-5"><summary class="flex justify-between items-center cursor-pointer font-semibold list-none min-h-[44px]">Will servicing here affect my dealer warranty?<span class="text-muted group-open:rotate-45 transition-transform text-2xl leading-none">+</span></summary><p class="mt-3 text-muted leading-relaxed">No. UAE consumer law lets you service anywhere as long as approved parts are used. We stamp your service book and send a digital record.</p></details>
      <details class="group py-5"><summary class="flex justify-between items-center cursor-pointer font-semibold list-none min-h-[44px]">How does pickup work?<span class="text-muted group-open:rotate-45 transition-transform text-2xl leading-none">+</span></summary><p class="mt-3 text-muted leading-relaxed">A driver collects the car at your chosen time and returns it the same day. Pickup is free between Marina and Downtown, AED 60 elsewhere in Dubai.</p></details>
      <details class="group py-5"><summary class="flex justify-between items-center cursor-pointer font-semibold list-none min-h-[44px]">What if you find something else wrong?<span class="text-muted group-open:rotate-45 transition-transform text-2xl leading-none">+</span></summary><p class="mt-3 text-muted leading-relaxed">We text you a photo, the reason and a fixed price. Nothing extra is done without your yes.</p></details>
    </div>
  </div>
</section>
<!--/kb:section-->
<!--kb:section id="footer" label="Footer"-->
<footer id="footer" class="bg-ink text-white/70">
  <div class="max-w-6xl mx-auto px-5 sm:px-8 py-12 grid gap-8 md:grid-cols-3 text-sm">
    <div><p class="font-display text-lg font-bold text-white">Kestrel Auto Care</p><p class="mt-2">Warehouse 14, Street 8a<br>Al Quoz Industrial 3, Dubai</p></div>
    <div><p class="font-semibold text-white">Hours</p><p class="mt-2">Saturday to Thursday, 8 am to 9 pm<br>Friday, 2 pm to 9 pm</p></div>
    <div><p class="font-semibold text-white">Contact</p><p class="mt-2"><a href="tel:+97140000000" class="hover:text-white">+971 4 000 0000</a><br><a href="mailto:hello@kestrelauto.ae" class="hover:text-white">hello@kestrelauto.ae</a></p></div>
  </div>
  <div class="border-t border-white/10"><p class="max-w-6xl mx-auto px-5 sm:px-8 py-5 text-xs text-white/50">© 2026 Kestrel Auto Care LLC</p></div>
</footer>
<!--/kb:section-->
<!--kb:say-->I built a booking site for Kestrel Auto Care with fixed prices, a working booking form and reviews. Try asking for a pricing section or a darker theme.<!--/kb:say-->`;
