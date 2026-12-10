// Courtwise store version: shows each sport's own words on every screen, score sheet and printout.
// The pages are written with padel words ("games", "Golden Point"). For other sports, or when the organizer
// picks a different way to settle ties, this swaps the words in the text people read (never in the code).
// Store version: no voice. Instructions, tours and the welcome play silently with on-screen text.
(function () {
  document.addEventListener('play', function (e) { var t = e.target; if (t && (t.tagName === 'AUDIO' || t.tagName === 'VIDEO')) { t.muted = true; t.volume = 0; } }, true);
  try { if (window.speechSynthesis) { window.speechSynthesis.speak = function () {}; } } catch (e) {}
  var css = document.createElement('style');
  css.textContent = '[data-rv],#snd,.sndbtn,#tapVoice,.rvbtn{display:none!important}';
  (document.head || document.documentElement).appendChild(css);
})();
(function () {
  var W = window.CWW || {};
  var key = String(W.key || ''); if (!key || key.indexOf('{{') === 0) return;
  var dec = String(W.dec || 'Golden Point'), decS = String(W.decs || 'GP'), unit = String(W.unit || 'games'), sport = String(W.sport || 'Padel');
  var rules = [];
  if (dec.toLowerCase() !== 'golden point') {
    var cap = dec.charAt(0).toUpperCase() + dec.slice(1);
    rules.push([/Golden Points/g, cap + 's'], [/Golden Point/g, cap], [/golden points/g, dec + 's'], [/golden point/g, dec], [/GOLDEN POINT/g, dec.toUpperCase()], [/\bGP\b/g, decS]);
  }
  if (unit === 'points') {
    rules.push([/\bgames\b/g, 'points'], [/\bGames\b/g, 'Points'], [/\bGAMES\b/g, 'POINTS'], [/\bgame wins\b/g, 'point wins']);
  }
  if (key !== 'padel') {
    rules.push([/\bpadel\b/g, sport.toLowerCase()], [/\bPadel\b/g, sport], [/\bPADEL\b/g, sport.toUpperCase()]);
  }
  if (!rules.length) return;
  var swap = function (t) { for (var i = 0; i < rules.length; i++) t = t.replace(rules[i][0], rules[i][1]); return t; };
  window.cwWords = swap;
  var SKIP = { SCRIPT: 1, STYLE: 1, TEXTAREA: 1, NOSCRIPT: 1, CODE: 1 };
  var fixNode = function (n) {
    if (n.nodeType === 3) { var p = n.parentNode; if (p && !SKIP[p.nodeName]) { var v = n.nodeValue, s = swap(v); if (s !== v) n.nodeValue = s; } return; }
    if (n.nodeType !== 1 || SKIP[n.nodeName]) return;
    ['placeholder', 'title', 'aria-label', 'alt'].forEach(function (a) { var v = n.getAttribute && n.getAttribute(a); if (v) { var s = swap(v); if (s !== v) n.setAttribute(a, s); } });
    var w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, null), x;
    while ((x = w.nextNode())) {
      if (x.nodeType === 3) { var pp = x.parentNode; if (pp && !SKIP[pp.nodeName]) { var vv = x.nodeValue, ss = swap(vv); if (ss !== vv) x.nodeValue = ss; } }
      else if (!SKIP[x.nodeName]) ['placeholder', 'title', 'aria-label', 'alt'].forEach(function (a) { var v2 = x.getAttribute(a); if (v2) { var s2 = swap(v2); if (s2 !== v2) x.setAttribute(a, s2); } });
    }
  };
  var start = function () {
    document.title = swap(document.title);
    fixNode(document.body);
    new MutationObserver(function (ms) {
      for (var i = 0; i < ms.length; i++) {
        var m = ms[i];
        if (m.type === 'characterData') fixNode(m.target);
        else for (var j = 0; j < m.addedNodes.length; j++) fixNode(m.addedNodes[j]);
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
    // pop-up messages too
    var A = window.alert, C = window.confirm, P = window.prompt;
    window.alert = function (t) { return A.call(window, swap(String(t))); };
    window.confirm = function (t) { return C.call(window, swap(String(t))); };
    window.prompt = function (t, d) { return P.call(window, swap(String(t)), d); };
  };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
