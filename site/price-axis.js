// Price axis, shared by the landing page and the app. One straight line of Canadian dollars:
// a dot for each listing we can link to, a band for the middle half (P25–P75), a thin tick at the
// median, and an upright line at the seller's price. The seller's line is drawn only when the
// price has really been compared.
(function () {
  'use strict';
  var T = {
    zh: { seller: '卖家', mid: '常见要价', median: '中位数', low: '低于常见要价', in_: '在常见要价之内', high: '高于常见要价', stop: '。', sep: '，' },
    en: { seller: 'Seller', mid: 'Typical asking prices', median: 'median', low: 'below the typical range', in_: 'within the typical range', high: 'above the typical range', stop: '. ', sep: ', ' }
  };
  function money(n) { return Math.round(n).toLocaleString('en-CA'); }

  /** Domain of the axis: covers the band and dots, stretches for the seller's price, but never past 2.5 × P75. */
  function domain(o) {
    var cap = o.p75 * 2.5, dots = (o.dots || []).filter(function (d) { return d <= cap; });
    var a = Math.min.apply(null, dots.concat(o.p25)), b = Math.max.apply(null, dots.concat(o.p75));
    var pad = Math.max((b - a) * 0.14, o.p75 * 0.06);
    var lo = Math.max(0, a - pad), hi = b + pad;
    if (o.ask != null) {
      if (o.ask < lo + pad / 2) lo = Math.max(0, o.ask - pad / 2);
      if (o.ask > hi - pad / 2) hi = Math.max(hi, Math.min(o.ask + pad / 2, cap));
    }
    return { lo: lo, hi: hi, dots: dots };
  }
  /** 0–1 position of a price; prices off the scale stop just inside the edge. */
  function fraction(v, d) { return Math.max(0.01, Math.min(0.99, (v - d.lo) / (d.hi - d.lo))); }

  function create(host) {
    host.textContent = ''; host.classList.add('axis'); host.setAttribute('role', 'img');
    function add(cls, f, text) {
      var e = document.createElement('span'); e.className = cls; e.setAttribute('aria-hidden', 'true');
      e.style.left = (f * 100).toFixed(2) + '%'; if (text != null) e.textContent = text;
      host.appendChild(e); return e;
    }
    /** `who` names the red line (default: the seller). Returns how many listing dots were drawn, so the caption can say so. */
    function set(o) {
      var L = T[o.lang === 'en' ? 'en' : 'zh'], who = o.who || L.seller;
      host.textContent = '';
      add('ax-line', 0);
      var ok = o.p25 != null && o.p75 != null;
      host.classList.toggle('empty', !ok);
      host.classList.toggle('quiet', ok && o.ask == null);
      if (!ok) { host.setAttribute('aria-label', L.mid); return 0; }
      var d = domain(o), a = fraction(o.p25, d), b = fraction(o.p75, d);
      add('ax-band', a).style.width = ((b - a) * 100).toFixed(2) + '%';
      if (o.median != null) add('ax-med', fraction(o.median, d));
      d.dots.forEach(function (v) { add('ax-dot', fraction(v, d)); });
      // Numbers sit centred under the band edges, or outside them when the band is narrow.
      var tight = b - a < 0.2;
      if (Math.round(o.p25) === Math.round(o.p75)) add('ax-num', a, money(o.p25));
      else { add('ax-num' + (tight ? ' out-l' : ''), a, money(o.p25)); add('ax-num' + (tight ? ' out-r' : ''), b, money(o.p75)); }
      var label = L.mid + ' CAD ' + money(o.p25) + ' – ' + money(o.p75) + (o.median != null ? L.sep + L.median + ' ' + money(o.median) : '');
      if (o.ask != null) {
        var f = fraction(o.ask, d);
        add('ax-ask', f);
        add('ax-lab', f, who + ' ' + money(o.ask)).style.transform = 'translateX(-' + (f * 100).toFixed(1) + '%)';
        label = who + ' CAD ' + money(o.ask) + L.sep + (o.ask < o.p25 ? L.low : o.ask <= o.p75 ? L.in_ : L.high) + L.stop + label;
      }
      host.setAttribute('aria-label', label);
      return d.dots.length;
    }
    set({});
    return { set: set };
  }
  window.VIAxis = { create: create, domain: domain, fraction: fraction };
})();
