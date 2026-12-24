// cosmic-chakra.js — the live "Cosmic Chakra": a geocentric sidereal wheel.
//   outer ring  : the 27 nakshatras
//   middle ring : the 12 rashis
//   inside      : the nine grahas on concentric orbits, each at its TRUE sidereal longitude
// Earth sits at the centre. Zero degrees Aries is at 9 o'clock and longitude increases
// counter-clockwise (the standard astrological wheel, and the real direction the planets move
// when seen from above the ecliptic). The wheel can be tilted into a 3D view and rotated by
// dragging. Positions are extrapolated every frame from each planet's speed, so you can watch
// the Moon, Sun and the fast planets creep along between data refreshes.
//
// No libraries. Rendering is a pure function (renderWheel) so it can also be tested headlessly.
(function () {
  const TAU = Math.PI * 2;
  const RAD = Math.PI / 180;
  const NAK_SPAN = 360 / 27;

  const NAK_FULL = ['Ashwini', 'Bharani', 'Krittika', 'Rohini', 'Mrigashira', 'Ardra', 'Punarvasu', 'Pushya', 'Ashlesha',
    'Magha', 'Purva Phalguni', 'Uttara Phalguni', 'Hasta', 'Chitra', 'Swati', 'Vishakha', 'Anuradha', 'Jyeshtha',
    'Mula', 'Purva Ashadha', 'Uttara Ashadha', 'Shravana', 'Dhanishta', 'Shatabhisha', 'Purva Bhadrapada', 'Uttara Bhadrapada', 'Revati'];
  const NAK_SHORT = ['Ashwini', 'Bharani', 'Krittika', 'Rohini', 'Mrigashira', 'Ardra', 'Punarvasu', 'Pushya', 'Ashlesha',
    'Magha', 'P.Phalguni', 'U.Phalguni', 'Hasta', 'Chitra', 'Swati', 'Vishakha', 'Anuradha', 'Jyeshtha',
    'Mula', 'P.Ashadha', 'U.Ashadha', 'Shravana', 'Dhanishta', 'Shatabhisha', 'P.Bhadra', 'U.Bhadra', 'Revati'];
  const SIGNS = ['Aries', 'Taurus', 'Gemini', 'Cancer', 'Leo', 'Virgo', 'Libra', 'Scorpio', 'Sagittarius', 'Capricorn', 'Aquarius', 'Pisces'];

  // orbit = fraction of the wheel radius; trail = days of recent path drawn behind the planet
  const PLANETS = {
    Moon:    { abbr: 'Mo', color: '#E8EEF8', r: 9,  orbit: 0.16, trail: 2 },
    Mercury: { abbr: 'Me', color: '#6FD1A0', r: 7,  orbit: 0.24, trail: 9 },
    Venus:   { abbr: 'Ve', color: '#F3C6E3', r: 8,  orbit: 0.32, trail: 12 },
    Sun:     { abbr: 'Su', color: '#F6C453', r: 11, orbit: 0.40, trail: 14 },
    Mars:    { abbr: 'Ma', color: '#E5604F', r: 8,  orbit: 0.47, trail: 24 },
    Jupiter: { abbr: 'Ju', color: '#EBB96A', r: 10, orbit: 0.54, trail: 70 },
    Saturn:  { abbr: 'Sa', color: '#9FB2D6', r: 9,  orbit: 0.61, trail: 100 },
    Rahu:    { abbr: 'Ra', color: '#A98BE8', r: 8,  orbit: 0.68, trail: 140 },
    Ketu:    { abbr: 'Ke', color: '#D39A66', r: 8,  orbit: 0.68, trail: 140 },
  };
  const DRAW_ORDER_BASE = ['Moon', 'Mercury', 'Venus', 'Sun', 'Mars', 'Jupiter', 'Saturn', 'Rahu', 'Ketu'];

  const RING = { nakOuter: 1.0, nakInner: 0.84, rashiInner: 0.725 };

  function norm360(x) { const v = x % 360; return v < 0 ? v + 360 : v; }

  function hexToRgba(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }
  function lighten(hex, amt) {
    const n = parseInt(hex.slice(1), 16);
    const f = (c) => Math.min(255, Math.round(c + (255 - c) * amt));
    return `rgb(${f((n >> 16) & 255)},${f((n >> 8) & 255)},${f(n & 255)})`;
  }
  function darken(hex, amt) {
    const n = parseInt(hex.slice(1), 16);
    const f = (c) => Math.round(c * (1 - amt));
    return `rgb(${f((n >> 16) & 255)},${f((n >> 8) & 255)},${f(n & 255)})`;
  }

  // deterministic star field
  function makeStars(count) {
    const out = [];
    let s = 1337;
    const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    for (let i = 0; i < count; i++) out.push({ x: rnd(), y: rnd(), r: 0.4 + rnd() * 1.1, p: rnd() * TAU, sp: 0.5 + rnd() * 1.5 });
    return out;
  }
  const STARS = makeStars(110);

  /**
   * Pure renderer.
   * state = { planets: [{name, lon, retro}], selected, rot (rad), tilt (rad), hover }
   * returns hit-test info: [{name, x, y, r}] for the drawn planet orbs.
   */
  function renderWheel(ctx, w, h, state, timeSec) {
    const tilt = state.tilt;
    const cosT = Math.cos(tilt);
    const sinT = Math.sin(tilt);
    const lift = 15 * sinT;                      // how far planets float above the plane
    const R = Math.max(60, Math.min(w * 0.465, (h * 0.5 - 24 - lift) / Math.max(cosT, 0.34)));
    const cx = w / 2;
    const cy = h / 2 + lift * 0.35;
    const showNames = R > 215;
    const sc = R / 320;                          // general size scale

    ctx.clearRect(0, 0, w, h);

    // ---- backdrop: soft glow + twinkling stars (screen space)
    const bg = ctx.createRadialGradient(cx, cy, R * 0.1, cx, cy, Math.max(w, h) * 0.75);
    bg.addColorStop(0, 'rgba(36,30,58,0.55)');
    bg.addColorStop(0.5, 'rgba(18,20,34,0.35)');
    bg.addColorStop(1, 'rgba(11,14,20,0)');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    STARS.forEach((s) => {
      const a = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(timeSec * s.sp + s.p));
      ctx.fillStyle = `rgba(232,199,126,${a * 0.7})`;
      ctx.beginPath();
      ctx.arc(s.x * w, s.y * h, s.r, 0, TAU);
      ctx.fill();
    });

    // ---- helpers in plane space (y is flattened by cosT)
    const angOf = (lon) => -(Math.PI + lon * RAD + state.rot);   // canvas angle for a longitude
    const planePt = (lon, rad) => {
      const a = angOf(lon);
      return [Math.cos(a) * rad, Math.sin(a) * rad];
    };
    const screenOf = (px, py, z) => [cx + px, cy + py * cosT - (z || 0)];

    // which nakshatra each planet occupies (for highlighting)
    const occupied = {};
    state.planets.forEach((p) => {
      const i = Math.floor(norm360(p.lon) / NAK_SPAN);
      (occupied[i] = occupied[i] || []).push(p.name);
    });

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, cosT);

    // disc shadow/thickness for the 3D feel
    if (sinT > 0.05) {
      ctx.save();
      ctx.translate(0, 9 / Math.max(cosT, 0.34));
      ctx.beginPath();
      ctx.arc(0, 0, R, 0, TAU);
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fill();
      ctx.restore();
    }

    // outer glow ring
    const glow = ctx.createRadialGradient(0, 0, R * 0.9, 0, 0, R * 1.12);
    glow.addColorStop(0, 'rgba(201,164,106,0.16)');
    glow.addColorStop(1, 'rgba(201,164,106,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, R * 1.12, 0, TAU);
    ctx.fill();

    // body of the wheel
    const body = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
    body.addColorStop(0, '#171B2E');
    body.addColorStop(0.7, '#10131F');
    body.addColorStop(1, '#0D1019');
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.arc(0, 0, R, 0, TAU);
    ctx.fill();

    // sector painter
    const sector = (lon0, lon1, r0, r1) => {
      const a0 = angOf(lon0);
      const a1 = angOf(lon1);
      ctx.beginPath();
      ctx.arc(0, 0, r1, a0, a1, true);
      ctx.arc(0, 0, r0, a1, a0, false);
      ctx.closePath();
    };

    // ---- nakshatra ring
    for (let i = 0; i < 27; i++) {
      const l0 = i * NAK_SPAN;
      const l1 = l0 + NAK_SPAN;
      sector(l0, l1, R * RING.nakInner, R * RING.nakOuter);
      ctx.fillStyle = i % 2 === 0 ? 'rgba(201,164,106,0.075)' : 'rgba(201,164,106,0.035)';
      ctx.fill();
      const who = occupied[i];
      if (who) {
        const moonHere = who.indexOf('Moon') !== -1;
        const pulse = 0.5 + 0.5 * Math.sin(timeSec * 2.2);
        who.forEach((name) => {
          sector(l0, l1, R * RING.nakInner, R * RING.nakOuter);
          ctx.fillStyle = hexToRgba(PLANETS[name].color, name === 'Moon' ? 0.2 + 0.12 * pulse : 0.13);
          ctx.fill();
        });
        if (moonHere) {
          sector(l0, l1, R * RING.nakInner, R * RING.nakOuter);
          ctx.strokeStyle = `rgba(232,238,248,${0.55 + 0.35 * pulse})`;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      }
    }
    // nakshatra dividers
    ctx.strokeStyle = 'rgba(201,164,106,0.28)';
    ctx.lineWidth = 0.8;
    for (let i = 0; i < 27; i++) {
      const [x0, y0] = planePt(i * NAK_SPAN, R * RING.nakInner);
      const [x1, y1] = planePt(i * NAK_SPAN, R * RING.nakOuter);
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    }

    // nakshatra labels
    const nakFont = Math.max(7, 9.2 * sc);
    for (let i = 0; i < 27; i++) {
      const mid = i * NAK_SPAN + NAK_SPAN / 2;
      const a = angOf(mid);
      const bottomHalf = Math.sin(a) > 0;
      const rot = bottomHalf ? a - Math.PI / 2 : a + Math.PI / 2;
      const occ = !!occupied[i];
      ctx.save();
      const rr = R * (showNames ? 0.915 : 0.92);
      ctx.translate(Math.cos(a) * rr, Math.sin(a) * rr);
      ctx.rotate(rot);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = occ ? '#F1DDAA' : 'rgba(232,230,224,0.78)';
      ctx.font = `${occ ? 600 : 500} ${nakFont}px 'IBM Plex Mono', monospace`;
      if (showNames) {
        // outer line: name, inner line: number
        const off = bottomHalf ? 1 : -1;
        ctx.fillText(NAK_SHORT[i], 0, off * nakFont * 0.55);
        ctx.fillStyle = occ ? '#FFF1C8' : 'rgba(201,164,106,0.85)';
        ctx.font = `600 ${nakFont * 1.05}px 'IBM Plex Mono', monospace`;
        ctx.fillText(String(i + 1), 0, -off * nakFont * 0.7);
      } else {
        ctx.font = `600 ${nakFont}px 'IBM Plex Mono', monospace`;
        ctx.fillText(String(i + 1), 0, 0);
      }
      ctx.restore();
    }

    // ---- rashi ring
    for (let i = 0; i < 12; i++) {
      const l0 = i * 30;
      sector(l0, l0 + 30, R * RING.rashiInner, R * RING.nakInner);
      ctx.fillStyle = i % 2 === 0 ? 'rgba(120,110,170,0.10)' : 'rgba(120,110,170,0.05)';
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(201,164,106,0.4)';
    ctx.lineWidth = 1;
    for (let i = 0; i < 12; i++) {
      const [x0, y0] = planePt(i * 30, R * RING.rashiInner);
      const [x1, y1] = planePt(i * 30, R * RING.nakInner);
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    }
    const rashiFont = Math.max(7.5, 10.5 * sc);
    for (let i = 0; i < 12; i++) {
      const a = angOf(i * 30 + 15);
      const bottomHalf = Math.sin(a) > 0;
      const rot = bottomHalf ? a - Math.PI / 2 : a + Math.PI / 2;
      ctx.save();
      const rr = R * (RING.rashiInner + RING.nakInner) / 2;
      ctx.translate(Math.cos(a) * rr, Math.sin(a) * rr);
      ctx.rotate(rot);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(190,180,235,0.9)';
      ctx.font = `600 ${rashiFont}px 'Cinzel', serif`;
      ctx.fillText(R > 190 ? SIGNS[i].toUpperCase() : SIGNS[i].slice(0, 3).toUpperCase(), 0, 0);
      ctx.restore();
    }
    // degree ticks on the inner edge of the rashi ring
    ctx.strokeStyle = 'rgba(201,164,106,0.35)';
    for (let d = 0; d < 360; d += 5) {
      const len = d % 10 === 0 ? 0.018 : 0.009;
      const [x0, y0] = planePt(d, R * RING.rashiInner);
      const [x1, y1] = planePt(d, R * (RING.rashiInner + len));
      ctx.lineWidth = d % 30 === 0 ? 1.2 : 0.6;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    }
    // ring outlines
    ctx.strokeStyle = 'rgba(201,164,106,0.55)';
    ctx.lineWidth = 1.2;
    [RING.nakOuter, RING.nakInner, RING.rashiInner].forEach((f) => {
      ctx.beginPath(); ctx.arc(0, 0, R * f, 0, TAU); ctx.stroke();
    });

    // ---- orbits
    const orbitSet = ['Moon', 'Mercury', 'Venus', 'Sun', 'Mars', 'Jupiter', 'Saturn', 'Rahu'];
    orbitSet.forEach((n) => {
      const orb = PLANETS[n].orbit;
      ctx.strokeStyle = n === 'Rahu' ? 'rgba(169,139,232,0.22)' : 'rgba(232,199,126,0.12)';
      ctx.lineWidth = 0.9;
      ctx.setLineDash(n === 'Rahu' ? [3, 5] : []);
      ctx.beginPath(); ctx.arc(0, 0, R * orb, 0, TAU); ctx.stroke();
      ctx.setLineDash([]);
    });

    // Rahu-Ketu axis
    const rahu = state.planets.find((p) => p.name === 'Rahu');
    if (rahu) {
      const [ax, ay] = planePt(rahu.lon, R * 0.68);
      const [bx, by] = planePt(rahu.lon + 180, R * 0.68);
      ctx.strokeStyle = 'rgba(169,139,232,0.4)';
      ctx.setLineDash([6, 6]);
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
      ctx.setLineDash([]);
    }

    // rays from each orbit out to the nakshatra ring + trails
    state.planets.forEach((p) => {
      const meta = PLANETS[p.name];
      if (!meta) return;
      const isSel = state.selected === p.name;
      const [x0, y0] = planePt(p.lon, R * meta.orbit);
      const [x1, y1] = planePt(p.lon, R * RING.nakInner);
      ctx.strokeStyle = hexToRgba(meta.color, isSel ? 0.7 : 0.2);
      ctx.lineWidth = isSel ? 1.6 : 0.8;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();

      // pointer wedge on the nakshatra ring inner edge
      const a = angOf(p.lon);
      const [tx, ty] = planePt(p.lon, R * RING.nakInner);
      const wedge = 7 * sc + (isSel ? 2 : 0);
      ctx.fillStyle = hexToRgba(meta.color, 0.95);
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(tx - Math.cos(a) * wedge + Math.cos(a + Math.PI / 2) * wedge * 0.45, ty - Math.sin(a) * wedge + Math.sin(a + Math.PI / 2) * wedge * 0.45);
      ctx.lineTo(tx - Math.cos(a) * wedge - Math.cos(a + Math.PI / 2) * wedge * 0.45, ty - Math.sin(a) * wedge - Math.sin(a + Math.PI / 2) * wedge * 0.45);
      ctx.closePath();
      ctx.fill();

      // trail along the orbit, behind the direction of travel
      const speed = p.speed || 0;
      const arc = Math.max(1.5, Math.min(40, Math.abs(speed) * meta.trail));
      const dirSign = speed >= 0 ? 1 : -1;
      const steps = 14;
      ctx.lineCap = 'round';
      for (let s = 0; s < steps; s++) {
        const f0 = s / steps;
        const f1 = (s + 1) / steps;
        const [sx0, sy0] = planePt(p.lon - dirSign * arc * f0, R * meta.orbit);
        const [sx1, sy1] = planePt(p.lon - dirSign * arc * f1, R * meta.orbit);
        ctx.strokeStyle = hexToRgba(meta.color, 0.65 * (1 - f0));
        ctx.lineWidth = Math.max(1, 2.6 * sc) * (1 - f0 * 0.6);
        ctx.beginPath(); ctx.moveTo(sx0, sy0); ctx.lineTo(sx1, sy1); ctx.stroke();
      }
      ctx.lineCap = 'butt';
    });

    // Earth at the centre
    const earth = ctx.createRadialGradient(-2 * sc, -2 * sc, 1, 0, 0, 9 * sc);
    earth.addColorStop(0, '#9FD6FF');
    earth.addColorStop(0.55, '#3C7FC4');
    earth.addColorStop(1, '#1B3A66');
    ctx.fillStyle = earth;
    ctx.beginPath(); ctx.arc(0, 0, 8 * sc, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(159,214,255,0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(0, 0, 12 * sc, 0, TAU); ctx.stroke();

    // shadows of the planets on the plane (drawn in plane space, flattened by the scale)
    state.planets.forEach((p) => {
      const meta = PLANETS[p.name];
      if (!meta || sinT < 0.08) return;
      const [px, py] = planePt(p.lon, R * meta.orbit);
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath(); ctx.ellipse(px, py, meta.r * sc * 1.05, meta.r * sc * 0.7, 0, 0, TAU); ctx.fill();
    });

    ctx.restore(); // back to screen space

    // ---- planet orbs (screen space), far ones first
    const drawList = state.planets
      .filter((p) => PLANETS[p.name])
      .map((p) => {
        const meta = PLANETS[p.name];
        const [px, py] = planePt(p.lon, R * meta.orbit);
        return { p, meta, px, py };
      })
      .sort((a, b) => a.py - b.py);

    const sun = state.planets.find((p) => p.name === 'Sun');
    const hits = [];
    drawList.forEach(({ p, meta, px, py }) => {
      const depth = 1 + 0.12 * (py / R) * sinT;
      const rad = meta.r * sc * depth;
      const [sx, sy] = screenOf(px, py, lift);
      const isSel = state.selected === p.name;
      const isHover = state.hover === p.name;

      // stem from the plane up to the floating orb
      if (sinT > 0.08) {
        const [bx, by] = screenOf(px, py, 0);
        ctx.strokeStyle = hexToRgba(meta.color, 0.28);
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(sx, sy); ctx.stroke();
      }

      // halo
      const haloR = rad * (p.name === 'Sun' ? 4.2 : 2.6) * (isSel ? 1.25 : 1);
      const halo = ctx.createRadialGradient(sx, sy, rad * 0.4, sx, sy, haloR);
      halo.addColorStop(0, hexToRgba(meta.color, p.name === 'Sun' ? 0.55 : 0.34));
      halo.addColorStop(1, hexToRgba(meta.color, 0));
      ctx.fillStyle = halo;
      ctx.beginPath(); ctx.arc(sx, sy, haloR, 0, TAU); ctx.fill();

      // sun rays
      if (p.name === 'Sun') {
        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(timeSec * 0.15);
        ctx.strokeStyle = hexToRgba(meta.color, 0.5);
        ctx.lineWidth = 1.2;
        for (let k = 0; k < 12; k++) {
          const a = (k / 12) * TAU;
          const r0 = rad * 1.25;
          const r1 = rad * (k % 2 ? 1.65 : 1.95);
          ctx.beginPath(); ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0); ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1); ctx.stroke();
        }
        ctx.restore();
      }

      // orb body
      if (p.name === 'Moon' && sun) {
        drawMoon(ctx, sx, sy, rad, norm360(p.lon - sun.lon));
      } else {
        const g = ctx.createRadialGradient(sx - rad * 0.35, sy - rad * 0.4, rad * 0.1, sx, sy, rad);
        g.addColorStop(0, lighten(meta.color, 0.65));
        g.addColorStop(0.5, meta.color);
        g.addColorStop(1, darken(meta.color, 0.55));
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(sx, sy, rad, 0, TAU); ctx.fill();
      }
      // Saturn's ring
      if (p.name === 'Saturn') {
        ctx.strokeStyle = 'rgba(214,224,245,0.8)';
        ctx.lineWidth = Math.max(1, 1.6 * sc);
        ctx.beginPath(); ctx.ellipse(sx, sy, rad * 1.75, rad * 0.55, -0.35, 0, TAU); ctx.stroke();
      }

      // selection / hover ring
      if (isSel || isHover) {
        const pulse = 0.5 + 0.5 * Math.sin(timeSec * 3);
        ctx.strokeStyle = hexToRgba(meta.color, isSel ? 0.9 : 0.6);
        ctx.lineWidth = isSel ? 1.8 : 1.2;
        ctx.beginPath(); ctx.arc(sx, sy, rad + 5 + (isSel ? 2.5 * pulse : 0), 0, TAU); ctx.stroke();
      }

      // abbreviation label
      ctx.fillStyle = p.name === 'Moon' ? '#1B2133' : 'rgba(10,12,20,0.88)';
      ctx.font = `700 ${Math.max(7, rad * 0.95)}px 'IBM Plex Mono', monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (rad >= 7.5 * sc * 0.9) ctx.fillText(meta.abbr, sx, sy + 0.5);
      // retrograde badge
      if (p.retro && p.name !== 'Rahu' && p.name !== 'Ketu') {
        ctx.fillStyle = '#E26B73';
        ctx.font = `700 ${Math.max(8, 10 * sc)}px 'Inter', sans-serif`;
        ctx.fillText('\u211E', sx + rad + 5, sy - rad * 0.8);
      }

      hits.push({ name: p.name, x: sx, y: sy, r: Math.max(rad, 9) + 5 });
    });

    // caption for the selected planet
    const selP = state.planets.find((p) => p.name === state.selected);
    if (selP && PLANETS[selP.name]) {
      const nakIdx = Math.floor(norm360(selP.lon) / NAK_SPAN);
      const label = `${selP.name}  ·  #${nakIdx + 1} ${NAK_FULL[nakIdx]}`;
      ctx.font = `600 ${Math.max(10, 11.5 * Math.min(1, sc + 0.25))}px 'IBM Plex Mono', monospace`;
      const tw = ctx.measureText(label).width + 22;
      const bx = Math.min(w - tw - 8, Math.max(8, cx - tw / 2));
      const by = h - 30;
      ctx.fillStyle = 'rgba(14,17,28,0.88)';
      ctx.strokeStyle = hexToRgba(PLANETS[selP.name].color, 0.7);
      ctx.lineWidth = 1;
      roundRect(ctx, bx, by, tw, 22, 4);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#EDE6D3';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, bx + tw / 2, by + 11.5);
    }

    return hits;
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // Moon orb with its real phase (elongation 0 = new, 180 = full; waxing lit on the right)
  function drawMoon(ctx, x, y, r, elong) {
    ctx.save();
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.clip();
    ctx.fillStyle = '#262C40';
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
    const waxing = elong <= 180;
    const e = (waxing ? elong : 360 - elong) * RAD;      // 0..pi
    const flip = waxing ? 1 : -1;
    const lit = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r);
    lit.addColorStop(0, '#FFFFFF');
    lit.addColorStop(1, '#C9D2E6');
    ctx.fillStyle = lit;
    // lit half
    ctx.beginPath();
    ctx.arc(x, y, r, -Math.PI / 2, Math.PI / 2, flip < 0);
    ctx.closePath();
    ctx.fill();
    const rx = Math.abs(Math.cos(e)) * r;
    ctx.beginPath();
    ctx.ellipse(x, y, Math.max(0.01, rx), r, 0, 0, TAU);
    ctx.fillStyle = Math.cos(e) >= 0 ? '#262C40' : lit;
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = 'rgba(232,238,248,0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.stroke();
  }

  // ------------------------------------------------------------------------------------------
  // Interactive controller (DOM)
  // ------------------------------------------------------------------------------------------
  function create(canvas, opts) {
    const options = Object.assign({ onSelect: null, tooltip: null }, opts || {});
    const ctx = canvas.getContext('2d');
    if (!ctx) return { setData() {}, select() {}, setMode3d() {}, resetView() {}, resize() {}, destroy() {} };   // very old browsers
    const state = {
      planets: [],
      selected: 'Moon',
      hover: null,
      rot: 0,
      tilt: 52 * RAD,
      targetTilt: 52 * RAD,
    };
    let dataMs = 0;
    let offsetMs = 0;
    let dpr = 1;
    let cssW = 600;
    let cssH = 480;
    let mode3d = true;
    let rafId = 0;
    let hits = [];
    let raw = [];
    let drag = null;

    function nowMs() { return Date.now() + offsetMs; }

    function resize() {
      const rect = canvas.parentElement.getBoundingClientRect();
      cssW = Math.max(280, Math.floor(rect.width));
      cssH = mode3d ? Math.round(Math.min(640, Math.max(300, cssW * 0.8))) : Math.round(Math.min(760, cssW * 0.98));
      dpr = Math.min(2.5, window.devicePixelRatio || 1);
      canvas.style.width = cssW + 'px';
      canvas.style.height = cssH + 'px';
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }

    function extrapolated() {
      const dtDays = (nowMs() - dataMs) / 86400000;
      return raw.map((p) => ({
        name: p.name,
        lon: norm360(p.longitude + p.speed * dtDays),
        speed: p.speed,
        retro: p.retrograde,
      }));
    }

    let lastPaint = 0;
    function frame(ts) {
      rafId = requestAnimationFrame(frame);
      if (ts - lastPaint < 32) return;            // ~30 fps is plenty and kinder to phone batteries
      lastPaint = ts;
      // ease tilt toward target
      const d = state.targetTilt - state.tilt;
      if (Math.abs(d) > 0.0005) state.tilt += d * 0.14; else state.tilt = state.targetTilt;
      if (raw.length) {
        state.planets = extrapolated();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        hits = renderWheel(ctx, cssW, cssH, state, ts / 1000);
      }
    }

    function pointerPos(ev) {
      const r = canvas.getBoundingClientRect();
      return { x: ev.clientX - r.left, y: ev.clientY - r.top };
    }
    function hitAt(pos) {
      let best = null;
      let bestD = 1e9;
      hits.forEach((h) => {
        const d = Math.hypot(h.x - pos.x, h.y - pos.y);
        if (d <= h.r && d < bestD) { best = h; bestD = d; }
      });
      return best;
    }

    canvas.addEventListener('pointerdown', (ev) => {
      try { canvas.setPointerCapture(ev.pointerId); } catch (e) { /* not supported for this pointer */ }
      const pos = pointerPos(ev);
      drag = { x: pos.x, y: pos.y, rot: state.rot, tilt: state.targetTilt, moved: false, touch: ev.pointerType === 'touch' };
    });
    canvas.addEventListener('pointermove', (ev) => {
      const pos = pointerPos(ev);
      if (drag) {
        const dx = pos.x - drag.x;
        const dy = pos.y - drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
        if (drag.moved) {
          state.rot = drag.rot - dx * 0.008;
          if (mode3d && !drag.touch) {
            state.targetTilt = Math.max(24 * RAD, Math.min(72 * RAD, drag.tilt + dy * 0.006));
            state.tilt = state.targetTilt;
          }
          hideTip();
        }
        return;
      }
      const h = hitAt(pos);
      state.hover = h ? h.name : null;
      canvas.style.cursor = h ? 'pointer' : 'grab';
      if (h && options.tooltip) options.tooltip(h.name, pos.x, pos.y); else hideTip();
    });
    canvas.addEventListener('pointerup', (ev) => {
      if (drag && !drag.moved) {
        const h = hitAt(pointerPos(ev));
        if (h) { state.selected = h.name; if (options.onSelect) options.onSelect(h.name); }
      }
      drag = null;
    });
    canvas.addEventListener('pointerleave', () => { state.hover = null; hideTip(); });
    canvas.addEventListener('dblclick', () => { state.rot = 0; });
    function hideTip() { if (options.tooltip) options.tooltip(null); }

    window.addEventListener('resize', resize);
    resize();
    rafId = requestAnimationFrame(frame);

    return {
      setData(planets, utcInstantMs, serverOffsetMs) {
        raw = planets.map((p) => ({ name: p.name, longitude: p.longitude, speed: p.speed, retrograde: p.retrograde }));
        dataMs = utcInstantMs;
        offsetMs = serverOffsetMs || 0;
      },
      select(name) { state.selected = name; },
      setMode3d(on) {
        mode3d = !!on;
        state.targetTilt = mode3d ? 52 * RAD : 0;
        resize();
      },
      resetView() { state.rot = 0; state.targetTilt = mode3d ? 52 * RAD : 0; },
      resize,
      destroy() { cancelAnimationFrame(rafId); window.removeEventListener('resize', resize); },
    };
  }

  window.CosmicChakra = { create, renderWheel, drawMoon, PLANETS, NAK_FULL, SIGNS, NAK_SPAN };
})();
