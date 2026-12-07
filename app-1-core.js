/* ======================================================================
   KinWeave \u2014 part 1 of 4
   Constants, shared state, utilities, photo album, save files.

   Loads first. Everything the other parts need is hung off window.KW.
   ====================================================================== */

window.KW = window.KW || {};

(function (KW) {
'use strict';

/* ---------------------------------------------------------------- types */

KW.LINK_TYPES = {
  parent:    { label:'Parent \u2192 Child', short:'parent', color:'#7dd3fc', cat:'family', directed:true,
               fromLabel:'Parent', toLabel:'Child',
               hint:'Builds the generations in the Tree view. Everyone with the same parent is a sibling automatically, and cousins are worked out for you.' },
  spouse:    { label:'Spouse / Partner', short:'partner', color:'#f9a8d4', cat:'family', directed:false,
               fromLabel:'Person A', toLabel:'Person B',
               hint:'Drawn as a bond between two people on the same row.' },
  sibling:   { label:'Sibling', short:'sibling', color:'#a5b4fc', cat:'family', directed:false,
               fromLabel:'Person A', toLabel:'Person B',
               hint:'Anyone who shares a parent is already a sibling. Only add this when no parent is recorded.' },
  guardian:  { label:'Guardian \u2192 Ward', short:'guardian', color:'#c4b5fd', cat:'social', directed:true,
               fromLabel:'Guardian', toLabel:'Ward',
               hint:'Custody, fostering, adoption, godparenthood.' },
  mentor:    { label:'Mentor \u2192 Student', short:'mentor', color:'#67e8f9', cat:'social', directed:true,
               fromLabel:'Mentor', toLabel:'Student',
               hint:'Training or apprenticeship.' },
  friend:    { label:'Friend', short:'friend', color:'#86efac', cat:'social', directed:false,
               fromLabel:'Person A', toLabel:'Person B', hint:'' },
  ally:      { label:'Ally', short:'ally', color:'#bef264', cat:'social', directed:false,
               fromLabel:'Person A', toLabel:'Person B', hint:'' },
  colleague: { label:'Colleague', short:'colleague', color:'#d4d4d8', cat:'social', directed:false,
               fromLabel:'Person A', toLabel:'Person B', hint:'' },
  rival:     { label:'Rival', short:'rival', color:'#fdba74', cat:'social', directed:false,
               fromLabel:'Person A', toLabel:'Person B', hint:'' },
  enemy:     { label:'Enemy', short:'enemy', color:'#fca5a5', cat:'social', directed:false,
               fromLabel:'Person A', toLabel:'Person B', hint:'' }
};

KW.FAMILY_LINKS = { parent:1, spouse:1, sibling:1 };

KW.GENDER_COLOR = {
  female:'#f9a8d4', male:'#7dd3fc', nonbinary:'#c4b5fd',
  other:'#fdba74', unspecified:'#94a3b8'
};

KW.IN_MARRIED_COLOR = '#a78bfa';

/* tree layout metrics */
/* colours for each theme. applyTheme() copies the active set onto LINK_TYPES,
   GENDER_COLOR and IN_MARRIED_COLOR, so every renderer picks them up. */
KW.PALETTES = {
  dark: {
    label: 'Dark',
    chrome: '#0e1117',
    gender: { female:'#f9a8d4', male:'#7dd3fc', nonbinary:'#c4b5fd', other:'#fdba74', unspecified:'#94a3b8' },
    inMarried: '#a78bfa',
    link: { parent:'#7dd3fc', spouse:'#f9a8d4', sibling:'#a5b4fc', guardian:'#c4b5fd', mentor:'#67e8f9',
            friend:'#86efac', ally:'#bef264', colleague:'#d4d4d8', rival:'#fdba74', enemy:'#fca5a5' },
    bands: null
  },
  rainbow: {
    label: 'Rainbow pastel',
    chrome: '#fff7fb',
    gender: { female:'#ff8fb8', male:'#78bdfa', nonbinary:'#ae94ff', other:'#ffae5c', unspecified:'#b0abca' },
    inMarried: '#a07cff',
    link: { parent:'#62aef2', spouse:'#ff7fb0', sibling:'#97a3ff', guardian:'#ae94ff', mentor:'#42cbd8',
            friend:'#52cc8f', ally:'#9fd23f', colleague:'#b4aecb', rival:'#ffab55', enemy:'#ff7d8a' },
    /* one soft stripe per generation, red to violet */
    bands: ['#ffdbe4', '#ffe6d1', '#fff7c9', '#dcf6d9', '#d6f1ff', '#e3dcff', '#f5dcff']
  }
};

/* tree metrics. One person is either a card or a round photo with the name
   underneath. W/H = size of one person, GEN = gap between generations,
   UNIT = gap between neighbouring families, SP = gap between partners
   (the line to the children drops from the middle of this gap). */
KW.metrics = function (style, wide) {
  if (style === 'round') {
    return { style:'round', W:112, H:100, R:30, GEN:76, UNIT:26, SP:30, GROUP:150 };
  }
  return { style:'card', W: wide ? 182 : 150, H:54, R:15, GEN:100, UNIT:34, SP:40, GROUP:160 };
};

/* ---------------------------------------------------------------- state */

var META_KEY = 'kinweave.meta';
var WORLD_PREFIX = 'kinweave.world.';
var LEGACY_KEY = 'kinweave.v1';

KW.STORAGE_BUDGET = 5 * 1024 * 1024;

KW.meta  = { current:null, worlds:[], seq:1 };
KW.state = { people:[], links:[], photos:[], seq:1 };

KW.selectedId   = null;
KW.currentView  = 'tree';
KW.searchTerm   = '';
KW.editingId    = null;
KW.editingIsNew = false;
KW.typeEnabled  = {};
KW.dirSort      = { key:'name', dir:1 };
KW.webNodes     = [];
KW.webPeople    = [];
KW.familyFilter = 'all';
KW.pvList       = [];
KW.pvIdx        = 0;
KW.pickFor      = null;
KW.booted       = false;

Object.keys(KW.LINK_TYPES).forEach(function (k) { KW.typeEnabled[k] = true; });

/* ------------------------------------------------------------ preferences */

var PREFS_KEY = 'kinweave.prefs';
KW.prefs = { theme: 'dark', profileStyle: 'card' };

function loadPrefs() {
  try {
    var r = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null');
    if (r && KW.PALETTES[r.theme]) KW.prefs.theme = r.theme;
    if (r && (r.profileStyle === 'card' || r.profileStyle === 'round')) {
      KW.prefs.profileStyle = r.profileStyle;
    }
  } catch (e) {}
}

function savePrefs() {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(KW.prefs)); } catch (e) {}
}

function applyTheme() {
  var pal = KW.PALETTES[KW.prefs.theme] || KW.PALETTES.dark;
  Object.keys(KW.LINK_TYPES).forEach(function (k) {
    if (pal.link[k]) KW.LINK_TYPES[k].color = pal.link[k];
  });
  Object.keys(pal.gender).forEach(function (k) { KW.GENDER_COLOR[k] = pal.gender[k]; });
  KW.IN_MARRIED_COLOR = pal.inMarried;
  try {
    document.documentElement.setAttribute('data-theme', KW.prefs.theme);
    var m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute('content', pal.chrome);
  } catch (e) {}
}

function setPref(key, val) {
  if (key === 'theme' && !KW.PALETTES[val]) return;
  if (key === 'profileStyle' && val !== 'card' && val !== 'round') return;
  if (KW.prefs[key] === val) return;
  KW.prefs[key] = val;
  savePrefs();
  if (key === 'theme') applyTheme();
  if (KW.renderAll) KW.renderAll();
}

KW.loadPrefs = loadPrefs;
KW.applyTheme = applyTheme;
KW.setPref = setPref;

loadPrefs();
applyTheme();

/* ---------------------------------------------------------------- utils */

function $(s) { return document.querySelector(s); }
function $$(s) { return Array.prototype.slice.call(document.querySelectorAll(s)); }

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c];
  });
}

function uid(p) { return p + (KW.state.seq++); }

var _pidx = null, _phidx = null;

function reindex() {
  _pidx = {};
  KW.state.people.forEach(function (p) { _pidx[p.id] = p; });
  _phidx = {};
  KW.state.photos.forEach(function (x) { _phidx[x.id] = x; });
}

function person(id) { if (!_pidx) reindex(); return _pidx[id] || null; }
function photo(id)  { if (!_phidx) reindex(); return _phidx[id] || null; }
function nameOf(id) { var p = person(id); return p ? p.name : '(unknown)'; }

function initials(name) {
  var parts = String(name || '?').trim().split(/\s+/).slice(0, 2);
  var out = parts.map(function (w) { return w[0] ? w[0].toUpperCase() : ''; }).join('');
  return out || '?';
}

function lifespan(p) {
  if (!p.birth && !p.death) return '';
  return (p.birth || '?') + ' \u2013 ' + (p.death || (p.birth ? 'present' : '?'));
}

function yearOf(v) {
  var s = String(v || '');
  var m = s.match(/(\d{3,4})\s*$/) || s.match(/(\d{1,4})/);
  return m ? parseInt(m[1], 10) : null;
}

function fmtDate(ts) {
  if (!ts) return 'never';
  var d = new Date(ts);
  var diff = (Date.now() - ts) / 1000;
  if (diff < 90) return 'just now';
  if (diff < 3600) return Math.round(diff / 60) + ' min ago';
  if (diff < 86400) return Math.round(diff / 3600) + ' h ago';
  return d.toLocaleDateString();
}

function fmtBytes(b) {
  if (b < 1024) return b + ' B';
  if (b < 1024 * 1024) return (b / 1024).toFixed(0) + ' KB';
  return (b / 1024 / 1024).toFixed(2) + ' MB';
}

var toastTimer = null;
function toast(msg) {
  var el = $('#toast');
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { el.hidden = true; }, 3800);
}

function report(title, detail) {
  if (window.__kwShow) window.__kwShow(title, detail);
  else alert(title + '\n\n' + detail);
}

KW.$ = $;
KW.$$ = $$;
KW.esc = esc;
KW.uid = uid;
KW.reindex = reindex;
KW.person = person;
KW.photo = photo;
KW.nameOf = nameOf;
KW.initials = initials;
KW.lifespan = lifespan;
KW.yearOf = yearOf;
KW.fmtDate = fmtDate;
KW.fmtBytes = fmtBytes;
KW.toast = toast;
KW.report = report;

/* ---------------------------------------------------------------- photos */

function photosOf(id) {
  return KW.state.photos.filter(function (x) { return x.tags.indexOf(id) !== -1; });
}

function avatarPhoto(p) {
  if (!p) return null;
  if (p.avatar) {
    var ph = photo(p.avatar);
    if (ph && ph.tags.indexOf(p.id) !== -1) return ph;
  }
  var list = photosOf(p.id);
  return list.length ? list[0] : null;
}

function avatarUrl(p) {
  var ph = avatarPhoto(p);
  return ph ? ph.src : null;
}

function tagPhoto(photoId, personId) {
  var ph = photo(photoId);
  if (!ph || ph.tags.indexOf(personId) !== -1) return;
  ph.tags.push(personId);
}

function untagPhoto(photoId, personId) {
  var ph = photo(photoId);
  if (!ph) return;
  ph.tags = ph.tags.filter(function (x) { return x !== personId; });
  var p = person(personId);
  if (p && p.avatar === photoId) p.avatar = null;
}

/* a photo with an identical data URL is stored once and tagged many times */
function addPhoto(src) {
  for (var i = 0; i < KW.state.photos.length; i++) {
    if (KW.state.photos[i].src === src) return KW.state.photos[i];
  }
  var ph = { id: uid('ph'), src: src, title: '', note: '', tags: [] };
  KW.state.photos.push(ph);
  if (_phidx) _phidx[ph.id] = ph;
  return ph;
}

function deletePhoto(id) {
  KW.state.photos = KW.state.photos.filter(function (x) { return x.id !== id; });
  KW.state.people.forEach(function (p) { if (p.avatar === id) p.avatar = null; });
  reindex();
}

function resizeImage(file, maxPx) {
  return new Promise(function (resolve) {
    var reader = new FileReader();
    reader.onload = function () {
      var img = new Image();
      img.onload = function () {
        var w = img.width, h = img.height;
        var scale = Math.min(1, maxPx / Math.max(w, h));
        w = Math.round(w * scale);
        h = Math.round(h * scale);
        var cv = document.createElement('canvas');
        cv.width = w;
        cv.height = h;
        cv.getContext('2d').drawImage(img, 0, 0, w, h);
        resolve(cv.toDataURL('image/jpeg', 0.8));
      };
      img.onerror = function () { resolve(null); };
      img.src = reader.result;
    };
    reader.onerror = function () { resolve(null); };
    reader.readAsDataURL(file);
  });
}

function ingestFiles(files, tagId) {
  files = Array.prototype.slice.call(files || []);
  if (!files.length) return Promise.resolve(0);
  toast('Processing ' + files.length + ' image' + (files.length === 1 ? '' : 's') + '\u2026');
  var added = 0;
  var chain = Promise.resolve();
  files.forEach(function (f) {
    chain = chain.then(function () {
      return resizeImage(f, 640).then(function (url) {
        if (!url) return;
        var ph = addPhoto(url);
        if (tagId) tagPhoto(ph.id, tagId);
        added++;
      });
    });
  });
  return chain.then(function () { return added; });
}

KW.photosOf = photosOf;
KW.avatarPhoto = avatarPhoto;
KW.avatarUrl = avatarUrl;
KW.tagPhoto = tagPhoto;
KW.untagPhoto = untagPhoto;
KW.addPhoto = addPhoto;
KW.deletePhoto = deletePhoto;
KW.ingestFiles = ingestFiles;

/* --------------------------------------------------------------- storage */

function worldKey(id) { return WORLD_PREFIX + id; }

function worldMeta(id) {
  for (var i = 0; i < KW.meta.worlds.length; i++) {
    if (KW.meta.worlds[i].id === id) return KW.meta.worlds[i];
  }
  return null;
}

function currentWorldName() {
  var w = worldMeta(KW.meta.current);
  return w ? w.name : 'Untitled';
}

function writeMeta() {
  try { localStorage.setItem(META_KEY, JSON.stringify(KW.meta)); return true; }
  catch (e) { return false; }
}

function readWorld(id) {
  try {
    var r = localStorage.getItem(worldKey(id));
    return r ? JSON.parse(r) : null;
  } catch (e) { return null; }
}

function writeWorld(id, data) {
  try { localStorage.setItem(worldKey(id), JSON.stringify(data)); return true; }
  catch (e) {
    toast('Out of browser storage \u2014 could not save. Export a backup, then remove some photos.');
    return false;
  }
}

/* bring any shape of saved data up to the current model */
function normaliseWorld(d) {
  var st = {
    name: String((d && d.name) || 'Untitled'),
    people: (d && d.people instanceof Array) ? d.people : [],
    links:  (d && d.links  instanceof Array) ? d.links  : [],
    photos: (d && d.photos instanceof Array) ? d.photos : [],
    seq: (d && d.seq) || 1
  };

  st.photos = st.photos.filter(function (x) { return x && x.src; });
  st.photos.forEach(function (x) {
    if (!x.id) x.id = 'ph' + (st.seq++);
    if (!(x.tags instanceof Array)) x.tags = [];
    x.title = x.title || '';
    x.note = x.note || '';
  });

  var bySrc = {};
  st.photos.forEach(function (x) { bySrc[x.src] = x; });

  /* migrate legacy per-person photo arrays into the shared album, merging
     byte-identical images so one group shot is stored a single time */
  st.people.forEach(function (p) {
    if (!p.id) p.id = 'p' + (st.seq++);
    p.name = String(p.name || 'Unnamed');
    p.nickname = p.nickname || '';
    p.gender = p.gender || 'unspecified';
    p.occupation = p.occupation || '';
    p.birth = p.birth || '';
    p.death = p.death || '';
    p.bio = p.bio || '';

    var legacy = (p.photos instanceof Array) ? p.photos : null;
    if (!legacy) {
      if (typeof p.avatar !== 'string') p.avatar = null;
      return;
    }

    var ids = [];
    legacy.forEach(function (src) {
      if (typeof src !== 'string' || !src) return;
      var ph = bySrc[src];
      if (!ph) {
        ph = { id: 'ph' + (st.seq++), src: src, title: '', note: '', tags: [] };
        bySrc[src] = ph;
        st.photos.push(ph);
      }
      if (ph.tags.indexOf(p.id) === -1) ph.tags.push(p.id);
      ids.push(ph.id);
    });

    var ai = (typeof p.avatar === 'number') ? p.avatar : 0;
    p.avatar = ids.length ? (ids[Math.min(ai, ids.length - 1)] || ids[0]) : null;
    delete p.photos;
  });

  /* drop tags and links pointing at people who no longer exist */
  var alive = {};
  st.people.forEach(function (p) { alive[p.id] = 1; });

  st.photos.forEach(function (x) {
    x.tags = x.tags.filter(function (t) { return alive[t]; });
  });

  st.links = st.links.filter(function (l) {
    return l && KW.LINK_TYPES[l.type] && alive[l.from] && alive[l.to];
  });
  st.links.forEach(function (l) {
    if (!l.id) l.id = 'l' + (st.seq++);
    l.note = l.note || '';
  });

  var floor = st.people.length + st.photos.length + st.links.length + 2;
  if (st.seq < floor) st.seq = floor;

  return st;
}

function save() {
  if (!KW.meta.current) return false;
  var ok = writeWorld(KW.meta.current, {
    name: currentWorldName(),
    people: KW.state.people,
    links: KW.state.links,
    photos: KW.state.photos,
    seq: KW.state.seq
  });
  var w = worldMeta(KW.meta.current);
  if (w) {
    w.updated = Date.now();
    w.n = KW.state.people.length;
    w.l = KW.state.links.length;
    w.ph = KW.state.photos.length;
  }
  writeMeta();
  return ok;
}

function createWorld(name, data) {
  var id = 'w' + (KW.meta.seq++);
  var d = normaliseWorld({
    name: name,
    people: data && data.people,
    links: data && data.links,
    photos: data && data.photos,
    seq: data && data.seq
  });
  d.name = name;
  if (!writeWorld(id, d)) { KW.meta.seq--; return null; }
  KW.meta.worlds.push({
    id: id, name: name, updated: Date.now(),
    n: d.people.length, l: d.links.length, ph: d.photos.length
  });
  writeMeta();
  return id;
}

function loadCurrent() {
  var st = normaliseWorld(readWorld(KW.meta.current) || {});
  KW.state = { people: st.people, links: st.links, photos: st.photos, seq: st.seq };
  KW.selectedId = null;
  KW.familyFilter = 'all';
  KW.webNodes = [];
  reindex();
}

function switchWorld(id) {
  if (!worldMeta(id) || id === KW.meta.current) return;
  save();
  KW.meta.current = id;
  writeMeta();
  loadCurrent();
  KW.renderAll();
  toast('Opened \u201c' + currentWorldName() + '\u201d.');
}

function deleteWorld(id) {
  try { localStorage.removeItem(worldKey(id)); } catch (e) {}
  KW.meta.worlds = KW.meta.worlds.filter(function (w) { return w.id !== id; });

  if (KW.meta.current === id) {
    if (!KW.meta.worlds.length) {
      KW.meta.current = createWorld('My family', { people: [], links: [], photos: [] });
    } else {
      KW.meta.current = KW.meta.worlds[0].id;
    }
    writeMeta();
    loadCurrent();
  } else {
    writeMeta();
  }
}

function storageBytes() {
  var t = 0;
  try {
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      t += k.length + (localStorage.getItem(k) || '').length;
    }
  } catch (e) {}
  return t * 2;
}

function exportWorld(id) {
  if (id === KW.meta.current) save();
  var d = readWorld(id);
  var w = worldMeta(id);
  if (!d) { toast('Could not read that save.'); return; }
  d.kinweave = 2;
  var blob = new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'kinweave-' + String((w && w.name) || 'save')
    .replace(/[^a-z0-9\-_]+/gi, '-').toLowerCase() + '-' +
    new Date().toISOString().slice(0, 10) + '.json';
  a.click();
  URL.revokeObjectURL(a.href);
  toast('Exported.');
}

function bootStorage() {
  var m = null;
  try {
    var raw = localStorage.getItem(META_KEY);
    if (raw) {
      var q = JSON.parse(raw);
      if (q && q.worlds instanceof Array) m = q;
    }
  } catch (e) {}
  KW.meta = m || { current:null, worlds:[], seq:1 };

  /* first run after the upgrade: adopt the old single-world save */
  if (!KW.meta.worlds.length) {
    var legacy = null;
    try {
      var lr = localStorage.getItem(LEGACY_KEY);
      if (lr) legacy = JSON.parse(lr);
    } catch (e) {}

    if (legacy && legacy.people instanceof Array && legacy.people.length) {
      var id = createWorld('My family', legacy);
      if (id) {
        KW.meta.current = id;
        writeMeta();
        try { localStorage.removeItem(LEGACY_KEY); } catch (e) {}
      }
    }
  }

  if (!KW.meta.worlds.length) {
    KW.meta.current = createWorld('Sample world', sampleData());
    writeMeta();
  }

  if (!KW.meta.current || !worldMeta(KW.meta.current)) {
    KW.meta.current = KW.meta.worlds[0].id;
    writeMeta();
  }

  loadCurrent();
}

KW.worldMeta = worldMeta;
KW.currentWorldName = currentWorldName;
KW.writeMeta = writeMeta;
KW.readWorld = readWorld;
KW.writeWorld = writeWorld;
KW.normaliseWorld = normaliseWorld;
KW.save = save;
KW.createWorld = createWorld;
KW.loadCurrent = loadCurrent;
KW.switchWorld = switchWorld;
KW.deleteWorld = deleteWorld;
KW.storageBytes = storageBytes;
KW.exportWorld = exportWorld;
KW.bootStorage = bootStorage;

/* ----------------------------------------------------------- sample data */

function sampleData() {
  var people = [], links = [], seq = 1;

  function mk(o) {
    var p = {
      id: 'p' + (seq++), name: '', nickname: '', gender: 'unspecified',
      occupation: '', birth: '', death: '', bio: '', avatar: null
    };
    for (var k in o) p[k] = o[k];
    people.push(p);
    return p.id;
  }
  function L(t, a, b, n) {
    links.push({ id: 'l' + (seq++), type: t, from: a, to: b, note: n || '' });
  }

  var eldric = mk({ name:'Eldric Thorne', gender:'male', birth:'Year 1', death:'Year 62',
    occupation:'Blacksmith', bio:'Settled the family in the eastern quarter.' });
  var mira   = mk({ name:'Mira Thorne', gender:'female', birth:'Year 4', death:'Year 70',
    occupation:'Weaver' });
  var caspar = mk({ name:'Caspar Thorne', gender:'male', birth:'Year 26',
    occupation:'Royal Guard' });
  var lysa   = mk({ name:'Lysa Thorne', gender:'female', birth:'Year 29',
    occupation:'Herbalist' });
  var orin   = mk({ name:'Orin Thorne', gender:'male', birth:'Year 31',
    occupation:'Merchant' });
  var selene = mk({ name:'Selene Vayne', gender:'female', birth:'Year 33',
    occupation:'Noble', bio:'Married into the family from the Vayne house.' });
  var piper  = mk({ name:'Piper Thorne', gender:'female', birth:'Year 54',
    occupation:'Apprentice smith' });
  var rowan  = mk({ name:'Rowan Thorne', gender:'nonbinary', birth:'Year 57',
    occupation:'Scribe' });
  var garrick= mk({ name:'Garrick Hale', gender:'male', birth:'Year 24',
    occupation:'Rival merchant', bio:'Opened a competing stall in the market square.' });
  var nessa  = mk({ name:'Nessa Brook', gender:'female', birth:'Year 55',
    occupation:'Ward of the Thornes', bio:'Orphaned in Year 61, taken in by Lysa.' });
  var dara   = mk({ name:'Dara Wynn', gender:'female', birth:'Year 28',
    occupation:'Scout', bio:'Caspar\u2019s partner.' });
  var tamsin = mk({ name:'Tamsin Thorne', gender:'female', birth:'Year 52',
    occupation:'Ranger' });
  var joren  = mk({ name:'Joren Marsh', gender:'male', birth:'Year 53',
    occupation:'Fisher', bio:'Piper\u2019s partner.' });
  var kit    = mk({ name:'Kit Marsh', gender:'male', birth:'Year 79',
    occupation:'Page' });
  var ash    = mk({ name:'Ash Thorne', gender:'female', birth:'Year 77',
    occupation:'Student' });

  L('spouse', eldric, mira);
  L('parent', eldric, caspar); L('parent', mira, caspar);
  L('parent', eldric, lysa);   L('parent', mira, lysa);
  L('parent', eldric, orin);   L('parent', mira, orin);
  L('spouse', orin, selene);
  L('parent', orin, piper);    L('parent', selene, piper);
  L('parent', orin, rowan);    L('parent', selene, rowan);
  L('guardian', lysa, nessa, 'Taken in Year 61');
  L('mentor', eldric, piper, 'Smithing apprenticeship');
  L('mentor', eldric, garrick, 'Trained him before the split');
  L('rival', orin, garrick, 'Competing market stalls');
  L('enemy', garrick, caspar, 'Accused him of theft in Year 49');
  L('friend', lysa, selene);
  L('friend', rowan, nessa);
  L('ally', caspar, orin, 'Guard the family caravan together');
  L('colleague', piper, nessa);
  L('spouse', caspar, dara);
  L('parent', caspar, tamsin); L('parent', dara, tamsin);
  L('spouse', piper, joren);
  L('parent', piper, kit);     L('parent', joren, kit);
  L('parent', tamsin, ash);
  /* no sibling links needed: Caspar, Lysa and Orin share parents, so they
     are siblings automatically. Piper and Tamsin come out as first cousins,
     Kit and Ash as second cousins, and so on. */

  return { people: people, links: links, photos: [], seq: seq + 10 };
}

KW.sampleData = sampleData;

})(window.KW);
