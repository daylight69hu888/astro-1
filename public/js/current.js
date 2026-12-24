// current.js — the "Current Position" page.
// One call to /.netlify/functions/current-position returns every planet's position with the exact
// window it stays in its nakshatra, the Moon's nakshatra sequence, and sunrise/sunset. Everything
// else (the live wheel, countdowns, progress bars, the Hora table and its "now" highlight) is
// worked out in the browser, so the page keeps moving without hitting the server every second.
(function () {
  const CC = window.CosmicChakra;
  const NAK = CC.NAK_FULL;
  const SIGNS = CC.SIGNS;
  const NAK_SPAN = 360 / 27;
  const PADA_SPAN = NAK_SPAN / 4;
  const DAY = 86400000;

  const SANSKRIT = { Sun: 'Surya', Moon: 'Chandra', Mars: 'Mangala', Mercury: 'Budha', Jupiter: 'Guru', Venus: 'Shukra', Saturn: 'Shani', Rahu: 'Rahu', Ketu: 'Ketu' };
  const LORDS = ['Ketu', 'Venus', 'Sun', 'Moon', 'Mars', 'Rahu', 'Jupiter', 'Saturn', 'Mercury'];

  // ---- Hora (planetary hours) ------------------------------------------------------------------
  // Order of hora lords through the day (descending Chaldean order); the first hora after sunrise
  // belongs to the lord of the weekday, then every hora steps along this cycle.
  const HORA_ORDER = ['Sun', 'Venus', 'Mercury', 'Moon', 'Saturn', 'Jupiter', 'Mars'];
  const WEEKDAY_START = { Sun: 0, Mon: 3, Tue: 6, Wed: 2, Thu: 5, Fri: 1, Sat: 4 };   // index into HORA_ORDER
  const WEEKDAY_LORD = { Sun: 'Sun', Mon: 'Moon', Tue: 'Mars', Wed: 'Mercury', Thu: 'Jupiter', Fri: 'Venus', Sat: 'Saturn' };
  const WEEKDAY_NAME = { Sun: 'Sunday', Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday' };
  const HORA_NOTE = {
    Sun: 'Authority, government and official matters, leadership, health and vitality.',
    Moon: 'Public dealings, travel, family and home, liquids; moods tend to fluctuate.',
    Mars: 'Courage, competition, property, machinery; not ideal for delicate negotiations.',
    Mercury: 'Communication, trade, accounts, writing, study and short trips.',
    Jupiter: 'Finance, advice, education, legal matters and auspicious starts — the most benefic hora.',
    Venus: 'Relationships, the arts, vehicles, luxury purchases and social occasions.',
    Saturn: 'Slow, disciplined work and maintenance; traditionally not favoured for fresh starts.',
  };

  // ---- Locations ---------------------------------------------------------------------------------
  const PRESETS = [
    { name: 'New Delhi', lat: 28.6139, lon: 77.2090, tz: 'Asia/Kolkata' },
    { name: 'Mumbai', lat: 19.0760, lon: 72.8777, tz: 'Asia/Kolkata' },
    { name: 'Kolkata', lat: 22.5726, lon: 88.3639, tz: 'Asia/Kolkata' },
    { name: 'Chennai', lat: 13.0827, lon: 80.2707, tz: 'Asia/Kolkata' },
    { name: 'Bengaluru', lat: 12.9716, lon: 77.5946, tz: 'Asia/Kolkata' },
    { name: 'Hyderabad', lat: 17.3850, lon: 78.4867, tz: 'Asia/Kolkata' },
    { name: 'Ahmedabad', lat: 23.0225, lon: 72.5714, tz: 'Asia/Kolkata' },
    { name: 'Pune', lat: 18.5204, lon: 73.8567, tz: 'Asia/Kolkata' },
    { name: 'Jaipur', lat: 26.9124, lon: 75.7873, tz: 'Asia/Kolkata' },
    { name: 'Guwahati', lat: 26.1445, lon: 91.7362, tz: 'Asia/Kolkata' },
    { name: 'Dubai', lat: 25.2048, lon: 55.2708, tz: 'Asia/Dubai' },
    { name: 'Singapore', lat: 1.3521, lon: 103.8198, tz: 'Asia/Singapore' },
    { name: 'London', lat: 51.5074, lon: -0.1278, tz: 'Europe/London' },
    { name: 'New York', lat: 40.7128, lon: -74.0060, tz: 'America/New_York' },
  ];
  const LOC_KEY = 'cosmicYantra.currentLocation';

  // ---- state ----------------------------------------------------------------------------------------
  let loc = null;
  let usingDefault = false;
  let data = null;
  let dataMs = 0;
  let offsetMs = 0;
  let lastFetchAt = 0;
  let refreshAt = 0;
  let selected = 'Moon';
  let chakra = null;
  let horas = [];
  let horaMeta = null;
  let fetching = false;

  const $ = (id) => document.getElementById(id);
  const nowMs = () => Date.now() + offsetMs;

  // ---- formatting helpers -----------------------------------------------------------------------------
  function pad(n) { return String(n).padStart(2, '0'); }
  function norm360(x) { const v = x % 360; return v < 0 ? v + 360 : v; }
  function fmtDeg(d) {
    const whole = Math.floor(d);
    const min = Math.floor((d - whole) * 60);
    return `${whole}\u00B0${pad(min)}\u2032`;
  }
  const dateFmt = (tz) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: 'numeric', month: 'short', year: 'numeric' });
  const dayMonthFmt = (tz) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: 'numeric', month: 'short' });
  const timeFmt = (tz) => new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true });
  const timeSecFmt = (tz) => new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true });
  const weekdayFmt = (tz) => new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short' });
  const longWeekdayFmt = (tz) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  function fmtDT(ms) { return `${dateFmt(loc.tz).format(ms)}, ${timeFmt(loc.tz).format(ms)}`; }
  function fmtTime(ms) { return timeFmt(loc.tz).format(ms); }
  function sameLocalDay(a, b) { return dateFmt(loc.tz).format(a) === dateFmt(loc.tz).format(b); }
  // time only when on today's date, otherwise "22 Dec, 5:15 AM"
  function fmtSmart(ms, refMs) {
    return sameLocalDay(ms, refMs) ? fmtTime(ms) : `${dayMonthFmt(loc.tz).format(ms)}, ${fmtTime(ms)}`;
  }
  function fmtDur(ms) {
    const neg = ms < 0;
    let s = Math.abs(Math.round(ms / 1000));
    const d = Math.floor(s / 86400); s -= d * 86400;
    const h = Math.floor(s / 3600); s -= h * 3600;
    const m = Math.floor(s / 60); s -= m * 60;
    let out;
    if (d >= 60) out = `${Math.round(d / 30.4)} months`;
    else if (d >= 2) out = `${d}d ${h}h`;
    else if (d === 1) out = `1d ${h}h`;
    else if (h >= 1) out = `${h}h ${pad(m)}m`;
    else if (m >= 1) out = `${m}m ${pad(s)}s`;
    else out = `${s}s`;
    return neg ? `${out} ago` : out;
  }
  function tzOffsetMs(tz, ms) {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(ms));
    const g = (t) => parseInt(parts.find((p) => p.type === t).value, 10);
    return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - Math.floor(ms / 1000) * 1000;
  }
  function startOfLocalDay(ms, tz) {
    const off = tzOffsetMs(tz, ms);
    const localMidnight = Math.floor((ms + off) / DAY) * DAY;
    return localMidnight - tzOffsetMs(tz, localMidnight - off);
  }
  function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  // live longitude of a planet from the last data snapshot
  function liveLon(p) { return norm360(p.longitude + p.speed * ((nowMs() - dataMs) / DAY)); }
  function livePos(p) {
    const lon = liveLon(p);
    const sign = Math.floor(lon / 30);
    return { lon, sign: SIGNS[sign], deg: lon % 30, pada: Math.floor((lon % NAK_SPAN) / PADA_SPAN) + 1 };
  }
  const colorOf = (name) => (CC.PLANETS[name] ? CC.PLANETS[name].color : '#C9A46A');

  // ---- clock in the header (same formula as the other pages) --------------------------------------------
  function updateHeaderClock() {
    const now = new Date();
    $('clockUTC').textContent = `${pad(now.getUTCHours())}:${pad(now.getUTCMinutes())}:${pad(now.getUTCSeconds())}`;
    const J2000 = Date.UTC(2000, 0, 1, 12, 0, 0);
    const days = (now.getTime() - J2000) / DAY;
    const H = now.getUTCHours() + now.getUTCMinutes() / 60 + now.getUTCSeconds() / 3600;
    let gmst = 6.697374558 + 0.06570982441908 * days + 1.00273790935 * H;
    gmst = ((gmst % 24) + 24) % 24;
    const gh = Math.floor(gmst), gm = Math.floor((gmst - gh) * 60), gs = Math.floor((((gmst - gh) * 60) - gm) * 60);
    $('clockGAST').textContent = `${pad(gh)}:${pad(gm)}:${pad(gs)}`;
  }

  // ---- location --------------------------------------------------------------------------------------------
  function loadLocation() {
    try {
      const raw = localStorage.getItem(LOC_KEY);
      if (raw) {
        const v = JSON.parse(raw);
        if (v && Number.isFinite(v.lat) && Number.isFinite(v.lon) && v.tz) { loc = v; usingDefault = false; return; }
      }
    } catch (e) { /* ignore */ }
    loc = PRESETS[0];
    usingDefault = true;
  }
  function setLocation(next) {
    loc = next;
    usingDefault = false;
    try { localStorage.setItem(LOC_KEY, JSON.stringify(next)); } catch (e) { /* ignore */ }
    $('cpLocPanel').hidden = true;
    renderLocationBar();
    loadData();
  }
  function renderLocationBar() {
    $('cpLocName').textContent = loc.name;
    $('cpLocMeta').textContent = `${Math.abs(loc.lat).toFixed(2)}\u00B0${loc.lat >= 0 ? 'N' : 'S'}, ${Math.abs(loc.lon).toFixed(2)}\u00B0${loc.lon >= 0 ? 'E' : 'W'} \u00B7 ${loc.tz}`;
    $('cpLocNote').hidden = !usingDefault;
  }
  function initLocationUI() {
    const wrap = $('cpPresets');
    PRESETS.forEach((p) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cp-chip';
      b.textContent = p.name;
      b.addEventListener('click', () => setLocation(p));
      wrap.appendChild(b);
    });
    $('cpLocChange').addEventListener('click', () => { $('cpLocPanel').hidden = !$('cpLocPanel').hidden; });
    $('cpGeo').addEventListener('click', () => {
      if (!navigator.geolocation) { $('cpLocHint').textContent = 'Your browser does not support location access.'; return; }
      $('cpLocHint').textContent = 'Asking your device for its location…';
      navigator.geolocation.getCurrentPosition(
        (pos) => setLocation({ name: 'My location', lat: pos.coords.latitude, lon: pos.coords.longitude, tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' }),
        () => { $('cpLocHint').textContent = 'Location permission was not granted — pick a city below instead.'; },
        { enableHighAccuracy: false, timeout: 12000, maximumAge: 600000 }
      );
    });
    const search = async () => {
      const q = $('cpLocSearch').value.trim();
      if (!q) return;
      $('cpLocHint').textContent = 'Searching…';
      $('cpLocResults').innerHTML = '';
      try {
        const res = await fetch(`/.netlify/functions/geocode?place=${encodeURIComponent(q)}`);
        const j = await res.json();
        if (!res.ok || !j.matches || !j.matches.length) { $('cpLocHint').textContent = j.error || 'No match found — try just the city name.'; return; }
        $('cpLocHint').textContent = 'Choose the closest match:';
        j.matches.forEach((m) => {
          const d = document.createElement('div');
          d.className = 'cp-match';
          d.textContent = m.displayName;
          d.addEventListener('click', () => setLocation({ name: m.displayName.split(',').slice(0, 2).join(',').trim(), lat: m.lat, lon: m.lon, tz: m.timezone }));
          $('cpLocResults').appendChild(d);
        });
      } catch (e) { $('cpLocHint').textContent = 'Search failed — pick a city from the list instead.'; }
    };
    $('cpLocGo').addEventListener('click', search);
    $('cpLocSearch').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); search(); } });
  }

  // ---- data -----------------------------------------------------------------------------------------------------
  async function loadData() {
    if (fetching) return;
    fetching = true;
    lastFetchAt = Date.now();
    $('cpLiveText').textContent = 'Updating…';
    try {
      const res = await fetch('/.netlify/functions/current-position', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lat: loc.lat, lon: loc.lon }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || 'Could not load the current sky.');
      data = j;
      dataMs = Date.parse(j.utcInstant);
      offsetMs = dataMs - Date.now();
      $('cpError').hidden = true;
      onData();
    } catch (e) {
      $('cpError').hidden = false;
      $('cpError').innerHTML = `${esc(e.message)} <button type="button" class="cp-link" id="cpRetry">Try again</button>`;
      $('cpRetry').addEventListener('click', loadData);
      $('cpLiveText').textContent = data ? 'Showing last update' : 'Offline';
    } finally {
      fetching = false;
    }
  }

  function onData() {
    chakra.setData(data.planets, dataMs, offsetMs);
    chakra.select(selected);
    buildHoras();
    renderSelected();
    renderPlanets();
    renderMoon();
    renderHora();
    // next moment something on the page becomes stale: a nakshatra change, or the next sunrise
    const ends = [];
    data.planets.forEach((p) => { if (p.nakEnd) ends.push(Date.parse(p.nakEnd)); });
    if (data.sun) ends.push(Date.parse(data.sun.nextSunrise));
    refreshAt = Math.min(dataMs + 10 * 60000, ends.length ? Math.min.apply(null, ends) + 3000 : Infinity);
    tick();
  }

  // ---- Hora --------------------------------------------------------------------------------------------------------
  function buildHoras() {
    horas = [];
    horaMeta = null;
    if (!data.sun) return;
    const sr = Date.parse(data.sun.prevSunrise);
    const ss = Date.parse(data.sun.sunset);
    const nsr = Date.parse(data.sun.nextSunrise);
    const wd = weekdayFmt(loc.tz).format(sr);
    const startIdx = WEEKDAY_START[wd];
    const dayLen = (ss - sr) / 12;
    const nightLen = (nsr - ss) / 12;
    for (let i = 0; i < 24; i++) {
      const isDay = i < 12;
      const start = isDay ? sr + i * dayLen : ss + (i - 12) * nightLen;
      const end = isDay ? start + dayLen : start + nightLen;
      horas.push({ n: i + 1, lord: HORA_ORDER[(startIdx + i) % 7], start, end, isDay });
    }
    horaMeta = { sr, ss, nsr, weekday: wd, dayLen, nightLen };
  }

  // ---- rendering --------------------------------------------------------------------------------------------------
  function nakDirectionNotes(p) {
    const cur = p.nakshatraNumber;
    const isNode = p.name === 'Rahu' || p.name === 'Ketu';
    const numOf = (n) => (n ? NAK.indexOf(n) + 1 : 0);
    let entry = '';
    let exit = '';
    if (p.prevNakshatra) {
      const pn = numOf(p.prevNakshatra);
      const forward = pn === ((cur + 25) % 27) + 1;   // previous number = cur-1
      entry = isNode || forward ? `Entered from ${p.prevNakshatra} (#${pn}).` : `Re-entered from ${p.prevNakshatra} (#${pn}) while moving backward (retrograde).`;
    }
    if (p.nextNakshatra) {
      const nn = numOf(p.nextNakshatra);
      const forward = nn === (cur % 27) + 1;
      exit = isNode ? `Moves on to ${p.nextNakshatra} (#${nn}).` : (forward ? `Moves on to ${p.nextNakshatra} (#${nn}).` : `Slips back to ${p.nextNakshatra} (#${nn}) while retrograde.`);
    }
    return { entry, exit };
  }

  function renderSelected() {
    const p = data.planets.find((x) => x.name === selected) || data.planets[1];
    const c = colorOf(p.name);
    const notes = nakDirectionNotes(p);
    const moving = p.name === 'Rahu' || p.name === 'Ketu' ? 'Always retrograde (mean node)' : (p.retrograde ? 'Retrograde' : 'Direct');
    $('cpSelected').style.setProperty('--pc', c);
    $('cpSelected').innerHTML = `
      <div class="cp-sel__title"><span class="cp-dot"></span><h3>${esc(p.name)} <small>${esc(SANSKRIT[p.name])}</small></h3>
        <span class="cp-hint">tap any planet on the wheel</span></div>
      <div class="cp-sel__grid">
        <div><span class="cp-k">Position</span><b class="js-pos" data-planet="${p.name}"></b></div>
        <div><span class="cp-k">Nakshatra</span><b><span class="cp-nakno cp-nakno--sm">${p.nakshatraNumber}</span> ${esc(p.nakshatra)}</b></div>
        <div><span class="cp-k">Stays in it</span><b>${p.nakStart ? fmtDT(Date.parse(p.nakStart)) : 'before records'} \u2192 ${p.nakEnd ? fmtDT(Date.parse(p.nakEnd)) : 'beyond range'}</b></div>
        <div><span class="cp-k">Motion</span><b>${moving} \u00B7 ${Math.abs(p.speed).toFixed(3)}\u00B0/day</b></div>
      </div>
      <p class="cp-sel__note">${esc(notes.entry)} ${esc(notes.exit)}</p>`;
    document.querySelectorAll('.cp-planet').forEach((el) => el.classList.toggle('is-selected', el.dataset.planet === selected));
  }

  function renderPlanets() {
    $('cpPlanets').innerHTML = data.planets.map((p) => {
      const c = colorOf(p.name);
      const notes = nakDirectionNotes(p);
      const start = p.nakStart ? Date.parse(p.nakStart) : null;
      const end = p.nakEnd ? Date.parse(p.nakEnd) : null;
      const flags = [];
      if (p.retrograde && p.name !== 'Rahu' && p.name !== 'Ketu') flags.push('\u211E retrograde');
      if (p.combust) flags.push('combust');
      if (p.dignity && p.dignity !== 'Neutral') flags.push(p.dignity.toLowerCase());
      return `
      <article class="cp-planet${p.name === selected ? ' is-selected' : ''}" data-planet="${p.name}" style="--pc:${c}" tabindex="0">
        <header class="cp-planet__head">
          <span class="cp-dot"></span>
          <h3>${esc(p.name)} <small>${esc(SANSKRIT[p.name])}</small></h3>
          <span class="cp-planet__flags">${flags.map(esc).join(' \u00B7 ')}</span>
        </header>
        <div class="cp-planet__pos"><b class="js-pos" data-planet="${p.name}"></b></div>
        <div class="cp-planet__nak">
          <span class="cp-nakno">${p.nakshatraNumber}</span>
          <div><strong>${esc(p.nakshatra)}</strong> <span class="cp-dim">\u00B7 Pada <span class="js-pada" data-planet="${p.name}">${p.nakshatraPada}</span></span><br>
          <span class="cp-dim">Nakshatra lord: ${esc(LORDS[(p.nakshatraNumber - 1) % 9])}</span></div>
        </div>
        <dl class="cp-planet__span">
          <div><dt>From</dt><dd>${start ? fmtDT(start) : 'before our search window'}</dd></div>
          <div><dt>Until</dt><dd>${end ? fmtDT(end) : 'beyond our search window'}</dd></div>
        </dl>
        ${start && end ? `<div class="cp-bar"><i class="js-progress" data-start="${start}" data-end="${end}"></i></div>` : ''}
        <p class="cp-planet__foot">${end ? `Leaves in <b class="js-countdown" data-end="${end}"></b>` : ''}</p>
        <p class="cp-planet__note">${esc(notes.entry)} ${esc(notes.exit)}</p>
      </article>`;
    }).join('');
    document.querySelectorAll('.cp-planet').forEach((el) => {
      const pick = () => selectPlanet(el.dataset.planet, false);
      el.addEventListener('click', pick);
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
    });
  }

  function phaseName(e) {
    if (e < 6 || e >= 354) return 'New Moon';
    if (e < 84) return 'Waxing Crescent';
    if (e < 96) return 'First Quarter';
    if (e < 174) return 'Waxing Gibbous';
    if (e < 186) return 'Full Moon';
    if (e < 264) return 'Waning Gibbous';
    if (e < 276) return 'Last Quarter';
    return 'Waning Crescent';
  }

  function renderMoon() {
    const t = nowMs();
    const moonP = data.planets.find((p) => p.name === 'Moon');
    const stints = data.moon.stints;
    const curIdx = stints.findIndex((s) => s.current);
    const cur = stints[curIdx];
    const next = stints[curIdx + 1];
    const curStart = Date.parse(cur.start);
    const curEnd = Date.parse(cur.end);
    const e = norm360(data.moon.elongation);
    const sc = $('cpMoonDisc');
    const ctx = sc.getContext && sc.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, sc.width, sc.height);
      CC.drawMoon(ctx, sc.width / 2, sc.height / 2, sc.width / 2 - 6, e);
    }

    const signNow = SIGNS[moonP.signIndex];
    const signEnd = data.moon.signEnd ? Date.parse(data.moon.signEnd) : null;
    const nextSign = SIGNS[(moonP.signIndex + 1) % 12];

    // today's sequence in the chosen place's local day
    const dayStart = startOfLocalDay(t, loc.tz);
    const dayEnd = dayStart + DAY;
    const todays = stints.filter((s) => Date.parse(s.end) > dayStart && Date.parse(s.start) < dayEnd);
    $('cpMoonDayLabel').textContent = longWeekdayFmt(loc.tz).format(t);

    $('cpMoonNow').innerHTML = `
      <div class="cp-eyebrow">The Moon is now in nakshatra</div>
      <div class="cp-moon__nak"><span class="cp-nakno cp-nakno--lg">${cur.number}</span><span class="cp-moon__name">${esc(cur.name)}</span></div>
      <div class="cp-moon__meta">Pada <b class="js-pada" data-planet="Moon">${moonP.nakshatraPada}</b> \u00B7 Nakshatra lord <b>${esc(cur.lord)}</b> \u00B7 <span class="js-pos" data-planet="Moon"></span></div>
      <div class="cp-moon__meta">${phaseName(e)} \u00B7 ${Math.round(data.moon.illumination * 100)}% lit \u00B7 in ${esc(signNow)}${signEnd ? ` until ${fmtSmart(signEnd, t)}, then ${esc(nextSign)}` : ''}</div>`;

    $('cpMoonSpan').innerHTML = `
      <div class="cp-span-grid">
        <div><span class="cp-k">Started</span><b>${fmtDT(curStart)}</b></div>
        <div><span class="cp-k">Ends</span><b>${fmtDT(curEnd)}</b></div>
        <div><span class="cp-k">Time left</span><b class="js-countdown cp-big" data-end="${curEnd}"></b></div>
      </div>
      <div class="cp-bar cp-bar--lg"><i class="js-progress" data-start="${curStart}" data-end="${curEnd}"></i></div>`;

    $('cpPadas').innerHTML = data.moon.padas.map((p) => {
      const s = Date.parse(p.start);
      const en = Date.parse(p.end);
      return `<div class="cp-pada" data-start="${s}" data-end="${en}"><span class="cp-k">Pada ${p.pada}</span><b>${fmtSmart(s, t)}</b><span class="cp-dim">to ${fmtSmart(en, t)}</span></div>`;
    }).join('');

    $('cpMoonNext').innerHTML = next ? `
      <div class="cp-eyebrow">Next</div>
      <div class="cp-next"><span class="cp-nakno">${next.number}</span>
        <div><strong>${esc(next.name)}</strong> <span class="cp-dim">\u00B7 lord ${esc(next.lord)}</span><br>
        <span class="cp-dim">${fmtDT(Date.parse(next.start))} \u2192 ${next.end ? fmtDT(Date.parse(next.end)) : '\u2014'}</span></div></div>` : '';

    $('cpMoonRows').innerHTML = todays.map((s) => {
      const st = Date.parse(s.start);
      const en = Date.parse(s.end);
      const cls = s.current ? 'is-now' : (en <= t ? 'is-past' : '');
      const tag = s.current ? '<span class="cp-tag">now</span>' : (en <= t ? '' : (st > t ? '<span class="cp-tag cp-tag--dim">later</span>' : ''));
      return `<tr class="${cls}" data-start="${st}" data-end="${en}"><td><span class="cp-nakno cp-nakno--sm">${s.number}</span></td><td><b>${esc(s.name)}</b> ${tag}</td><td>${esc(s.lord)}</td><td>${fmtSmart(st, t)}</td><td>${fmtSmart(en, t)}</td></tr>`;
    }).join('');
  }

  function renderHora() {
    if (!horas.length) {
      $('cpHoraContent').hidden = true;
      $('cpHoraEmpty').hidden = false;
      $('cpHoraEmpty').textContent = data.sunError || 'Sunrise and sunset could not be worked out for this place today.';
      return;
    }
    $('cpHoraContent').hidden = false;
    $('cpHoraEmpty').hidden = true;
    const t = nowMs();
    const m = horaMeta;
    const dayWord = WEEKDAY_NAME[m.weekday];
    $('cpHoraMeta').innerHTML = `
      <div><span class="cp-k">Vedic day</span><b>${dayWord} \u00B7 ruled by ${WEEKDAY_LORD[m.weekday]}</b></div>
      <div><span class="cp-k">Sunrise</span><b>${fmtDT(m.sr)}</b></div>
      <div><span class="cp-k">Sunset</span><b>${fmtTime(m.ss)}</b></div>
      <div><span class="cp-k">Next sunrise</span><b>${fmtDT(m.nsr)}</b></div>`;

    const rows = [];
    horas.forEach((h, i) => {
      if (i === 0) rows.push('<tr class="cp-grouprow"><td colspan="5">Day horas \u00B7 sunrise to sunset</td></tr>');
      if (i === 12) rows.push('<tr class="cp-grouprow"><td colspan="5">Night horas \u00B7 sunset to next sunrise</td></tr>');
      rows.push(`<tr class="cp-hora-row" data-start="${h.start}" data-end="${h.end}" style="--pc:${colorOf(h.lord)}">
        <td>${h.n}</td>
        <td><span class="cp-dot"></span><b>${h.lord}</b> hora <span class="cp-tag cp-tag--now" hidden>now</span></td>
        <td>${fmtTime(h.start)}</td><td>${fmtTime(h.end)}</td>
        <td class="cp-hide-sm cp-dim">${esc(HORA_NOTE[h.lord])}</td></tr>`);
    });
    $('cpHoraRows').innerHTML = rows.join('');
    renderHoraNow();
  }

  function renderHoraNow() {
    if (!horas.length) return;
    const t = nowMs();
    let idx = horas.findIndex((h) => t >= h.start && t < h.end);
    const box = $('cpHoraNow');
    if (idx === -1) {
      box.innerHTML = '<p class="cp-empty">This Vedic day has ended \u2014 refreshing the next one\u2026</p>';
      return;
    }
    const h = horas[idx];
    const n = horas[idx + 1];
    box.innerHTML = `
      <div class="cp-hora-card" style="--pc:${colorOf(h.lord)}">
        <div class="cp-eyebrow">Hora now \u00B7 ${h.isDay ? 'day' : 'night'} hora ${h.n} of 24</div>
        <div class="cp-hora-card__lord"><span class="cp-dot"></span>${h.lord} hora</div>
        <div class="cp-hora-card__time">${fmtTime(h.start)} \u2013 ${fmtTime(h.end)} <span class="cp-dim">\u00B7 ends in <b class="js-countdown" data-end="${h.end}"></b></span></div>
        <div class="cp-bar"><i class="js-progress" data-start="${h.start}" data-end="${h.end}"></i></div>
        <p class="cp-hora-card__note"><span class="cp-dim">Traditionally favours:</span> ${esc(HORA_NOTE[h.lord])}</p>
      </div>
      ${n ? `<div class="cp-hora-card cp-hora-card--next" style="--pc:${colorOf(n.lord)}">
        <div class="cp-eyebrow">Next</div>
        <div class="cp-hora-card__lord"><span class="cp-dot"></span>${n.lord} hora</div>
        <div class="cp-hora-card__time">${fmtTime(n.start)} \u2013 ${fmtTime(n.end)}</div>
        <p class="cp-hora-card__note"><span class="cp-dim">Traditionally favours:</span> ${esc(HORA_NOTE[n.lord])}</p>
      </div>` : ''}`;
    document.querySelectorAll('#cpHoraRows .cp-hora-row').forEach((row) => {
      const s = Number(row.dataset.start);
      const e = Number(row.dataset.end);
      row.classList.toggle('is-now', t >= s && t < e);
      row.classList.toggle('is-past', e <= t);
      const tag = row.querySelector('.cp-tag--now');
      if (tag) tag.hidden = !(t >= s && t < e);
    });
    renderHoraNow.idx = idx;
  }

  // ---- selection ----------------------------------------------------------------------------------------------------
  function selectPlanet(name, fromWheel) {
    selected = name;
    chakra.select(name);
    if (data) renderSelected();
    updateLive();
    const strip = $('cpSelected');
    if (!fromWheel && strip.scrollIntoView) strip.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  // ---- live updates (every second) --------------------------------------------------------------------------------------
  function updateLive() {
    if (!data) return;
    const t = nowMs();
    document.querySelectorAll('.js-pos').forEach((el) => {
      const p = data.planets.find((x) => x.name === el.dataset.planet);
      if (!p) return;
      const lp = livePos(p);
      el.textContent = `${lp.sign} ${fmtDeg(lp.deg)}`;
    });
    document.querySelectorAll('.js-pada').forEach((el) => {
      const p = data.planets.find((x) => x.name === el.dataset.planet);
      if (p) el.textContent = livePos(p).pada;
    });
    document.querySelectorAll('.js-countdown').forEach((el) => { el.textContent = fmtDur(Number(el.dataset.end) - t); });
    document.querySelectorAll('.js-progress').forEach((el) => {
      const s = Number(el.dataset.start);
      const e = Number(el.dataset.end);
      el.style.width = `${Math.max(0, Math.min(100, ((t - s) / (e - s)) * 100)).toFixed(2)}%`;
    });
    document.querySelectorAll('#cpPadas .cp-pada').forEach((el) => {
      el.classList.toggle('is-now', t >= Number(el.dataset.start) && t < Number(el.dataset.end));
    });
    document.querySelectorAll('#cpMoonRows tr').forEach((row) => {
      const s = Number(row.dataset.start);
      const e = Number(row.dataset.end);
      row.classList.toggle('is-now', t >= s && t < e);
      row.classList.toggle('is-past', e <= t);
    });
  }

  function tick() {
    if (!data) return;
    const t = nowMs();
    $('cpLiveText').textContent = `LIVE \u00B7 ${timeSecFmt(loc.tz).format(t)} (${loc.tz.split('/').pop().replace('_', ' ')})`;
    updateLive();
    // move the Hora highlight when a new hora begins
    if (horas.length) {
      const idx = horas.findIndex((h) => t >= h.start && t < h.end);
      if (idx !== renderHoraNow.idx) renderHoraNow();
    }
    if (t >= refreshAt && Date.now() - lastFetchAt > 20000) loadData();
  }

  // ---- copy as text --------------------------------------------------------------------------------------------------------
  function buildText() {
    const t = nowMs();
    const lines = [];
    lines.push('Cosmic Yantra \u2014 Current Position');
    lines.push(`${fmtDT(t)} \u00B7 ${loc.name} (${loc.tz})`);
    lines.push('Sidereal \u00B7 Lahiri ayanamsa');
    lines.push('');
    data.planets.forEach((p) => {
      const lp = livePos(p);
      const r = p.retrograde && p.name !== 'Rahu' && p.name !== 'Ketu' ? ' (R)' : '';
      lines.push(`${p.name}${r}: ${lp.sign} ${fmtDeg(lp.deg)} \u2014 Nakshatra ${p.nakshatraNumber} ${p.nakshatra}, Pada ${lp.pada}`);
      lines.push(`   in this nakshatra: ${p.nakStart ? fmtDT(Date.parse(p.nakStart)) : '?'} \u2192 ${p.nakEnd ? fmtDT(Date.parse(p.nakEnd)) : '?'}`);
    });
    lines.push('');
    const cur = data.moon.stints.find((s) => s.current);
    lines.push(`Moon nakshatra now: ${cur.number} ${cur.name} (lord ${cur.lord}) until ${fmtDT(Date.parse(cur.end))}`);
    if (horas.length) {
      const h = horas.find((x) => t >= x.start && t < x.end);
      if (h) lines.push(`Hora now: ${h.lord} (${fmtTime(h.start)} \u2013 ${fmtTime(h.end)})`);
    }
    return lines.join('\n');
  }
  function copyText() {
    if (!data) return;
    const text = buildText();
    const done = () => { $('cpCopy').textContent = 'Copied \u2713'; setTimeout(() => { $('cpCopy').textContent = 'Copy as text'; }, 1800); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
    } else fallbackCopy(text, done);
  }
  function fallbackCopy(text, done) {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); done(); } catch (e) { /* ignore */ }
    document.body.removeChild(ta);
  }

  // ---- boot --------------------------------------------------------------------------------------------------------------------
  function boot() {
    if (window.__cosmicCurrentBooted) return;
    window.__cosmicCurrentBooted = true;
    updateHeaderClock();
    setInterval(updateHeaderClock, 1000);
    loadLocation();
    initLocationUI();
    renderLocationBar();

    const tip = $('cpTip');
    chakra = CC.create($('cpCanvas'), {
      onSelect: (name) => selectPlanet(name, true),
      tooltip: (name, x, y) => {
        if (!name || !data) { tip.hidden = true; return; }
        const p = data.planets.find((q) => q.name === name);
        const lp = livePos(p);
        tip.innerHTML = `<b>${esc(name)}</b> \u00B7 ${lp.sign} ${fmtDeg(lp.deg)}<br>#${p.nakshatraNumber} ${esc(p.nakshatra)} \u00B7 pada ${lp.pada}`;
        tip.style.left = `${Math.min(x + 14, $('cpStage').clientWidth - 190)}px`;
        tip.style.top = `${y + 14}px`;
        tip.hidden = false;
      },
    });
    $('cpMode3d').addEventListener('click', () => { chakra.setMode3d(true); $('cpMode3d').classList.add('toggle__opt--active'); $('cpModeFlat').classList.remove('toggle__opt--active'); });
    $('cpModeFlat').addEventListener('click', () => { chakra.setMode3d(false); $('cpModeFlat').classList.add('toggle__opt--active'); $('cpMode3d').classList.remove('toggle__opt--active'); });
    $('cpReset').addEventListener('click', () => chakra.resetView());
    $('cpCopy').addEventListener('click', copyText);
    if (window.innerWidth < 600) $('cpModeFlat').click();   // flat is easier to read on a phone

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && Date.now() - lastFetchAt > 60000) loadData();
    });
    setInterval(tick, 1000);
    loadData();
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
