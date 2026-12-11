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

// Photo identification. Photos are compressed on the phone and sent once; nothing is kept on the server.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var el = function (tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  var MAX_EDGE = 1568, photos = {};
  var CONF = { high: '把握高', medium: '把握中等', low: '把握低' };

  function compress(file) {
    var load = window.createImageBitmap
      ? createImageBitmap(file, { imageOrientation: 'from-image' })
      : new Promise(function (res, rej) { var r = new FileReader(); r.onload = function () { var i = new Image(); i.onload = function () { res(i); }; i.onerror = rej; i.src = r.result; }; r.onerror = rej; r.readAsDataURL(file); });
    return load.then(function (img) {
      var w = img.width, h = img.height, k = Math.min(1, MAX_EDGE / Math.max(w, h));
      var c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      var q = 0.85, url = c.toDataURL('image/jpeg', q);
      while (url.length > 2000000 && q > 0.4) { q -= 0.15; url = c.toDataURL('image/jpeg', q); }
      return url;
    });
  }

  Array.prototype.forEach.call(document.querySelectorAll('.slot input'), function (inp) {
    inp.addEventListener('change', function () {
      var f = inp.files && inp.files[0], slot = inp.parentNode, part = inp.getAttribute('data-part');
      if (!f) return;
      compress(f).then(function (url) {
        photos[part] = url;
        var old = slot.querySelector('img'); if (old) old.remove();
        var img = el('img'); img.alt = ''; img.src = url; slot.insertBefore(img, slot.firstChild);
        slot.classList.add('has');
        $('identify').disabled = false;
      }).catch(function () { showErr('这张照片读不出来，请换一张。'); });
    });
  });

  function showErr(m) { var e = $('id-err'); e.textContent = m; e.hidden = false; }

  $('identify').addEventListener('click', function () {
    $('id-err').hidden = true;
    var list = Object.keys(photos).map(function (k) { return { part: k, dataUrl: photos[k] }; });
    if (!list.length) return;
    var b = $('identify'); b.disabled = true; b.textContent = '正在识别，大约需要 10 秒…';
    fetch('/v1/identify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ photos: list }) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (x) { if (!x.ok) { showErr(x.j.error || '识别失败，请稍后再试。'); return; } render(x.j.result, x.j.meta); })
      .catch(function () { showErr('网络连接失败，请检查网络后再试。'); })
      .then(function () { b.disabled = false; b.textContent = '重新识别'; });
  });

  function useRef(id) {
    var sel = $('ref'); sel.value = id; sel.dispatchEvent(new Event('change'));
    var p = $('price'); p.scrollIntoView({ behavior: 'smooth', block: 'center' }); p.focus({ preventScroll: true });
  }

  function render(r, meta) {
    var badge = $('id-conf'); badge.className = 'badge ' + r.confidence; badge.textContent = CONF[r.confidence];
    $('id-brand').textContent = r.brand ? r.brand + (r.era ? '，约 ' + r.era.from + '–' + r.era.to + ' 年' : '') : '品牌未能确定';
    var ol = $('cands'); ol.textContent = '';
    if (!r.candidates.length) ol.appendChild(el('li', 'meta', '没有给出候选型号。请按下面的提示补拍，或在下方手动选型号。'));
    r.candidates.forEach(function (c) {
      var li = el('li');
      li.appendChild(el('span', 'r', c.ref + (c.engravingMatch ? '（读到刻印）' : '')));
      li.appendChild(el('span', 'w', c.reason || ''));
      if (c.refId) { var btn = el('button', null, '用这个型号'); btn.type = 'button'; btn.addEventListener('click', function () { useRef(c.refId); }); li.appendChild(btn); }
      else li.appendChild(el('span', 'na', '暂不支持估价'));
      ol.appendChild(li);
    });
    var rt = $('retake'); rt.textContent = '';
    r.retake.forEach(function (t) {
      var box = el('div', 'retake');
      box.appendChild(el('h3', null, '建议补拍：' + ({ dial: '表盘', lugs: '表耳之间', caseback: '底盖', movement: '机芯', other: '其他' }[t.part] || t.part)));
      box.appendChild(el('p', null, t.why));
      box.appendChild(el('p', null, '可以把这句话给店员看：'));
      var ja = el('p', 'ja', t.ja); ja.lang = 'ja'; box.appendChild(ja);
      rt.appendChild(box);
    });
    var ck = $('checks'); ck.textContent = '';
    r.checks.forEach(function (c) {
      var li = el('li', c.level, c.text);
      if (c.sources.length) { var d = el('div'); c.sources.forEach(function (s) { var a = el('a', null, '出处：' + s.title); a.href = s.url; a.target = '_blank'; a.rel = 'noopener'; d.appendChild(a); }); li.appendChild(d); }
      ck.appendChild(li);
    });
    var seen = $('seen'); seen.textContent = '';
    r.engravings.forEach(function (e) { seen.appendChild(el('li', null, '读到刻印「' + e.text + '」' + (e.where ? '（' + e.where + '）' : ''))); });
    r.features.forEach(function (f) { seen.appendChild(el('li', null, (f.part ? f.part + '：' : '') + f.observation)); });
    r.quality.forEach(function (q) { seen.appendChild(el('li', null, '照片 ' + q.photo + ' 的问题：' + q.issue)); });
    if (!seen.children.length) seen.appendChild(el('li', null, '没有可列出的内容。'));
    $('id-meta').textContent = '识别用时 ' + (meta.ms / 1000).toFixed(1) + ' 秒' + (meta.usd != null ? '，费用约 ' + meta.usd.toFixed(4) + ' 美元' : '') + '。特征描述由视觉模型给出，可能有误；原装性判断只依据知识库里有出处的资料。';
    $('idres').hidden = false;
    var only = r.candidates.filter(function (c) { return c.refId; });
    if (r.confidence === 'high' && only.length === 1) $('ref').value = only[0].refId;
  }
})();
