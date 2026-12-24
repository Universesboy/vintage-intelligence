// Price needle meter, shared by the landing page and the app.
// Three equal zones: below P25, P25–P75 (the middle half of asking prices), above P75.
// The needle only moves when a price has really been compared; otherwise it stays parked.
(function () {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg', CX = 180, CY = 214, SPAN = 104, PARK = -56;
  var LABELS = {
    zh: { low: '偏低', mid: '常见', high: '偏高', median: '中位数', aria: '卖家报价在市场挂牌价中的位置' },
    en: { low: 'Low', mid: 'Typical', high: 'High', median: 'Median', aria: 'Where the asking price sits among market listings' }
  };
  function s(tag, attrs, text) {
    var e = document.createElementNS(NS, tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (text != null) e.textContent = text;
    return e;
  }
  function pt(r, deg) { var a = (deg - 90) * Math.PI / 180; return [CX + r * Math.cos(a), CY + r * Math.sin(a)]; }
  function arc(r, a, b) { var p = pt(r, a), q = pt(r, b); return 'M' + p[0].toFixed(2) + ' ' + p[1].toFixed(2) + 'A' + r + ' ' + r + ' 0 0 1 ' + q[0].toFixed(2) + ' ' + q[1].toFixed(2); }
  function money(n) { return Math.round(n).toLocaleString('en-CA'); }

  /** 0–1 position of a price: each zone takes a third of the scale. */
  function fraction(v, p25, p75) {
    var f;
    if (v < p25) f = v / p25 / 3;
    else if (v <= p75) f = p75 > p25 ? 1 / 3 + (v - p25) / (p75 - p25) / 3 : 0.5;
    else f = 2 / 3 + (v - p75) / p75 / 3;
    return Math.max(0.02, Math.min(0.98, f));
  }
  var angle = function (f) { return (f - 0.5) * SPAN; };

  function create(host) {
    var svg = s('svg', { viewBox: '0 0 360 200', 'aria-hidden': 'true', focusable: 'false' });
    var A = -SPAN / 2, B = SPAN / 2, t1 = angle(1 / 3), t2 = angle(2 / 3);
    svg.appendChild(s('path', { d: arc(156, A, t1 - 0.8), 'class': 'm-arc' }));
    svg.appendChild(s('path', { d: arc(156, t1 + 0.8, t2 - 0.8), 'class': 'm-arc mid' }));
    svg.appendChild(s('path', { d: arc(156, t2 + 0.8, B), 'class': 'm-arc high' }));
    for (var i = 0; i <= 30; i++) {
      var major = i % 10 === 0, a = angle(i / 30), p = pt(major ? 136 : 141, a), q = pt(148, a);
      svg.appendChild(s('line', { x1: p[0], y1: p[1], x2: q[0], y2: q[1], 'class': 'm-tick' + (major ? ' major' : '') + (i > 20 ? ' high' : '') }));
    }
    var zone = [1 / 6, 1 / 2, 5 / 6].map(function (f, i) {
      var z = pt(180, angle(f) * 1.06), e = s('text', { x: z[0], y: z[1] + 5, 'text-anchor': 'middle', 'class': 'm-zone' + (i === 2 ? ' high' : '') }); svg.appendChild(e); return e;
    });
    var ends = [1 / 3, 2 / 3].map(function (f, i) {
      var e = s('text', { x: i ? 199 : 161, y: 106, 'text-anchor': i ? 'start' : 'end', 'class': 'm-num' }); svg.appendChild(e); return e;
    });
    var med = s('path', { d: 'M180 80 l-5.500 9 h11 z', 'class': 'm-med' }); svg.appendChild(med);
    var needle = s('g', { 'class': 'm-needle' });
    needle.appendChild(s('line', { x1: CX, y1: CY, x2: CX, y2: 62 }));
    svg.appendChild(needle);
    svg.appendChild(s('circle', { cx: CX, cy: CY, r: 34, 'class': 'm-hub' }));
    host.textContent = '';
    host.classList.add('meter');
    host.appendChild(svg);

    function set(o) {
      var L = LABELS[o.lang === 'en' ? 'en' : 'zh'], ok = o.p25 != null && o.p75 != null;
      zone[0].textContent = L.low; zone[1].textContent = L.mid; zone[2].textContent = L.high;
      ends[0].textContent = ok ? money(o.p25) : ''; ends[1].textContent = ok ? money(o.p75) : '';
      var m = ok && o.median != null;
      med.style.display = m ? '' : 'none';
      if (m) med.setAttribute('transform', 'rotate(' + angle(fraction(o.median, o.p25, o.p75)) + ' ' + CX + ' ' + CY + ')');
      var live = ok && o.ask != null;
      needle.style.transform = 'rotate(' + (live ? angle(fraction(o.ask, o.p25, o.p75)) : PARK) + 'deg)';
      host.classList.toggle('live', live);
      if (live) {
        var z = o.ask < o.p25 ? L.low : o.ask <= o.p75 ? L.mid : L.high;
        host.setAttribute('role', 'meter');
        host.setAttribute('aria-label', L.aria);
        host.setAttribute('aria-valuemin', '0');
        host.setAttribute('aria-valuemax', String(Math.round(Math.max(o.ask, o.p75 * 2))));
        host.setAttribute('aria-valuenow', String(Math.round(o.ask)));
        host.setAttribute('aria-valuetext', 'CAD ' + money(o.ask) + ', ' + z + ' (CAD ' + money(o.p25) + '–' + money(o.p75) + ')');
      } else {
        ['aria-valuemin', 'aria-valuemax', 'aria-valuenow', 'aria-valuetext'].forEach(function (k) { host.removeAttribute(k); });
        host.setAttribute('role', 'img');
        host.setAttribute('aria-label', L.aria + (ok ? ': CAD ' + money(o.p25) + '–' + money(o.p75) : ''));
      }
    }
    set({});
    return { set: set };
  }
  window.VIMeter = { create: create, fraction: fraction };
})();
