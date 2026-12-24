// current-position.js — POST { lat, lon, utcISO? } -> everything the "Current Position"
// page needs in one call:
//   * the nine grahas right now (sidereal, Lahiri) with sign, degree, nakshatra number/pada,
//     and the exact moment each planet entered / will leave its current nakshatra
//   * the Moon's nakshatra sequence (previous, current, next few) with pada timings
//   * sunrise / sunset for the given place — the client builds the day's Hora table from these
//
// Positions come from the same formulas as vedic-core.js (so this page always agrees with the
// Transit Dashboard); the start/end times are found by stepping + bisection, not by daily scans,
// so they are accurate to about a minute even for the fast-moving Moon.
const Astronomy = require('astronomy-engine');
const { computeChart, NAKSHATRAS, norm360 } = require('./lib/vedic-core');

const DAY_MS = 86400000;
const NAK_SPAN = 360 / 27;       // 13°20'
const PADA_SPAN = NAK_SPAN / 4;  // 3°20'
const SIGN_SPAN = 30;

// ---- mirrors vedic-core.js exactly (kept in sync on purpose) -------------------------------
function lahiriAyanamsa(jdTT) {
  const T = (jdTT - 2451545.0) / 36525;
  return 23.85686111 + 1.396971 * T;
}
function meanNodeLongitude(jdTT) {
  const T = (jdTT - 2451545.0) / 36525;
  const omega = 125.0445479 - 1934.1362891 * T + 0.0020754 * T * T + (T ** 3) / 467441 - (T ** 4) / 60616000;
  return norm360(omega);
}
function tropicalLon(name, astroTime) {
  if (name === 'Sun') return Astronomy.SunPosition(astroTime).elon;
  if (name === 'Moon') return Astronomy.EclipticGeoMoon(astroTime).lon;
  return Astronomy.Ecliptic(Astronomy.GeoVector(name, astroTime, true)).elon;
}
function siderealLon(name, ms) {
  const t = Astronomy.MakeTime(new Date(ms));
  const jdTT = t.tt + 2451545.0;
  const ay = lahiriAyanamsa(jdTT);
  if (name === 'Rahu') return norm360(meanNodeLongitude(jdTT) - ay);
  if (name === 'Ketu') return norm360(norm360(meanNodeLongitude(jdTT) - ay) + 180);
  return norm360(tropicalLon(name, t) - ay);
}
// ------------------------------------------------------------------------------------------------

// Safe upper bounds on apparent speed (deg/day) and how far we're willing to search (days).
const LIMITS = {
  Sun:     { speed: 1.05, horizon: 60 },
  Moon:    { speed: 15.5, horizon: 5 },
  Mercury: { speed: 2.4,  horizon: 250 },
  Venus:   { speed: 1.4,  horizon: 400 },
  Mars:    { speed: 0.85, horizon: 900 },
  Jupiter: { speed: 0.27, horizon: 1600 },
  Saturn:  { speed: 0.16, horizon: 3200 },
  Rahu:    { speed: 0.07, horizon: 1100 },
  Ketu:    { speed: 0.07, horizon: 1100 },
};

/**
 * Find the nearest moment (searching forward if dir=+1, backward if dir=-1) at which the
 * planet leaves the "bucket" (nakshatra / pada / sign span) it occupies at fromMs.
 * Steps are sized from the distance to the nearest boundary, so a slow planet far from an edge
 * is skipped across quickly while one near an edge is sampled finely; the exact instant is then
 * pinned down by bisection (~20 s). Returns epoch ms, or null if not found within the horizon.
 */
function findEdge(name, fromMs, dir, span) {
  const { speed, horizon } = LIMITS[name];
  const startBucket = Math.floor(siderealLon(name, fromMs) / span);
  const limitMs = fromMs + dir * horizon * DAY_MS;
  const minStepMs = (name === 'Moon' ? 10 : 90) * 60000;
  let same = fromMs;
  let t = fromMs;
  for (let guard = 0; guard < 30000; guard++) {
    const lon = siderealLon(name, t);
    if (Math.floor(lon / span) !== startBucket) {
      let a = same;
      let b = t;
      while (Math.abs(b - a) > 20000) {
        const mid = Math.round((a + b) / 2);
        if (Math.floor(siderealLon(name, mid) / span) === startBucket) a = mid; else b = mid;
      }
      return Math.round((a + b) / 2);
    }
    same = t;
    const pos = lon % span;
    const dist = Math.min(pos, span - pos);
    t += dir * Math.max(minStepMs, 0.5 * (dist / speed) * DAY_MS);
    if ((dir > 0 && t > limitMs) || (dir < 0 && t < limitMs)) return null;
  }
  return null;
}

function nakIndexAt(name, ms) { return Math.floor(siderealLon(name, ms) / NAK_SPAN); }

function nakStint(name, atMs) {
  return {
    index: nakIndexAt(name, atMs),
    start: findEdge(name, atMs, -1, NAK_SPAN),
    end: findEdge(name, atMs, +1, NAK_SPAN),
  };
}

function speedPerDay(name, ms) {
  let d = siderealLon(name, ms + DAY_MS / 2) - siderealLon(name, ms - DAY_MS / 2);
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return d;
}

const iso = (ms) => (ms === null || ms === undefined ? null : new Date(ms).toISOString());

// Time at which the Moon's longitude has advanced `offsetDeg` past `baseLon`, inside [loMs, hiMs].
function moonTimeAtOffset(baseLon, offsetDeg, loMs, hiMs) {
  let a = loMs;
  let b = hiMs;
  while (b - a > 20000) {
    const mid = Math.round((a + b) / 2);
    if (norm360(siderealLon('Moon', mid) - baseLon) >= offsetDeg) b = mid; else a = mid;
  }
  return Math.round((a + b) / 2);
}

function buildMoon(nowMs) {
  const cur = nakStint('Moon', nowMs);
  const stints = [{ index: cur.index, start: cur.start, end: cur.end }];

  // previous two stints
  let boundary = cur.start;
  for (let i = 0; i < 2 && boundary; i++) {
    const probe = boundary - 60000;
    const start = findEdge('Moon', probe, -1, NAK_SPAN);
    stints.unshift({ index: nakIndexAt('Moon', probe), start, end: boundary });
    boundary = start;
  }
  // next three stints
  boundary = cur.end;
  for (let i = 0; i < 3 && boundary; i++) {
    const probe = boundary + 60000;
    const end = findEdge('Moon', probe, +1, NAK_SPAN);
    stints.push({ index: nakIndexAt('Moon', probe), start: boundary, end });
    boundary = end;
  }

  // pada timings inside the current nakshatra
  const baseLon = cur.index * NAK_SPAN;
  const padas = [];
  if (cur.start && cur.end) {
    const marks = [cur.start];
    for (let k = 1; k <= 3; k++) marks.push(moonTimeAtOffset(baseLon, k * PADA_SPAN, cur.start + 20000, cur.end - 1000));
    marks.push(cur.end);
    for (let k = 0; k < 4; k++) padas.push({ pada: k + 1, start: iso(marks[k]), end: iso(marks[k + 1]) });
  }

  return {
    stints: stints.map((s, i) => ({
      number: s.index + 1,
      name: NAKSHATRAS[s.index],
      lord: ['Ketu', 'Venus', 'Sun', 'Moon', 'Mars', 'Rahu', 'Jupiter', 'Saturn', 'Mercury'][s.index % 9],
      start: iso(s.start),
      end: iso(s.end),
      current: s.index === cur.index && s.start === cur.start,
    })),
    padas,
    signStart: iso(findEdge('Moon', nowMs, -1, SIGN_SPAN)),
    signEnd: iso(findEdge('Moon', nowMs, +1, SIGN_SPAN)),
  };
}

// Sunrise immediately before `nowMs`, the sunset after it, and the following sunrise.
function sunTimes(nowMs, lat, lon) {
  const observer = new Astronomy.Observer(lat, lon, 0);
  let probe = Astronomy.MakeTime(new Date(nowMs - 36 * 3600000));
  let prev = null;
  let next = null;
  for (let i = 0; i < 5; i++) {
    const r = Astronomy.SearchRiseSet('Sun', observer, +1, probe, 3);
    if (!r) return null;
    if (r.date.getTime() <= nowMs) { prev = r; probe = r.AddDays(0.05); } else { next = r; break; }
  }
  if (!prev || !next) return null;
  const set = Astronomy.SearchRiseSet('Sun', observer, -1, prev, 2);
  if (!set) return null;
  return { prevSunrise: prev.date.toISOString(), sunset: set.date.toISOString(), nextSunrise: next.date.toISOString() };
}

const ORDER = ['Sun', 'Moon', 'Mars', 'Mercury', 'Jupiter', 'Venus', 'Saturn', 'Rahu', 'Ketu'];

exports.handler = async (event) => {
  const headers = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Use POST.' }) };
  }
  try {
    const body = JSON.parse(event.body || '{}');
    const now = body.utcISO ? new Date(body.utcISO) : new Date();
    if (Number.isNaN(now.getTime())) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid utcISO datetime.' }) };
    }
    const nowMs = now.getTime();

    const chart = computeChart(now, 0, 0);
    const planets = ORDER.map((name) => {
      const p = chart.planets.find((x) => x.name === name);
      const stint = nakStint(name, nowMs);
      const nakIdx = stint.index;
      const prevName = stint.start ? NAKSHATRAS[nakIndexAt(name, stint.start - 5 * 60000)] : null;
      const nextName = stint.end ? NAKSHATRAS[nakIndexAt(name, stint.end + 5 * 60000)] : null;
      return {
        name,
        longitude: p.longitude,
        sign: p.sign,
        signIndex: p.signIndex,
        degreeInSign: p.degreeInSign,
        nakshatra: p.nakshatra,
        nakshatraNumber: nakIdx + 1,
        nakshatraPada: p.nakshatraPada,
        nakshatraLord: p.nakshatraLord,
        retrograde: p.retrograde,
        combust: p.combust,
        dignity: p.dignity,
        speed: Number(speedPerDay(name, nowMs).toFixed(5)),
        nakStart: iso(stint.start),
        nakEnd: iso(stint.end),
        prevNakshatra: prevName,
        nextNakshatra: nextName,
      };
    });

    const moon = buildMoon(nowMs);

    // Lunar phase from the Sun-Moon elongation (same in tropical and sidereal terms)
    const sun = planets.find((p) => p.name === 'Sun');
    const moonP = planets.find((p) => p.name === 'Moon');
    const elongation = norm360(moonP.longitude - sun.longitude);
    moon.elongation = elongation;
    moon.illumination = (1 - Math.cos(elongation * Math.PI / 180)) / 2;

    let sunBlock = null;
    let sunError = null;
    const lat = Number(body.lat);
    const lon = Number(body.lon);
    if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
      sunBlock = sunTimes(nowMs, lat, lon);
      if (!sunBlock) sunError = 'The Sun does not rise/set normally at this latitude today.';
    } else {
      sunError = 'No valid location supplied.';
    }

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        utcInstant: now.toISOString(),
        meta: { ayanamsa: chart.meta.ayanamsa, ayanamsaName: 'Lahiri (Chitrapaksha)' },
        planets,
        moon,
        sun: sunBlock,
        sunError,
      }),
    };
  } catch (err) {
    return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) };
  }
};

// exported for tests
exports._internals = { siderealLon, findEdge, nakStint };
