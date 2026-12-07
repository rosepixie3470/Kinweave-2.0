/* ======================================================================
   KinWeave \u2014 part 2 of 4
   Relationship queries, mutations, family grouping, lineage focus.
   ====================================================================== */

window.KW = window.KW || {};

(function (KW) {
'use strict';

/* ---------------------------------------------------------------- search */

function matchesSearch(p) {
  if (!KW.searchTerm) return true;
  return [p.name, p.nickname, p.occupation, p.bio].join(' ')
    .toLowerCase().indexOf(KW.searchTerm) !== -1;
}

function photoMatches(ph) {
  if (!KW.searchTerm) return true;
  var names = ph.tags.map(KW.nameOf).join(' ');
  return (ph.title + ' ' + ph.note + ' ' + names)
    .toLowerCase().indexOf(KW.searchTerm) !== -1;
}

/* ----------------------------------------------------------- link lookups */

function linksOf(id) {
  return KW.state.links.filter(function (l) {
    return l.from === id || l.to === id;
  });
}

function parentsOf(id) {
  return KW.state.links.filter(function (l) {
    return l.type === 'parent' && l.to === id;
  }).map(function (l) { return l.from; });
}

function childrenOf(id) {
  return KW.state.links.filter(function (l) {
    return l.type === 'parent' && l.from === id;
  }).map(function (l) { return l.to; });
}

function partnersOf(id) {
  var out = [];
  KW.state.links.forEach(function (l) {
    if (l.type !== 'spouse') return;
    if (l.from === id) out.push(l.to);
    else if (l.to === id) out.push(l.from);
  });
  return out;
}

function activeLinks() {
  var real = KW.state.links.filter(function (l) { return KW.typeEnabled[l.type]; });
  /* siblings who share a parent are connected automatically */
  return KW.typeEnabled.sibling ? real.concat(derivedSiblingLinks()) : real;
}

/* --------------------------------------------------------------- mutation */

function createsCycle(parentId, childId) {
  var seen = {}, stack = [parentId];
  while (stack.length) {
    var cur = stack.pop();
    if (cur === childId) return true;
    if (seen[cur]) continue;
    seen[cur] = 1;
    parentsOf(cur).forEach(function (p) { stack.push(p); });
  }
  return false;
}

function addLink(type, from, to, note) {
  if (!type || !from || !to || from === to) return false;

  var dup = KW.state.links.some(function (l) {
    return l.type === type && (
      (l.from === from && l.to === to) ||
      (!KW.LINK_TYPES[type].directed && l.from === to && l.to === from));
  });
  if (dup) { KW.toast('That relationship already exists.'); return false; }

  if (type === 'parent' && createsCycle(from, to)) {
    KW.toast('That would create a loop in the tree.');
    return false;
  }

  if (type === 'sibling') {
    var already = kinContext().relate(from, to);
    if (already && already.kind === 'sibling') {
      KW.toast('They are already siblings \u2014 people who share a parent are linked automatically.');
      return false;
    }
  }

  KW.state.links.push({
    id: KW.uid('l'), type: type, from: from, to: to, note: note || ''
  });
  return true;
}

function removeLink(id) {
  KW.state.links = KW.state.links.filter(function (l) { return l.id !== id; });
}

function removePerson(id) {
  KW.state.people = KW.state.people.filter(function (p) { return p.id !== id; });
  KW.state.links = KW.state.links.filter(function (l) {
    return l.from !== id && l.to !== id;
  });
  KW.state.photos.forEach(function (x) {
    x.tags = x.tags.filter(function (t) { return t !== id; });
  });
  if (KW.selectedId === id) KW.selectedId = null;
  KW.reindex();
}

/* ------------------------------------------------------------ family sets */

function computeGroups() {
  var uf = {};
  KW.state.people.forEach(function (p) { uf[p.id] = p.id; });

  function find(x) { while (uf[x] !== x) { uf[x] = uf[uf[x]]; x = uf[x]; } return x; }
  function uni(a, b) { a = find(a); b = find(b); if (a !== b) uf[a] = b; }

  KW.state.links.forEach(function (l) {
    if (!KW.FAMILY_LINKS[l.type]) return;
    if (uf[l.from] === undefined || uf[l.to] === undefined) return;
    uni(l.from, l.to);
  });

  var buckets = {};
  KW.state.people.forEach(function (p) {
    var r = find(p.id);
    if (!buckets[r]) buckets[r] = [];
    buckets[r].push(p.id);
  });

  var out = Object.keys(buckets).map(function (r) {
    return { root: r, ids: buckets[r], label: groupLabel(buckets[r]) };
  });

  out.sort(function (a, b) {
    return (b.ids.length - a.ids.length) || a.label.localeCompare(b.label);
  });
  return out;
}

function groupLabel(ids) {
  var counts = {};
  ids.forEach(function (id) {
    var p = KW.person(id);
    if (!p) return;
    var parts = String(p.name).trim().split(/\s+/);
    if (parts.length > 1) {
      var s = parts[parts.length - 1];
      counts[s] = (counts[s] || 0) + 1;
    }
  });

  var best = null, bn = 1;
  Object.keys(counts).forEach(function (s) {
    if (counts[s] > bn) { bn = counts[s]; best = s; }
  });
  if (best) return best;

  var top = null, tn = -1;
  ids.forEach(function (id) {
    var n = linksOf(id).length;
    if (n > tn) { tn = n; top = id; }
  });
  return top ? KW.nameOf(top) : 'Family';
}

function groupOfPerson(groups, id) {
  for (var i = 0; i < groups.length; i++) {
    if (groups[i].ids.indexOf(id) !== -1) return groups[i];
  }
  return null;
}

function renderFamilySelects() {
  var groups = computeGroups();

  if (KW.familyFilter !== 'all') {
    var ok = groups.some(function (g) { return g.root === KW.familyFilter; });
    if (!ok) KW.familyFilter = 'all';
  }

  var html = '<option value="all">All families (' + groups.length + ')</option>' +
    groups.map(function (g) {
      return '<option value="' + g.root + '">' + KW.esc(g.label) +
        ' \u00b7 ' + g.ids.length + '</option>';
    }).join('');

  ['#treeFamily', '#webFamily'].forEach(function (sel) {
    var el = KW.$(sel);
    if (!el) return;
    el.innerHTML = html;
    el.value = KW.familyFilter;
  });

  return groups;
}

function visiblePeople() {
  if (KW.familyFilter === 'all') return KW.state.people;

  var groups = computeGroups(), g = null;
  for (var i = 0; i < groups.length; i++) {
    if (groups[i].root === KW.familyFilter) { g = groups[i]; break; }
  }
  if (!g) return KW.state.people;

  var set = {};
  g.ids.forEach(function (x) { set[x] = 1; });
  return KW.state.people.filter(function (p) { return set[p.id]; });
}

function focusFamilyOf(id) {
  if (!id) { KW.toast('Select someone first.'); return; }
  var g = groupOfPerson(computeGroups(), id);
  if (!g) { KW.toast('Could not find that family.'); return; }
  KW.familyFilter = g.root;
  KW.webNodes = [];
  KW.renderAll();
  KW.toast('Showing the ' + g.label + ' family (' + g.ids.length + ' people).');
}

/* ---------------------------------------------------------------- lineage */

function lineageSet(id) {
  if (!id) return null;
  var keep = {};

  function up(x) {
    if (keep[x]) return;
    keep[x] = 1;
    partnersOf(x).forEach(function (s) { keep[s] = 1; });
    parentsOf(x).forEach(up);
  }
  function down(x) {
    if (keep[x] === 2) return;
    keep[x] = 2;
    partnersOf(x).forEach(function (s) { if (!keep[s]) keep[s] = 1; });
    childrenOf(x).forEach(down);
  }

  up(id);
  down(id);
  keep[id] = 2;
  return keep;
}

/* ---------------------------------------------------------------- kinship
   Nothing in this section is stored. Siblings, aunts, cousins and every
   "removed" are worked out from the parent links (plus any hand-made sibling
   links) whenever they are needed, so they can never go out of date.

   Two people are compared by walking up to the CLOSEST ancestor they share.
   If A is i generations below it and B is j generations below it:

     j = 0            B is A's ancestor (parent, grandparent, great-...)
     i = 0            B is A's descendant
     i = 1, j = 1     siblings
     j = 1, i >= 2    B is an aunt / uncle (great- for each step beyond 2)
     i = 1, j >= 2    B is a niece / nephew (great- ...)
     i, j >= 2        cousins: degree = min(i, j) - 1,  removed = |i - j|
   ------------------------------------------------------------------- */

var ORD_WORD = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth',
  'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth'];
var TIMES_WORD = ['', 'once', 'twice', 'three times', 'four times', 'five times',
  'six times', 'seven times', 'eight times', 'nine times', 'ten times'];

function ordNum(n) {
  var t = n % 100;
  if (t >= 11 && t <= 13) return n + 'th';
  var r = n % 10;
  return n + (r === 1 ? 'st' : r === 2 ? 'nd' : r === 3 ? 'rd' : 'th');
}
function ordWord(n) { return ORD_WORD[n] || ordNum(n); }
function timesWord(n) { return TIMES_WORD[n] || (n + ' times'); }
function greats(n) { return n <= 0 ? '' : (n === 1 ? 'great-' : ordNum(n) + ' great-'); }
function cap(s) { s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); }

var KIN_TERMS = {
  parent:      { f: 'mother',        m: 'father',      x: 'parent' },
  child:       { f: 'daughter',      m: 'son',         x: 'child' },
  sibling:     { f: 'sister',        m: 'brother',     x: 'sibling' },
  grandparent: { f: 'grandmother',   m: 'grandfather', x: 'grandparent' },
  grandchild:  { f: 'granddaughter', m: 'grandson',    x: 'grandchild' },
  pibling:     { f: 'aunt',          m: 'uncle',       x: 'aunt/uncle' },
  nibling:     { f: 'niece',         m: 'nephew',      x: 'niece/nephew' }
};

function termFor(kind, gender) {
  var t = KIN_TERMS[kind];
  return gender === 'female' ? t.f : (gender === 'male' ? t.m : t.x);
}

/* what the OTHER person is, in words: "second cousin once removed" */
function kinLabel(rel, gender, opts) {
  if (!rel) return '';
  var short = !!(opts && opts.short);
  var half = rel.half ? 'half-' : '';
  var s;
  switch (rel.kind) {
    case 'ancestor':
      return rel.n === 1 ? termFor('parent', gender)
                         : greats(rel.n - 2) + termFor('grandparent', gender);
    case 'descendant':
      return rel.n === 1 ? termFor('child', gender)
                         : greats(rel.n - 2) + termFor('grandchild', gender);
    case 'sibling':
      return half + termFor('sibling', gender);
    case 'pibling':
      return half + greats(rel.n) + termFor('pibling', gender);
    case 'nibling':
      return half + greats(rel.n) + termFor('nibling', gender);
    case 'cousin':
      s = (rel.half ? 'half ' : '') + (short ? ordNum(rel.degree) : ordWord(rel.degree)) + ' cousin';
      if (rel.removed) {
        s += short ? ' ' + rel.removed + '\u00d7 removed'
                   : ' ' + timesWord(rel.removed) + ' removed';
      }
      return s;
  }
  return '';
}

/* plural heading for a whole group of relatives: "second cousins once removed" */
function kinGroupLabel(rel) {
  var half = rel.half ? 'half-' : '';
  switch (rel.kind) {
    case 'ancestor':
      return rel.n === 1 ? 'parents' : greats(rel.n - 2) + 'grandparents';
    case 'descendant':
      return rel.n === 1 ? 'children' : greats(rel.n - 2) + 'grandchildren';
    case 'sibling':
      return half + 'siblings';
    case 'pibling':
      return half + greats(rel.n) + 'aunts & uncles';
    case 'nibling':
      return half + greats(rel.n) + 'nieces & nephews';
    case 'cousin':
      return (rel.half ? 'half ' : '') + ordWord(rel.degree) + ' cousins' +
             (rel.removed ? ' ' + timesWord(rel.removed) + ' removed' : '');
  }
  return '';
}

function kinKey(rel) {
  return [rel.kind, rel.n || 0, rel.degree || 0, rel.removed || 0, rel.half ? 1 : 0].join(':');
}

/* ordering for lists: elders first, then cousins by closeness, then juniors */
var KIN_ORDER = { sibling: 0, ancestor: 1, pibling: 2, cousin: 3, nibling: 4, descendant: 5 };
function kinRank(rel) {
  return [KIN_ORDER[rel.kind], rel.n || rel.degree || 0, rel.removed || 0, rel.half ? 1 : 0];
}
function kinCompare(a, b) {
  var x = kinRank(a), y = kinRank(b);
  for (var i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

function classify(i, j) {
  if (j === 0) return { kind: 'ancestor', n: i };
  if (i === 0) return { kind: 'descendant', n: j };
  if (i === 1 && j === 1) return { kind: 'sibling' };
  if (j === 1) return { kind: 'pibling', n: i - 2 };
  if (i === 1) return { kind: 'nibling', n: j - 2 };
  return { kind: 'cousin', degree: Math.min(i, j) - 1, removed: Math.abs(i - j), down: j > i };
}

/* A fresh snapshot of the family each time: no cache to go stale. */
function kinContext() {
  var realPar = {}, explicit = {};
  KW.state.people.forEach(function (p) { realPar[p.id] = []; explicit[p.id] = {}; });

  KW.state.links.forEach(function (l) {
    if (realPar[l.from] === undefined || realPar[l.to] === undefined || l.from === l.to) return;
    if (l.type === 'parent') {
      if (realPar[l.to].indexOf(l.from) === -1) realPar[l.to].push(l.from);
    } else if (l.type === 'sibling') {
      explicit[l.from][l.to] = 1;
      explicit[l.to][l.from] = 1;
    }
  });

  /* each cluster of hand-made sibling links shares one invisible parent, so
     their children still come out as cousins and so on */
  var par = {}, seen = {}, nv = 0;
  Object.keys(realPar).forEach(function (id) { par[id] = realPar[id].slice(); });
  Object.keys(explicit).forEach(function (id) {
    if (seen[id] || !Object.keys(explicit[id]).length) return;
    var comp = [], stack = [id];
    while (stack.length) {
      var c = stack.pop();
      if (seen[c]) continue;
      seen[c] = 1;
      comp.push(c);
      Object.keys(explicit[c]).forEach(function (n) { if (!seen[n]) stack.push(n); });
    }
    var v = '~' + (nv++);
    comp.forEach(function (m) { par[m].push(v); });
  });

  var memo = {};
  function anc(id) {
    if (memo[id]) return memo[id];
    var dist = {}, levels = [[id]], frontier = [id], d = 0;
    dist[id] = 0;
    while (frontier.length) {
      d++;
      var next = [];
      frontier.forEach(function (x) {
        (par[x] || []).forEach(function (p) {
          if (dist[p] === undefined) { dist[p] = d; next.push(p); }
        });
      });
      if (next.length) levels.push(next);
      frontier = next;
    }
    memo[id] = { dist: dist, levels: levels };
    return memo[id];
  }

  /* full or half? Only call two people HALF when each is known to have a
     parent the other lacks. If one parent simply was not recorded, we do not
     guess: they stay plain siblings. */
  function sibKind(x, y) {
    if (x === y) return null;
    if (explicit[x] && explicit[x][y]) return 'full';
    var px = realPar[x] || [], py = realPar[y] || [];
    var shared = px.filter(function (p) { return py.indexOf(p) !== -1; });
    if (!shared.length) return null;
    var xo = px.some(function (p) { return py.indexOf(p) === -1; });
    var yo = py.some(function (p) { return px.indexOf(p) === -1; });
    return (xo && yo) ? 'half' : 'full';
  }

  /* cousins, aunts and nieces are "half" when the two branches that meet at
     the shared ancestor are themselves only half-siblings */
  function isHalf(a, b, i, j, viaAll) {
    var A = anc(a), B = anc(b);
    function tops(levels, k) {
      return (levels[k] || []).filter(function (p) {
        return (par[p] || []).some(function (x) { return viaAll.indexOf(x) !== -1; });
      });
    }
    var ta = tops(A.levels, i - 1), tb = tops(B.levels, j - 1), kinds = [];
    ta.forEach(function (p) {
      tb.forEach(function (q) {
        var k = sibKind(p, q);
        if (k) kinds.push(k);
      });
    });
    return kinds.length > 0 && kinds.every(function (k) { return k === 'half'; });
  }

  /* what is b to a?  returns { kind, n | degree+removed, half, via:[ids] } */
  function relate(a, b) {
    if (!a || !b || a === b || !par[a] || !par[b]) return null;
    var A = anc(a), B = anc(b), best = null;

    Object.keys(A.dist).forEach(function (x) {
      var j = B.dist[x];
      if (j === undefined) return;
      var i = A.dist[x];
      var better = !best ||
        (i + j) < (best.i + best.j) ||
        ((i + j) === (best.i + best.j) && (
          Math.max(i, j) < Math.max(best.i, best.j) ||
          (Math.max(i, j) === Math.max(best.i, best.j) && i < best.i)));
      if (better) best = { i: i, j: j };
    });
    if (!best) return null;

    var viaAll = Object.keys(A.dist).filter(function (x) {
      return A.dist[x] === best.i && B.dist[x] === best.j;
    });
    var rel = classify(best.i, best.j);
    rel.up = best.i;
    rel.down = (rel.kind === 'cousin') ? rel.down : best.j;
    rel.via = viaAll.filter(function (x) { return x.charAt(0) !== '~'; });
    rel.half = false;
    if (best.i >= 1 && best.j >= 1) rel.half = isHalf(a, b, best.i, best.j, viaAll);
    return rel;
  }

  function relativesOf(id) {
    var out = [];
    KW.state.people.forEach(function (o) {
      if (o.id === id) return;
      var rel = relate(id, o.id);
      if (rel) out.push({ id: o.id, rel: rel });
    });
    return out;
  }

  return { relate: relate, relativesOf: relativesOf, sibKind: sibKind };
}

/* Sibling pairs that exist only because they share a parent. Used by the Web
   view so siblings are connected without anyone adding a link by hand. */
function derivedSiblingLinks() {
  var byParent = {}, explicitPair = {};
  KW.state.links.forEach(function (l) {
    if (l.type === 'parent') {
      (byParent[l.from] = byParent[l.from] || []).push(l.to);
    } else if (l.type === 'sibling') {
      explicitPair[l.from + '|' + l.to] = 1;
      explicitPair[l.to + '|' + l.from] = 1;
    }
  });

  var ctx = kinContext(), seen = {}, out = [];
  Object.keys(byParent).forEach(function (pid) {
    var kids = byParent[pid].filter(function (x, i, a) { return a.indexOf(x) === i; });
    for (var i = 0; i < kids.length; i++) {
      for (var j = i + 1; j < kids.length; j++) {
        var a = kids[i], b = kids[j];
        var key = a < b ? a + '|' + b : b + '|' + a;
        if (seen[key] || explicitPair[a + '|' + b]) continue;
        seen[key] = 1;
        out.push({
          id: '~s' + key, type: 'sibling', from: a, to: b, derived: true,
          note: ctx.sibKind(a, b) === 'half' ? 'half-sibling' : 'shared parent'
        });
      }
    }
  });
  return out;
}

/* ----------------------------------------------------------------- export */

KW.matchesSearch = matchesSearch;
KW.photoMatches = photoMatches;
KW.linksOf = linksOf;
KW.parentsOf = parentsOf;
KW.childrenOf = childrenOf;
KW.partnersOf = partnersOf;
KW.activeLinks = activeLinks;
KW.createsCycle = createsCycle;
KW.addLink = addLink;
KW.removeLink = removeLink;
KW.removePerson = removePerson;
KW.computeGroups = computeGroups;
KW.groupLabel = groupLabel;
KW.groupOfPerson = groupOfPerson;
KW.renderFamilySelects = renderFamilySelects;
KW.visiblePeople = visiblePeople;
KW.focusFamilyOf = focusFamilyOf;
KW.lineageSet = lineageSet;
KW.kinContext = kinContext;
KW.kinLabel = kinLabel;
KW.kinGroupLabel = kinGroupLabel;
KW.kinKey = kinKey;
KW.kinCompare = kinCompare;
KW.derivedSiblingLinks = derivedSiblingLinks;
KW.cap = cap;

})(window.KW);
