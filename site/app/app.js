// Quick-quote screen. All text from the API (incl. eBay titles) is inserted with textContent.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var cad = function (n) { return n == null ? '—' : n.toLocaleString('en-CA', { maximumFractionDigits: 0 }); };
  var cad2 = function (n) { return n == null ? '—' : n.toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
  var el = function (tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  var CALL_ZH = { BUY: '可以买', NEGOTIATE: '先议价', WAIT: '再等等', AVOID: '别买' };
  var SITE = { EBAY_US: '美国站', EBAY_GB: '英国站', EBAY_DE: '德国站', EBAY_AU: '澳洲站', EBAY_CA: '加拿大站' };

  var priceInput = $('price');
  var parsePrice = function () { return Number(String(priceInput.value).replace(/[^\d]/g, '')); };
  priceInput.addEventListener('input', function () {
    var n = parsePrice();
    $('price-hint').textContent = n ? n.toLocaleString('ja-JP') + ' 日元' : '';
  });

  fetch('/v1/refs').then(function (r) { return r.json(); }).then(function (j) {
    var sel = $('ref');
    sel.textContent = '';
    sel.appendChild(el('option', null, '选择型号')).value = '';
    var groups = {};
    j.refs.forEach(function (r) {
      var key = r.brand + ' ' + r.family;
      if (!groups[key]) { groups[key] = document.createElement('optgroup'); groups[key].label = key; sel.appendChild(groups[key]); }
      var o = el('option', null, r.brand + ' ' + r.ref + '（' + r.family + '）');
      o.value = r.id;
      groups[key].appendChild(o);
    });
    var last = localStorage.getItem('vi.ref');
    if (last) sel.value = last;
  }).catch(function () { showErr('型号列表加载失败，请刷新页面。'); });

  function showErr(msg) { var e = $('err'); e.textContent = msg; e.hidden = false; }

  $('quote-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    $('err').hidden = true;
    var refId = $('ref').value, price = parsePrice();
    if (!refId) { showErr('请先选择型号。'); $('ref').focus(); return; }
    if (!price || price < 1000) { showErr('请填写店铺标价，单位是日元。'); priceInput.focus(); return; }
    var trip = document.querySelector('input[name="trip"]:checked').value;
    localStorage.setItem('vi.ref', refId);
    var btn = $('go');
    btn.setAttribute('aria-busy', 'true'); btn.disabled = true; btn.textContent = '正在查询 eBay 五个站点…';
    fetch('/v1/quote', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refId: refId, shopPriceJpy: price, province: $('province').value, trip: trip, claimJpRefund: $('refund').checked })
    }).then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (x) {
        if (!x.ok) { showErr(x.j.error || '查询失败，请稍后再试。'); return; }
        render(x.j);
      })
      .catch(function () { showErr('网络连接失败，请检查网络后再试。'); })
      .then(function () { btn.removeAttribute('aria-busy'); btn.disabled = false; btn.textContent = '算一下'; });
  });

  function render(q) {
    var b = q.band, v = q.verdict, landed = q.landed.totalPreferentialCad;
    // Verdict
    var box = $('verdict');
    box.className = 'verdict ' + v.call.toLowerCase();
    var call = $('call'); call.textContent = v.call;
    call.appendChild(el('small', null, CALL_ZH[v.call] + ' · 到手约 CAD ' + cad(landed)));
    var rs = $('reasons'); rs.textContent = '';
    v.reasons.forEach(function (t) { rs.appendChild(el('li', null, t)); });

    // Scale
    var has = b.p25 != null && b.median != null && b.p75 != null;
    $('scale').hidden = !has;
    var qd = $('quart'); qd.textContent = '';
    [['P25', b.p25], ['中位数', b.median], ['P75', b.p75]].forEach(function (p) {
      var d = el('div'); d.appendChild(el('dt', null, p[0])); d.appendChild(el('dd', null, 'CAD ' + cad(p[1]))); qd.appendChild(d);
    });
    if (has) {
      var lo = Math.min(b.p25, landed) * 0.85, hi = Math.max(b.p75, landed) * 1.1;
      var pct = function (x) { return ((x - lo) / (hi - lo) * 100); };
      $('iqr').style.left = pct(b.p25) + '%'; $('iqr').style.width = (pct(b.p75) - pct(b.p25)) + '%';
      $('tick-med').style.left = pct(b.median) + '%';
      var you = $('you'), yp = pct(landed);
      you.style.left = yp + '%';
      you.className = 'you' + (yp < 15 ? ' edge-l' : yp > 85 ? ' edge-r' : '');
      $('you-label').textContent = '你 CAD ' + cad(landed);
    }
    var t = new Date(b.fetchedAt);
    $('band-meta').textContent = '金色段是同款挂牌价的中间一半（P25–P75），竖线是中位数。共 ' + b.exactCount + ' 条完全同款挂牌'
      + (b.dropped ? '（另有 ' + b.dropped + ' 条低于中位数三成的疑似零件或误标已剔除）' : '')
      + '；相近型号 ' + b.nearCount + ' 条未计入。eBay 数据抓取于 ' + t.toLocaleString('zh-CN', { hour12: false }) + '，最多缓存 6 小时。'
      + (b.errors.length ? ' 有 ' + b.errors.length + ' 个站点这次没查到。' : '');

    // Landed cost receipt
    var tb = $('receipt').tBodies[0], tf = $('receipt').tFoot; tb.textContent = ''; tf.textContent = '';
    q.landed.lines.forEach(function (l) {
      var tr = el('tr', /应税价值/.test(l.label) ? 'sub' : null);
      var th = el('th', null, l.label); th.scope = 'row'; if (l.note) th.appendChild(el('small', null, l.note));
      tr.appendChild(th); tr.appendChild(el('td', null, l.cad == null ? '—' : cad2(l.cad))); tb.appendChild(tr);
    });
    var f1 = el('tr'); var fth = el('th', null, '到手成本'); fth.scope = 'row'; f1.appendChild(fth); f1.appendChild(el('td', null, cad2(landed))); tf.appendChild(f1);
    if (q.landed.totalMfnCad !== landed) {
      var f2 = el('tr', 'alt'); var f2h = el('th', null, '若原产地不被认可（5% 最惠国关税）'); f2h.scope = 'row';
      f2.appendChild(f2h); f2.appendChild(el('td', null, cad2(q.landed.totalMfnCad))); tf.appendChild(f2);
    }
    var w = $('warn'); w.textContent = '';
    q.landed.warnings.forEach(function (x) { w.appendChild(el('li', null, x)); });

    // eBay listings, kept in their own section with links back to eBay
    var ol = $('listings'); ol.textContent = '';
    b.listings.forEach(function (l) {
      var li = el('li'), a = el('a'); a.href = l.url; a.target = '_blank'; a.rel = 'noopener nofollow';
      a.appendChild(el('span', 't', l.title));
      a.appendChild(el('span', 'p', l.currency + ' ' + Math.round(l.amount).toLocaleString('en-US')));
      a.appendChild(el('span', 's', (SITE[l.marketplace] || l.marketplace) + ' · 约 CAD ' + cad(l.cad) + (l.condition ? ' · ' + l.condition : '')));
      li.appendChild(a); ol.appendChild(li);
    });
    if (!b.listings.length) ol.appendChild(el('li', 'meta', '这次没有可展示的完全同款挂牌。'));

    $('fine').textContent = '汇率：Source: ECB statistics（' + q.landed.fxDate + ' 参考汇率）。税率与免税额出处见各行说明。本页结果仅供参考，不构成购买建议。';
    $('result').hidden = false;
    $('result').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  }
})();
