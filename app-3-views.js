/* ======================================================================
   KinWeave \u2014 part 3 of 4
   Tree layout and rendering, relationship web, pan / zoom.
   ====================================================================== */

window.KW = window.KW || {};

(function (KW) {
'use strict';

/* Metrics of the tree being drawn. Replaced at the start of every render,
   because the size of one person depends on the profile style (card, or a
   round photo with the name underneath). */
var M = KW.metrics('card', false);

/* round style: the photo's centre, measured down from the top of the node */
var ROUND_CY = 34;

var PAR = {}, KID = {};

function f(n) { return Math.round(n * 10) / 10; }

/* ------------------------------------------------------------- portrait */

function avatarHtml(p, cls) {
  var url = KW.avatarUrl(p);
  if (url) {
    return '<span class="' + cls + '"><img src="' + url + '" alt=""></span>';
  }
  return '<span class="' + cls + '" style="background:' +
    (KW.GENDER_COLOR[p.gender] || KW.GENDER_COLOR.unspecified) + '">' +
    KW.esc(KW.initials(p.name)) + '</span>';
}

/* ----------------------------------------------------------------- text */

function clip(s, max) {
  s = String(s || '');
  return s.length > max ? s.slice(0, max - 1) + '\u2026' : s;
}

/* a name broken over at most `maxLines` lines of `max` characters */
function wrapName(name, max, maxLines) {
  name = String(name || '').trim();
  if (name.length <= max) return [name];
  var words = name.split(/\s+/), lines = [], cur = '';
  words.forEach(function (w) {
    if (!cur) cur = w;
    else if ((cur + ' ' + w).length <= max) cur += ' ' + w;
    else { lines.push(cur); cur = w; }
  });
  lines.push(cur);
  var cut = lines.length > maxLines;
  lines = lines.slice(0, maxLines);
  if (cut) lines[maxLines - 1] += '\u2026';
  return lines.map(function (l) { return clip(l, max); });
}

/* -------------------------------------------------------- family lookups
   Built once per render, because the layout asks for parents a lot. */

function buildFamilyMaps() {
  PAR = {}; KID = {};
  KW.state.people.forEach(function (p) { PAR[p.id] = []; KID[p.id] = []; });
  KW.state.links.forEach(function (l) {
    if (l.type !== 'parent' || !PAR[l.to] || !KID[l.from]) return;
    if (PAR[l.to].indexOf(l.from) === -1) PAR[l.to].push(l.from);
    if (KID[l.from].indexOf(l.to) === -1) KID[l.from].push(l.to);
  });
}
function parOf(id) { return PAR[id] || []; }
function kidOf(id) { return KID[id] || []; }

/* ---------------------------------------------------------------- depths */

function computeDepths() {
  buildFamilyMaps();
  var depth = {}, visiting = {};

  function d(id) {
    if (depth[id] !== undefined) return depth[id];
    if (visiting[id]) return 0;
    visiting[id] = true;
    var ps = parOf(id), v = 0;
    if (ps.length) v = Math.max.apply(null, ps.map(d)) + 1;
    visiting[id] = false;
    depth[id] = v;
    return v;
  }

  KW.state.people.forEach(function (p) { d(p.id); });

  /* partners share a row */
  for (var pass = 0; pass < 8; pass++) {
    var moved = false;
    KW.state.links.forEach(function (l) {
      if (l.type !== 'spouse') return;
      if (depth[l.from] === undefined || depth[l.to] === undefined) return;
      var m = Math.max(depth[l.from], depth[l.to]);
      if (depth[l.from] !== m) { depth[l.from] = m; moved = true; }
      if (depth[l.to] !== m) { depth[l.to] = m; moved = true; }
    });
    if (!moved) break;
  }

  /* A couple with no recorded parents whose children live several rows down
     (typically the parents of someone who married in) sits right above those
     children, instead of floating in the top row far away from them. */
  var uf = {};
  KW.state.people.forEach(function (p) { uf[p.id] = p.id; });
  function find(x) { while (uf[x] !== x) { uf[x] = uf[uf[x]]; x = uf[x]; } return x; }
  KW.state.links.forEach(function (l) {
    if (l.type !== 'spouse' || uf[l.from] === undefined || uf[l.to] === undefined) return;
    var a = find(l.from), b = find(l.to);
    if (a !== b) uf[a] = b;
  });
  var comps = {};
  KW.state.people.forEach(function (p) {
    var r = find(p.id);
    if (!comps[r]) comps[r] = [];
    comps[r].push(p.id);
  });
  Object.keys(comps).forEach(function (r) {
    var mem = comps[r];
    if (mem.some(function (m) { return parOf(m).length; })) return;
    var lowest = Infinity, cur = 0;
    mem.forEach(function (m) {
      cur = Math.max(cur, depth[m] || 0);
      kidOf(m).forEach(function (k) {
        if (depth[k] !== undefined) lowest = Math.min(lowest, depth[k]);
      });
    });
    if (isFinite(lowest) && lowest - 1 > cur) {
      mem.forEach(function (m) { depth[m] = lowest - 1; });
    }
  });

  return depth;
}

function orderSpouseChain(mem) {
  if (mem.length < 2) return mem.slice();

  var adj = {};
  mem.forEach(function (m) { adj[m] = []; });
  KW.state.links.forEach(function (l) {
    if (l.type !== 'spouse') return;
    if (adj[l.from] && adj[l.to]) {
      adj[l.from].push(l.to);
      adj[l.to].push(l.from);
    }
  });

  var start = mem[0];
  for (var i = 0; i < mem.length; i++) {
    if (adj[mem[i]].length === 1) { start = mem[i]; break; }
  }

  var out = [], seen = {}, stack = [start];
  while (stack.length) {
    var c = stack.pop();
    if (seen[c]) continue;
    seen[c] = 1;
    out.push(c);
    adj[c].forEach(function (n) { if (!seen[n]) stack.push(n); });
  }
  mem.forEach(function (m) { if (!seen[m]) out.push(m); });
  return out;
}

function memberX(u, idx) {
  return u.x + idx * (M.W + M.SP) + M.W / 2;
}

/* x of the point the children hang from, relative to the left edge of the
   unit: the middle of the bond for a couple, the parent's own centre for
   a lone parent */
function dropOffset(u, pk) {
  var step = M.W + M.SP;
  if (!pk.length) return u.width / 2;
  if (pk.length === 2 && pk[1] === pk[0] + 1) return (pk[0] + 0.5) * step + M.W / 2;
  var sum = 0;
  pk.forEach(function (i) { sum += i * step + M.W / 2; });
  return sum / pk.length;
}

/* ---------------------------------------------------------- tree layout */

function layoutGroup(ids, depth) {
  var inG = {};
  ids.forEach(function (i) { inG[i] = 1; });

  var minD = Infinity;
  ids.forEach(function (i) { minD = Math.min(minD, depth[i] || 0); });
  if (!isFinite(minD)) minD = 0;

  /* spouse chains collapse into one layout unit */
  var uf = {};
  ids.forEach(function (i) { uf[i] = i; });
  function find(x) { while (uf[x] !== x) { uf[x] = uf[uf[x]]; x = uf[x]; } return x; }
  function uni(a, b) { a = find(a); b = find(b); if (a !== b) uf[a] = b; }

  KW.state.links.forEach(function (l) {
    if (l.type !== 'spouse') return;
    if (inG[l.from] && inG[l.to]) uni(l.from, l.to);
  });

  var byRoot = {};
  ids.forEach(function (i) {
    var r = find(i);
    if (!byRoot[r]) byRoot[r] = [];
    byRoot[r].push(i);
  });

  var units = [], unitOf = {};
  Object.keys(byRoot).forEach(function (r) {
    var mem = orderSpouseChain(byRoot[r]);
    var d = 0;
    mem.forEach(function (i) { d = Math.max(d, depth[i] || 0); });
    var u = {
      id: 'u' + r, members: mem, depth: d - minD,
      width: mem.length * M.W + (mem.length - 1) * M.SP,
      x: 0, y: 0, children: [], parentUnit: null, anchorIdx: 0, cands: {}, nGroups: 0
    };
    units.push(u);
    mem.forEach(function (i) { unitOf[i] = u; });
  });

  /* candidate parent units */
  units.forEach(function (u) {
    u.members.forEach(function (m) {
      parOf(m).forEach(function (x) {
        if (!inG[x]) return;
        var pu = unitOf[x];
        if (!pu || pu === u || pu.depth >= u.depth) return;
        if (!u.cands[pu.id]) u.cands[pu.id] = { unit: pu, via: {} };
        u.cands[pu.id].via[m] = 1;
      });
    });
  });

  var order = units.slice().sort(function (a, b) {
    return (a.depth - b.depth) || a.id.localeCompare(b.id);
  });

  order.forEach(function (u) {
    var keys = Object.keys(u.cands);
    if (!keys.length) return;
    keys.sort();

    var best = null, bestScore = null;
    keys.forEach(function (k) {
      var c = u.cands[k];
      var score = [c.unit.children.length, Object.keys(c.via).length, -c.unit.depth];
      if (!best) { best = c; bestScore = score; return; }
      for (var i = 0; i < score.length; i++) {
        if (score[i] !== bestScore[i]) {
          if (score[i] > bestScore[i]) { best = c; bestScore = score; }
          return;
        }
      }
    });

    u.parentUnit = best.unit;
    var viaIds = Object.keys(best.via);
    var ai = u.members.indexOf(viaIds[0]);
    u.anchorIdx = ai < 0 ? 0 : ai;
    best.unit.children.push(u);
  });

  /* Walk down from the top. For each unit: put its children in order, then
     turn each child's chain of partners so the family member sits towards
     the middle of the siblings and the person who married in sits on the
     outside. The order has to be settled top-down, because turning a chain
     changes which side its own children hang from. */
  function birthOf(c) {
    var p = KW.person(c.members[c.anchorIdx]) || KW.person(c.members[0]);
    return { p: p, y: p ? KW.yearOf(p.birth) : null };
  }

  order.forEach(function (u) {
    var kids = u.children;
    if (!kids.length) return;

    /* which of this unit's members are the parents of each child */
    kids.forEach(function (c) {
      var anchor = c.members[c.anchorIdx], pk = [];
      parOf(anchor).forEach(function (x) {
        var i = u.members.indexOf(x);
        if (i !== -1) pk.push(i);
      });
      c.pk = pk.sort(function (a, b) { return a - b; });
    });

    /* children of the same parents stay together, then by birth */
    kids.sort(function (a, b) {
      var n = Math.max(a.pk.length, b.pk.length);
      for (var i = 0; i < n; i++) {
        if (a.pk[i] === undefined) return -1;
        if (b.pk[i] === undefined) return 1;
        if (a.pk[i] !== b.pk[i]) return a.pk[i] - b.pk[i];
      }
      var A = birthOf(a), B = birthOf(b);
      if (A.y !== null && B.y !== null && A.y !== B.y) return A.y - B.y;
      if (A.y !== null && B.y === null) return -1;
      if (A.y === null && B.y !== null) return 1;
      return String(A.p ? A.p.name : '').localeCompare(String(B.p ? B.p.name : ''));
    });

    var seenKeys = {};
    kids.forEach(function (c) { seenKeys[c.pk.join(',')] = 1; });
    u.nGroups = Object.keys(seenKeys).length;

    kids.forEach(function (c, i) {
      if (c.members.length < 2) return;
      var last = c.members.length - 1;
      var wantRight = (i + 0.5) < kids.length / 2;
      var nearRight = c.anchorIdx > last - c.anchorIdx;
      var nearLeft  = c.anchorIdx < last - c.anchorIdx;
      if ((wantRight && nearLeft) || (!wantRight && nearRight)) {
        c.members.reverse();
        c.anchorIdx = last - c.anchorIdx;
      }
    });
  });

  function translate(u, dx) {
    u.x += dx;
    for (var i = 0; i < u.children.length; i++) translate(u.children[i], dx);
  }

  function shiftContour(c, dx) {
    var L = {}, R = {};
    Object.keys(c.L).forEach(function (d) { L[d] = c.L[d] + dx; });
    Object.keys(c.R).forEach(function (d) { R[d] = c.R[d] + dx; });
    return { L: L, R: R };
  }

  function mergeContour(acc, c) {
    Object.keys(c.L).forEach(function (d) {
      acc.L[d] = (acc.L[d] === undefined) ? c.L[d] : Math.min(acc.L[d], c.L[d]);
    });
    Object.keys(c.R).forEach(function (d) {
      acc.R[d] = (acc.R[d] === undefined) ? c.R[d] : Math.max(acc.R[d], c.R[d]);
    });
  }

  function packAfter(acc, c, gap) {
    var need = -Infinity;
    Object.keys(c.L).forEach(function (d) {
      if (acc.R[d] !== undefined) need = Math.max(need, acc.R[d] + gap - c.L[d]);
    });
    if (!isFinite(need)) {
      var maxR = -Infinity, minL = Infinity;
      Object.keys(acc.R).forEach(function (d) { maxR = Math.max(maxR, acc.R[d]); });
      Object.keys(c.L).forEach(function (d) { minL = Math.min(minL, c.L[d]); });
      if (!isFinite(maxR)) maxR = 0;
      if (!isFinite(minL)) minL = 0;
      need = maxR + gap - minL;
    }
    return need;
  }

  function layoutSub(u) {
    if (!u.children.length) {
      u.x = 0;
      var L0 = {}, R0 = {};
      L0[u.depth] = 0;
      R0[u.depth] = u.width;
      return { L: L0, R: R0 };
    }

    var acc = null;
    for (var i = 0; i < u.children.length; i++) {
      var c = u.children[i];
      var cc = layoutSub(c);
      if (!acc) {
        acc = cc;
      } else {
        var dx = packAfter(acc, cc, M.UNIT);
        if (dx !== 0) { translate(c, dx); cc = shiftContour(cc, dx); }
        mergeContour(acc, cc);
      }
    }

    var pts = u.children.map(function (c) { return memberX(c, c.anchorIdx); });
    var centre = (Math.min.apply(null, pts) + Math.max.apply(null, pts)) / 2;

    /* centre the point the children hang from over them: the middle of the
       bond for one set of parents, the middle of the unit when there are several */
    var ref = u.width / 2;
    if (u.nGroups === 1) ref = dropOffset(u, u.children[0].pk);
    u.x = centre - ref;

    if (u.x < 0) {
      var push = -u.x;
      for (var j = 0; j < u.children.length; j++) translate(u.children[j], push);
      acc = shiftContour(acc, push);
      u.x = 0;
    }

    acc.L[u.depth] = u.x;
    acc.R[u.depth] = u.x + u.width;
    return acc;
  }

  function subtreeSize(u) {
    var n = u.members.length;
    u.children.forEach(function (c) { n += subtreeSize(c); });
    return n;
  }

  var roots = units.filter(function (u) { return !u.parentUnit; });
  roots.forEach(function (u) { u._size = subtreeSize(u); });
  roots.sort(function (a, b) {
    var ac = a.children.length ? 0 : 1, bc = b.children.length ? 0 : 1;
    if (ac !== bc) return ac - bc;
    if (a._size !== b._size) return b._size - a._size;
    return a.depth - b.depth;
  });

  function packRoots(order) {
    var total = null;
    order.forEach(function (r) {
      var rc = layoutSub(r);
      if (!total) {
        total = rc;
      } else {
        var dx = packAfter(total, rc, M.UNIT * 2);
        if (dx !== 0) { translate(r, dx); rc = shiftContour(rc, dx); }
        mergeContour(total, rc);
      }
    });
  }

  /* Separate trees get joined by people who married in: Gil's father is in
     one tree, Gil is in another. Each tree is attached on whichever side is
     nearest the person it connects to, so that link stays short instead of
     crossing the whole diagram. */
  var arranged = roots;
  if (roots.length > 1) {
    var rootOf = {};
    roots.forEach(function (r) {
      (function mark(u) { rootOf[u.id] = r; u.children.forEach(mark); })(r);
    });

    var cross = [];
    units.forEach(function (xu) {
      xu.members.forEach(function (x) {
        kidOf(x).forEach(function (k) {
          var ku = unitOf[k];
          if (!ku || ku === xu || ku.parentUnit === xu || ku.depth <= xu.depth) return;
          if (rootOf[ku.id] !== rootOf[xu.id]) cross.push({ pu: xu, pm: x, cu: ku, cm: k });
        });
      });
    });

    if (cross.length) {
      roots.forEach(layoutSub);                    /* each tree on its own, to learn its shape */
      roots.forEach(function (r) {
        var lo = Infinity, hi = -Infinity;
        (function walk(u) {
          lo = Math.min(lo, u.x);
          hi = Math.max(hi, u.x + u.width);
          u.children.forEach(walk);
        })(r);
        r._lo = lo; r._hi = hi;
      });

      var arr = [roots[0]], placed = {};
      placed[roots[0].id] = true;
      for (var ri = 1; ri < roots.length; ri++) {
        var r = roots[ri], vote = 0;

        /* where each tree already placed would start, side by side */
        var offs = {}, run = 0;
        arr.forEach(function (a) { offs[a.id] = run; run += (a._hi - a._lo) + M.UNIT * 2; });
        var half = (run - M.UNIT * 2) / 2;

        cross.forEach(function (c) {
          var rp = rootOf[c.pu.id], rc = rootOf[c.cu.id], other, unit, member;
          if (rp === r && placed[rc.id]) { other = rc; unit = c.cu; member = c.cm; }
          else if (rc === r && placed[rp.id]) { other = rp; unit = c.pu; member = c.pm; }
          else return;
          var ax = offs[other.id] + (memberX(unit, unit.members.indexOf(member)) - other._lo);
          vote += ax < half ? -1 : 1;
        });

        if (vote < 0) arr.unshift(r); else arr.push(r);
        placed[r.id] = true;
      }
      arranged = arr;
    }
  }
  packRoots(arranged);

  /* A couple with no parents and no children here (the parents of someone who
     married in) was parked at the far end of the row. Slide it along its row
     until it is above the person it belongs to, wherever there is room. */
  function freeSpot(R, want) {
    var others = units.filter(function (o) { return o !== R && o.depth === R.depth; })
      .map(function (o) { return [o.x - M.UNIT, o.x + o.width + M.UNIT]; });
    function fits(x) {
      for (var i = 0; i < others.length; i++) {
        if (x < others[i][1] && x + R.width > others[i][0]) return false;
      }
      return true;
    }
    if (fits(want)) return want;
    var best = null;
    others.forEach(function (iv) {
      [iv[0] - R.width, iv[1]].forEach(function (x) {
        if (fits(x) && (best === null || Math.abs(x - want) < Math.abs(best - want))) best = x;
      });
    });
    return best === null ? R.x : best;
  }

  units.filter(function (u) { return !u.parentUnit && !u.children.length; }).forEach(function (R) {
    var target = null;
    R.members.forEach(function (m) {
      kidOf(m).forEach(function (k) {
        var ku = unitOf[k];
        if (target || !ku || ku === R || ku.parentUnit === R || ku.depth <= R.depth) return;
        target = { unit: ku, idx: ku.members.indexOf(k) };
      });
    });
    if (!target) return;
    R.x = freeSpot(R, memberX(target.unit, target.idx) - R.width / 2);
  });

  var minX = Infinity, maxX = -Infinity, maxD = 0;
  units.forEach(function (u) {
    minX = Math.min(minX, u.x);
    maxX = Math.max(maxX, u.x + u.width);
    maxD = Math.max(maxD, u.depth);
  });
  if (!isFinite(minX)) { minX = 0; maxX = 0; }
  units.forEach(function (u) { u.x -= minX; });

  var pos = {};
  units.forEach(function (u) {
    u.y = u.depth * (M.H + M.GEN);
    u.members.forEach(function (m, i) {
      pos[m] = { x: memberX(u, i), top: u.y, unit: u, idx: i };
    });
  });

  return {
    units: units,
    pos: pos,
    width: Math.max(M.W, maxX - minX),
    height: (maxD + 1) * (M.H + M.GEN),
    rows: maxD + 1
  };
}

/* ---------------------------------------------------------- tree render */

/* one child's line from a drop point down to the top of its card, with
   rounded corners; children of the same parents share the horizontal run */
function elbow(x1, y1, x2, y2, busY) {
  var dx = x2 - x1;
  if (Math.abs(dx) < 1.5) return 'M' + f(x1) + ' ' + f(y1) + ' V' + f(y2);
  var r = Math.min(10, Math.abs(dx) / 2, Math.max(2, busY - y1), Math.max(2, y2 - busY));
  var s = dx > 0 ? 1 : -1;
  return 'M' + f(x1) + ' ' + f(y1) + ' V' + f(busY - r) +
    ' Q' + f(x1) + ' ' + f(busY) + ' ' + f(x1 + s * r) + ' ' + f(busY) +
    ' H' + f(x2 - s * r) +
    ' Q' + f(x2) + ' ' + f(busY) + ' ' + f(x2) + ' ' + f(busY + r) +
    ' V' + f(y2);
}

/* a smooth S-curve with vertical ends, for links that cross the tree */
function swoop(x1, y1, x2, y2) {
  var k = (y2 - y1) * 0.6;
  return 'M' + f(x1) + ' ' + f(y1) + ' C' + f(x1) + ' ' + f(y1 + k) + ' ' +
    f(x2) + ' ' + f(y2 - k) + ' ' + f(x2) + ' ' + f(y2);
}

function renderTree(forceFit) {
  var svg = KW.$('#treeSvg');
  if (!svg) return;
  forceFit = (forceFit === true);   /* checkboxes pass an Event; only a literal true means "fit" */

  if (!KW.state.people.length) {
    svg.innerHTML = '';
    KW.$('#treeEmpty').hidden = false;
    KW.$('#treeEmpty').textContent =
      'This save file is empty. Add a person, or import a file.';
    return;
  }

  function checked(id) { var el = KW.$(id); return !!(el && el.checked); }

  var groups = KW.computeGroups();
  var shown = groups;
  if (KW.familyFilter !== 'all') {
    var only = groups.filter(function (g) { return g.root === KW.familyFilter; });
    if (only.length) shown = only;
  }

  var hasParent = KW.state.links.some(function (l) { return l.type === 'parent'; });
  KW.$('#treeEmpty').hidden = hasParent;
  if (!hasParent) KW.$('#treeEmpty').textContent = 'No parent \u2192 child links yet.';

  var showSpouse    = checked('#treeShowSpouse');
  var showInMarried = checked('#treeShowInMarried');
  var showSibling   = checked('#treeShowSibling');
  var showDates     = checked('#treeShowDates');
  var focusLine     = checked('#treeFocusLine');
  var showRel       = checked('#treeShowRelation') && !!KW.person(KW.selectedId);
  var showBands     = shown.length > 1;
  var round         = KW.prefs.profileStyle === 'round';
  var theme         = KW.PALETTES[KW.prefs.theme] || KW.PALETTES.dark;

  M = KW.metrics(KW.prefs.profileStyle, showRel);

  var keep = focusLine ? KW.lineageSet(KW.selectedId) : null;
  function liveNode(id) { return !keep || keep[id]; }
  function liveEdge(a, b) { return !keep || (keep[a] && keep[b]); }

  /* how everyone is related to the selected person */
  var relText = null;
  if (showRel) {
    relText = {};
    var ctx = KW.kinContext(), partnerOf = {};
    KW.partnersOf(KW.selectedId).forEach(function (x) { partnerOf[x] = 1; });
    KW.state.people.forEach(function (o) {
      if (o.id === KW.selectedId) { relText[o.id] = 'Selected'; return; }
      if (partnerOf[o.id]) { relText[o.id] = 'Partner'; return; }
      var r = ctx.relate(KW.selectedId, o.id);
      if (r) relText[o.id] = KW.cap(KW.kinLabel(r, o.gender, { short: true }));
    });
  }

  var depth = computeDepths();
  var pos = {}, bands = [], offsetX = 0, maxY = 0, maxRows = 1;

  shown.forEach(function (g) {
    var lay = layoutGroup(g.ids, depth);
    lay.units.forEach(function (u) { u.x += offsetX; });
    Object.keys(lay.pos).forEach(function (id) {
      var q = lay.pos[id];
      pos[id] = { x: q.x + offsetX, top: q.top, unit: q.unit, idx: q.idx };
    });
    bands.push({ label: g.label, n: g.ids.length, x0: offsetX, x1: offsetX + lay.width });
    offsetX += lay.width + M.GROUP;
    maxY = Math.max(maxY, lay.height);
    maxRows = Math.max(maxRows, lay.rows);
  });

  var totalW = Math.max(M.W, offsetX - M.GROUP);

  /* what is written on each person, worked out first because the lines
     leaving a round photo start underneath its name */
  var txt = {};
  KW.state.people.forEach(function (p) {
    if (!pos[p.id]) return;
    var meta = '', isRel = false;
    if (relText) { meta = relText[p.id] || ''; isRel = !!meta; }
    else if (showDates) meta = KW.lifespan(p);
    else if (!round) meta = p.occupation || p.nickname || '';

    var t = { meta: meta, isRel: isRel };
    if (round) {
      t.name = wrapName(p.name, 15, meta ? 1 : 2);
      t.meta = clip(meta, 22);
    } else {
      t.name = [clip(p.name, Math.floor((M.W - 50) / 5.8))];
      t.meta = clip(meta, Math.floor((M.W - 50) / 5.0));
    }
    txt[p.id] = t;
  });

  var textTop = ROUND_CY + M.R + 18;           /* round: baseline of the first name line */
  function bottomOf(id) {
    var pt = pos[id];
    if (!round) return pt.top + M.H;
    var t = txt[id], last = textTop + (t.name.length - 1) * 14;
    if (t.meta) last += 13;
    return pt.top + last + 6;
  }
  function bondY(id) { return pos[id].top + (round ? ROUND_CY : M.H / 2); }
  var halfBond = round ? M.R + 3 : M.W / 2 - 1;   /* how far a bond reaches into a person */

  var edges = '';

  /* soft stripe per generation behind everything (rainbow theme) */
  if (theme.bands) {
    /* the first and last stripe run off the edge, so the stripes fill the
       whole canvas however it is panned or zoomed */
    var rowH = M.H + M.GEN;
    for (var gi = 0; gi < maxRows; gi++) {
      var by0 = gi === 0 ? -8000 : gi * rowH - M.GEN / 2;
      var by1 = gi === maxRows - 1 ? 8000 : (gi + 1) * rowH - M.GEN / 2;
      edges += '<rect class="gen-band" x="-8000" width="' + f(totalW + 16000) + '" y="' +
        f(by0) + '" height="' + f(by1 - by0) + '" fill="' +
        theme.bands[gi % theme.bands.length] + '"/>';
    }
  }

  if (showBands) {
    bands.forEach(function (b, i) {
      var cx = (b.x0 + b.x1) / 2;
      edges += '<text class="band-label" x="' + f(cx) + '" y="-30" text-anchor="middle">' +
        KW.esc(b.label) + ' \u00b7 ' + b.n + '</text>';
      if (i > 0) {
        var dx = b.x0 - M.GROUP / 2;
        edges += '<path class="band-div" d="M' + f(dx) + ' -48 V' + f(maxY) +
          '" stroke-width="1.5" stroke-dasharray="7 9" fill="none"/>';
      }
    });
  }

  /* ---- who hangs from whom
     Children who share the same parents form one group. A group hangs from
     the middle of the bond when the parents are a couple side by side, or
     from each parent otherwise. Parents outside the child's own family unit
     become the dashed "married in" links. */
  function byIdx(a, b) { return pos[a].idx - pos[b].idx; }
  var prim = {}, primList = [], sec = {}, secList = [];

  KW.state.people.forEach(function (c) {
    var pc = pos[c.id];
    if (!pc) return;
    var ps = parOf(c.id).filter(function (x) { return pos[x]; });
    if (!ps.length) return;

    var pu = pc.unit.parentUnit, inP = [], outP = [];
    ps.forEach(function (x) { (pu && pos[x].unit === pu ? inP : outP).push(x); });

    if (inP.length) {
      inP.sort(byIdx);
      var key = pu.id + '|' + inP.join(',');
      if (!prim[key]) { prim[key] = { unit: pu, parents: inP, kids: [] }; primList.push(key); }
      prim[key].kids.push(c.id);
    }

    var byU = {};
    outP.forEach(function (x) {
      var uid = pos[x].unit.id;
      if (!byU[uid]) byU[uid] = [];
      byU[uid].push(x);
    });
    Object.keys(byU).forEach(function (uid) {
      var arr = byU[uid].sort(byIdx);
      var skey = uid + '|' + arr.join(',') + '|' + c.id;
      sec[skey] = { parents: arr, kid: c.id };
      secList.push(skey);
    });
  });

  /* where the line to a set of children starts */
  function dropPoints(parents) {
    var adjacent = parents.length === 2 && showSpouse &&
      pos[parents[0]].unit === pos[parents[1]].unit &&
      Math.abs(pos[parents[0]].idx - pos[parents[1]].idx) === 1;
    if (adjacent) {
      return [{ x: (pos[parents[0]].x + pos[parents[1]].x) / 2, y: bondY(parents[0]), bond: true }];
    }
    return parents.map(function (p) { return { x: pos[p].x, y: bottomOf(p), bond: false }; });
  }

  /* dashed curves first, so the solid lines sit on top of them */
  if (showInMarried) {
    secList.forEach(function (key) {
      var g = sec[key], c = pos[g.kid];
      if (!g.parents.some(function (p) { return liveEdge(p, g.kid); })) return;
      var pts = dropPoints(g.parents);
      var names = g.parents.map(KW.nameOf).join(' &amp; ');
      pts.forEach(function (a) {
        edges += '<path class="edge" d="' + swoop(a.x, a.y, c.x, c.top) + '" stroke="' +
          KW.IN_MARRIED_COLOR + '" stroke-width="1.7" stroke-dasharray="6 5" opacity=".85">' +
          '<title>' + KW.esc(KW.nameOf(g.kid)) + ' \u2014 child of ' + names + '</title></path>';
      });
    });
  }

  var laneUsed = {};
  primList.forEach(function (key) {
    var g = prim[key], u = g.unit;
    var kids = g.kids.filter(function (k) {
      return g.parents.some(function (p) { return liveEdge(p, k); });
    });
    if (!kids.length) return;
    var parents = g.parents.filter(function (p) {
      return kids.some(function (k) { return liveEdge(p, k); });
    });

    var pts = dropPoints(parents);
    var start = u.y + M.H;
    pts.forEach(function (a) { start = Math.max(start, a.y); });
    var kidTop = Infinity;
    kids.forEach(function (k) { kidTop = Math.min(kidTop, pos[k].top); });
    if (kidTop <= start + 20) kidTop = start + M.GEN;

    var n = laneUsed[u.id] = (laneUsed[u.id] === undefined ? 0 : laneUsed[u.id] + 1);
    var busY = start + (kidTop - start) * [0.5, 0.36, 0.64][n % 3];

    var d = '';
    pts.forEach(function (a) {
      kids.forEach(function (k) { d += elbow(a.x, a.y, pos[k].x, pos[k].top, busY) + ' '; });
    });
    edges += '<path class="edge" d="' + d + '" stroke="' + KW.LINK_TYPES.parent.color +
      '" stroke-width="1.9"/>';
  });

  if (showSpouse) {
    KW.state.links.forEach(function (l) {
      if (l.type !== 'spouse') return;
      var a = pos[l.from], b = pos[l.to];
      if (!a || !b || !liveEdge(l.from, l.to)) return;
      var col = KW.LINK_TYPES.spouse.color;

      if (a.unit === b.unit && Math.abs(a.idx - b.idx) === 1) {
        var left  = a.x < b.x ? a : b;
        var right = a.x < b.x ? b : a;
        var y = bondY(a === left ? l.from : l.to);
        var x1 = left.x + halfBond, x2 = right.x - halfBond;
        edges += '<path class="edge" d="M' + f(x1) + ' ' + f(y) + ' H' + f(x2) +
          '" stroke="' + col + '" stroke-width="3.4"/>' +
          '<circle class="knot" cx="' + f((x1 + x2) / 2) + '" cy="' + f(y) +
          '" r="5" fill="' + col + '"/>';
      } else {
        /* partners who cannot sit side by side: an arc over the row */
        var rise = 34 + 8 * Math.max(0, Math.abs(a.idx - b.idx) - 2);
        var top = Math.min(a.top, b.top);
        edges += '<path class="edge" d="M' + f(a.x) + ' ' + f(a.top) + ' C' + f(a.x) + ' ' +
          f(top - rise) + ' ' + f(b.x) + ' ' + f(top - rise) + ' ' + f(b.x) + ' ' + f(b.top) +
          '" stroke="' + col + '" stroke-width="1.8" stroke-dasharray="5 4" opacity=".85"/>';
      }
    });
  }

  /* hand-made sibling links; siblings who share a parent already hang from it */
  if (showSibling) {
    KW.state.links.forEach(function (l) {
      if (l.type !== 'sibling') return;
      var a = pos[l.from], b = pos[l.to];
      if (!a || !b || !liveEdge(l.from, l.to)) return;
      var pa = parOf(l.from);
      if (parOf(l.to).some(function (x) { return pa.indexOf(x) !== -1; })) return;
      var ya = bottomOf(l.from), yb = bottomOf(l.to), low = Math.max(ya, yb) + 30;
      edges += '<path class="edge" d="M' + f(a.x) + ' ' + f(ya) + ' C' + f(a.x) + ' ' + f(low) +
        ' ' + f(b.x) + ' ' + f(low) + ' ' + f(b.x) + ' ' + f(yb) + '" stroke="' +
        KW.LINK_TYPES.sibling.color + '" stroke-width="1.6" stroke-dasharray="3 4" opacity=".85"/>';
    });
  }

  /* legend */
  var lx = 0, ly = maxY + 26;
  edges += '<path d="M' + lx + ' ' + ly + ' h26" stroke="' + KW.LINK_TYPES.parent.color +
    '" stroke-width="1.9" fill="none"/>' +
    '<text class="legend" x="' + (lx + 32) + '" y="' + (ly + 4) + '">descent</text>' +
    '<path d="M' + (lx + 112) + ' ' + ly + ' h26" stroke="' + KW.IN_MARRIED_COLOR +
    '" stroke-width="1.7" stroke-dasharray="6 5" fill="none"/>' +
    '<text class="legend" x="' + (lx + 144) + '" y="' + (ly + 4) + '">married in</text>' +
    '<path d="M' + (lx + 244) + ' ' + ly + ' h26" stroke="' + KW.LINK_TYPES.spouse.color +
    '" stroke-width="3.4" fill="none"/>' +
    '<text class="legend" x="' + (lx + 276) + '" y="' + (ly + 4) + '">partners</text>';

  /* nodes */
  var nodes = '';
  KW.state.people.forEach(function (p) {
    var pt = pos[p.id];
    if (!pt) return;

    var col = KW.GENDER_COLOR[p.gender] || KW.GENDER_COLOR.unspecified;
    var t = txt[p.id];
    var cls = 'node' + (round ? ' round' : '');
    if (!KW.matchesSearch(p)) cls += ' dim';
    if (!liveNode(p.id)) cls += ' faded';
    if (relText && !relText[p.id]) cls += ' unrel';
    if (p.id === KW.selectedId) cls += ' sel';

    var url = KW.avatarUrl(p);
    var clip_ = 'clip' + p.id;
    var tip = '<title>' + KW.esc(p.name) +
      (p.occupation ? ' \u2014 ' + KW.esc(p.occupation) : '') +
      (KW.lifespan(p) ? '\n' + KW.esc(KW.lifespan(p)) : '') +
      (t.isRel ? '\n' + KW.esc(relText[p.id]) : '') + '</title>';

    if (round) {
      var cx = pt.x, cy = pt.top + ROUND_CY, R = M.R;
      nodes += '<g class="' + cls + '" data-id="' + p.id + '">' +
        '<rect class="nhit" x="' + f(cx - M.W / 2) + '" y="' + f(pt.top) + '" width="' + M.W +
        '" height="' + (bottomOf(p.id) - pt.top) + '" fill="transparent"/>';

      if (url) {
        nodes += '<defs><clipPath id="' + clip_ + '"><circle cx="' + f(cx) + '" cy="' + f(cy) +
          '" r="' + R + '"/></clipPath></defs>' +
          '<image href="' + url + '" x="' + f(cx - R) + '" y="' + f(cy - R) + '" width="' + (R * 2) +
          '" height="' + (R * 2) + '" clip-path="url(#' + clip_ + ')" preserveAspectRatio="xMidYMid slice"/>';
      } else {
        nodes += '<circle class="ini-bg" cx="' + f(cx) + '" cy="' + f(cy) + '" r="' + R +
          '" fill="' + col + '" opacity=".25"/>' +
          '<text class="ini" x="' + f(cx) + '" y="' + f(cy + 6) +
          '" text-anchor="middle" style="font-size:19px;font-weight:700;fill:' + col + '">' +
          KW.esc(KW.initials(p.name)) + '</text>';
      }
      nodes += '<circle class="nring" cx="' + f(cx) + '" cy="' + f(cy) + '" r="' + (R + 2.5) +
        '" fill="none" stroke="' + col + '" stroke-width="3"/>';

      t.name.forEach(function (ln, i) {
        nodes += '<text class="rname" x="' + f(cx) + '" y="' + f(pt.top + textTop + i * 14) +
          '" text-anchor="middle">' + KW.esc(ln) + '</text>';
      });
      if (t.meta) {
        nodes += '<text class="meta' + (t.isRel ? ' rel' : '') + '" x="' + f(cx) + '" y="' +
          f(pt.top + textTop + (t.name.length - 1) * 14 + 13) + '" text-anchor="middle">' +
          KW.esc(t.meta) + '</text>';
      }
      nodes += tip + '</g>';
      return;
    }

    var x = pt.x - M.W / 2, y = pt.top;
    nodes += '<g class="' + cls + '" data-id="' + p.id + '">' +
      '<rect class="nbox" x="' + f(x) + '" y="' + f(y) + '" width="' + M.W + '" height="' + M.H +
      '" rx="9" stroke="' + col + '" stroke-width="1.4"/>' +
      '<rect x="' + f(x) + '" y="' + f(y) + '" width="4" height="' + M.H +
      '" rx="2" fill="' + col + '"/>';

    if (url) {
      nodes += '<defs><clipPath id="' + clip_ + '"><circle cx="' + f(x + 26) +
        '" cy="' + f(y + M.H / 2) + '" r="15"/></clipPath></defs>' +
        '<image href="' + url + '" x="' + f(x + 11) + '" y="' + f(y + M.H / 2 - 15) +
        '" width="30" height="30" clip-path="url(#' + clip_ +
        ')" preserveAspectRatio="xMidYMid slice"/>';
    } else {
      nodes += '<circle class="ini-bg" cx="' + f(x + 26) + '" cy="' + f(y + M.H / 2) +
        '" r="15" fill="' + col + '" opacity=".25"/>' +
        '<text class="ini" x="' + f(x + 26) + '" y="' + f(y + M.H / 2 + 4) +
        '" text-anchor="middle" style="font-size:11px;font-weight:700;fill:' +
        col + '">' + KW.esc(KW.initials(p.name)) + '</text>';
    }

    nodes += '<text x="' + f(x + 48) + '" y="' + f(y + (t.meta ? 23 : 31)) + '">' +
      KW.esc(t.name[0]) + '</text>';
    if (t.meta) {
      nodes += '<text class="meta' + (t.isRel ? ' rel' : '') + '" x="' + f(x + 48) +
        '" y="' + f(y + 38) + '">' + KW.esc(t.meta) + '</text>';
    }
    nodes += tip + '</g>';
  });

  var padTop = showBands ? 76 : 48;
  if (theme.bands) padTop += 10;
  var fit = '-60 ' + (-padTop) + ' ' + (totalW + 120) + ' ' + (maxY + padTop + 70);

  svg.innerHTML = edges + nodes;
  svg.classList.toggle('lite', KW.state.people.length > 150);

  /* keep the viewer's pan and zoom unless the drawing itself changed size */
  if (forceFit || svg.dataset.fit !== fit || !svg.getAttribute('viewBox')) {
    svg.setAttribute('viewBox', fit);
    svg.dataset.fit = fit;
  }

  svg.querySelectorAll('.node').forEach(function (n) {
    n.addEventListener('click', function (e) {
      e.stopPropagation();
      KW.selectPerson(n.dataset.id);
    });
    n.addEventListener('dblclick', function (e) {
      e.stopPropagation();
      KW.openPersonModal(n.dataset.id);
    });
  });

  attachPanZoom(svg);
}

/* ----------------------------------------------------------- web render */

function renderWeb() {
  var svg = KW.$('#webSvg');
  if (!svg) return;

  KW.webPeople = KW.visiblePeople();
  if (!KW.webPeople.length) { svg.innerHTML = ''; return; }

  var W = 900, H = 620;
  var prev = {};
  KW.webNodes.forEach(function (n) { prev[n.id] = n; });

  KW.webNodes = KW.webPeople.map(function (p, i) {
    var old = prev[p.id];
    var ang = (i / KW.webPeople.length) * Math.PI * 2;
    return {
      id: p.id,
      x: old ? old.x : W / 2 + Math.cos(ang) * 200,
      y: old ? old.y : H / 2 + Math.sin(ang) * 200,
      vx: 0, vy: 0, fixed: false
    };
  });

  svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
  simulate(W, H, 320);
  drawWeb(svg, W, H);
  attachPanZoom(svg);
}

function simulate(W, H, steps) {
  var nodes = KW.webNodes;
  var idx = {};
  nodes.forEach(function (n, i) { idx[n.id] = i; });

  var ls = KW.activeLinks().filter(function (l) {
    return idx[l.from] !== undefined && idx[l.to] !== undefined;
  });
  var n = nodes.length;

  for (var t = 0; t < steps; t++) {
    var cool = 1 - t / steps;

    for (var i = 0; i < n; i++) {
      for (var j = i + 1; j < n; j++) {
        var a = nodes[i], b = nodes[j];
        var dx = b.x - a.x, dy = b.y - a.y;
        var d2 = dx * dx + dy * dy;
        if (d2 < 1) { d2 = 1; dx = Math.random() - 0.5; dy = Math.random() - 0.5; }
        var d = Math.sqrt(d2);
        var f = 5200 / d2;
        var fx = (dx / d) * f, fy = (dy / d) * f;
        a.vx -= fx; a.vy -= fy;
        b.vx += fx; b.vy += fy;
      }
    }

    ls.forEach(function (l) {
      var a = nodes[idx[l.from]], b = nodes[idx[l.to]];
      var dx = b.x - a.x, dy = b.y - a.y;
      var d = Math.sqrt(dx * dx + dy * dy) || 1;
      var rest = KW.LINK_TYPES[l.type].cat === 'family' ? 110 : 165;
      var f = (d - rest) * 0.045;
      var fx = (dx / d) * f, fy = (dy / d) * f;
      a.vx += fx; a.vy += fy;
      b.vx -= fx; b.vy -= fy;
    });

    nodes.forEach(function (p) {
      if (p.fixed) { p.vx = 0; p.vy = 0; return; }
      p.vx += (W / 2 - p.x) * 0.0018;
      p.vy += (H / 2 - p.y) * 0.0018;
      p.vx *= 0.82 * cool + 0.1;
      p.vy *= 0.82 * cool + 0.1;
      p.x += Math.max(-24, Math.min(24, p.vx));
      p.y += Math.max(-24, Math.min(24, p.vy));
      p.x = Math.max(40, Math.min(W - 40, p.x));
      p.y = Math.max(40, Math.min(H - 40, p.y));
    });
  }
}

function drawWeb(svg) {
  var byId = {};
  KW.webNodes.forEach(function (n) { byId[n.id] = n; });

  var defs = '<defs>';
  Object.keys(KW.LINK_TYPES).forEach(function (k) {
    defs += '<marker id="arw-' + k + '" viewBox="0 0 10 10" refX="20" refY="5" ' +
      'markerWidth="5" markerHeight="5" orient="auto-start-reverse">' +
      '<path d="M0 0 L10 5 L0 10 z" fill="' + KW.LINK_TYPES[k].color + '"/></marker>';
  });
  defs += '</defs>';

  var edges = '';
  KW.activeLinks().forEach(function (l) {
    var a = byId[l.from], b = byId[l.to];
    if (!a || !b) return;
    var t = KW.LINK_TYPES[l.type];
    var touches = KW.selectedId && (l.from === KW.selectedId || l.to === KW.selectedId);
    var dim = (KW.selectedId && !touches) ? ' dim' : '';
    var dash = (l.type === 'enemy' || l.type === 'rival') ? ' stroke-dasharray="6 4"' : '';

    edges += '<path class="edge' + dim + (l.derived ? ' derived' : '') + '" d="M' + a.x + ' ' + a.y +
      ' L' + b.x + ' ' + b.y + '" stroke="' + t.color +
      '" stroke-width="' + (touches ? 2.6 : 1.5) + '"' + dash +
      (t.directed ? ' marker-end="url(#arw-' + l.type + ')"' : '') + '>' +
      '<title>' + KW.esc(KW.nameOf(l.from)) + ' \u2014 ' + KW.esc(t.label) + ' \u2014 ' +
      KW.esc(KW.nameOf(l.to)) + (l.note ? ' (' + KW.esc(l.note) + ')' : '') +
      '</title></path>';
  });

  var nodes = '';
  KW.webPeople.forEach(function (p) {
    var nd = byId[p.id];
    if (!nd) return;

    var col = KW.GENDER_COLOR[p.gender] || KW.GENDER_COLOR.unspecified;
    var deg = KW.linksOf(p.id).filter(function (l) {
      return KW.typeEnabled[l.type];
    }).length;
    var r = 15 + Math.min(10, deg * 1.6);
    var cls = 'node' + (KW.matchesSearch(p) ? '' : ' dim') +
              (p.id === KW.selectedId ? ' sel' : '');
    var url = KW.avatarUrl(p);
    var clip = 'wclip' + p.id;

    nodes += '<g class="' + cls + '" data-id="' + p.id + '">';

    if (url) {
      nodes += '<defs><clipPath id="' + clip + '"><circle cx="' + nd.x +
        '" cy="' + nd.y + '" r="' + r + '"/></clipPath></defs>' +
        '<image href="' + url + '" x="' + (nd.x - r) + '" y="' + (nd.y - r) +
        '" width="' + (r * 2) + '" height="' + (r * 2) +
        '" clip-path="url(#' + clip + ')" preserveAspectRatio="xMidYMid slice"/>' +
        '<circle class="nring" cx="' + nd.x + '" cy="' + nd.y + '" r="' + r +
        '" fill="none" stroke="' + col + '" stroke-width="2"/>';
    } else {
      nodes += '<circle class="nbox nring" cx="' + nd.x + '" cy="' + nd.y + '" r="' + r +
        '" stroke="' + col + '" stroke-width="2"/>' +
        '<text class="ini" x="' + nd.x + '" y="' + (nd.y + 4) +
        '" text-anchor="middle" style="font-size:11px;font-weight:700;fill:' +
        col + '">' + KW.esc(KW.initials(p.name)) + '</text>';
    }

    nodes += '<text x="' + nd.x + '" y="' + (nd.y + r + 14) +
      '" text-anchor="middle">' + KW.esc(p.name) + '</text>' +
      '<title>' + KW.esc(p.name) + ' \u2014 ' + deg + ' link' +
      (deg === 1 ? '' : 's') + '</title></g>';
  });

  svg.innerHTML = defs + edges + nodes;

  svg.querySelectorAll('.node').forEach(function (g) {
    g.addEventListener('click', function (e) {
      e.stopPropagation();
      KW.selectPerson(g.dataset.id);
    });
    g.addEventListener('dblclick', function (e) {
      e.stopPropagation();
      KW.openPersonModal(g.dataset.id);
    });
  });
}

function renderTypeFilters() {
  var box = KW.$('#typeFilters');
  if (!box) return;

  box.innerHTML = Object.keys(KW.LINK_TYPES).map(function (k) {
    var t = KW.LINK_TYPES[k];
    var count = KW.state.links.filter(function (l) { return l.type === k; }).length;
    if (k === 'sibling') count += KW.derivedSiblingLinks().length;
    return '<button class="tf ' + (KW.typeEnabled[k] ? 'on' : 'off') +
      '" data-type="' + k + '"><span class="dot" style="background:' +
      t.color + '"></span>' + KW.esc(t.short) + ' (' + count + ')</button>';
  }).join('');

  box.querySelectorAll('.tf').forEach(function (b) {
    b.onclick = function () {
      KW.typeEnabled[b.dataset.type] = !KW.typeEnabled[b.dataset.type];
      renderTypeFilters();
      renderWeb();
    };
  });
}

/* -------------------------------------------------------- pan and zoom */

function attachPanZoom(svg) {
  if (svg.dataset.pz) return;
  svg.dataset.pz = '1';

  var panning = false, start = null, vb0 = null;

  svg.addEventListener('pointerdown', function (e) {
    if (e.target.closest && e.target.closest('.node')) return;
    panning = true;
    svg.classList.add('dragging');
    start = { x: e.clientX, y: e.clientY };
    vb0 = svg.getAttribute('viewBox').split(/\s+/).map(Number);
  });

  svg.addEventListener('pointermove', function (e) {
    if (!panning || !vb0) return;
    var r = svg.getBoundingClientRect();
    var dx = (e.clientX - start.x) / r.width * vb0[2];
    var dy = (e.clientY - start.y) / r.height * vb0[3];
    svg.setAttribute('viewBox',
      (vb0[0] - dx) + ' ' + (vb0[1] - dy) + ' ' + vb0[2] + ' ' + vb0[3]);
  });

  function stop() { panning = false; svg.classList.remove('dragging'); }
  svg.addEventListener('pointerup', stop);
  svg.addEventListener('pointerleave', stop);
  svg.addEventListener('pointercancel', stop);

  svg.addEventListener('wheel', function (e) {
    e.preventDefault();
    zoomSvg(svg, e.deltaY > 0 ? 1.12 : 0.89, e.clientX, e.clientY);
  }, { passive: false });

  var d0 = 0, pvb = null;
  function dist(t) {
    return Math.sqrt(
      Math.pow(t[0].clientX - t[1].clientX, 2) +
      Math.pow(t[0].clientY - t[1].clientY, 2));
  }

  svg.addEventListener('touchstart', function (e) {
    if (e.touches.length !== 2) return;
    d0 = dist(e.touches);
    pvb = svg.getAttribute('viewBox').split(/\s+/).map(Number);
  }, { passive: true });

  svg.addEventListener('touchmove', function (e) {
    if (e.touches.length !== 2 || !pvb || !d0) return;
    e.preventDefault();
    var k = d0 / dist(e.touches);
    var r = svg.getBoundingClientRect();
    var cx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
    var cy = (e.touches[0].clientY + e.touches[1].clientY) / 2;
    var px = (cx - r.left) / r.width, py = (cy - r.top) / r.height;
    var nw = Math.max(80, Math.min(60000, pvb[2] * k));
    var nh = Math.max(80, Math.min(60000, pvb[3] * k));
    svg.setAttribute('viewBox',
      (pvb[0] + (pvb[2] - nw) * px) + ' ' +
      (pvb[1] + (pvb[3] - nh) * py) + ' ' + nw + ' ' + nh);
  }, { passive: false });

  svg.addEventListener('touchend', function (e) {
    if (e.touches.length < 2) { d0 = 0; pvb = null; }
  }, { passive: true });
}

function zoomSvg(svg, k, cx, cy) {
  var vb = svg.getAttribute('viewBox').split(/\s+/).map(Number);
  var r = svg.getBoundingClientRect();
  var px = cx === undefined ? 0.5 : (cx - r.left) / r.width;
  var py = cy === undefined ? 0.5 : (cy - r.top) / r.height;
  var nw = vb[2] * k, nh = vb[3] * k;
  svg.setAttribute('viewBox',
    (vb[0] + (vb[2] - nw) * px) + ' ' + (vb[1] + (vb[3] - nh) * py) +
    ' ' + nw + ' ' + nh);
}

/* ---------------------------------------------------------------- export */

KW.computeDepths = computeDepths;
KW.layoutGroup = layoutGroup;
KW.renderTree = renderTree;
KW.renderWeb = renderWeb;
KW.renderTypeFilters = renderTypeFilters;
KW.attachPanZoom = attachPanZoom;
KW.zoomSvg = zoomSvg;
KW.avatarHtml = avatarHtml;

})(window.KW);
