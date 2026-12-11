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

// Photo identification: one photo is enough, more are optional. Picking a photo starts identification.
// Photos are compressed on the phone and sent once; nothing is kept on the server.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var el = function (tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  var cad = function (n) { return n == null ? '—' : Math.round(n).toLocaleString('en-CA'); };
  var MAX_EDGE = 1568, MAX = 4, photos = [], busy = false, ran = '';
  var sig = function () { return photos.map(function (u) { return u.length + u.slice(-16); }).join('|'); };
  var showRerun = function () { var b = $('identify'); b.hidden = !photos.length || busy || sig() === ran; b.textContent = '用 ' + photos.length + ' 张照片重新识别'; };
  var CONF = { high: '把握高', medium: '把握中等', low: '把握低' };
  var WHERE = { dial: '表盘', caseback: '底盖', crown: '表冠', clasp: '表扣', movement: '机芯', other: '其他位置' };
  var PART = { dial: '表盘', lugs: '表耳之间', caseback: '底盖', movement: '机芯', other: '其他' };
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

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

  function showErr(m) { var e = $('id-err'); e.textContent = m; e.hidden = !m; }
  function status(m) { var s = $('id-status'); s.textContent = m || ''; s.hidden = !m; }

  function drawThumbs() {
    var t = $('thumbs'); t.textContent = '';
    photos.forEach(function (url, i) {
      var f = el('figure', 'thumb'), img = el('img'); img.src = url; img.alt = '照片 ' + (i + 1); f.appendChild(img);
      var x = el('button', 'x', '×'); x.type = 'button'; x.setAttribute('aria-label', '删除照片 ' + (i + 1));
      x.addEventListener('click', function () { photos.splice(i, 1); drawThumbs(); showRerun(); if (!photos.length) $('idres').hidden = true; });
      f.appendChild(x); t.appendChild(f);
    });
    if (photos.length && photos.length < MAX) {
      var add = el('label', 'thumb add'), inp = el('input'); inp.type = 'file'; inp.accept = 'image/*'; inp.multiple = true;
      inp.addEventListener('change', function () { take(inp.files); inp.value = ''; });
      add.appendChild(inp); add.appendChild(el('span', null, '+ 再加一张')); add.appendChild(el('small', null, '可选，如底盖'));
      t.appendChild(add);
    }
    t.hidden = !photos.length;
    $('shoot').hidden = photos.length > 0;
  }

  function take(files) {
    if (!files || !files.length) return;
    showErr('');
    var list = Array.prototype.slice.call(files, 0, MAX - photos.length);
    if (files.length > list.length) showErr('最多 ' + MAX + ' 张，多出的没有加入。');
    status('正在处理照片…');
    Promise.all(list.map(compress)).then(function (urls) {
      photos = photos.concat(urls); drawThumbs(); run();
    }).catch(function () { status(''); showErr('这张照片读不出来，请换一张。'); });
  }
  $('pick').addEventListener('change', function () { take(this.files); this.value = ''; });
  $('identify').addEventListener('click', run);

  function run() {
    if (!photos.length || busy) return;
    var sent = sig(); busy = true; showErr(''); $('identify').hidden = true;
    status('正在识别 ' + photos.length + ' 张照片，大约 10–20 秒…');
    var t0 = Date.now(), tick = setInterval(function () { status('正在识别 ' + photos.length + ' 张照片… ' + Math.round((Date.now() - t0) / 1000) + ' 秒'); }, 1000);
    fetch('/v1/identify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ photos: photos.map(function (u) { return { dataUrl: u }; }) }) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (x) { if (!x.ok) { showErr(x.j.error || '识别失败，请稍后再试。'); return; } ran = sent; render(x.j.result, x.j.meta); })
      .catch(function () { showErr('网络连接失败，请检查网络后再试。'); })
      .then(function () { clearInterval(tick); busy = false; status(''); showRerun(); });
  }

  function useRef(id) {
    var m = $('manual'); m.open = true;
    var sel = $('ref'); sel.value = id; sel.dispatchEvent(new Event('change'));
    var p = $('price'); p.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' }); p.focus({ preventScroll: true });
  }

  function render(r, meta) {
    var badge = $('id-conf'); badge.className = 'badge ' + r.confidence; badge.textContent = CONF[r.confidence];
    $('id-head').textContent = r.headline;
    $('id-value').textContent = r.valueNote;

    var sup = r.candidates.filter(function (c) { return c.refId; })[0];
    var tq = $('to-quote'); tq.hidden = !sup;
    tq.onclick = sup ? function () { useRef(sup.refId); } : null;
    var pr = $('id-price'); pr.textContent = ''; pr.hidden = true;
    if (r.marketQuery) loadMarket(r.marketQuery);

    // Retake: one short line up front, details (and the line for shop staff) folded.
    var nd = $('nudge'); nd.textContent = ''; nd.hidden = !r.retake.length;
    r.retake.forEach(function (t) {
      nd.appendChild(el('p', 'nudge-h', '想更准：补拍' + (PART[t.part] || t.part)));
      var d = el('details'); d.appendChild(el('summary', null, '为什么、怎么跟店员说'));
      d.appendChild(el('p', null, t.why));
      var ja = el('p', 'ja', t.ja); ja.lang = 'ja'; d.appendChild(ja);
      nd.appendChild(d);
    });

    var ck = $('checks'); ck.textContent = '';
    if (r.brandBasis.length) ck.appendChild(el('li', 'ok', '品牌依据：' + r.brandBasis.map(function (b) { return WHERE[b.where] + (b.kind === 'logo' ? '标志' : '字样') + (b.text ? '「' + b.text + '」' : ''); }).join('；')));
    if (r.movement && (r.movement.maker || r.movement.caliber)) ck.appendChild(el('li', null, '机芯：' + [r.movement.maker, r.movement.caliber].filter(Boolean).join(' ') + '。机芯厂只说明谁造的机芯，不代表表的品牌。'));
    if (r.era) ck.appendChild(el('li', null, '大致年代：' + r.era.from + '–' + r.era.to + ' 年（模型估计）'));
    r.checks.forEach(function (c) {
      var li = el('li', c.level, c.text);
      if (c.sources.length) { var d = el('div'); c.sources.forEach(function (s) { var a = el('a', null, '出处：' + s.title); a.href = s.url; a.target = '_blank'; a.rel = 'noopener'; d.appendChild(a); }); li.appendChild(d); }
      ck.appendChild(li);
    });
    if (!ck.children.length) ck.appendChild(el('li', null, '模型没有给出可列出的依据。'));

    var ol = $('cands'); ol.textContent = '';
    $('cands-box').hidden = !r.candidates.length;
    r.candidates.forEach(function (c) {
      var li = el('li');
      li.appendChild(el('span', 'r', c.ref + (c.movementCode ? '（机芯/表壳编号）' : c.engravingMatch ? '（读到刻印）' : '')));
      li.appendChild(el('span', 'w', c.reason || ''));
      if (c.refId) { var b = el('button', null, '用这个型号估价'); b.type = 'button'; b.addEventListener('click', function () { useRef(c.refId); }); li.appendChild(b); }
      ol.appendChild(li);
    });

    var seen = $('seen'); seen.textContent = '';
    r.engravings.forEach(function (e) { seen.appendChild(el('li', null, '读到刻印「' + e.text + '」' + (e.where ? '（' + e.where + '）' : ''))); });
    r.features.forEach(function (f) { seen.appendChild(el('li', null, (f.part ? f.part + '：' : '') + f.observation)); });
    r.quality.forEach(function (q) { seen.appendChild(el('li', null, '照片 ' + q.photo + ' 的问题：' + q.issue)); });
    if (!seen.children.length) seen.appendChild(el('li', null, '没有可列出的内容。'));

    $('id-meta').textContent = '识别用时 ' + (meta.ms / 1000).toFixed(1) + ' 秒' + (meta.usd != null ? '，费用约 ' + meta.usd.toFixed(4) + ' 美元' : '') + '。结果由视觉模型初判，可能有误；原装性只依据知识库里有出处的资料。';
    $('idres').hidden = false;
    $('idres').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  }

  function loadMarket(mq) {
    var pr = $('id-price'); pr.hidden = false; pr.textContent = '';
    pr.appendChild(el('p', 'meta', '正在查 eBay 上的相近挂牌价…'));
    fetch('/v1/market', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(mq) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (x) {
        pr.textContent = '';
        if (!x.ok) { pr.appendChild(el('p', 'meta', '价格参考暂时查不到：' + (x.j.error || '请稍后再试'))); return; }
        var m = x.j;
        if (!m.n || m.median == null) { pr.appendChild(el('p', 'meta', 'eBay 上暂时没有找到足够的 “' + m.q + '” 挂牌，给不出价格区间。')); return; }
        var big = el('p', 'band'); big.appendChild(el('span', 'lab2', m.usedOnly ? '二手挂牌价' : '挂牌价（含新表）'));
        big.appendChild(el('strong', null, m.n >= 4 ? 'CAD ' + cad(m.p25) + '–' + cad(m.p75) : '约 CAD ' + cad(m.median)));
        pr.appendChild(big);
        pr.appendChild(el('p', 'meta', 'eBay 美国站和加拿大站搜索 “' + m.q + '” 的 ' + m.n + ' 条' + (m.usedOnly ? '二手' : '') + '挂牌，中间一半的价格，中位数 CAD ' + cad(m.median) + '。这是挂牌价，不是成交价，也没有逐条核实是不是同一款。'));
        if (m.listings.length) {
          var d = el('details'); d.appendChild(el('summary', null, '看 eBay 上的挂牌'));
          var ol = el('ol', 'listings');
          m.listings.forEach(function (l) {
            var li = el('li'), a = el('a'); a.href = l.url; a.target = '_blank'; a.rel = 'noopener nofollow';
            a.appendChild(el('span', 't', l.title)); a.appendChild(el('span', 'p', l.currency + ' ' + Math.round(l.amount).toLocaleString('en-US')));
            a.appendChild(el('span', 's', (l.marketplace === 'EBAY_CA' ? '加拿大站' : '美国站') + ' · 约 CAD ' + cad(l.cad) + (l.condition ? ' · ' + l.condition : '')));
            li.appendChild(a); ol.appendChild(li);
          });
          d.appendChild(ol); pr.appendChild(d);
        }
      })
      .catch(function () { pr.textContent = ''; pr.appendChild(el('p', 'meta', '价格参考加载失败，请检查网络。')); });
  }
})();
