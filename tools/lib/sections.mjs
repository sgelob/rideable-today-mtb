// Pure geometry helpers for climb detection. No I/O, no dependencies.

const R = 6371000;
const rad = (x) => (x * Math.PI) / 180;

export function haversine(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Joins ways end to end, nearest unused end first, reversing ways as needed.
// A new piece starts when the nearest end is more than gapM away.
export function chainRoute(ways, gapM = 50) {
  const tag = (w) => w.nodes.map((n) => ({ lat: n.lat, lon: n.lon, wayId: w.id }));
  const unused = ways.filter((w) => w.nodes.length > 0).map(tag);
  const pieces = [];
  while (unused.length) {
    let piece = unused.shift();
    for (;;) {
      const head = piece[0];
      const tail = piece[piece.length - 1];
      let best = null;
      unused.forEach((w, i) => {
        const first = w[0];
        const last = w[w.length - 1];
        const cands = [
          { i, d: haversine(tail, first), where: "tail", rev: false },
          { i, d: haversine(tail, last), where: "tail", rev: true },
          { i, d: haversine(head, last), where: "head", rev: false },
          { i, d: haversine(head, first), where: "head", rev: true },
        ];
        for (const c of cands) if (!best || c.d < best.d) best = c;
      });
      if (!best || best.d > gapM) break;
      let w = unused.splice(best.i, 1)[0];
      if (best.rev) w = [...w].reverse();
      piece = best.where === "tail" ? [...piece, ...w] : [...w, ...piece];
    }
    pieces.push(piece);
  }
  return pieces;
}

// Points every stepM along the piece; d is cumulative metres from the start.
// The last point of the piece is always included.
export function resample(piece, stepM = 25) {
  if (!piece.length) return [];
  const out = [{ ...piece[0], d: 0 }];
  let walked = 0; // distance at the start of the current segment
  let next = stepM;
  for (let i = 1; i < piece.length; i++) {
    const a = piece[i - 1];
    const b = piece[i];
    const len = haversine(a, b);
    while (len > 0 && next < walked + len - 1e-9) {
      const t = (next - walked) / len;
      out.push({
        lat: a.lat + (b.lat - a.lat) * t,
        lon: a.lon + (b.lon - a.lon) * t,
        wayId: b.wayId,
        d: next,
      });
      next += stepM;
    }
    walked += len;
  }
  const last = piece[piece.length - 1];
  if (walked - out[out.length - 1].d > 1e-6) out.push({ ...last, d: walked });
  return out;
}

// Climbs are index ranges {start, end} into profile. Tracks the running low and
// the high since it; a climb closes when the descent from the high exceeds dip.
export function findClimbs(profile, { minGain = 60, dip = 10 } = {}) {
  const climbs = [];
  if (!profile.length) return climbs;
  const close = (low, high) => {
    if (profile[high].ele - profile[low].ele >= minGain) climbs.push({ start: low, end: high });
  };
  let low = 0;
  let high = 0;
  for (let i = 1; i < profile.length; i++) {
    const e = profile[i].ele;
    if (e >= profile[high].ele) {
      high = i;
    } else if (profile[high].ele - e > dip) {
      close(low, high);
      low = i;
      high = i;
    }
    if (e < profile[low].ele) {
      low = i;
      high = i;
    }
  }
  close(low, high);
  return climbs;
}

// Centred moving average of elevations over k samples (k odd). Endpoints
// average the neighbours that exist. Damps single-sample DEM noise.
export function smoothProfile(profile, k = 3) {
  const h = Math.floor(k / 2);
  return profile.map((s, i) => {
    let sum = 0;
    let n = 0;
    for (let j = Math.max(0, i - h); j <= Math.min(profile.length - 1, i + h); j++) {
      sum += profile[j].ele;
      n++;
    }
    return { ...s, ele: sum / n };
  });
}

function eleAt(profile, from, to, d) {
  for (let i = from + 1; i <= to; i++) {
    if (profile[i].d >= d) {
      const a = profile[i - 1];
      const b = profile[i];
      const span = b.d - a.d;
      return span > 0 ? a.ele + ((b.ele - a.ele) * (d - a.d)) / span : b.ele;
    }
  }
  return profile[to].ele;
}

// Steepest 100 m horizontal window within [start, end], as rise/run * 100,
// with the window's start and end distances. Windows begin or end on a sample,
// the other end is interpolated. A climb shorter than 100 m is measured over
// its whole length.
export function steepestWindow(profile, start, end) {
  const d0 = profile[start].d;
  const d1 = profile[end].d;
  const run = d1 - d0;
  if (run <= 0) return { pct: 0, from: d0, to: d1 };
  if (run <= 100) return { pct: ((profile[end].ele - profile[start].ele) / run) * 100, from: d0, to: d1 };
  let best = { pct: -Infinity, from: d0, to: d0 + 100 };
  const take = (ds, de) => {
    const pct = ((eleAt(profile, start, end, de) - eleAt(profile, start, end, ds)) / 100) * 100;
    if (pct > best.pct) best = { pct, from: ds, to: de };
  };
  for (let i = start; i <= end; i++) {
    const d = profile[i].d;
    if (d + 100 <= d1 + 1e-9) take(d, d + 100);
    if (d - 100 >= d0 - 1e-9) take(d - 100, d);
  }
  return best;
}

export function steepest100(profile, start, end) {
  return steepestWindow(profile, start, end).pct;
}

function distToSegment(p, a, b) {
  // local equirectangular projection around p, metres
  const kx = Math.cos(rad(p.lat)) * (Math.PI / 180) * R;
  const ky = (Math.PI / 180) * R;
  const ax = (a.lon - p.lon) * kx, ay = (a.lat - p.lat) * ky;
  const bx = (b.lon - p.lon) * kx, by = (b.lat - p.lat) * ky;
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}

function nearLine(p, line, tolM) {
  if (line.length === 1) return haversine(p, line[0]) <= tolM;
  for (let i = 1; i < line.length; i++) {
    if (distToSegment(p, line[i - 1], line[i]) <= tolM) return true;
  }
  return false;
}

// Share of the shorter line's points within tolM of the other line.
export function overlapRatio(aPts, bPts, tolM = 15) {
  const [short, long] = aPts.length <= bPts.length ? [aPts, bPts] : [bPts, aPts];
  if (!short.length || !long.length) return 0;
  let hit = 0;
  for (const p of short) if (nearLine(p, long, tolM)) hit++;
  return hit / short.length;
}
