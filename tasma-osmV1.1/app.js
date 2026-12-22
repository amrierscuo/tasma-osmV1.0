// TASMA-OSM v1.1 - one canvas, no libraries. Works online and from a double click on index.html.
(function () {
  'use strict';
  var VERSION = (document.currentScript.src.match(/\?.*$/) || [''])[0]; // the same number for every file, so that old copies are never mixed with new ones
  var D = window.TASMA, $ = function (id) { return document.getElementById(id); };
  var still = matchMedia('(prefers-reduced-motion:reduce)').matches;

  // ---------- projection: world coordinates 0..1 (Web Mercator) ----------
  function mercX(lng) { return (lng + 180) / 360; }
  function mercY(lat) { var s = Math.sin(lat * Math.PI / 180); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); }
  function lngOf(x) { return x * 360 - 180; }
  function latOf(y) { return 360 / Math.PI * Math.atan(Math.exp((0.5 - y) * 2 * Math.PI)) - 90; }
  // Paths are kept in zoom-20 pixels around a nearby origin: canvas uses 32-bit numbers and would lose detail in 0..1.
  var U = Math.pow(2, 28), OX = mercX(9), OY = mercY(40.05);

  function ring(deltas) { // [dx,dy,...] in 1e-5 degrees -> flat [px,py,...]
    var out = new Float64Array(deltas.length), x = 0, y = 0;
    for (var i = 0; i < deltas.length; i += 2) { x += deltas[i]; y += deltas[i + 1]; out[i] = (mercX(x / 1e5) - OX) * U; out[i + 1] = (mercY(y / 1e5) - OY) * U; }
    return out;
  }
  function addRing(path, r, close) { for (var i = 0; i < r.length; i += 2) if (i) path.lineTo(r[i], r[i + 1]); else path.moveTo(r[i], r[i + 1]); if (close) path.closePath(); }
  function pathOf(rings, close) { var p = new Path2D(); rings.forEach(function (r) { addRing(p, r, close); }); return p; }
  function boxOf(rings) { var b = [Infinity, Infinity, -Infinity, -Infinity]; rings.forEach(function (r) { for (var i = 0; i < r.length; i += 2) { b[0] = Math.min(b[0], r[i]); b[1] = Math.min(b[1], r[i + 1]); b[2] = Math.max(b[2], r[i]); b[3] = Math.max(b[3], r[i + 1]); } }); return b; }
  function inside(o, px, py) { // even-odd rule, so holes work
    if (px < o.box[0] || px > o.box[2] || py < o.box[1] || py > o.box[3]) return false;
    var c = false;
    o.rings.forEach(function (r) { for (var i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > py) !== (r[j + 1] > py) && px < (r[j] - r[i]) * (py - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) c = !c; });
    return c;
  }
  function shape(o, lists) { o.rings = lists.map(ring); o.path = pathOf(o.rings, true); o.box = boxOf(o.rings); o.x = OX + (o.box[0] + o.box[2]) / 2 / U; o.y = OY + (o.box[1] + o.box[3]) / 2 / U; return o; }

  // ---------- data ----------
  function norm(s) { return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’‘]/g, "'").toLowerCase(); }
  // Two versions of the long lines: a light one for the whole island, and an exact one cut in pieces, of which only those in view are drawn.
  var FAR_Z = 9.5, FAR = 0.7 * U / 256 / Math.pow(2, FAR_Z);
  function thin(r) { var out = [r[0], r[1]], n = r.length; for (var i = 2; i < n; i += 2) if (i === n - 2 || Math.hypot(r[i] - out[out.length - 2], r[i + 1] - out[out.length - 1]) >= FAR) out.push(r[i], r[i + 1]); return out; }
  function big(r) { var b = boxOf([r]); return b[2] - b[0] > 2 * FAR || b[3] - b[1] > 2 * FAR; } // rocks smaller than a pixel are left out from afar
  function pieces(r, close) { var out = []; if (close) { r = Array.from(r); r.push(r[0], r[1]); } for (var i = 0; i < r.length - 2; i += 80) { var c = r.slice(i, i + 82); out.push({ path: pathOf([c], false), box: boxOf([c]) }); } return out; }
  function line(list, close) { return { far: pathOf((close ? list.filter(big) : list).map(thin), close), near: [].concat.apply([], list.map(function (r) { return pieces(r, close); })) }; }
  var coast = D.base.costa.map(ring), land = pathOf(coast, true), shore = line(coast, true), roads = D.base.strade.map(function (l) { return line(l.map(ring), false); });
  var towns = D.base.paesi.map(function (p) { return { name: p[0], keys: norm(p[0]).split('/').map(function (s) { return s.trim(); }), kind: p[1], x: mercX(p[2] / 1e5), y: mercY(p[3] / 1e5) }; });
  var comuni = D.comuni.map(function (c) { return shape({ kind: 'comune', name: c.n, istat: c.i, km2: c.a, near: c.v }, c.g); });
  comuni.forEach(function (c) { c.far = pathOf(c.rings.filter(big).map(thin), true); });
  var FAM = { saint: /^(san|santa|sant')\b|^sant'/, villa: /^villa/, gonn: /^gonn/, nur: /^n[uo]r/, vow: /[aeou]i$/, s: /s$/ };
  function century(y) { return y ? Math.floor((y - 1) / 100) + 1 : 0; }
  function cap(s) { return s.toLowerCase().replace(/(^|[\s\-/('’])(\p{L})/gu, function (m, a, b) { return a + b.toUpperCase(); }).replace(/ (Di|De|Dei|'E)(?= )/g, function (m) { return m.toLowerCase(); }); }
  var places = D.places.map(function (p) {
    var it = norm(p.n), srcs = [];
    p.t.forEach(function (t) { t[0].split('|').forEach(function (n) { if (n && srcs.indexOf(n) < 0) srcs.push(n); }); });
    return { kind: 'place', it: p.n, sc: p.s ? cap(p.s) : p.n, dem: p.e, sub: p.r, subFull: p.rr, texts: p.t, first: p.f, year: p.y, cent: century(p.y), origins: p.o, themes: p.m, srcs: srcs, com: comuni[p.c],
      fam: Object.keys(FAM).filter(function (k) { return FAM[k].test(it); }), lat: p.l, lng: p.x, x: mercX(p.x), y: mercY(p.l),
      keyName: norm(p.n + ' / ' + p.s), key: norm([p.n, p.s, p.e.join(' '), p.r, p.f, p.t.map(function (t) { return t[2]; }).join(' ')].join(' ')) };
  }).sort(function (a, b) { return a.it.localeCompare(b.it, 'it'); });
  places.forEach(function (p) { p.com.place = p; });
  var CAT = { military: ['#ec4647', '★'], sport: ['#008a17', '●'], cemetery: ['#6a4ce2', '✝'], waste: ['#c9540f', '▲'], health: ['#d6457f', '✚'], education: ['#257de0', '■'], services: ['#008f76', '◆'], unspecified: ['#747b84', '?'] };
  function located(o) { o.lat = latOf(o.y); o.lng = lngOf(o.x); return o; }
  var special = D.special.map(function (s) { return located(shape({ kind: 'special', cat: s[0], desc: s[1], ha: s[2], com: comuni[s[3]] }, s[4])); });
  var military = D.military.map(function (m) { return located(shape({ kind: 'military', name: m[0], mil: m[1], km2: m[2], osm: m[3] }, m[4])); });

  // Minor places (nuraghi, peaks, streams...): a big file, loaded only when the layer or the search needs it.
  var KIND = { nuraghe: ['#a3410f', '♜'], arch: ['#d6457f', 'π'], peak: ['#80701a', '▲'], river: ['#257de0', '≈'], spring: ['#00866a', '◉'], coast: ['#0f5a9c', '⚓'], cave: ['#7a3fd0', '∩'], local: ['#4f8a10', '■'] }, KINDS = Object.keys(KIND);
  // The same thing said in two ways: the northern word first, then the southern one.
  var PAIRS = { nuraghe: [['nuraghe'], ['nuraxi']], spring: [['funtana'], ['mitza']], water: [['abba'], ['acqua', 'acua', 'egua', 'ega']], valley: [['badde'], ['bacu', 'baccu']], pass: [['janna'], ['genna', 'genn']], stone: [['pedra', 'preda', 'petra'], ['perda']], red: [['ruju', 'ruiu', 'ruggiu'], ['arrubiu', 'arrubia']], plain: [['pianu'], ['pranu']], farm: [['stazzo', 'stazzu'], ['cuile', 'cuili', 'coile'], ['medau']] };
  var VARIANT = ['#257de0', '#c9540f', '#008a17'];
  var SMALL = new Set('sa su is sos sas s de di del della dei delle degli dell e ed d da la il lo le i gli l in a n o ex con al alla san santa santu sant remains localita'.split(' '));
  var minor = null, minorAsked = false, minorShown = [], minorNames = new Set(), kindOn = {}, pair = '';
  KINDS.forEach(function (k) { kindOn[k] = true; });
  function loadMinor() {
    if (minorAsked) return; minorAsked = true;
    var e = document.createElement('script'); e.src = 'data/minor.js' + VERSION;
    e.onload = function () {
      minor = D.minor.map(function (m) { var o = { kind: 'minor', cat: KINDS[m[0]], name: m[1], sc: m[7] || '', lng: m[2] / 1e5, lat: m[3] / 1e5, com: comuni[m[4]], ele: m[5], osm: m[6] }; o.x = mercX(o.lng); o.y = mercY(o.lat); o.key = norm(o.name + (o.sc ? ' / ' + o.sc : '')); o.words = Array.from(new Set(o.key.match(/[a-z]+/g))).filter(function (w) { return w.length > 2 && !SMALL.has(w); }); if (o.cat === 'local') minorNames.add(norm(o.name)); return o; });
      delete D.minor; e.remove(); applyMinor(); drawList(); drawCharts(); syncLayers(); if (sel && sel.kind === 'place' && !cmp) reopen(); if (tour) { tourBox(); (TOUR[tour.i].view || whole)(); }
    };
    e.onerror = function () { e.remove(); minorAsked = false; $('minorMsg').textContent = T('minorBad'); if (tour) tourBox(T('minorBad')); };
    document.head.append(e);
  }
  function variant(o) { for (var i = 0; i < PAIRS[pair].length; i++) if (PAIRS[pair][i].some(function (w) { return o.words.indexOf(w) >= 0; })) return i; return -1; }
  function applyMinor() {
    if (!minor) return;
    minorShown = minor.filter(function (o) { if (pair) { o.v = variant(o); return o.v >= 0; } return kindOn[o.cat] && (!F.word || o.words.indexOf(F.word) >= 0); });
    groupsDirty(); redraw();
  }
  function focus() { return S.minor && !!minor && !!(pair || F.word); } // while words are studied the municipalities step back
  function placesOn() { return S.places && !focus() && !(S.minor && minor && grouped('place')); } // from afar two sets of groups would cover each other
  function setWord(w) { F.word = F.word === w ? '' : w; pair = ''; $('pair').value = ''; S.minor = true; loadMinor(); applyMinor(); syncLayers(); drawList(); drawCharts(); if (F.word) whole(); }

  // ---------- state ----------
  var F = { q: '', sub: '', origin: '', theme: '', cent: '', src: '', fam: '', word: '', year: 1900 };
  var S = { lang: 'en', bg: 'base', places: true, names: 'sc', colour: 'plain', group: true, cells: false, borders: true, roads: true, special: false, military: false, regions: false, minor: false, tab: 'explore' };
  var DEF = Object.assign({}, S), LAYERS = ['bg', 'places', 'names', 'colour', 'group', 'cells', 'borders', 'roads', 'special', 'military', 'regions', 'minor'], guest = null; // guest = layers that came with a link
  try { Object.assign(S, JSON.parse(localStorage.getItem('tasma11') || '{}')); } catch (e) { /* storage not allowed */ }
  if (!TEXT[S.lang]) S.lang = 'en';
  var catOn = {}; Object.keys(CAT).forEach(function (k) { catOn[k] = true; });
  var cmp = null, PAIR = ['#f47230', '#7a4ff0']; // the two municipalities compared, and their colours on the map
  var tour = null, own = null, sel = null, shown = places.slice(), playing = null;
  function layers() { var o = {}; LAYERS.forEach(function (k) { o[k] = S[k]; }); return o; }
  function untouched() { return !!guest && JSON.stringify(layers()) === guest.text; }
  function save() { // a link shows its own layers without replacing the ones chosen here, until one of them is changed
    if (tour) return; if (!untouched()) guest = null;
    try { localStorage.setItem('tasma11', JSON.stringify(guest ? Object.assign({}, S, guest.mine) : S)); } catch (e) { /* storage not allowed */ } }
  function T(k) { var v = TEXT[S.lang][k], a = arguments; return typeof v === 'string' ? v.replace(/\{(\d)\}/g, function (m, i) { return a[+i + 1]; }) : v; }
  function num(n, d) { return n.toLocaleString(S.lang === 'it' ? 'it-IT' : 'en-GB', { maximumFractionDigits: d === undefined ? 0 : d }); }
  function centName(c) { if (!c) return T('unknown'); return T('cent', S.lang === 'it' ? ['XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX'][c - 11] : c + 'th'); }

  var HUES = ['#257de0', '#c9540f', '#008f76', '#6a4ce2', '#d6457f', '#008a17'], regionLines = D.regions.l.map(function (l) { l = ring(l); return { path: pathOf([l], false), far: pathOf([thin(l)], false), box: boxOf([l]) }; });
  function hue(sub) { return HUES[D.regions.c[sub]]; }

  // ---------- filters ----------
  var TEST = {
    q: function (p) { return p.key.indexOf(F.q) >= 0; }, sub: function (p) { return p.sub === F.sub; }, origin: function (p) { return p.origins.indexOf(F.origin) >= 0; }, theme: function (p) { return p.themes.indexOf(F.theme) >= 0; },
    cent: function (p) { return p.cent === +F.cent; }, src: function (p) { return p.srcs.indexOf(F.src) >= 0; }, fam: function (p) { return p.fam.indexOf(F.fam) >= 0; }
  };
  function passes(p, skip) { // skip = the dimension being charted, so its other bars stay comparable
    if (F.year < 1900 && !(p.year && p.year <= F.year)) return false;
    for (var k in TEST) if (F[k] !== '' && k !== skip && !TEST[k](p)) return false;
    return true;
  }
  function filtering() { return shown.length < places.length; }
  function applyFilters() {
    shown = places.filter(function (p) { return passes(p); });
    if (F.q) shown.sort(function (a, b) { return rank(a) - rank(b); });
    groupsDirty(); drawList(); drawCharts(); syncFilters(); redraw();
  }
  function rank(p) { var i = p.keyName.indexOf(F.q); return i === 0 || (i > 0 && /[ /]/.test(p.keyName[i - 1])) ? 0 : i > 0 ? 1 : 2; }

  // ---------- colours ----------
  var RAMP = ['#0e3d7e', '#1757ac', '#2370cd', '#338ced', '#519ced', '#6aabf1', '#84b9f3'], GREY = '#8c939b', BLUE = '#257de0', LIGHT = RAMP.slice(3).concat(GREY);
  function colourOf(o) {
    if (o.kind === 'special') return CAT[o.cat][0];
    if (o.kind === 'minor') return pair ? VARIANT[o.v] : KIND[o.cat][0];
    if (S.colour === 'cent') return o.cent ? RAMP[Math.min(6, o.cent - 11)] : GREY;
    if (S.regions && S.colour === 'plain') return hue(o.sub);
    if (S.colour === 'src') return o.srcs.length ? RAMP[6 - Math.min(6, o.srcs.length - 1)] : GREY;
    return BLUE;
  }

  // ---------- view ----------
  var cv = $('map'), ctx = cv.getContext('2d'), dpr = 1, W = 0, H = 0, V = { x: mercX(9.05), y: mercY(40.05), z: 8 }, ZMIN = 7, ZMAX = 19;
  function scale() { return 256 * Math.pow(2, V.z); }
  function toScreen(x, y) { var s = scale(); return [(x - V.x) * s + W / 2, (y - V.y) * s + H / 2]; }
  function toWorld(px, py) { var s = scale(); return [V.x + (px - W / 2) / s, V.y + (py - H / 2) / s]; }
  function worldTransform() { var s = scale(), k = s / U; ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * (W / 2 + (OX - V.x) * s), dpr * (H / 2 + (OY - V.y) * s)); return k; }
  function roundLines() { ctx.lineJoin = ctx.lineCap = 'round'; }
  function screenTransform() { ctx.setTransform(dpr, 0, 0, dpr, 0, 0); }
  function phone() { return W <= 700; }
  function below() { return W <= 1000 && H > 500; } // the card lies under the map, as in style.css
  function freeArea() { // the part of the map not covered by the panels
    var p = $('panel').getBoundingClientRect(), c = $('card').hidden ? $('tour').hidden ? null : $('tour').getBoundingClientRect() : $('card').getBoundingClientRect();
    if (phone()) return { l: 10, r: W - 10, t: Math.min(p.bottom + 8, H * 0.7), b: c ? Math.max(c.top - 8, p.bottom + 60) : H - 30 };
    var a = { l: p.right + 10, r: c && !below() ? c.left - 10 : W - 60, t: 10, b: c && below() ? c.top - 8 : H - 30 }, x = (a.l + a.r) / 2, y = (a.t + a.b) / 2;
    a.l = Math.min(a.l, x - 30); a.r = Math.max(a.r, x + 30); a.t = Math.min(a.t, y - 30); a.b = Math.max(a.b, y + 30); return a; // never empty, or the zoom could not be computed
  }
  var anim = null;
  function fly(x, y, z) {
    z = Math.max(ZMIN, Math.min(ZMAX, z));
    if (still) { V.x = x; V.y = y; V.z = z; anim = null; moved(); return; }
    anim = { x0: V.x, y0: V.y, z0: V.z, x: x, y: y, z: z, t: 0, ms: 420, pin: null }; repaint();
  }
  function centreOn(x, y, z) { var a = freeArea(), s = 256 * Math.pow(2, z); fly(x - ((a.l + a.r) / 2 - W / 2) / s, y - ((a.t + a.b) / 2 - H / 2) / s, z); }
  function fit(x0, y0, x1, y1, max) {
    var a = freeArea(), z = Math.log2(Math.min((a.r - a.l) * 0.86 / Math.max(x1 - x0, 1e-9), (a.b - a.t) * 0.86 / Math.max(y1 - y0, 1e-9)) / 256);
    centreOn((x0 + x1) / 2, (y0 + y1) / 2, Math.max(ZMIN, Math.min(max || 15, z)));
  }
  function fitBox(o, max) { fit(OX + o.box[0] / U, OY + o.box[1] / U, OX + o.box[2] / U, OY + o.box[3] / U, max); }
  function whole() { fit(mercX(8.1), mercY(41.32), mercX(9.86), mercY(38.84)); }
  function zoomBy(d, px, py) {
    if (px === undefined) { var a = freeArea(); px = (a.l + a.r) / 2; py = (a.t + a.b) / 2; }
    var z = Math.max(ZMIN, Math.min(ZMAX, (anim && anim.pin ? anim.z : V.z) + d)), w = toWorld(px, py);
    if (Math.abs(z - V.z) < 1e-6 && !anim) return;
    if (still) { V.z = z; var n = toWorld(px, py); V.x += w[0] - n[0]; V.y += w[1] - n[1]; moved(); return; }
    anim = { z0: V.z, z: z, t: 0, ms: 220, pin: [w[0], w[1], px, py] }; repaint();
  }
  function stepAnim(now) {
    if (!anim) return;
    if (!anim.t) anim.t = now - 16; // counted from its first frame: the clock of the frames can be behind performance.now()
    var k = Math.max(0, Math.min(1, (now - anim.t) / anim.ms)), e = 1 - Math.pow(1 - k, 3), a = anim;
    V.z = a.z0 + (a.z - a.z0) * e;
    if (a.pin) { var s = scale(); V.x = a.pin[0] - (a.pin[2] - W / 2) / s; V.y = a.pin[1] - (a.pin[3] - H / 2) / s; }
    else if (Math.abs(a.z - a.z0) < 0.01) { V.x = a.x0 + (a.x - a.x0) * e; V.y = a.y0 + (a.y - a.y0) * e; }
    else { var f = (Math.pow(2, -a.z0) - Math.pow(2, -V.z)) / (Math.pow(2, -a.z0) - Math.pow(2, -a.z)); V.x = a.x0 + (a.x - a.x0) * f; V.y = a.y0 + (a.y - a.y0) * f; }
    keepInside(); if (k === 1) { anim = null; moved(); } else repaint();
  }
  var hashTimer;
  function moved() { keepInside(); redraw(); }
  var EDGE = [mercX(8.05), mercY(41.35), mercX(9.9), mercY(38.8)];
  function keepInside() { // some of the island always stays in view
    var gx = 0.38 * W / scale(), gy = 0.38 * H / scale();
    V.x = Math.max(EDGE[0] - gx, Math.min(EDGE[2] + gx, V.x)); V.y = Math.max(EDGE[1] - gy, Math.min(EDGE[3] + gy, V.y));
  }
  function enc(v) { return encodeURIComponent(v).replace(/[!'()*]/g, function (c) { return '%' + c.charCodeAt(0).toString(16).toUpperCase(); }); } // the browsers do not agree on these
  function hashText() { return '#' + V.z.toFixed(1) + '/' + latOf(V.y).toFixed(4) + '/' + lngOf(V.x).toFixed(4) + (sel && sel.kind === 'place' ? '/' + enc(sel.it) + (cmp && cmp.b ? '/' + enc(cmp.b.it) : '') : '') + (viewText() ? '?' + viewText() : ''); }
  // Filters and layers in the link: only what differs from the normal map, for example ?region=Gaddura&on=minor
  var NAMED = { sub: 'region', origin: 'origin', theme: 'theme', cent: 'century', src: 'source', fam: 'shape' }, SWITCH = LAYERS.filter(function (k) { return typeof DEF[k] === 'boolean'; });
  function viewText() {
    var o = [], put = function (k, v) { o.push(k + '=' + enc(v).replace(/%2C/g, ',')); }, part = function (k, on) { var all = Object.keys(on), l = all.filter(function (c) { return on[c]; }); if (l.length < all.length) put(k, l.join() || 'none'); };
    if (F.q) put('q', $('q').value.trim().slice(0, 60)); Object.keys(NAMED).forEach(function (k) { if (F[k] !== '') put(NAMED[k], F[k]); }); if (F.year < 1900) put('year', F.year);
    ['on', 'off'].forEach(function (w, i) { var l = SWITCH.filter(function (k) { return S[k] !== DEF[k] && S[k] === !i; }); if (l.length) put(w, l.join()); });
    ['bg', 'names', 'colour'].forEach(function (k) { if (S[k] !== DEF[k]) put(k, S[k]); });
    if (S.minor) { if (pair) put('pair', pair); else { if (F.word) put('word', F.word); part('kinds', kindOn); } } if (S.special) part('areas', catOn);
    return o.join('&');
  }
  function readView(text) { // every value is checked: a link can be damaged or written by hand
    var P = {}, mine = untouched() ? guest.mine : layers(), list = function (k) { return (P[k] || '').split(','); }; text.split('&').forEach(function (a) { var i = a.indexOf('='); try { if (i > 0) P[a.slice(0, i)] = decodeURIComponent(a.slice(i + 1)); } catch (e) { /* damaged link */ } });
    var good = { sub: SUBS, origin: Object.keys(T('origins')), theme: Object.keys(T('themes')), cent: CENTS.map(String), src: [].concat.apply([], places.map(function (p) { return p.srcs; })), fam: Object.keys(FAM) };
    clearFilters(); $('q').value = (P.q || '').slice(0, 60); F.q = norm($('q').value.trim());
    Object.keys(NAMED).forEach(function (k) { var v = P[NAMED[k]]; if (good[k].indexOf(v) >= 0) F[k] = v; }); var y = Math.round(P.year / 10) * 10; if (y >= 1020 && y < 1900) F.year = y;
    SWITCH.forEach(function (k) { S[k] = list('on').indexOf(k) >= 0 || DEF[k] && list('off').indexOf(k) < 0; });
    [['bg', T('bg')], ['names', T('names')], ['colour', T('colours')]].forEach(function (a) { S[a[0]] = Object.keys(a[1]).indexOf(P[a[0]]) >= 0 ? P[a[0]] : DEF[a[0]]; });
    if (Object.keys(PAIRS).indexOf(P.pair) >= 0) pair = P.pair; else if (/^[a-z]{3,40}$/.test(P.word)) F.word = P.word;
    [['kinds', kindOn], ['areas', catOn]].forEach(function (a) { var l = list(a[0]), some = P[a[0]] === 'none' || Object.keys(a[1]).some(function (k) { return l.indexOf(k) >= 0; }); Object.keys(a[1]).forEach(function (k) { a[1][k] = !some || l.indexOf(k) >= 0; }); });
    guest = { mine: mine, text: JSON.stringify(layers()) }; refresh();
  }
  function writeHash() { clearTimeout(hashTimer); if (location.hash === hashText()) return; try { history.replaceState(null, '', hashText()); } catch (e) { /* not allowed here */ } }
  function readHash() {
    var all = location.hash.slice(1), cut = all.indexOf('?'), h = (cut < 0 ? all : all.slice(0, cut)).split('/'), z = parseFloat(h[0]), la = parseFloat(h[1]), lo = parseFloat(h[2]);
    if (!isFinite(z) || !isFinite(la) || !isFinite(lo)) return false;
    if (tour) endTour(); stop(); clearTimeout(hashTimer); readView(cut < 0 ? '' : all.slice(cut + 1));
    anim = null; V.z = Math.max(ZMIN, Math.min(ZMAX, z)); V.x = mercX(lo); V.y = mercY(la); keepInside();
    var two = [h[3], h[4]].map(function (t) { try { t = decodeURIComponent(t || ''); } catch (e) { t = ''; /* damaged link */ } return places.filter(function (q) { return q.it === t; })[0]; });
    cmp = null; if (two[0] && two[1] && two[0] !== two[1]) { cmp = { a: two[0], b: two[1] }; compareCard(); var f = freeArea(); if (two.some(function (p) { var q = toScreen(p.x, p.y); return q[0] < f.l || q[0] > f.r || q[1] < f.t || q[1] > f.b; })) fitTwo(); } // on another screen the card may cover one of them
     else if (two[0]) open(two[0]); else if (sel) closeCard();
    return true;
  }

  // ---------- online tiles ----------
  var TILES = {
    osm: { url: function (z, x, y) { return 'https://tile.openstreetmap.org/' + z + '/' + x + '/' + y + '.png'; }, by: '© OpenStreetMap contributors' },
    sat: { url: function (z, x, y) { return 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/' + z + '/' + y + '/' + x; }, by: 'Imagery © Esri, Maxar, Earthstar Geographics' }
  }, cache = new Map();
  function tile(z, x, y) {
    var k = S.bg + z + '/' + x + '/' + y, t = cache.get(k);
    if (!t) { t = new Image(); t.onload = function () { t.ok = true; soon(); }; t.onerror = function () { setTimeout(function () { cache.delete(k); }, 5000); }; t.src = TILES[S.bg].url(z, x, y); cache.set(k, t); if (cache.size > 500) cache.delete(cache.keys().next().value); }
    return t;
  }
  function drawTiles() {
    var z = Math.max(0, Math.min(19, Math.round(V.z))), n = Math.pow(2, z), a = toWorld(0, 0), b = toWorld(W, H), wait = anim && Math.abs(anim.z - V.z) > 0.6;
    for (var x = Math.floor(a[0] * n); x <= Math.floor(b[0] * n); x++) for (var y = Math.floor(a[1] * n); y <= Math.floor(b[1] * n); y++) {
      var p = toScreen(x / n, y / n), q = toScreen((x + 1) / n, (y + 1) / n), px = Math.floor(p[0]), py = Math.floor(p[1]), w = Math.ceil(q[0]) - px, h = Math.ceil(q[1]) - py;
      var t = wait ? cache.get(S.bg + z + '/' + x + '/' + y) : tile(z, x, y);
      if (t && t.ok) { ctx.drawImage(t, px, py, w, h); continue; }
      for (var d = 1; d < 6; d++) { var m = 1 << d, g = cache.get(S.bg + (z - d) + '/' + (x >> d) + '/' + (y >> d)); if (g && g.ok) { var c = 256 / m; ctx.drawImage(g, (x % m) * c, (y % m) * c, c, c, px, py, w, h); break; } }
    }
  }

  // ---------- grouping on S2 cells ----------
  // A group is a whole S2 cell. The cell level is the finest one whose cells are at least CELL_PX pixels
  // wide on the screen, and the group sits in the centre of gravity of its points. Coordinates are on face 0 of the S2 cube,
  // which holds everything between 45 W and 45 E up to about 45 N: enough for Sardinia.
  var S2BITS = 19, S2MAX = 13, CELL_PX = 58, SINGLE = { place: 10, special: 13, minor: 13 }, G = {}, level = 0, lastPos = new Map(), nowPos = new Map(), split = 0;
  function uvToSt(u) { return u >= 0 ? 0.5 * Math.sqrt(1 + 3 * u) : 1 - 0.5 * Math.sqrt(1 - 3 * u); }
  function stToUv(s) { return s >= 0.5 ? (4 * s * s - 1) / 3 : (1 - 4 * (1 - s) * (1 - s)) / 3; }
  function cellIJ(lat, lng) { var a = lat * Math.PI / 180, b = lng * Math.PI / 180, n = 1 << S2BITS; return [Math.floor(uvToSt(Math.tan(b)) * n), Math.floor(uvToSt(Math.tan(a) / Math.cos(b)) * n)]; }
  function cellKey(ij, lev) { var sh = S2BITS - lev; return (ij[0] >> sh) * 1048576 + (ij[1] >> sh); }
  function cellsInView(lev, max) {
    var a = toWorld(0, 0), b = toWorld(W, H), n = latOf(a[1]), s = latOf(b[1]), w = lngOf(a[0]), e = lngOf(b[0]), step = 7.9 / Math.pow(2, lev) * 1.5, ny = Math.ceil((n - s) / step) + 1, nx = Math.ceil((e - w) / step) + 1, out = new Set();
    if (nx * ny > max * 60) return null;
    for (var i = 0; i <= ny; i++) for (var j = 0; j <= nx; j++) { out.add(cellKey(cellIJ(s + (n - s) * i / ny, w + (e - w) * j / nx), lev)); if (out.size > max) return null; }
    return out;
  }
  function groupsDirty() { G = {}; }
  function groupsAt(kind, list, lev) { // with the historical regions on, a group is a region instead of a cell
    var byRegion = kind === 'place' && S.regions, id = kind + (byRegion ? 'R' : lev); if (G[id]) return G[id];
    var m = new Map();
    list.forEach(function (o) {
      if (!o.ij) o.ij = cellIJ(o.lat, o.lng);
      var k = byRegion ? o.sub : cellKey(o.ij, lev), g = m.get(k);
      if (!g) m.set(k, g = { kind: kind, region: byRegion ? k : '', items: [], x: 0, y: 0 });
      g.items.push(o); g.x += o.x; g.y += o.y;
    });
    var out = []; m.forEach(function (g) { g.x /= g.items.length; g.y /= g.items.length; out.push(g); });
    return G[id] = out;
  }
  function pickLevel() { // while dragging or pinching the level stays still, so the groups do not flicker; during a zoom it is already the final one
    if (drag || pinch) return level || (level = 8);
    var metres = 40075016.7 * Math.cos(latOf(V.y) * Math.PI / 180) / (256 * Math.pow(2, anim ? anim.z : V.z)) * CELL_PX; // 8.5e6 m = mean side of a level 0 cell
    return Math.max(4, Math.min(S2MAX, Math.floor(Math.log2(8.5e6 / metres))));
  }
  function visibleGroups(kind, list) {
    var a = toWorld(-60, -60), b = toWorld(W + 60, H + 60), z = anim ? anim.z : V.z, near = function (g) { return g.x > a[0] && g.x < b[0] && g.y > a[1] && g.y < b[1]; };
    if (S.group && z < SINGLE[kind]) return groupsAt(kind, list, level).filter(near);
    return list.filter(near).map(function (o) { return { kind: kind, items: [o], x: o.x, y: o.y }; });
  }
  function drawCells() {
    var cells = cellsInView(level, 2000); if (!cells) return;
    ctx.strokeStyle = S.bg === 'sat' ? 'rgba(255,255,255,.55)' : 'rgba(25,60,110,.35)'; ctx.lineWidth = 1; ctx.beginPath();
    var n = 1 << level;
    cells.forEach(function (k) {
      var i = Math.floor(k / 1048576), j = k % 1048576;
      [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1], [i, j]].forEach(function (c, h) {
        var u = stToUv(c[0] / n), v = stToUv(c[1] / n), q = toScreen(mercX(Math.atan(u) * 180 / Math.PI), mercY(Math.atan(v / Math.sqrt(1 + u * u)) * 180 / Math.PI));
        if (h) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]);
      });
    });
    ctx.stroke();
  }

  // ---------- close-up detail: local roads, built-up areas, lakes. One file per half degree, loaded only when needed ----------
  var DETAIL = '77_16 77_17 77_18 78_16 78_17 78_18 78_19 79_16 79_17 79_18 79_19 80_16 80_17 80_18 80_19 81_16 81_17 81_18 81_19 82_16 82_17 82_18 82_19'.split(' '), DETAIL_Z = 12, SLICE = 0.05, parts = {};
  D.detail = {};
  function loadDetail(k) {
    if (parts[k] !== undefined || DETAIL.indexOf(k) < 0) return parts[k];
    parts[k] = null; var e = document.createElement('script'); e.src = 'data/detail/' + k + '.js' + VERSION;
    e.onload = function () { parts[k] = slices(D.detail[k]); delete D.detail[k]; e.remove(); soon(); };
    e.onerror = function () { e.remove(); setTimeout(function () { delete parts[k]; }, 5000); };
    document.head.append(e); return null;
  }
  function slices(d) { // small pieces, each with its own origin: only those in view are drawn, and lines stay exact at the highest zoom
    var m = new Map();
    d.l.forEach(function (list, c) {
      list.forEach(function (l) {
        var x = 0, y = 0, pt = [], b = [9, 9, -9, -9];
        for (var i = 1; i < l.length; i += 2) { x += l[i]; y += l[i + 1]; var px = mercX(x / 1e5), py = mercY(y / 1e5); pt.push(px, py); b = [Math.min(b[0], px), Math.min(b[1], py), Math.max(b[2], px), Math.max(b[3], py)]; }
        var h = Math.floor(pt.length / 4) * 2, k = Math.floor(pt[h] * 360 / SLICE) + '_' + Math.floor(pt[h + 1] * 360 / SLICE), f = m.get(k);
        if (!f) m.set(k, f = { ox: pt[h], oy: pt[h + 1], b: [9, 9, -9, -9], p: [new Path2D(), new Path2D(), new Path2D(), new Path2D()], names: [] });
        f.b = [Math.min(f.b[0], b[0]), Math.min(f.b[1], b[1]), Math.max(f.b[2], b[2]), Math.max(f.b[3], b[3])];
        for (i = 0; i < pt.length; i += 2) f.p[c][i ? 'lineTo' : 'moveTo']((pt[i] - f.ox) * U, (pt[i + 1] - f.oy) * U);
        if (c > 1) f.p[c].closePath(); if (l[0]) f.names.push([d.n[l[0]], pt]);
      });
    });
    return Array.from(m.values());
  }
  function detailInView() {
    if (V.z < DETAIL_Z || !S.roads || S.bg === 'osm' || S.bg === 'none') return [];
    var a = toWorld(0, 0), b = toWorld(W, H), out = [], g = 0.03;
    for (var i = Math.floor((latOf(b[1]) - g) / 0.5); i <= Math.floor((latOf(a[1]) + g) / 0.5); i++) for (var j = Math.floor((lngOf(a[0]) - g) / 0.5); j <= Math.floor((lngOf(b[0]) + g) / 0.5); j++)
      (loadDetail(i + '_' + j) || []).forEach(function (f) { if (f.b[2] >= a[0] && f.b[0] <= b[0] && f.b[3] >= a[1] && f.b[1] <= b[1]) out.push(f); });
    return out;
  }
  function sliceTransform(f) { var s = scale(), k = s / U; ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * (W / 2 + (f.ox - V.x) * s), dpr * (H / 2 + (f.oy - V.y) * s)); return k; }
  function drawGround(fs) {
    [[2, '#e8e0d2'], [3, '#a9cfdf']].forEach(function (c) { ctx.fillStyle = c[1]; fs.forEach(function (f) { sliceTransform(f); ctx.fill(f.p[c[0]]); }); }); screenTransform();
  }
  function drawLocal(fs) {
    var z = V.z, photo = S.bg === 'sat', w = [Math.max(1.2, 1.4 * Math.pow(1.42, z - 12)), z < 13 ? 0 : 0.8 * Math.pow(1.5, z - 13)]; roundLines();
    if (photo) { w = [Math.min(3, w[0]), Math.min(1.8, w[1])]; ctx.globalAlpha = 0.6; }
    [1, 0].forEach(function (c) {
      if (!w[c]) return;
      if (z >= 14 && !photo) { ctx.strokeStyle = '#c2baac'; fs.forEach(function (f) { ctx.lineWidth = (w[c] + 1.3) / sliceTransform(f); ctx.stroke(f.p[c]); }); }
      ctx.strokeStyle = z < 14 && !photo ? '#d3ccbf' : '#ffffff'; fs.forEach(function (f) { ctx.lineWidth = w[c] / sliceTransform(f); ctx.stroke(f.p[c]); });
    });
    ctx.globalAlpha = 1; screenTransform();
  }
  function drawStreetNames(fs) { // along the longest straight piece
    if (V.z < 15.5) return;
    var done = new Map(); ctx.font = (V.z >= 17 ? 12 : 11) + 'px system-ui,"Segoe UI",sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    fs.forEach(function (f) { f.names.forEach(function (o) {
      var pt = o[1], best = 0, at = 2;
      for (var i = 2; i < pt.length; i += 2) { var d = Math.hypot(pt[i] - pt[i - 2], pt[i + 1] - pt[i - 1]); if (d > best) { best = d; at = i; } }
      var q = toScreen((pt[at] + pt[at - 2]) / 2, (pt[at + 1] + pt[at - 1]) / 2); if (q[0] < 0 || q[0] > W || q[1] < 0 || q[1] > H) return;
      var w = ctx.measureText(o[0]).width; if (best * scale() < w * 0.75) return;
      var same = done.get(o[0]) || []; if (same.some(function (p) { return Math.hypot(p[0] - q[0], p[1] - q[1]) < 320; })) return;
      var an = Math.atan((pt[at + 1] - pt[at - 1]) / ((pt[at] - pt[at - 2]) || 1e-12)), hx = Math.abs(Math.cos(an)) * w / 2 + 7, hy = Math.abs(Math.sin(an)) * w / 2 + 7;
      if (!free([q[0] - hx, q[1] - hy, q[0] + hx, q[1] + hy])) return;
      same.push(q); done.set(o[0], same); ctx.save(); ctx.translate(q[0], q[1]); ctx.rotate(an); halo(o[0], 0, 0, '#5b6470'); ctx.restore();
    }); });
  }

  // ---------- drawing ----------
  var hits = [], taken = [], asked = false, level0 = '';
  // The background (land, roads, borders, areas) is kept as a picture a little larger than the screen. While the map moves only
  // the picture is shifted and scaled, and groups and names are drawn anew: this keeps phones smooth. When it stops, all is redrawn sharp.
  var back = document.createElement('canvas'), backCtx = back.getContext('2d'), B = null, stale = true, soonTimer = 0;
  function repaint() { if (!asked) { asked = true; requestAnimationFrame(draw); } }
  function redraw() { stale = true; repaint(); clearTimeout(hashTimer); hashTimer = setTimeout(writeHash, 300); } // the address follows what is on the map
  function moving() { return !!(anim || pinch || drag && drag.far); }
  function soon() { if (!moving()) redraw(); else if (!soonTimer) soonTimer = setTimeout(function () { soonTimer = 0; redraw(); }, 220); }
  function free(b) { for (var i = 0; i < taken.length; i++) { var o = taken[i]; if (b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]) return false; } taken.push(b); return true; }
  function halo(t, x, y, ink) { ctx.lineJoin = 'round'; ctx.strokeStyle = 'rgba(255,255,255,.92)'; ctx.lineWidth = 3.2; ctx.strokeText(t, x, y); ctx.fillStyle = ink || '#1d2733'; ctx.fillText(t, x, y); }
  var view = [0, 0, 0, 0];
  function visible(o) { return o.box[2] > view[0] && o.box[0] < view[2] && o.box[3] > view[1] && o.box[1] < view[3]; }
  var hatch = (function () { var c = document.createElement('canvas'); c.width = c.height = 8; var g = c.getContext('2d'); g.strokeStyle = '#c22a2b'; g.lineWidth = 1.6; g.beginPath(); g.moveTo(-2, 10); g.lineTo(10, -2); g.moveTo(-2, 2); g.lineTo(2, -2); g.moveTo(6, 10); g.lineTo(10, 6); g.stroke(); return ctx.createPattern(c, 'repeat'); })();

  function strokeLine(l) { if (V.z < FAR_Z) ctx.stroke(l.far); else l.near.forEach(function (c) { if (visible(c)) ctx.stroke(c.path); }); }
  function drawBase() {
    ctx.fillStyle = S.bg === 'none' ? '#e9edf2' : '#a9cfdf'; ctx.fillRect(0, 0, W, H);
    var k = worldTransform(); ctx.fillStyle = S.bg === 'none' ? '#ffffff' : '#f5f2ea'; ctx.fill(V.z < FAR_Z ? shore.far : land); ctx.strokeStyle = '#7fa9bb'; ctx.lineWidth = 1 / k; strokeLine(shore); screenTransform();
  }
  var ROAD = [['#f9b25a', '#c07c31', 2.6, 6.5], ['#fbdc97', '#c4a566', 1.9, 8.6], ['#ffffff', '#c2baac', 1.5, 10.4]];
  function drawRoads() {
    var k = worldTransform(), g = V.z < 14 ? Math.max(0.55, (V.z - 5.5) / 5) : Math.min(S.bg === 'sat' ? 2 : 9, 1.7 * Math.pow(1.42, V.z - 14)); ctx.lineJoin = ctx.lineCap = 'round'; ctx.globalAlpha = S.bg === 'sat' ? 0.6 : 1;
    for (var c = 2; c >= 0; c--) { var r = ROAD[c]; if (V.z < r[3]) continue; ctx.strokeStyle = r[1]; ctx.lineWidth = (r[2] * g + 1) / k; strokeLine(roads[c]); ctx.strokeStyle = r[0]; ctx.lineWidth = r[2] * g / k; strokeLine(roads[c]); }
    ctx.globalAlpha = 1; screenTransform();
  }
  function drawTowns() { // towns of the base map that are not already labelled by the atlas
    var min = V.z >= 11 ? 2 : V.z >= 9 ? 1 : 0, names = placesOn() && !grouped('place'), own2 = S.minor && minor && !grouped('minor') && !focus(); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    towns.forEach(function (t) {
      if (t.kind > min) return;
      if (own2 && t.kind === 2 && minorNames.has(norm(t.name))) return;
      if (names && t.keys.some(function (k) { return atlasNames.has(k); })) return;
      var q = toScreen(t.x, t.y); if (q[0] < 0 || q[0] > W || q[1] < 0 || q[1] > H) return;
      var label = S.names === 'it' ? t.name.split('/').pop().trim() : t.name.split('/')[0].trim();
      ctx.font = (t.kind === 0 ? '600 13px' : t.kind === 1 ? '600 11.5px' : '11px') + ' system-ui,"Segoe UI",sans-serif';
      var w = ctx.measureText(label).width / 2 + 3; if (free([q[0] - w, q[1] - 8, q[0] + w, q[1] + 8])) halo(label, q[0], q[1], '#5b6470');
    });
  }
  var atlasNames = new Set(); places.forEach(function (p) { atlasNames.add(norm(p.it)); atlasNames.add(norm(p.sc)); });
  function grouped(kind) { return S.group && (anim ? anim.z : V.z) < SINGLE[kind]; }
  function labelOf(p) { return S.names === 'it' ? p.it : S.names === 'sc' || norm(p.it) === norm(p.sc) ? p.sc : p.sc + ' / ' + p.it; }

  function drawFills() { // municipalities coloured by the chosen measure or by the filter
    if (!S.regions && !(S.places && S.borders && (S.colour !== 'plain' || filtering()))) return;
    worldTransform(); ctx.globalAlpha = S.colour === 'plain' ? 0.28 : 0.62;
    shown.forEach(function (p) { if (visible(p.com)) { ctx.fillStyle = colourOf(p); ctx.fill(V.z < FAR_Z ? p.com.far : p.com.path); } });
    ctx.globalAlpha = 1; screenTransform();
  }
  function drawBorders() { // one by one: a single huge line is five times slower
    var k = worldTransform(); ctx.strokeStyle = S.bg === 'sat' ? 'rgba(255,255,255,.75)' : 'rgba(70,86,110,.55)'; ctx.lineWidth = (V.z < 9 ? 0.6 : 1) / k; comuni.forEach(function (c) { if (visible(c)) ctx.stroke(V.z < FAR_Z ? c.far : c.path); }); screenTransform(); }
  function drawRegions() { var k = worldTransform(); ctx.strokeStyle = S.bg === 'sat' ? '#ffffff' : '#3b4656'; ctx.lineWidth = (V.z < 9 ? 1.6 : 2.6) / k; regionLines.forEach(function (l) { if (visible(l)) ctx.stroke(V.z < FAR_Z ? l.far : l.path); }); screenTransform(); }
  function drawShapes(list, fill, line, alpha) {
    var k = worldTransform();
    list.forEach(function (o) {
      if (!visible(o) || (o.box[2] - o.box[0]) * k < 1.5 && (o.box[3] - o.box[1]) * k < 1.5) return;
      var f = typeof fill === 'function' ? fill(o) : fill;
      if (f === hatch) hatch.setTransform(new DOMMatrix().scale(1 / k)); // keep the stripes the same size at every zoom
      ctx.globalAlpha = alpha; ctx.fillStyle = f; ctx.fill(o.path, 'evenodd'); ctx.globalAlpha = 1; ctx.strokeStyle = typeof line === 'function' ? line(o) : line; ctx.lineWidth = 1.5 / k; ctx.stroke(o.path);
      hits.push({ poly: o });
    });
    screenTransform();
  }
  function moveFrom(g, now) { // a new group slides out of the one it was part of
    var t = split ? Math.min(1, (now - split) / 260) : 1, o = t < 1 && lastPos.get(g.items[0]);
    if (!o) return [g.x, g.y];
    var e = 1 - Math.pow(1 - t, 3); return [o[0] + (g.x - o[0]) * e, o[1] + (g.y - o[1]) * e];
  }
  function radius(g) { // smaller when the whole island is small on the screen
    return Math.max(0.6, Math.min(1, (V.z - 5) / 2.9)) * Math.min(34, 12 + 4.4 * Math.log(g.items.length)) * (g.region ? 0.6 : g.kind !== 'place' && placesOn() ? 0.72 : 1); }
  function drawGroup(g, q) {
    var n = g.items.length, r = radius(g), parts = {}, a = -Math.PI / 2;
    if (g.parts) parts = g.parts; else g.items.forEach(function (o) { var c = colourOf(o); parts[c] = (parts[c] || 0) + 1; });
    if (g.kind === 'minor') g.parts = parts; // thousands of points: counted once
    ctx.fillStyle = 'rgba(255,255,255,.96)'; ctx.beginPath(); ctx.arc(q[0], q[1], r + 2, 0, 7); ctx.fill();
    var keys = Object.keys(parts).sort();
    keys.forEach(function (c) { var b = a + parts[c] / n * 2 * Math.PI; ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(q[0], q[1]); ctx.arc(q[0], q[1], r, a, b); ctx.closePath(); ctx.fill(); a = b; });
    var solid = keys.length === 1 && g.kind === 'place', light = solid && LIGHT.indexOf(keys[0]) >= 0;
    if (solid && !light) { ctx.fillStyle = 'rgba(0,0,0,.1)'; ctx.beginPath(); ctx.arc(q[0], q[1], r, 0, 7); ctx.fill(); } // a white number needs a slightly darker circle
    if (!solid) { ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(q[0], q[1], r * 0.68, 0, 7); ctx.fill(); }
    ctx.fillStyle = solid && !light ? '#fff' : '#191919'; ctx.font = '600 ' + (r < 14 ? 10 : n > 99 ? 13 : 12) + 'px system-ui,"Segoe UI",sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(n, q[0], q[1] + 0.5);
    taken.push([q[0] - r, q[1] - r, q[0] + r, q[1] + r]); hits.push({ x: q[0], y: q[1], r: r + 2, group: g });
  }
  function box(x, y, a) { var c = a * 0.55; ctx.beginPath(); ctx.moveTo(x - a + c, y - a); ctx.arcTo(x + a, y - a, x + a, y + a, c); ctx.arcTo(x + a, y + a, x - a, y + a, c); ctx.arcTo(x - a, y + a, x - a, y - a, c); ctx.arcTo(x - a, y - a, x + a, y - a, c); ctx.fill(); }
  function drawPin(o, q) {
    if (o.kind === 'minor') { // a rounded square, not to be taken for the round points of the other layers
      var a = pair ? 6 : 7.5; ctx.fillStyle = '#fff'; box(q[0], q[1], a + 1.6); ctx.fillStyle = colourOf(o); box(q[0], q[1], a);
      if (!pair) { ctx.fillStyle = '#fff'; ctx.font = '11px "Segoe UI Symbol",system-ui,sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(KIND[o.cat][1] + '\uFE0E', q[0], q[1] + 0.5); }
      taken.push([q[0] - a, q[1] - a, q[0] + a, q[1] + a]); hits.push({ x: q[0], y: q[1], r: 12, item: o }); return;
    }
    var c = colourOf(o), r = o.kind === 'special' ? 8 : V.z < 9 ? 4.5 : 6;
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(q[0], q[1], r + 1.8, 0, 7); ctx.fill(); ctx.fillStyle = c; ctx.beginPath(); ctx.arc(q[0], q[1], r, 0, 7); ctx.fill();
    if (o.kind === 'special') { ctx.fillStyle = '#fff'; ctx.font = '10px "Segoe UI Symbol",system-ui,sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(CAT[o.cat][1] + '\uFE0E', q[0], q[1] + 0.5); }
    taken.push([q[0] - r, q[1] - r, q[0] + r, q[1] + r]); hits.push({ x: q[0], y: q[1], r: Math.max(12, r + 3), item: o });
  }
  function drawBack(sp) {
    var margin = playing ? 0 : Math.round(Math.min(220, Math.max(W, H) * 0.2) * dpr), c = ctx, w = W, h = H; // in real pixels, so nothing is blurred when still
    var bw = cv.width + 2 * margin, bh = cv.height + 2 * margin; if (back.width !== bw || back.height !== bh) { back.width = bw; back.height = bh; }
    ctx = backCtx; W = bw / dpr; H = bh / dpr; hits = []; roundLines(); screenTransform();
    var c0 = toWorld(-12, -12), c1 = toWorld(W + 12, H + 12); view = [(c0[0] - OX) * U, (c0[1] - OY) * U, (c1[0] - OX) * U, (c1[1] - OY) * U];
    drawBase(); var near = detailInView(); if (S.bg === 'base') drawGround(near); if (TILES[S.bg]) drawTiles();
    drawFills();
    if (near.length) drawLocal(near); if (S.roads && S.bg !== 'osm') drawRoads();
    if (S.borders) drawBorders(); if (S.regions) drawRegions();
    if (S.military) drawShapes(military, hatch, '#c22a2b', 0.75);
    if (sp.length) drawShapes(sp, colourOf, colourOf, 0.45);
    if (own) drawOwn();
    chosen().forEach(function (o, i) {
      var edge = o.path || o.com && o.com.path; if (!edge) return; var k = worldTransform();
      if (cmp) { ctx.globalAlpha = 0.35; ctx.fillStyle = PAIR[i]; ctx.fill(edge); ctx.globalAlpha = 1; }
      if (o.box) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 5 / k; ctx.stroke(edge); } ctx.strokeStyle = PAIR[i]; ctx.lineWidth = (o.box ? 2.5 : 2) / k; ctx.stroke(edge); screenTransform();
    });
    B = { x: V.x, y: V.y, s: scale(), w: W, h: H, hits: hits }; stale = false; ctx = c; W = w; H = h;
  }
  function draw(now) {
    asked = false; if (!cv.width || !cv.height) return; // hidden page
    stepAnim(now);
    roundLines(); level = pickLevel(); var state = [level, grouped('place'), grouped('special'), S.group, S.regions, focus()].join();
    if (state !== level0) { if (level0 && !still) { split = now; lastPos = nowPos; } level0 = state; }
    var sp = S.special ? special.filter(function (o) { return catOn[o.cat]; }) : [], fresh = B && !stale && moving();
    if (fresh) { var k = scale() / B.s, ox = (V.x - B.x) * B.s, oy = (V.y - B.y) * B.s; fresh = k > 0.5 && k < 2.1 && Math.abs(ox) + W / 2 / k <= B.w / 2 && Math.abs(oy) + H / 2 / k <= B.h / 2; }
    if (!fresh) drawBack(sp);
    k = scale() / B.s; hits = B.hits.slice(); taken = []; ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(back, cv.width / 2 + ((B.x - V.x) * B.s - B.w / 2) * k * dpr, cv.height / 2 + ((B.y - V.y) * B.s - B.h / 2) * k * dpr, back.width * k, back.height * k); screenTransform();
    var c0 = toWorld(-12, -12), c1 = toWorld(W + 12, H + 12); view = [(c0[0] - OX) * U, (c0[1] - OY) * U, (c1[0] - OX) * U, (c1[1] - OY) * U]; // from here on only what is on the screen
    if (own) drawOwnPoints();
    if (S.cells && (placesOn() && grouped('place') || S.special && grouped('special') || S.minor && minor && grouped('minor'))) drawCells();

    var mg = S.minor && minor ? visibleGroups('minor', minorShown) : [], pg = placesOn() ? visibleGroups('place', shown) : [], sg = sp.length ? visibleGroups('special', sp) : [], drawn = [], next = new Map();
    pg.forEach(function (g) { var w = moveFrom(g, now), q = toScreen(w[0], w[1]); drawn.push([g, q, g.items.length > 1 ? radius(g) : 7]); g.items.forEach(function (o) { next.set(o, w); }); });
    sg.concat(mg).forEach(function (g) { // the groups of the second layer step aside when they would cover the first ones
      var w = g.kind === 'minor' ? [g.x, g.y] : moveFrom(g, now), q = toScreen(w[0], w[1]), r = g.items.length > 1 ? radius(g) : 9;
      if (g.kind !== 'minor') g.items.forEach(function (o) { next.set(o, w); });
      if (g.kind !== 'minor' && g.items.length === 1 && (g.items[0].box[2] - g.items[0].box[0]) * scale() / U > 26) return;
      if (g.items.length > 1) for (var i = 0; i < drawn.length; i++) { var o = drawn[i], dx = q[0] - o[1][0], dy = q[1] - o[1][1], d = Math.hypot(dx, dy) || 1, need = r + o[2] + 5; if (d < need) { q[0] += dx / d * (need - d); q[1] += (dy / d || 1) * (need - d); } }
      drawn.push([g, q, r]);
    });
    nowPos = next; if (split && now - split >= 260) split = 0; if (split) repaint();
    drawn.sort(function (a, b) { return a[0].items.length - b[0].items.length; }).forEach(function (d) { if (d[0].items.length > 1) drawGroup(d[0], d[1]); else drawPin(d[0].items[0], d[1]); });
    if (S.regions) drawn.slice().reverse().forEach(function (d) { var g = d[0]; if (!g.region) return; ctx.font = '600 11.5px system-ui,"Segoe UI",sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; var w = ctx.measureText(g.region).width / 2 + 2, y = d[1][1] + d[2] + 9; if (free([d[1][0] - w, y - 6, d[1][0] + w, y + 6])) halo(g.region, d[1][0], y); });
    var mine = chosen(); mine.forEach(function (o, i) { if (!o.x || o.box) return; var s = toScreen(o.x, o.y); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(s[0], s[1], 10, 0, 7); ctx.fill(); ctx.fillStyle = PAIR[i]; ctx.beginPath(); ctx.arc(s[0], s[1], 7.5, 0, 7); ctx.fill(); label(o, s, true); });
    if (placesOn()) drawn.forEach(function (d) { var o = d[0].items[0]; if (d[0].items.length === 1 && o.kind === 'place' && mine.indexOf(o) < 0 && !d[0].region && (V.z >= 9.3 || shown.length < 40)) label(o, d[1]); });
    if (S.roads && S.bg !== 'osm' && S.bg !== 'none') { drawTowns(); drawStreetNames(detailInView()); }
    if (mg.length && (!grouped('minor') || pair || F.word)) drawn.forEach(function (d) { var o = d[0].items[0]; if (d[0].items.length === 1 && o.kind === 'minor' && o !== sel && V.z >= 11) label(o, d[1]); });
    drawBar(pg.length + sg.length + mg.length);
  }
  function label(p, q, strong) {
    if (p.kind !== 'place' && p.kind !== 'minor') return;
    ctx.font = (strong ? '700 14px' : p.kind === 'minor' ? '11.5px' : V.z >= 11 ? '600 13px' : '600 11.5px') + ' system-ui,"Segoe UI",sans-serif'; ctx.textBaseline = 'middle';
    var t = p.kind === 'minor' ? p.name : labelOf(p), w = ctx.measureText(t).width, right = [q[0] + 9, q[1] - 7, q[0] + 13 + w, q[1] + 7], left = [q[0] - 13 - w, q[1] - 7, q[0] - 9, q[1] + 7];
    if (strong) { var end = phone() || below() || $('card').hidden ? W : $('card').offsetLeft; if (right[2] > end - 4 && q[0] < end && left[0] > 4) { taken.push(left); right = null; } else taken.push(right); } else if (!free(right)) { if (!free(left)) return; right = null; }
    ctx.textAlign = right ? 'left' : 'right'; halo(t, q[0] + (right ? 11 : -11), q[1], p.kind === 'minor' && !strong ? '#3d4855' : undefined);
  }
  var barText = '';
  function drawBar(n) {
    var m = 40075016.7 * Math.cos(latOf(V.y) * Math.PI / 180) / scale(), max = m * 90, pow = Math.pow(10, Math.floor(Math.log10(max))), v = [5, 2, 1].map(function (i) { return i * pow; }).filter(function (i) { return i <= max; })[0];
    $('scale').style.width = Math.round(v / m) + 'px'; $('scale').textContent = v >= 1000 ? v / 1000 + ' km' : v + ' m';
    var st = 'zoom ' + num(V.z, 1) + (S.group && n && (grouped('place') && placesOn() || grouped('special') && S.special || grouped('minor') && S.minor) ? ' · ' + (S.regions && !S.special && !S.minor ? T('regionsN', n) : T('groups', n, level)) : '');
    var by = (TILES[S.bg] ? TILES[S.bg].by : '© OpenStreetMap contributors') + (S.bg === 'sat' ? ' · © OpenStreetMap contributors' : '') + ' · Regione Sardegna';
    var lv = tour && $('tour').querySelector('.level'); if (lv && lv.textContent !== T('tourLevel', level)) lv.textContent = T('tourLevel', level);
    $('zin').disabled = V.z >= ZMAX - 1e-6; $('zout').disabled = V.z <= ZMIN + 1e-6;
    if (st + by !== barText) { barText = st + by; $('state').textContent = st; $('attrib').textContent = by; }
  }

  // ---------- own GeoJSON ----------
  function readOwn(file) {
    file.text().then(function (t) {
      var g = JSON.parse(t), fs = g.type === 'FeatureCollection' ? g.features : g.type === 'Feature' ? [g] : [{ geometry: g, properties: {} }], out = [], bad = false;
      function pt(c) { if (!(Math.abs(c[0]) <= 180 && Math.abs(c[1]) <= 85)) bad = true; return [mercX(c[0]), mercY(c[1])]; }
      function flat(line) { var r = new Float64Array(line.length * 2); line.forEach(function (c, i) { var p = pt(c); r[2 * i] = (p[0] - OX) * U; r[2 * i + 1] = (p[1] - OY) * U; }); return r; }
      function add(ge, props) {
        if (!ge) return;
        var c = ge.coordinates, point = function (q) { var p = pt(q); out.push({ kind: 'own', props: props, x: p[0], y: p[1] }); };
        var form = function (rings, closed) { var o = { kind: 'own', props: props, rings: rings, closed: closed, path: pathOf(rings, closed), box: boxOf(rings) }; o.x = OX + (o.box[0] + o.box[2]) / 2 / U; o.y = OY + (o.box[1] + o.box[3]) / 2 / U; out.push(o); };
        if (ge.type === 'Point') point(c); else if (ge.type === 'MultiPoint') c.forEach(point); else if (ge.type === 'LineString') form([flat(c)], false); else if (ge.type === 'MultiLineString') form(c.map(flat), false);
        else if (ge.type === 'Polygon') form(c.map(flat), true); else if (ge.type === 'MultiPolygon') form([].concat.apply([], c).map(flat), true); else if (ge.type === 'GeometryCollection') ge.geometries.forEach(function (h) { add(h, props); }); else bad = true;
      }
      fs.forEach(function (f) { add(f.geometry, f.properties || {}); });
      if (bad || !out.length) throw new Error('coordinates');
      own = out; $('ownDel').hidden = false; ownMsg(T('ownOk', file.name, num(out.length)));
      var b = [Infinity, Infinity, -Infinity, -Infinity]; out.forEach(function (o) { var q = o.box || [(o.x - OX) * U, (o.y - OY) * U, (o.x - OX) * U, (o.y - OY) * U]; b = [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.max(b[2], q[2]), Math.max(b[3], q[3])]; });
      fitBox({ box: b }, 14);
    }).catch(function () { ownMsg(T('ownBad'), true); });
  }
  function ownMsg(t, err) { $('ownMsg').textContent = t; $('ownMsg').classList.toggle('err', !!err); tab('layers'); $('panel').classList.remove('folded'); foldIcon(); $('ownMsg').scrollIntoView({ block: 'nearest' }); redraw(); }
  function drawOwn() {
    var k = worldTransform(); ctx.strokeStyle = '#6a4ce2'; ctx.fillStyle = 'rgba(106,76,226,.28)'; ctx.lineWidth = 2 / k;
    own.forEach(function (o) { if (o.path) { if (o.closed) { ctx.fill(o.path, 'evenodd'); hits.push({ poly: o }); } ctx.stroke(o.path); } }); screenTransform();
  }
  function drawOwnPoints() {
    own.forEach(function (o) { if (!o.path) { var q = toScreen(o.x, o.y); if (q[0] < -9 || q[0] > W + 9 || q[1] < -9 || q[1] > H + 9) return; ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(q[0], q[1], 7, 0, 7); ctx.fill(); ctx.fillStyle = '#6a4ce2'; ctx.beginPath(); ctx.arc(q[0], q[1], 5.5, 0, 7); ctx.fill(); hits.push({ x: q[0], y: q[1], r: 11, item: o }); } });
  }

  // ---------- pointer, wheel and keys ----------
  var drag = null, pinch = null, lastTap = null, lastSel = null, fingers = new Map();
  function under(px, py) {
    for (var i = hits.length - 1; i >= 0; i--) { var h = hits[i]; if (h.r && Math.hypot(h.x - px, h.y - py) <= h.r) return h; }
    var w = toWorld(px, py), x = (w[0] - OX) * U, y = (w[1] - OY) * U, best = null;
    hits.forEach(function (h) { if (h.poly && inside(h.poly, x, y)) { var b = h.poly.box, a = (b[2] - b[0]) * (b[3] - b[1]); if (!best || a < best.a) best = { a: a, item: h.poly }; } });
    if (best) return best;
    if (S.borders || S.places) for (i = 0; i < comuni.length; i++) if (inside(comuni[i], x, y)) return { item: comuni[i].place, soft: true };
    return null;
  }
  function pinchInfo() { var p = Array.from(fingers.values()); return { d: Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]), x: (p[0][0] + p[1][0]) / 2, y: (p[0][1] + p[1][1]) / 2 }; }
  cv.addEventListener('pointerdown', function (e) {
    if (e.button) return;
    if (e.isPrimary) { fingers.clear(); pinch = null; } // a new first finger: forget any the phone never told us had left
    try { cv.setPointerCapture(e.pointerId); } catch (x) { /* synthetic event */ }
    anim = null; $('tip').hidden = true; fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (fingers.size === 2) { var p = pinchInfo(); pinch = { d: p.d, z: V.z, w: toWorld(p.x, p.y) }; drag = null; } else drag = { x: e.clientX, y: e.clientY, vx: V.x, vy: V.y, far: false };
  });
  cv.addEventListener('pointermove', function (e) {
    if (fingers.has(e.pointerId)) fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (pinch && fingers.size === 2) { var p = pinchInfo(); V.z = Math.max(ZMIN, Math.min(ZMAX, pinch.z + Math.log2(p.d / pinch.d))); var s = scale(); V.x = pinch.w[0] - (p.x - W / 2) / s; V.y = pinch.w[1] - (p.y - H / 2) / s; repaint(); return; }
    if (drag) {
      if (!drag.far && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
      drag.far = true; cv.classList.add('drag'); V.x = drag.vx - (e.clientX - drag.x) / scale(); V.y = drag.vy - (e.clientY - drag.y) / scale(); keepInside(); repaint(); return;
    }
    if (e.pointerType === 'mouse') hover(e.clientX, e.clientY);
  });
  function up(e) {
    fingers.delete(e.pointerId); cv.classList.remove('drag');
    if (pinch) { // the finger left on the screen goes on dragging
      if (fingers.size < 2) { pinch = null; var f = Array.from(fingers.values())[0]; drag = f ? { x: f[0], y: f[1], vx: V.x, vy: V.y, far: true } : null; lastTap = null; moved(); } return;
    }
    var d = drag; drag = null; if (!d) return;
    if (d.far) { moved(); return; }
    if (e.type !== 'pointerup') return;
    var t = performance.now(), twice = e.pointerType !== 'mouse' && lastTap && t - lastTap.t < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30;
    if (twice) { lastTap = null; if (sel && !lastSel) closeCard(); zoomBy(1, e.clientX, e.clientY); return; } // double tap, which Safari does not report as dblclick
    lastTap = e.pointerType === 'mouse' ? null : { t: t, x: e.clientX, y: e.clientY }; lastSel = sel; tap(e.clientX, e.clientY);
  }
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('pointerleave', function () { $('tip').hidden = true; });
  document.addEventListener('gesturestart', function (e) { e.preventDefault(); }); // Safari: pinch belongs to the map, not to the page
  cv.addEventListener('dblclick', function (e) { if (lastTap) return; var h = under(e.clientX, e.clientY); if (!h || h.soft) zoomBy(1, e.clientX, e.clientY); });
  cv.addEventListener('wheel', function (e) { e.preventDefault(); $('tip').hidden = true; zoomBy(-Math.max(-1, Math.min(1, e.deltaY / (e.deltaMode ? 3 : e.ctrlKey ? 25 : 120))), e.clientX, e.clientY); }, { passive: false });
  cv.addEventListener('keydown', function (e) {
    var m = { ArrowLeft: [-90, 0], ArrowRight: [90, 0], ArrowUp: [0, -90], ArrowDown: [0, 90] }[e.key];
    if (m) { e.preventDefault(); V.x += m[0] / scale(); V.y += m[1] / scale(); moved(); } else if (e.key === '+' || e.key === '=') zoomBy(1); else if (e.key === '-') zoomBy(-1);
  });
  addEventListener('keydown', function (e) { if (e.key !== 'Escape' || $('shot').open || $('about').open) return; if (sel) closeCard(); else if (tour) endTour(); });
  function tap(px, py) {
    var h = under(px, py);
    if (cmp && !cmp.b && !(h && h.group)) { // choosing the second municipality: anywhere inside it will do
      var w = toWorld(px, py), x0 = (w[0] - OX) * U, y0 = (w[1] - OY) * U, c = h && h.item.com || comuni.filter(function (o) { return inside(o, x0, y0); })[0];
      if (c && c.place) pick(c.place); return;
    }
    if (!h) { if (sel) closeCard(); return; }
    if (h.group) { var x = h.group.items.map(function (o) { return o.x; }), y = h.group.items.map(function (o) { return o.y; }), z = V.z; fit(Math.min.apply(0, x), Math.min.apply(0, y), Math.max.apply(0, x), Math.max.apply(0, y), 14); if (anim && anim.z < z + 0.8) anim.z = Math.min(ZMAX, z + 0.8); return; }
    open(h.item);
  }
  function hover(px, py) {
    var h = under(px, py), t = $('tip'); cv.classList.toggle('hit', !!h);
    if (!h || (h.soft && V.z < 9)) { t.hidden = true; return; }
    t.textContent = '';
    if (h.group) { var g = h.group, n = g.items.length; t.append((g.region ? g.region + ' · ' : '') + T(g.kind === 'place' ? 'group' : g.kind === 'minor' ? 'groupM' : 'groupA', num(n))); t.append(el('small', g.kind === 'place' ? g.items.slice(0, 6).map(labelOf).join(', ') + (n > 6 ? ' ' + T('andMore', n - 6) : '') : catCount(g.items))); }
    else { var o = h.item; t.append(titleOf(o)); if (o.kind === 'place') t.append(el('small', norm(o.it) === norm(o.sc) ? o.sub : (labelOf(o) === o.it ? o.sc : o.it) + ' · ' + o.sub)); else if (o.kind === 'special') t.append(el('small', T('cat')[o.cat])); else if (o.kind === 'minor') t.append(el('small', T('kinds')[o.cat] + (o.com ? ' · ' + labelOf(o.com.place) : ''))); }
    t.hidden = false; var w = t.offsetWidth; t.style.left = Math.min(px + 14, W - w - 6) + 'px'; t.style.top = Math.min(py + 14, H - t.offsetHeight - 6) + 'px';
  }
  function catCount(items) {
    if (items[0].kind === 'minor' && pair) return PAIRS[pair].map(function (v, i) { return v[0] + ' ' + num(items.filter(function (o) { return o.v === i; }).length); }).join(', ');
    var words = T(items[0].kind === 'minor' ? 'kinds' : 'cat'), c = {}; items.forEach(function (o) { c[o.cat] = (c[o.cat] || 0) + 1; }); return Object.keys(c).sort(function (a, b) { return c[b] - c[a]; }).map(function (k) { return words[k] + ' ' + num(c[k]); }).join(', '); }
  function titleOf(o) { return o.kind === 'place' ? labelOf(o) : o.kind === 'minor' ? o.name : o.kind === 'special' ? o.desc || T('cat')[o.cat] : o.kind === 'military' ? o.name || T('noName') : String(o.props.name || o.props.Nome || o.props.nome || o.props.NAME || T('own')); }

  // ---------- card ----------
  function el(tag, text, cls) { var e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; }
  function button(text, fn, cls) { var b = el('button', text, cls); b.type = 'button'; b.onclick = fn; return b; }
  // From the keyboard the focus goes into the card, and comes back when the card is closed.
  var opener = null;
  function follows() { var f = document.activeElement, fromPanel = f.tagName === 'BUTTON' && ($('list').contains(f) || $('charts').contains(f)); if (fromPanel) opener = f; return fromPanel || $('card').contains(f); }
  function closeCard() {
    var back = $('card').contains(document.activeElement) && ([opener, $('list').querySelector('.on')].filter(function (e) { return e && e.isConnected && e.offsetParent; })[0] || cv);
    sel = cmp = opener = null; $('card').hidden = true; document.body.classList.remove('carded', 'comparing'); markList(); writeHash(); redraw(); if (back) back.focus({ preventScroll: true });
  }
  function showCard(c, follow) { // the title and the × stay at the top while the rest scrolls
    var top = el('div', undefined, 'top'), h = c.querySelector('h3'); top.append(h, c.querySelector('.x')); c.prepend(top); c.setAttribute('aria-label', h.textContent); c.hidden = false; markList(); writeHash(); redraw(); if (follow) c.focus({ preventScroll: true }); }
  function rows(list) { var d = el('dl'); list.forEach(function (r) { if (r[1]) { d.append(el('dt', r[0]), el('dd', r[1])); } }); return d; }
  function link(t, href) { var a = el('a', t); a.href = href; a.target = '_blank'; a.rel = 'noopener'; return a; }
  function copyLink(e) {
    var b = e.target, url = location.href.split('#')[0] + hashText(), ask = function () { prompt(T('share'), url); }; writeHash(); if (!navigator.clipboard) { ask(); return; }
    navigator.clipboard.writeText(url).then(function () { b.textContent = T('copied'); setTimeout(function () { b.textContent = T('share'); }, 1600); }, ask);
  }
  function linkButton() { return button(T('share'), copyLink, 'link'); }
  function reopen() { if (cmp) compareCard(); else open(sel); }
  function open(o) {
    if (cmp && !cmp.b && o.kind === 'place') { pick(o); return; }
    var follow = follows(); cmp = null; document.body.classList.remove('comparing'); sel = o; var c = $('card'); c.textContent = ''; c.scrollTop = 0; document.body.classList.add('carded');
    var x = button('×', closeCard, 'x'); x.setAttribute('aria-label', T('close')); c.append(x);
    var act = el('div', undefined, 'act');
    if (o.kind === 'place') placeCard(c, o);
    else if (o.kind === 'minor') { minorCard(c, o); act.append(link('OpenStreetMap', 'https://www.openstreetmap.org/' + { n: 'node/', w: 'way/', r: 'relation/' }[o.osm[0]] + o.osm.slice(1))); }
    else if (o.kind === 'special') { c.append(el('h3', titleOf(o)), rows([[T('type'), T('cat')[o.cat]], [T('area'), num(o.ha, 1) + ' ha'], [T('town'), o.com && o.com.name]]), el('p', T('srcReg'), 'note')); }
    else if (o.kind === 'military') { c.append(el('h3', titleOf(o)), rows([[T('type'), T('milType') + (o.mil ? ' (' + o.mil.replace(/_/g, ' ') + ')' : '')], [T('area'), num(o.km2, o.km2 < 10 ? 2 : 0) + ' km²']]), el('p', T('srcOsm'), 'note')); act.append(link('OpenStreetMap', 'https://www.openstreetmap.org/' + (o.osm[0] === 'w' ? 'way/' : 'relation/') + o.osm.slice(1))); }
    else { c.append(el('h3', titleOf(o)), rows(Object.keys(o.props).slice(0, 40).map(function (k) { var v = o.props[k]; return [k, v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)]; }))); }
    if (o.kind === 'place') act.append(button(T('cmp'), function () { startCompare(o); }, 'link'));
    act.prepend(button(T('zoomTo'), function () { if (o.com && o.kind === 'place') fitBox(o.com, 13.5); else if (o.box) fitBox(o, 16); else centreOn(o.x, o.y, 15); }, 'link'));
    if (o.kind === 'place') act.append(link('OpenStreetMap', 'https://www.openstreetmap.org/?mlat=' + o.lat + '&mlon=' + o.lng + '#map=14/' + o.lat + '/' + o.lng), linkButton(), button(T('img'), function () { shot(o); }, 'link'));
    c.append(act); showCard(c, follow);
  }
  function minorCard(c, o) {
    c.append(el('h3', o.name)); if (o.sc) c.append(el('div', o.sc, 'sc'));
    c.append(rows([[T('type'), T('kinds')[o.cat]], [T('height'), o.ele ? num(o.ele) + ' m' : '']]));
    if (o.com) { var h = el('div', undefined, 'chips'); h.append(button(labelOf(o.com.place), function () { open(o.com.place); })); c.append(el('h4', T('town')), h); }
    var ws = o.words.map(function (w) { return [w, minor.filter(function (m) { return m.words.indexOf(w) >= 0; }).length]; }).filter(function (w) { return w[1] > 1; });
    if (ws.length) { h = el('div', undefined, 'chips'); ws.forEach(function (w) { var b = button(w[0] + ' · ' + num(w[1]), function () { if (F.word !== w[0]) setWord(w[0]); else whole(); }); h.append(b); }); c.append(el('h4', T('sameWord')), h); }
    c.append(el('p', T('srcOsm'), 'note'));
  }
  var DOC = /(?=Compartiment |Codex Dipl|Codice Dipl|Rationes Dec|Condaghe |Chorographia|Carte Volgari|Rendite [Pp]isane|Liber Fondachi|RDS|RdS|CDS|CSMB|De Rebus|Carta )/; // the documents are often written one after the other without a space
  function root(p) { var w = norm(p.it); return /^(san|santa|sant'|villa|monte)/.test(w) ? '' : w.replace(/[^a-z]/g, '').slice(0, 4); }
  function placeCard(c, p) {
    c.append(el('h3', p.sc), el('div', norm(p.sc) === norm(p.it) ? '' : p.it, 'sc'));
    c.append(rows([[T('region'), p.subFull.replace(/\s*\/\s*/g, ' / ') || p.sub], [T('demonym'), p.dem.join(', ')], [T('century'), p.year ? centName(p.cent) : T('unknown')], [T('area'), num(p.com.km2, 1) + ' km²'], [T('istat'), p.com.istat]]));
    var ch = el('div', undefined, 'chips');
    p.origins.forEach(function (k) { ch.append(button(T('origins')[k], function () { setFilter('origin', k); })); }); p.themes.forEach(function (k) { ch.append(button(T('themes')[k], function () { setFilter('theme', k); })); });
    if (ch.childNodes.length) c.append(ch);
    c.append(el('h4', T('ety')));
    if (p.texts.length) { if (T('etyLang')) c.append(el('p', T('etyLang'), 'note')); p.texts.forEach(function (t) { var b = el('blockquote'); if (S.lang === 'en') b.lang = 'it'; b.append(el('b', t[1] || T('other')), t[2]); c.append(b); }); } else c.append(el('p', T('etyNone')));
    if (p.first && /[a-z]/i.test(p.first)) { c.append(el('h4', T('first'))); p.first.split(DOC).forEach(function (x) { x = x.replace(/^[\s;,.]+|[\s;,]+$/g, ''); if (x) { var f = el('p', x); f.lang = 'it'; c.append(f); } }); }
    var near = p.com.near.map(function (i) { return comuni[i].place; }), alike = places.filter(function (o) { return o !== p && root(o) && root(o) === root(p); });
    [[near, 'nearby'], [alike.length < 16 ? alike : [], 'alike']].forEach(function (g) {
      if (!g[0].length) return; var h = el('div', undefined, 'chips'); g[0].forEach(function (o) { h.append(button(labelOf(o), function () { open(o); centreOn(o.x, o.y, Math.max(10.5, Math.min(V.z, 13))); })); }); c.append(el('h4', T(g[1])), h);
    });
    var a = special.filter(function (o) { return o.com === p.com; }); if (a.length) c.append(el('h4', T('inside') + ' (' + a.length + ')'), el('p', catCount(a)));
    var m = minor ? minor.filter(function (o) { return o.com === p.com; }) : []; if (m.length) { var was = pair; pair = ''; c.append(el('h4', T('insideM') + ' (' + num(m.length) + ')'), el('p', catCount(m))); pair = was; }
  }

  // ---------- two municipalities side by side ----------
  function chosen() { return cmp ? cmp.b ? [cmp.a, cmp.b] : [cmp.a] : sel ? [sel] : []; }
  function startCompare(p) { cmp = { a: p, b: null }; compareCard(); var i = $('card').querySelector('input'); (matchMedia('(pointer:coarse)').matches ? $('card') : i).focus({ preventScroll: true }); } // on a phone the keyboard would cover the suggestions
  function pick(p) { if (p === cmp.a) return; cmp.b = p; compareCard(); fitTwo(); $('card').querySelector('thead button').focus({ preventScroll: true }); }
  function fitTwo() {
    if (!cmp.b) { centreOn(cmp.a.x, cmp.a.y, Math.max(V.z, 10)); return; }
    var a = cmp.a.com.box, b = cmp.b.com.box; fit(OX + Math.min(a[0], b[0]) / U, OY + Math.min(a[1], b[1]) / U, OX + Math.max(a[2], b[2]) / U, OY + Math.max(a[3], b[3]) / U, 12.5);
  }
  function kmBetween(a, b) { var r = Math.PI / 180, h = Math.pow(Math.sin((b.lat - a.lat) * r / 2), 2) + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.pow(Math.sin((b.lng - a.lng) * r / 2), 2); return 12742 * Math.asin(Math.sqrt(h)); }
  function compareCard() {
    var a = cmp.a, b = cmp.b, c = $('card'); sel = a; c.textContent = ''; c.scrollTop = 0; document.body.classList.add('carded'); document.body.classList.toggle('comparing', !!b);
    var x = button('×', closeCard, 'x'); x.setAttribute('aria-label', T('close')); c.append(x);
    if (b) comparison(c, a, b); else picker(c, a);
    showCard(c);
  }
  function picker(c, a) {
    var box = el('input', undefined, 'find'), list = el('div', undefined, 'names'), hints = el('div'); box.type = 'search'; box.placeholder = T('cmpPh'); box.setAttribute('aria-label', T('cmpPh')); box.autocomplete = 'off';
    c.append(el('h3', T('cmpWith', a.sc)), el('p', T('cmpHint'), 'note'), box, list, hints);
    var near = a.com.near.map(function (i) { return comuni[i].place; }), alike = places.filter(function (o) { return o !== a && root(o) && root(o) === root(a); });
    [[near, 'nearby'], [alike.length < 16 ? alike : [], 'alike']].forEach(function (g) { if (!g[0].length) return; var h = el('div', undefined, 'chips'); g[0].forEach(function (o) { h.append(button(labelOf(o), function () { pick(o); })); }); hints.append(el('h4', T(g[1])), h); });
    box.oninput = function () {
      var q = norm(box.value.trim()); list.textContent = ''; hints.hidden = !!q; if (!q) return;
      var rank = function (p) { var i = p.keyName.indexOf(q); return i === 0 || p.keyName.indexOf(' ' + q) >= 0 ? 0 : 1; }, found = places.filter(function (p) { return p !== a && p.keyName.indexOf(q) >= 0; }).sort(function (m, n) { return rank(m) - rank(n); });
      found.slice(0, 6).forEach(function (o) { list.append(button(norm(o.sc) === norm(o.it) ? o.sc : o.sc + ' · ' + o.it, function () { pick(o); })); });
      if (!found.length) list.append(el('p', T('cmpNone'), 'note'));
    };
    box.onkeydown = function (e) { var b = list.querySelector('button'); if (e.key === 'Enter' && b) b.click(); };
    var act = el('div', undefined, 'act'); act.append(button(T('tourBack'), function () { cmp = null; open(a); }, 'link')); c.append(act);
  }
  function comparison(c, a, b) {
    var two = [a, b], both = function (k) { return a[k].filter(function (v) { return b[k].indexOf(v) >= 0; }); }, shared = both('origins').map(function (k) { return T('origins')[k]; }).concat(both('themes').map(function (k) { return T('themes')[k]; }));
    var t = el('table'), head = el('tr'), body = el('tbody'), hh = el('thead'); t.setAttribute('aria-label', T('cmpT', a.sc, b.sc)); head.append(el('td'));
    two.forEach(function (p, i) { var h = el('th'), d = el('i', undefined, 'dot'); h.scope = 'col'; d.style.background = PAIR[i]; h.append(d, button(p.sc.replace(/([\/\-])/g, '$1\u200b'), function () { cmp = null; open(p); centreOn(p.x, p.y, Math.max(10.5, Math.min(V.z, 13))); }, 'link')); if (norm(p.sc) !== norm(p.it)) h.append(el('span', p.it)); head.append(h); });
    var row = function (name, get) { var r = el('tr'), h = el('th', name); h.scope = 'row'; r.append(h); two.forEach(function (p) { var d = el('td'); d.append.apply(d, [].concat(get(p))); r.append(d); }); body.append(r); };
    var words = function (k) { return function (p) { var out = []; p[k].forEach(function (v, i) { if (i) out.push(' · '); out.push(el(both(k).indexOf(v) >= 0 ? 'b' : 'span', T(k)[v])); }); return out.length ? out : ['–']; }; };
    row(T('century'), function (p) { var o = oldest(p); return [p.year ? centName(p.cent) : T('unknown')].concat(o.text ? el('small', o.text) : []); });
    row(T('region'), function (p) { return [p.sub]; }); row(T('demonym'), function (p) { return [p.dem.join(', ') || '–']; }); row(T('area'), function (p) { return [num(p.com.km2, 1) + ' km²']; });
    row(T('originsT'), words('origins')); row(T('themesT'), words('themes')); hh.append(head); t.append(hh, body);
    var facts = [T('cmpKm', num(kmBetween(a, b), 0))]; if (a.com.near.indexOf(comuni.indexOf(b.com)) >= 0) facts.push(T('cmpNear')); if (a.sub === b.sub) facts.push(T('cmpSub'));
    c.append(el('h3', T('cmpT', a.sc, b.sc)), t, el('p', facts.join(' · ')), el('p', shared.length ? T('cmpBoth', shared.join(' · ')) : T('cmpNo')), el('h4', T('ety'))); if (T('etyLang')) c.append(el('p', T('etyLang'), 'note'));
    var g = el('div', undefined, 'two'); two.forEach(function (p, i) { var d = el('div'); d.setAttribute('role', 'group'); d.setAttribute('aria-label', p.sc); p.texts.forEach(function (x) { var q = el('blockquote'); q.lang = 'it'; q.style.borderColor = PAIR[i]; q.append(el('b', x[1] || T('other')), x[2]); d.append(q); }); g.append(d); }); c.append(g);
    var act = el('div', undefined, 'act'); act.append(button(T('cmpOther'), function () { startCompare(a); }, 'link'), linkButton()); c.append(act);
  }

  // ---------- the card as an image ----------
  function wrap(g, text, w, max) { // the lines that fit, or null when the text is longer
    var out = [], l = ''; text.split(/\s+/).forEach(function (x) { var t = l ? l + ' ' + x : x; if (l && g.measureText(t).width > w) { out.push(l); l = x; } else l = t; });
    out.push(l); return out.length > max ? null : out;
  }
  function cut(g, text, w, max) { // as many whole words as possible, then dots
    var l = wrap(g, text, w, max), words = text.split(/\s+/); while (!l && words.length > 1) { words.pop(); l = wrap(g, words.join(' ').replace(/[\s,;:.(]+$/, '') + '…', w, max); } return l || [text];
  }
  function oldest(p) { // the document of the first record; many are dated only by century, so a year is given only if it is written there
    if (!p.year) return { year: '', text: '' };
    var list = p.first.split(DOC).map(function (x) { return x.replace(/^[\s;,.]+|[\s;,]+$/g, ''); }), y = String(p.year), i = list.findIndex(function (x) { return new RegExp('(^|\\D)' + y + '(\\D|$)').test(x); });
    if (i < 0) return { year: '', text: '' };
    var t = list[i], e = t.indexOf(';', t.indexOf(y)); return { year: y, text: e > 0 ? t.slice(0, e) : t };
  }
  function paintCard(p) {
    var c = document.createElement('canvas'), g = c.getContext('2d'), FONT = ' system-ui,"Segoe UI",sans-serif', INK = '#191919', SOFT = '#5c5c5c', L = 64, C = 1080, R = C - L;
    c.width = C; c.height = 1350;
    var write = function (t, x, y, font, ink) { g.font = font + FONT; g.fillStyle = ink || INK; g.fillText(t, x, y); };
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, C, 1350); g.fillStyle = '#0f4a96'; g.fillRect(0, 0, C, 112);
    write('TASMA-OSM', L, 70, '700 38px', '#ffffff'); var tw = g.measureText('TASMA-OSM').width; write(T('subtitle'), L + tw + 22, 69, '400 28px', '#d9e4f3');
    var size = 92; do { size -= 2; g.font = '700 ' + size + 'px' + FONT; } while (size > 40 && g.measureText(p.sc).width > R - L);
    write(p.sc, L, 220, '700 ' + size + 'px'); if (norm(p.sc) !== norm(p.it)) write(p.it, L, 274, '400 36px', SOFT);
    // the island: the municipality, its historical region and the borders
    var X = 620, Y = 320, w = R - X, h = 640, b = boxOf(coast), k = Math.min(w / (b[2] - b[0]), h / (b[3] - b[1])), ox = X + (w - (b[2] - b[0]) * k) / 2 - b[0] * k, oy = Y + (h - (b[3] - b[1]) * k) / 2 - b[1] * k;
    g.save(); g.setTransform(k, 0, 0, k, ox, oy); g.lineJoin = 'round'; g.fillStyle = '#eceae3'; g.fill(land);
    g.fillStyle = '#a9c8f0'; places.forEach(function (o) { if (o.sub === p.sub) g.fill(o.com.path); });
    g.strokeStyle = '#ffffff'; g.lineWidth = 1.4 / k; comuni.forEach(function (o) { g.stroke(o.path); });
    g.strokeStyle = '#8c97a5'; g.lineWidth = 1.6 / k; g.stroke(land); g.fillStyle = '#c9540f'; g.fill(p.com.path); g.restore();
    var q = p.com.box, cx = ox + (q[0] + q[2]) / 2 * k, cy = oy + (q[1] + q[3]) / 2 * k; g.strokeStyle = '#c9540f'; g.lineWidth = 4; g.beginPath(); g.arc(cx, cy, Math.max(24, Math.hypot(q[2] - q[0], q[3] - q[1]) / 2 * k + 10), 0, 7); g.stroke();
    // the facts
    var y = 356, W1 = X - L - 40, fact = function (name, lines, font, step) { write(name, L, y, '400 25px', SOFT); y += step; lines.forEach(function (t, i) { write(t, L, y, font); y += step; }); y += 14; };
    var old = oldest(p); g.font = '700 46px' + FONT; fact(T('century'), cut(g, p.year ? centName(p.cent) : T('unknown'), W1, 2), '700 46px', 50); y -= 26;
    if (old.text) { g.font = '400 25px' + FONT; cut(g, old.text, W1, 4).forEach(function (t) { write(t, L, y, '400 25px', INK); y += 34; }); } y += 30;
    g.font = '600 32px' + FONT; fact(T('region'), cut(g, p.sub, W1, 2), '600 32px', 40);
    if (p.dem.length) { g.font = '600 32px' + FONT; fact(T('demonym'), cut(g, p.dem.slice(0, 2).join(', '), W1, 2), '600 32px', 40); }
    fact(T('area'), [num(p.com.km2, 1) + ' km²'], '600 32px', 40);
    // one etymology: the most recent that fits whole, always with its source
    var F1 = '400 31px', named = p.texts.filter(function (t) { return t[1] && t[2]; }), pick = null, lines = null; g.font = F1 + FONT; if (!named.length) named = p.texts.filter(function (t) { return t[2]; });
    named.slice().reverse().some(function (t) { var l = t[2].length > 24 && wrap(g, t[2], R - L - 56, 5); if (l) { pick = t; lines = l; } return !!l; });
    if (!pick && named.length) { pick = named.reduce(function (a, o) { return o[2].length < a[2].length ? o : a; }); lines = cut(g, pick[2], R - L - 56, 5); }
    var top = 1000, bh = 0;
    if (pick) {
      bh = 66 + lines.length * 42 + 14; g.fillStyle = '#f1f4f8'; g.beginPath(); g.rect(L, top, R - L, bh); g.fill(); g.fillStyle = '#257de0'; g.fillRect(L, top, 6, bh);
      var n = p.texts.length > 1 ? T('imgMore', p.texts.length) : T('imgOne'); g.textAlign = 'right'; write(n, R - 24, top + 42, '400 25px', SOFT); g.textAlign = 'left'; var nw = g.measureText(n).width;
      g.font = '600 25px' + FONT; write(cut(g, pick[1] ? T('imgEty', pick[1]) : T('imgAtlas'), R - L - 76 - nw, 1)[0], L + 28, top + 42, '600 25px', SOFT);
      lines.forEach(function (t, i) { write(t, L + 28, top + 88 + i * 42, F1); });
    }
    var end = top + bh + 40; write('© OpenStreetMap contributors · Regione Sardegna', L, end, '400 21px', SOFT); if (location.protocol === 'https:') { g.textAlign = 'right'; write(location.host, R, end, '400 21px', SOFT); }
    var out = document.createElement('canvas'); out.width = C; out.height = end + 26; out.getContext('2d').drawImage(c, 0, 0); return out; // no empty space under a short text
  }
  function shot(p) { // the preview opens at once; the file follows, up to a second later, and must be ready before the touch on Share
    var d = $('shot'), card = paintCard(p), name = 'tasma-' + norm(p.it).replace(/[^a-z0-9]+/g, '-') + '.png', type = { type: 'image/png' }, blob = null, url = '', act = el('div', undefined, 'act'), wait = [];
    var add = function (text, fn) { var b = button(text, fn, 'btn'); b.disabled = true; wait.push(b); act.append(b); };
    if (window.File && navigator.canShare && navigator.canShare({ files: [new File(['x'], name, type)] })) add(T('imgShare'), function () { navigator.share({ files: [new File([blob], name, type)], title: p.sc }).catch(function () { /* closed by the user */ }); });
    if (window.ClipboardItem && navigator.clipboard && navigator.clipboard.write) add(T('imgCopy'), function (e) { var b = e.target; navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]).then(function () { b.textContent = T('copied'); }, function () { b.disabled = true; }); });
    add(T('imgSave'), function () { saveAs(url, name); }); act.append(button(T('close'), function () { d.close(); }, 'btn'));
    d.textContent = ''; d.setAttribute('aria-label', T('imgAria')); d.append(card, act);
    d.onclick = function (e) { if (e.target === d) d.close(); };
    d.onclose = function () { if (d.open) return; d.textContent = ''; if (url) setTimeout(function () { URL.revokeObjectURL(url); }, 10000); };
    d.showModal();
    card.toBlob(function (made) {
      if (card.parentNode !== d) return; // closed in the meantime
      if (!made) { card.replaceWith(el('p', T('imgBad'))); return; }
      blob = made; url = URL.createObjectURL(blob); wait.forEach(function (b) { b.disabled = false; });
      var img = el('img'); img.width = card.width; img.height = card.height; img.alt = T('imgAria') + ': ' + p.sc; img.onload = function () { if (card.parentNode === d) card.replaceWith(img); }; img.src = url; // a real picture can also be kept with a long press
    }, 'image/png');
  }
  function saveAs(url, name) { var a = el('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove(); }

  // ---------- data and method ----------
  var LINKS = { atlas: 'https://webgis2.regione.sardegna.it/geonetwork/srv/api/records/R_SARDEG:609dddb5-6542-4bad-86cd-9028e210e9fa', borders: 'https://webgis2.regione.sardegna.it/geonetwork/srv/api/records/R_SARDEG:11111111-1111-1111-1111-111111113294', osm: 'https://www.openstreetmap.org/copyright' };
  function about() {
    var d = $('about'), x = button('×', function () { d.close(); }, 'x'), part = function (title) { d.append(el('h4', T(title))); }, N = [places.filter(function (p) { return !p.year; }).length, places.filter(function (p) { return p.year && !oldest(p).year; }).length, places.filter(function (p) { return p.origins.length > 1; }).length, places.length];
    var put = function (s, v) { return s.replace(/\{(\d)\}/g, function (m, i) { return num(v[i]); }); }, row = function (name, text) { var p = el('p'); p.append(el('b', name), ' ', text); d.append(p); return p; };
    x.setAttribute('aria-label', T('close')); d.textContent = ''; d.setAttribute('aria-label', T('about')); var top = el('div', undefined, 'top'); top.append(el('h3', T('about')), x); d.append(top, el('p', T('aboutIntro'), 'note'));
    part('aboutData'); T('aboutSrc').forEach(function (s) { var p = row(s[0], put(s[1], [places.length])), a; if (s[2]) { a = el('a', T('aboutOpen')); a.href = LINKS[s[3]]; a.target = '_blank'; a.rel = 'noopener'; a.setAttribute('aria-label', T('aboutOpen') + ': ' + s[0]); p.append(' ', el('span', s[2], 'lic'), ' ', a); } });
    part('aboutHow'); T('aboutSteps').forEach(function (s) { row(s[0], put(s[1], N)); });
    part('aboutLimits'); var u = el('ul'); T('aboutWarn').forEach(function (t) { u.append(el('li', t)); }); d.append(u);
    d.onclick = function (e) { if (e.target === d) d.close(); }; d.showModal(); d.scrollTop = 0;
  }

  // ---------- list, menus, charts ----------
  var LIMIT = 80;
  function drawList() {
    activeBar(); var l = $('list'); l.textContent = ''; $('count').textContent = T('count', num(shown.length), num(places.length)); $('reset').hidden = !filtering() && !Object.keys(TEST).some(function (k) { return F[k] !== ''; }) && !F.word && !pair;
    shown.slice(0, LIMIT).forEach(function (p) { var b = button(undefined, function () { open(p); if (phone()) { $('panel').classList.add('folded'); foldIcon(); } if (cmp) fitTwo(); else centreOn(p.x, p.y, phone() ? 11 : Math.max(11, Math.min(V.z, 13))); }); b.append(el('b', p.sc), el('span', (norm(p.sc) === norm(p.it) ? '' : p.it + ' · ') + p.sub + (p.year ? ' · ' + centName(p.cent) : ''))); b._p = p; l.append(b); });
    if (shown.length > LIMIT) l.append(el('p', T('more', shown.length - LIMIT), 'note'));
    var found = [];
    if (F.q.length > 2) { // the search also looks among the minor places
      if (!minor) { loadMinor(); l.append(el('p', T('loading'), 'note')); }
      else {
        var first = new RegExp('(^|[^a-z])' + F.q.replace(/[^a-z0-9]/g, '.')); found = minor.filter(function (o) { return o.key.indexOf(F.q) >= 0; });
        found.sort(function (a, b) { return (a.key.indexOf(F.q) ? first.test(a.key) ? 1 : 2 : 0) - (b.key.indexOf(F.q) ? first.test(b.key) ? 1 : 2 : 0); });
        if (found.length) l.append(el('h2', T('minorN', num(found.length))));
        found.slice(0, 40).forEach(function (o) { var b = button(undefined, function () { open(o); if (phone()) { $('panel').classList.add('folded'); foldIcon(); } centreOn(o.x, o.y, Math.max(13.5, Math.min(V.z, 16))); }); b.append(el('b', o.name), el('span', T('kinds')[o.cat] + (o.com ? ' · ' + labelOf(o.com.place) : '') + (o.ele ? ' · ' + num(o.ele) + ' m' : ''))); b._p = o; l.append(b); });
        if (found.length > 40) l.append(el('p', T('more', num(found.length - 40)), 'note'));
      }
    }
    if (!shown.length && !found.length && (minor || F.q.length < 3)) l.append(el('p', T('none'), 'note'));
    markList();
  }
  function exportCsv() { // the places now in the list, ready for a spreadsheet
    var sep = S.lang === 'it' ? ';' : ',', head = ['name_it', 'name_sc', 'demonyms', 'historical_region', 'first_year', 'origins', 'themes', 'sources', 'lat', 'lon', 'istat', 'area_km2', 'first_records', 'etymology'];
    var cell = function (v) { v = String(v === null || v === undefined ? '' : v); if (/^[=+@]/.test(v)) v = "'" + v; return /["\n;,]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var out = [head].concat(shown.map(function (p) { return [p.it, p.sc, p.dem.join(', '), p.sub, p.year, p.origins.map(function (k) { return T('origins')[k]; }).join(', '), p.themes.map(function (k) { return T('themes')[k]; }).join(', '), p.srcs.join(', '), p.lat, p.lng, p.com.istat, p.com.km2, p.first, p.texts.map(function (t) { return (t[1] ? t[1] + ': ' : '') + t[2]; }).join(' | ')]; }));
    var url = URL.createObjectURL(new Blob(['\ufeff' + out.map(function (r) { return r.map(cell).join(sep); }).join('\r\n')], { type: 'text/csv' })); saveAs(url, 'tasma-places.csv'); setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
  }
  function markList() { Array.from($('list').children).forEach(function (b) { if (b._p) { b.classList.toggle('on', b._p === sel); b.setAttribute('aria-current', b._p === sel); } }); }
  function counts(get, skip) { var m = new Map(); places.forEach(function (p) { if (passes(p, skip)) [].concat(get(p)).forEach(function (k) { m.set(k, (m.get(k) || 0) + 1); }); }); return m; }
  function setFilter(k, v) { F[k] = String(F[k]) === String(v) ? '' : v; applyFilters(); }
  var SUBS = Array.from(new Set(places.map(function (p) { return p.sub; }))).sort(function (a, b) { return a.localeCompare(b, 'it'); }), CENTS = Array.from(new Set(places.map(function (p) { return p.cent; }))).sort(function (a, b) { return (a || 99) - (b || 99); });
  function fill(id, opts, val, all) { var s = $(id); s.textContent = ''; (all ? [['', T('all')]] : []).concat(opts).forEach(function (o) { var e = el('option', o[1]); e.value = o[0]; s.append(e); }); s.value = val; }
  function pairs(k) { return Object.entries(T(k)); }
  function syncFilters() {
    [['f-sub', 'sub'], ['f-origin', 'origin'], ['f-theme', 'theme'], ['f-cent', 'cent']].forEach(function (a) { $(a[0]).value = F[a[1]]; });
    $('year').value = F.year; $('yearText').textContent = F.year < 1900 ? T('yearTo', F.year) : T('yearAll');
  }
  function drawCharts() {
    if (S.tab !== 'insights') return;
    var box = $('charts'), top = $('p-insights').scrollTop, was = box.contains(document.activeElement) && document.activeElement._k; box.textContent = '';
    function chart(title, data, key, pressed, act) {
      var max = Math.max.apply(0, data.map(function (d) { return d[2]; }).concat(1)), b = el('div', undefined, 'bars' + (data.some(function (d) { return pressed(d[0]); }) ? ' sel' : ''));
      data.forEach(function (d) { var r = button(undefined, function () { act(d[0]); }), i = el('i'), w = el('span', undefined, 'b'); i.style.width = 100 * d[2] / max + '%'; if (d[3]) i.style.background = d[3]; w.append(i); r.append(el('span', d[1], 't'), w, el('span', num(d[2], 1), 'v')); r.title = d[1] + ': ' + num(d[2], 1); r.setAttribute('aria-pressed', pressed(d[0])); r._k = title + d[0]; b.append(r); });
      box.append(el('h2', title), b);
    }
    function dim(title, key, get, keys, name, sort) {
      var m = counts(get, key), d = (keys || Array.from(m.keys())).map(function (k) { return [k, name(k), m.get(k) || 0]; });
      if (sort) d.sort(function (a, b) { return b[2] - a[2]; }); if (key === 'sub' || key === 'src') d = d.filter(function (a, i) { return i < 12 || String(F[key]) === a[0]; });
      chart(title, d, key, function (k) { return String(F[key]) === String(k); }, function (k) { setFilter(key, k); });
    }
    dim(T('chCent'), 'cent', function (p) { return p.cent; }, CENTS, centName);
    dim(T('chOrigin'), 'origin', function (p) { return p.origins; }, Object.keys(T('origins')), function (k) { return T('origins')[k]; }, true);
    dim(T('chTheme'), 'theme', function (p) { return p.themes; }, Object.keys(T('themes')), function (k) { return T('themes')[k]; }, true);
    dim(T('chFam'), 'fam', function (p) { return p.fam; }, Object.keys(FAM), function (k) { return T('fams')[k]; }, true);
    dim(T('chSrc'), 'src', function (p) { return p.srcs; }, null, function (k) { return k; }, true);
    dim(T('chSub'), 'sub', function (p) { return p.sub; }, null, function (k) { return k; }, true);
    if (S.minor && minor) {
      var wc = {}; minor.forEach(function (o) { if (kindOn[o.cat]) o.words.forEach(function (w) { wc[w] = (wc[w] || 0) + 1; }); });
      chart(T('chWord'), Object.keys(wc).map(function (w) { return [w, w, wc[w]]; }).sort(function (a, b) { return b[2] - a[2]; }).filter(function (d, i) { return i < 24 || d[0] === F.word; }), 'word', function (w) { return F.word === w; }, setWord);
    } else { box.append(el('h2', T('chWord')), button(T('minorShow'), function () { S.minor = true; loadMinor(); syncLayers(); redraw(); drawCharts(); }, 'link')); }
    var n = {}; special.forEach(function (o) { n[o.cat] = (n[o.cat] || 0) + 1; });
    chart(T('chArea'), Object.keys(CAT).map(function (k) { return [k, T('cat')[k], n[k], CAT[k][0]]; }).sort(function (a, b) { return b[2] - a[2]; }), 0, function (k) { return S.special && catOn[k] && Object.keys(CAT).filter(function (c) { return catOn[c]; }).length === 1; }, function (k) { var one = S.special && Object.keys(CAT).every(function (c) { return catOn[c] === (c === k); }); Object.keys(CAT).forEach(function (c) { catOn[c] = one || c === k; }); S.special = !one; groupsDirty(); syncLayers(); drawCharts(); redraw(); });
    chart(T('chMil'), military.slice(0, 8).map(function (m, i) { return [i, titleOf(m), m.km2, '#ec4647']; }), 0, function (i) { return sel === military[i]; }, function (i) { S.military = true; syncLayers(); open(military[i]); fitBox(military[i], 14); drawCharts(); });
    if (was) Array.from(box.querySelectorAll('button')).some(function (b) { if (b._k === was) b.focus({ preventScroll: true }); return b._k === was; });
    $('p-insights').scrollTop = top;
  }

  // ---------- panel ----------
  var CHECK = { places: 'l-places', group: 'l-group', cells: 'l-cells', borders: 'l-borders', roads: 'l-roads', special: 'l-special', military: 'l-military', regions: 'l-regions', minor: 'l-minor' };
  function ticks(id, show, MAP, words, on, list, change) { var c = $(id), n = {}; c.textContent = ''; if (!show) return; list.forEach(function (o) { n[o.cat] = (n[o.cat] || 0) + 1; }); Object.keys(MAP).forEach(function (k) { var l = el('label', undefined, 'ck'), i = el('input'), s = el('i', MAP[k][1] + '\uFE0E', 'sw'); i.type = 'checkbox'; i.checked = on[k]; i.onchange = function () { on[k] = i.checked; change(); }; s.style.background = MAP[k][0]; l.append(i, s, el('span', words[k]), el('em', num(n[k] || 0))); c.append(l); }); }
  function syncLayers() {
    activeBar();
    Object.keys(CHECK).forEach(function (k) { $(CHECK[k]).checked = S[k]; }); $('l-cells').disabled = !S.group; $('names').value = S.names; $('colour').value = S.colour;
    Array.from($('bg').children).forEach(function (b) { b.setAttribute('aria-pressed', b.value === S.bg); });
    ticks('cats', S.special, CAT, T('cat'), catOn, special, function () { groupsDirty(); redraw(); });
    ticks('kinds', S.minor && minor && !pair, KIND, T('kinds'), kindOn, minor || [], function () { applyMinor(); drawCharts(); });
    $('pairBox').hidden = !S.minor || !minor; var pl = $('pairs'); pl.textContent = '';
    if (S.minor && minor && pair) PAIRS[pair].forEach(function (v, i) { var a = el('span'), d = el('i'); d.style.background = VARIANT[i]; a.append(d, v.join(', ') + ' ' + num(minorShown.filter(function (o) { return o.v === i; }).length)); pl.append(a); });
    $('minorMsg').textContent = !S.minor ? '' : !minor ? T('loading') : pair ? T('pairNote') : F.word ? T('wordOnly', F.word, num(minorShown.length)) : T('minorNote');
    $('wordDel').hidden = !(S.minor && F.word);
    var r = $('ramp'); r.textContent = '';
    if (S.colour !== 'plain') (S.colour === 'cent' ? CENTS.map(function (k) { return [k ? RAMP[Math.min(6, k - 11)] : GREY, centName(k)]; }) : [7, 6, 5, 4, 3, 2, 1, 0].map(function (k) { return [k ? RAMP[7 - k] : GREY, k > 1 ? T('srcN', k === 7 ? '7+' : k) : T('src' + k)]; })).forEach(function (a) { var s = el('span'), i = el('i'); i.style.background = a[0]; s.append(i, a[1]); r.append(s); });
    save();
  }
  function tab(t) { S.tab = t; ['explore', 'layers', 'insights'].forEach(function (k) { $('t-' + k).setAttribute('aria-selected', k === t); $('t-' + k).tabIndex = k === t ? 0 : -1; $('p-' + k).hidden = k !== t; }); drawCharts(); save(); }
  function foldIcon() { var f = $('panel').classList.contains('folded'); $('fold').textContent = f ? '▼' : '▲'; $('fold').setAttribute('aria-expanded', !f); activeBar(); }
  function activeBar() { // with the panel closed a filter would go unnoticed, above all after opening a link on a phone
    var words = S.minor && (pair || F.word), b = $('active'); b.hidden = !!tour || !$('panel').classList.contains('folded') || !words && !filtering();
    if (!b.hidden) b.textContent = (!words ? T('count', num(shown.length), num(places.length)) : pair ? PAIRS[pair].map(function (v) { return v[0]; }).join(' / ') : T('wordShort', F.word)) + ' · ' + T('active');
    b.onclick = function () { $('panel').classList.remove('folded'); tab(words ? 'layers' : 'explore'); foldIcon(); $('fold').focus({ preventScroll: true }); };
  }
  function translate() {
    document.documentElement.lang = S.lang; document.title = 'TASMA-OSM v1.1 · ' + T('subtitle');
    document.querySelectorAll('[data-t]').forEach(function (e) { e.textContent = T(e.dataset.t); }); document.querySelectorAll('[data-aria]').forEach(function (e) { e.setAttribute('aria-label', T(e.dataset.aria)); }); document.querySelectorAll('[data-ph]').forEach(function (e) { e.placeholder = T(e.dataset.ph); });
    $('lang').textContent = S.lang === 'en' ? 'IT' : 'EN';
    fill('f-sub', SUBS.map(function (s) { return [s, s]; }), F.sub, true); fill('f-origin', pairs('origins'), F.origin, true); fill('f-theme', pairs('themes'), F.theme, true); fill('f-cent', CENTS.map(function (c) { return [c, centName(c)]; }), F.cent, true); fill('names', pairs('names'), S.names); fill('colour', pairs('colours'), S.colour);
    fill('pair', [['', T('pairNo')]].concat(Object.keys(PAIRS).map(function (k) { return [k, T('pairWord')[k] + ': ' + PAIRS[k].map(function (v) { return v[0]; }).join(' / ')]; })), pair);
    $('bg').textContent = ''; pairs('bg').forEach(function (b) { var e = button(b[1], function () { S.bg = b[0]; syncLayers(); redraw(); }); e.value = b[0]; $('bg').append(e); });
    syncLayers(); syncFilters(); drawList(); drawCharts(); if (sel) reopen(); if (tour) tourBox(); redraw();
  }
  // ---------- guided tour: five views; at the end the map goes back to what it was ----------
  var TOUR = [
    { set: function () { S.minor = true; pair = 'red'; }, n: function () { return [0, 1].map(function (i) { return num(minorShown.filter(function (o) { return o.v === i; }).length); }); } },
    { set: function () { S.minor = true; KINDS.forEach(function (k) { kindOn[k] = k === 'nuraghe'; }); }, n: function () { return [num(minorShown.length)]; } },
    { set: function () { S.regions = true; }, n: function () { return [SUBS.length]; } },
    { set: function () { F.year = still ? 1400 : 1020; }, n: function () { var g = places.filter(function (p) { return p.sub === 'Gaddura'; }), no = function (p) { return !p.year; }; return [places.filter(no).length, g.filter(no).length, g.length]; }, run: function () { if (!still) $('play').click(); } },
    { set: function () { S.cells = true; }, n: function () { return []; }, view: function () { centreOn(mercX(9), mercY(40.1), 9); } }
  ];
  function clearFilters() { Object.keys(TEST).forEach(function (k) { F[k] = ''; }); F.year = 1900; F.word = pair = ''; $('q').value = ''; }
  function refresh() { $('pair').value = pair; if (S.minor) loadMinor(); applyMinor(); groupsDirty(); syncLayers(); applyFilters(); }
  function startTour() {
    if (tour) return; stop(); if (sel) closeCard();
    tour = { i: 0, folded: $('panel').classList.contains('folded'), keep: JSON.stringify({ S: S, F: F, kinds: kindOn, pair: pair, q: $('q').value, v: [V.x, V.y, V.z] }) };
    if (phone()) { $('panel').classList.add('folded'); foldIcon(); }
    document.body.classList.add('touring'); goTo(0);
  }
  function goTo(i) {
    stop(); if (sel) closeCard(); tour.i = i; clearFilters(); KINDS.forEach(function (k) { kindOn[k] = true; });
    Object.assign(S, { bg: 'base', places: true, minor: false, special: false, military: false, regions: false, cells: false, group: true, borders: true, roads: true, colour: 'plain' });
    TOUR[i].set(); refresh(); tourBox(); (TOUR[i].view || whole)(); if (TOUR[i].run) TOUR[i].run();
    $('tour').querySelector('.next').focus({ preventScroll: true });
  }
  function tourBox(problem) {
    var b = $('tour'), i = tour.i, text = T('tourSteps')[i], values = TOUR[i].n(), had = document.activeElement && b.contains(document.activeElement), wait = S.minor && !minor;
    b.textContent = ''; b.hidden = false; var x = button('×', endTour, 'x'); x.setAttribute('aria-label', T('tourEnd'));
    b.append(x, el('p', T('tourN', i + 1, TOUR.length), 'note'), el('h3', text[0]), el('p', problem || (wait ? T('loading') : text[1].replace(/\{(\d)\}/g, function (m, k) { return values[+k]; }))));
    if (S.minor && minor && pair) { var key = el('div', undefined, 'key'); PAIRS[pair].forEach(function (v, k) { var s = el('span'), d = el('i'); d.style.background = VARIANT[k]; s.append(d, v[0]); key.append(s); }); b.append(key); }
    if (S.cells) { var lv = el('p', T('tourLevel', pickLevel()), 'level'); lv.setAttribute('aria-live', 'off'); b.append(lv); }
    var act = el('div', undefined, 'act'), back = button(T('tourBack'), function () { goTo(tour.i - 1); }, 'btn'), last = i === TOUR.length - 1; back.disabled = !i;
    var next = button(T(last ? 'tourEnd' : 'tourNext'), last ? endTour : function () { goTo(tour.i + 1); }, 'btn next'); act.append(back, next); b.append(act);
    if (had) next.focus({ preventScroll: true });
  }
  function endTour() {
    stop(); if (sel) closeCard(); var k = JSON.parse(tour.keep), folded = tour.folded; tour = null; $('tour').hidden = true; document.body.classList.remove('touring');
    k.S.lang = S.lang; k.S.tab = S.tab; Object.assign(S, k.S); Object.assign(F, k.F); Object.assign(kindOn, k.kinds); pair = k.pair; $('q').value = k.q;
    $('panel').classList.toggle('folded', folded); foldIcon(); refresh(); fly(k.v[0], k.v[1], k.v[2]); $('tourGo').focus({ preventScroll: true });
  }
  function stop() { clearInterval(playing); playing = null; playIcon(); }
  function playIcon() { $('play').textContent = playing ? '❚❚\uFE0E' : '▶\uFE0E'; $('play').setAttribute('aria-pressed', !!playing); $('count').setAttribute('aria-live', playing ? 'off' : 'polite'); } // no reading aloud at every step
  $('lang').onclick = function () { S.lang = S.lang === 'en' ? 'it' : 'en'; translate(); };
  $('fold').onclick = function () { $('panel').classList.toggle('folded'); foldIcon(); };
  ['explore', 'layers', 'insights'].forEach(function (k, i) { $('t-' + k).onclick = function () { tab(k); }; $('t-' + k).onkeydown = function (e) { var d = { ArrowRight: 1, ArrowLeft: 2 }[e.key], n; if (d) { n = ['explore', 'layers', 'insights'][(i + d) % 3]; tab(n); $('t-' + n).focus(); } }; });
  $('q').oninput = function () { F.q = norm(this.value.trim()); applyFilters(); };
  $('q').onkeydown = function (e) { var b = $('list').querySelector('button'); if (e.key === 'Enter' && b) b.click(); };
  [['f-sub', 'sub'], ['f-origin', 'origin'], ['f-theme', 'theme'], ['f-cent', 'cent']].forEach(function (a) { $(a[0]).onchange = function () { F[a[1]] = this.value; applyFilters(); }; });
  $('year').oninput = function () { stop(); F.year = +this.value; applyFilters(); };
  $('play').onclick = function () { if (playing) { stop(); return; } if (F.year >= 1900) F.year = 1020; playing = setInterval(function () { F.year = Math.min(1900, F.year + 10); if (F.year >= 1900) stop(); applyFilters(); }, 90); playIcon(); };
  $('csv').onclick = exportCsv; $('tourGo').onclick = startTour;
  $('reset').onclick = function () { stop(); clearFilters(); $('pair').value = ''; applyMinor(); syncLayers(); applyFilters(); };
  Object.keys(CHECK).forEach(function (k) { $(CHECK[k]).onchange = function () { S[k] = this.checked; if (k === 'regions') groupsDirty(); if (k === 'minor' && S.minor) loadMinor(); syncLayers(); drawCharts(); redraw(); }; });
  $('pair').onchange = function () { pair = this.value; F.word = ''; applyMinor(); syncLayers(); drawList(); if (pair) whole(); };
  $('wordDel').onclick = function () { setWord(F.word); };
  $('names').onchange = function () { S.names = this.value; save(); redraw(); };
  $('colour').onchange = function () { S.colour = this.value; syncLayers(); redraw(); };
  $('file').onchange = function () { if (this.files[0]) readOwn(this.files[0]); this.value = ''; };
  $('ownDel').onclick = function () { own = null; this.hidden = true; if (sel && sel.kind === 'own') closeCard(); $('ownMsg').textContent = T('ownNote'); $('ownMsg').classList.remove('err'); redraw(); };
  addEventListener('dragover', function (e) { e.preventDefault(); }); addEventListener('drop', function (e) { e.preventDefault(); if (e.dataTransfer.files[0]) readOwn(e.dataTransfer.files[0]); });
  $('aboutGo').onclick = about; $('linkGo').onclick = copyLink; $('zin').onclick = function () { zoomBy(1); }; $('zout').onclick = function () { zoomBy(-1); }; $('home').onclick = whole;
  function resize() { dpr = Math.min(2, devicePixelRatio || 1); // more would only slow phones down
    var w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr); if (B && w === cv.width && h === cv.height) return;
    var turned = B && W !== cv.clientWidth, wide = !phone(); W = cv.clientWidth; H = cv.clientHeight; cv.width = w; cv.height = h; stale = true; if (B) draw(performance.now()); else redraw();
    if (turned && wide && phone() && (tour || sel)) { $('panel').classList.add('folded'); foldIcon(); } if (turned && tour) (TOUR[tour.i].view || whole)(); } // at once: a new size empties the canvas, and waiting would show a white flash
  // (turned = the phone was rotated: the open panel must not cover the map, and the tour fits its view again)
  if (window.ResizeObserver) new ResizeObserver(resize).observe(cv); addEventListener('resize', resize); addEventListener('hashchange', function () { if (location.hash !== hashText()) { readHash(); redraw(); } });

  resize(); if (phone()) $('panel').classList.add('folded'); foldIcon(); translate(); tab(S.tab);
  if (!readHash()) { var keep = still; still = true; if (S.minor) loadMinor(); whole(); still = keep; }
})();
