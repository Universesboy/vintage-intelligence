// Quick-quote screen. All text from the API (incl. eBay titles) is inserted with textContent.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var cad = function (n) { return n == null ? '—' : n.toLocaleString('en-CA', { maximumFractionDigits: 0 }); };
  var cad2 = function (n) { return n == null ? '—' : n.toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
  var el = function (tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  var CALL_ZH = { BUY: '可以买', NEGOTIATE: '先议价', WAIT: '再等等', AVOID: '别买' };
  var SITE = { EBAY_US: '美国站', EBAY_GB: '英国站', EBAY_DE: '德国站', EBAY_AU: '澳洲站', EBAY_CA: '加拿大站' };

  var quoteAxis = VIAxis.create($('scale'));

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
    var call = $('call'); call.textContent = q.advice ? q.advice.label : CALL_ZH[v.call];
    call.appendChild(el('small', null, '到手约 CAD ' + cad(landed) + '，' + CALL_ZH[v.call]));
    var rs = $('reasons'); rs.textContent = '';
    v.reasons.forEach(function (t) { rs.appendChild(el('li', null, t)); });

    // Scale
    var has = b.p25 != null && b.median != null && b.p75 != null;
    $('scale').hidden = !has;
    var qd = $('quart'); qd.textContent = '';
    [['P25', b.p25], ['中位数', b.median], ['P75', b.p75]].forEach(function (p) {
      var d = el('div'); d.appendChild(el('dt', null, p[0])); d.appendChild(el('dd', null, 'CAD ' + cad(p[1]))); qd.appendChild(d);
    });
    if (has) quoteAxis.set({ p25: b.p25, median: b.median, p75: b.p75, ask: landed, who: '到手' });
    var t = new Date(b.fetchedAt);
    $('band-meta').textContent = '红线是你的到手成本，浅绿色是同款挂牌价的中间一半（P25–P75），里面的细线是中位数。共 ' + b.exactCount + ' 条完全同款挂牌'
      + (b.dropped ? '（另有 ' + b.dropped + ' 条低于中位数三成的疑似零件或误标已剔除）' : '')
      + '；相近型号 ' + b.nearCount + ' 条未计入。eBay 数据抓取于 ' + t.toLocaleString('zh-CN', { hour12: false }) + '，最多缓存 6 小时。'
      + (b.errors ? ' 有 ' + b.errors + ' 个站点这次没查到。' : '');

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
      a.appendChild(el('span', 's', (SITE[l.marketplace] || l.marketplace) + '，约 CAD ' + cad(l.cad) + (l.condition ? '，' + l.condition : '')));
      li.appendChild(a); ol.appendChild(li);
    });
    if (!b.listings.length) ol.appendChild(el('li', 'meta', '这次没有可展示的完全同款挂牌。'));

    $('fine').textContent = '汇率：Source: ECB statistics（' + q.landed.fxDate + ' 参考汇率）。税率与免税额出处见各行说明。本页结果仅供参考，不构成购买建议。';
    $('result').hidden = false;
    $('result').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  }
})();

// Photo identification → report. One photo is enough; picking a photo starts identification.
// Photos are compressed on the phone and sent once; nothing is kept on the server.
// Results (no photos) are kept on this device only, in localStorage, and can be deleted.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var el = function (tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  var cad = function (n) { return n == null ? '—' : Math.round(n).toLocaleString('en-CA'); };
  var MAX_EDGE = 1568, MAX = 4, MAX_FILE = 25 * 1024 * 1024, SLOW_MS = 45000, HIST_KEY = 'vi.history', HIST_MAX = 10;
  var photos = [], busy = false, ran = '', ctrl = null, current = null;
  var sig = function () { return photos.map(function (u) { return u.length + u.slice(-16); }).join('|'); };
  var CONF = { high: '把握高', medium: '把握中等', low: '把握低' };
  var EV = { verified: '有资料', observed: '照片里看到', inferred: 'AI 推测', unknown: '无法确认' };
  var PART = { dial: '表盘', lugs: '表耳之间', caseback: '底盖', movement: '机芯', other: '其他' };
  var TIER_CLASS = { worth_considering: 'good', fair: 'good', verify_first: 'warn', overpriced: 'bad', high_risk: 'bad' };
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var GL = window.VI_GLOSSARY || {};

  // ---------- glossary tips ----------
  var tip = $('tip');
  function term(text, key) {
    var b = el('button', 'term', text); b.type = 'button'; b.setAttribute('data-term', key || text);
    b.setAttribute('aria-describedby', 'tip'); return b;
  }
  document.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('[data-term]') : null;
    if (!t) { tip.hidden = true; return; }
    var txt = GL[t.getAttribute('data-term')]; if (!txt) return;
    tip.textContent = txt; tip.hidden = false;
    var r = t.getBoundingClientRect(), w = Math.min(320, window.innerWidth - 24);
    tip.style.width = w + 'px';
    tip.style.left = Math.max(12, Math.min(r.left + window.scrollX, window.scrollX + window.innerWidth - w - 12)) + 'px';
    tip.style.top = (r.bottom + window.scrollY + 8) + 'px';
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') tip.hidden = true; });

  // ---------- photos ----------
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
      // 480 × 360 copy (about 25 KB) for the history list and for reopening the report, cut from the same image.
      var t = document.createElement('canvas'); t.width = 480; t.height = 360; var tk = Math.max(480 / c.width, 360 / c.height);
      t.getContext('2d').drawImage(c, (480 - c.width * tk) / 2, (360 - c.height * tk) / 2, c.width * tk, c.height * tk);
      smalls[url.length + url.slice(-16)] = t.toDataURL('image/jpeg', 0.6);
      return url;
    });
  }
  var smalls = {};
  function showErr(m) { var e = $('id-err'); e.textContent = m || ''; e.hidden = !m; }
  function showRerun() { var b = $('identify'); b.hidden = !photos.length || busy || sig() === ran; b.textContent = '用 ' + photos.length + ' 张照片重新识别'; }

  // ---------- screen state: idle → scan → report (drives layout in app.css) ----------
  function setState() {
    var report = !$('report').hidden, st = busy ? 'scan' : report ? 'report' : 'idle';
    document.body.setAttribute('data-state', st);
    $('start').hidden = photos.length > 0 || st === 'report';
    $('snap-h').hidden = st !== 'idle' || photos.length > 0;
    $('plate').hidden = $('start').hidden;
    // Photo strip, errors and the re-run button sit under the camera, or inside the report while one is open.
    var home = st === 'report' ? $('photos-slot') : $('progress').parentNode;
    if ($('photos').parentNode !== home) home.appendChild($('photos'));
    var n = loadHist().length;
    $('to-hist').hidden = !n || st === 'scan'; $('how').hidden = n > 0;
    var shot = photos.length > 0 && st !== 'report';
    $('shot').hidden = !shot;
    if (shot) $('shot-img').src = photos[photos.length - 1];
  }
  // Public-domain pictures from The Met's collection (site/img/CREDITS.md).
  var KIND = {
    watch: ['拍正表盘，再加一张底盖更准。', 'watch-43', '怀表，约 1790 年。大都会艺术博物馆藏'],
    clothes: ['拍清领标，再加一张洗标更准。', 'coat-43', '大衣，1895–1905 年。大都会艺术博物馆藏'],
    shoes: ['拍清鞋舌标签，再加一张侧面更准。', 'shoes-43', '皮鞋，1740–79 年。大都会艺术博物馆藏'],
    bag: ['拍清标志和五金，再加一张内标更准。', 'bag-43', '手袋，1820 年。大都会艺术博物馆藏']
  };
  $('kinds').addEventListener('change', function (e) { drawKind(e.target.value); });
  function drawKind(k) {
    $('kind-tip').textContent = KIND[k][0];
    $('plate-img').src = '/img/' + KIND[k][1] + '.jpg';
    $('plate-cap').textContent = KIND[k][2];
  }
  drawKind((document.querySelector('input[name="kind"]:checked') || {}).value || 'watch');

  function drawThumbs() {
    var t = $('thumbs'); t.textContent = '';
    photos.forEach(function (url, i) {
      var f = el('figure', 'thumb'), img = el('img'); img.src = url; img.alt = '照片 ' + (i + 1); f.appendChild(img);
      var x = el('button', 'x', '×'); x.type = 'button'; x.setAttribute('aria-label', '删除照片 ' + (i + 1));
      x.addEventListener('click', function () { if (busy) return; photos.splice(i, 1); drawThumbs(); showRerun(); });
      f.appendChild(x); t.appendChild(f);
    });
    if (photos.length && photos.length < MAX) {
      var add = el('label', 'thumb add'), inp = el('input'); inp.type = 'file'; inp.accept = 'image/*'; inp.multiple = true;
      inp.addEventListener('change', function () { take(inp.files); inp.value = ''; });
      add.appendChild(inp); add.appendChild(el('span', null, '+ 再加一张')); add.appendChild(el('small', null, '可选，如底盖'));
      t.appendChild(add);
    }
    t.hidden = !photos.length;
    setState();
  }

  function take(files) {
    if (!files || !files.length || busy) return;
    showErr('');
    var all = Array.prototype.slice.call(files);
    var bad = all.filter(function (f) { return f.type && !/^image\//.test(f.type); });
    var big = all.filter(function (f) { return f.size > MAX_FILE; });
    var ok = all.filter(function (f) { return bad.indexOf(f) < 0 && big.indexOf(f) < 0; });
    var list = ok.slice(0, MAX - photos.length), notes = [];
    if (bad.length) notes.push(bad.length + ' 个文件不是照片，没有加入');
    if (big.length) notes.push(big.length + ' 张照片超过 25 MB，没有加入');
    if (ok.length > list.length) notes.push('最多 ' + MAX + ' 张，多出的没有加入');
    if (notes.length) showErr(notes.join('；') + '。');
    if (!list.length) return;
    Promise.all(list.map(compress)).then(function (urls) {
      photos = photos.concat(urls); drawThumbs(); run();
    }).catch(function () { showErr('这张照片读不出来（可能是不支持的格式），请换一张，或在相机设置里改成“兼容性最佳”。'); });
  }
  $('pick').addEventListener('change', function () { take(this.files); this.value = ''; });
  $('identify').addEventListener('click', run);
  $('cancel').addEventListener('click', function () { if (ctrl) ctrl.abort(); });

  // ---------- progress ----------
  var stepTimer = null;
  function progress(on) {
    var p = $('progress'); p.hidden = !on; $('slow').hidden = true;
    var lis = $('steps').children;
    clearInterval(stepTimer);
    if (!on) return;
    var t0 = Date.now();
    var paint = function () {
      var s = (Date.now() - t0) / 1000, at = s < 1.5 ? 0 : 1;
      for (var i = 0; i < lis.length; i++) lis[i].className = i < at ? 'done' : i === at ? 'now' : '';
      $('secs').textContent = Math.round(s);
      $('slow').hidden = Date.now() - t0 < SLOW_MS;
    };
    paint(); stepTimer = setInterval(paint, 500);
  }

  function run() {
    if (!photos.length || busy) return;
    if (navigator.onLine === false) { showErr('现在没有网络。照片已经保留，联网后点“重新识别”。'); showRerun(); return; }
    var sent = sig(); busy = true; showErr(''); $('identify').hidden = true;
    ctrl = window.AbortController ? new AbortController() : null;
    progress(true); setState();
    window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
    fetch('/v1/identify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctrl ? ctrl.signal : undefined,
      body: JSON.stringify({ photos: photos.map(function (u) { return { dataUrl: u }; }) }) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, status: r.status, j: j }; }); })
      .then(function (x) {
        if (!x.ok) { showErr((x.j && x.j.error) || '识别失败，请稍后再试。'); return; }
        ran = sent;
        current = { id: Date.now().toString(36), at: new Date().toISOString(), result: x.j.result, meta: x.j.meta, thumb: thumbOf(photos[0]) };
        save(current);
        full = { id: current.id, url: photos[0] };
        busy = false; progress(false); render(current);
      })
      .catch(function (e) {
        if (e && e.name === 'AbortError') showErr('已取消。照片还在，可以点“重新识别”。');
        else showErr('网络连接失败。照片已经保留，检查网络后点“重新识别”。');
      })
      .then(function () { busy = false; ctrl = null; progress(false); showRerun(); setState(); });
  }

  var full = null; // the photo behind the report on screen, kept in memory only
  function thumbOf(url) { return url ? smalls[url.length + url.slice(-16)] || null : null; }

  // ---------- history (this device only) ----------
  function loadHist() { try { return JSON.parse(localStorage.getItem(HIST_KEY) || '[]'); } catch (e) { return []; } }
  function storeHist(h) {
    try { localStorage.setItem(HIST_KEY, JSON.stringify(h)); }
    catch (e) { h.pop(); if (h.length) storeHist(h); }
  }
  function save(item) {
    var h = loadHist().filter(function (x) { return x.id !== item.id; });
    h.unshift(item); storeHist(h.slice(0, HIST_MAX)); drawHist();
  }
  function drawHist() {
    var h = loadHist(), ul = $('hist'); ul.textContent = '';
    $('history').hidden = !h.length;
    h.forEach(function (it) {
      var li = el('li'), b = el('button', 'hist-open'); b.type = 'button';
      if (it.thumb) { var im = el('img'); im.src = it.thumb; im.alt = ''; b.appendChild(im); } else b.appendChild(el('span', 'hist-ph'));
      var tx = el('span', 'hist-t'); tx.appendChild(el('strong', null, it.result.headline));
      var when = new Date(it.at);
      tx.appendChild(el('small', null, when.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) + (it.advice ? '，' + it.advice.label : '')));
      b.appendChild(tx);
      b.addEventListener('click', function () { current = it; render(it); });
      var del = el('button', 'hist-del', '删除'); del.type = 'button'; del.setAttribute('aria-label', '删除这条记录');
      del.addEventListener('click', function () { storeHist(loadHist().filter(function (x) { return x.id !== it.id; })); drawHist(); setState(); });
      li.appendChild(b); li.appendChild(del); ul.appendChild(li);
    });
  }
  $('hist-clear').addEventListener('click', function () { localStorage.removeItem(HIST_KEY); drawHist(); setState(); });
  $('new-check').addEventListener('click', function () {
    photos = []; ran = ''; current = null; $('report').hidden = true; $('tip').hidden = true; drawThumbs(); showRerun(); showErr('');
    window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
    $('pick').focus({ preventScroll: true });
  });
  $('dock-ask').addEventListener('click', function () {
    if (current && current.result.marketQuery) $('ask').hidden = false;
    var f = $('ask').hidden ? $('to-quote') : $('ask-amt');
    f.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' }); f.focus({ preventScroll: true });
  });

  // ---------- report ----------
  function useRef(id) {
    var m = $('manual'); m.open = true;
    var sel = $('ref'); sel.value = id; sel.dispatchEvent(new Event('change'));
    var p = $('price'); p.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' }); p.focus({ preventScroll: true });
  }

  // ---------- price axis ----------
  // The seller's line follows the server's advice: when it could not compare prices, no line is drawn and the note says why.
  var axis = VIAxis.create($('axis'));
  function drawPrice() {
    var r = current.result, m = current.market, a = current.advice, note = $('gauge-note');
    $('gauge').hidden = !r.marketQuery;
    if (!r.marketQuery) return;
    note.className = 'gauge-note' + (m ? '' : ' loading');
    if (!m) { axis.set({}); $('range').textContent = ''; note.textContent = '正在查五个国家的挂牌价…'; return; }
    if (m.n < 4 || m.p25 == null || m.p75 == null) { axis.set({}); $('range').textContent = '数据不够'; note.textContent = '能对比的挂牌只有 ' + (m.n || 0) + ' 条，画不出可靠的价格范围。'; return; }
    var compared = a && a.position !== 'unknown' && a.askCad != null;
    var dots = (m.listings || []).map(function (l) { return l.cad; });
    var drawn = axis.set({ p25: m.p25, median: m.median, p75: m.p75, dots: dots, ask: compared ? a.askCad : null });
    $('range').textContent = 'CAD ' + cad(m.p25) + ' – ' + cad(m.p75);
    var kind = (m.usedOnly ? '二手' : '') + (m.exact ? '同款' : '相近款');
    var base = '每个圆点是一条 eBay 挂牌，共 ' + m.n + ' 条' + kind + (drawn < m.n ? '，图上画出其中 ' + drawn + ' 条' : '') + '。是卖家要价，不是成交价。';
    var why = !a || compared ? (!a && r.confidence === 'low' ? '还没认准是哪一款，价格只供参考。' : '')
      : a.tier === 'high_risk' ? '编号和资料对不上，先别比价格。' : '还没认准是哪一款，先不和卖家的报价比。';
    note.textContent = why + base;
  }

  function render(item) {
    var r = item.result, meta = item.meta;
    var badge = $('id-conf'); badge.className = 'badge ' + r.confidence; badge.textContent = CONF[r.confidence];
    $('id-mode').textContent = meta && meta.provider === 'anthropic' ? '只看照片得出的初判' : '免费模型初判，准确度有限';
    $('id-head').textContent = r.headline;
    // Full photo right after a check; the small stored copy when reopened. Copies from before December 2026 are 96 px.
    var src = full && full.id === item.id ? full.url : item.thumb, th = $('id-thumb'), lead = $('lead');
    lead.hidden = !src; lead.classList.remove('small');
    th.onload = function () { lead.classList.toggle('small', th.naturalWidth < 200); };
    if (src) th.src = src;
    $('id-value').textContent = r.valueNote;
    var watch = r.subject === 'watch' || !r.subject;

    // Findings with evidence grades
    var fl = $('findings'); fl.textContent = '';
    (r.findings || []).forEach(function (f) {
      var li = el('li', 'finding'), row = el('div', 'f-row'), lab = el('span', 'f-lab');
      var m = /^(.*)（(.*)）$/.exec(f.label);
      if (m && GL[m[2]]) lab.appendChild(term(m[1], m[2])); else lab.textContent = m ? m[1] : f.label;
      row.appendChild(lab); row.appendChild(el('span', 'f-val', f.value));
      var b = el('button', 'ev ' + f.evidence, EV[f.evidence]); b.type = 'button'; b.setAttribute('aria-expanded', 'false');
      var why = el('div', 'f-why'); why.id = 'why-' + f.key; why.hidden = true; b.setAttribute('aria-controls', why.id);
      b.setAttribute('aria-label', (m ? m[1] : f.label) + '的依据：' + EV[f.evidence]);
      b.addEventListener('click', function () { why.hidden = !why.hidden; b.setAttribute('aria-expanded', String(!why.hidden)); });
      why.appendChild(el('p', null, f.basis));
      f.sources.forEach(function (s) { var a = el('a', null, s.title); a.href = s.url; a.target = '_blank'; a.rel = 'noopener'; why.appendChild(a); });
      if (GL[EV[f.evidence]]) why.appendChild(el('p', 'ev-what', GL[EV[f.evidence]]));
      row.appendChild(b); li.appendChild(row); li.appendChild(why); fl.appendChild(li);
    });
    if (!fl.children.length) fl.appendChild(el('li', 'meta', '没有可列出的识别结果。'));

    // Risks: sourced mismatches and brand conflicts
    var rk = $('risks'); rk.textContent = '';
    r.checks.forEach(function (c) {
      var li = el('li', c.level, c.text);
      c.sources.forEach(function (s) { var a = el('a', null, '出处：' + s.title); a.href = s.url; a.target = '_blank'; a.rel = 'noopener'; li.appendChild(el('br')); li.appendChild(a); });
      rk.appendChild(li);
    });
    if (!rk.children.length) rk.appendChild(el('li', 'info', watch ? '照片里没有发现和资料对不上的地方。这不等于没有问题，只是照片能检查的项目有限。' : '照片里能看到的成色和细节写在“鉴别记录”的真伪一行和“照片里看到的细节”里。'));
    $('caution').textContent = watch
      ? '照片分析不能确认真伪。表盘是否翻新、表针表冠是否更换、机芯是否原装，都需要实物或开盖检查；贵重的表请找专业店实物鉴定。'
      : '照片分析不能确认真伪。仿品和复刻款要看吊牌、缝线、五金刻字和材质的实物细节；贵重的包和鞋请找专业鉴定。';

    // Price
    var sup = r.candidates.filter(function (c) { return c.refId; })[0];
    var tq = $('to-quote'); tq.hidden = !sup;
    tq.onclick = sup ? function () { useRef(sup.refId); } : null;
    $('advice').hidden = true;
    $('ask').hidden = !r.marketQuery;
    var pr = $('id-price'); pr.textContent = '';
    if (r.marketQuery) { if (item.market) drawMarket(item.market); else loadMarket(); }
    else if (sup) pr.appendChild(el('p', 'meta', '这款在支持估价的型号里：点上面的按钮，填店铺标价，用同款在 eBay 五个站点的挂牌价算到手成本和值不值。'));
    else pr.appendChild(el('p', 'meta', r.brand ? '还没有可靠的价格参考。' : '先认出品牌，才能查价格。'));
    if (item.advice) drawAdvice(item.advice);
    drawPrice();
    $('dock-ask').hidden = !r.marketQuery && !sup;
    $('dock-ask').textContent = !r.marketQuery ? '算到手成本' : item.advice ? '改报价' : '填报价';
    if (item.ask) { $('ask-amt').value = item.ask.amount; $('ask-cur').value = item.ask.currency; } else $('ask-amt').value = '';

    // To verify: retakes + unknown findings
    var nd = $('nudge'); nd.textContent = ''; nd.hidden = !r.retake.length;
    r.retake.forEach(function (t) {
      nd.appendChild(el('p', 'nudge-h', t.part === 'other' ? '补拍一张，能让结果更准' : '补拍' + (PART[t.part] || t.part) + '，能让结果更准'));
      nd.appendChild(el('p', null, t.why));
      var d = el('details'); d.appendChild(el('summary', null, '怎么跟店员说（日语）'));
      var ja = el('p', 'ja', t.ja); ja.lang = 'ja'; d.appendChild(ja);
      nd.appendChild(d);
    });
    var td = $('todo'); td.textContent = '';
    (r.findings || []).filter(function (f) { return (f.evidence === 'unknown' || f.evidence === 'inferred') && f.key !== 'category' && f.key !== 'authenticity'; }).forEach(function (f) {
      td.appendChild(el('li', null, f.label + '：' + (f.evidence === 'unknown' ? '无法确认。' : '目前只是 AI 推测。') + f.basis));
    });
    $('todo-box').hidden = !r.retake.length && !td.children.length;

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
    r.quality.forEach(function (q) { seen.appendChild(el('li', null, '照片 ' + q.photo + '：' + q.issue)); });
    if (!seen.children.length) seen.appendChild(el('li', null, '没有可列出的内容。'));

    drawSources(item);
    $('id-meta').textContent = (meta ? '识别用时 ' + (meta.ms / 1000).toFixed(1) + ' 秒。' : '') + '保存在这台设备上：' + new Date(item.at).toLocaleString('zh-CN', { hour12: false }) + '。本报告仅供参考，不构成鉴定结论。';
    var rep = $('report'); rep.hidden = false; rep.classList.remove('in'); void rep.offsetWidth; rep.classList.add('in');
    setState();
    window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
  }

  function drawSources(item) {
    var ul = $('sources'); ul.textContent = '';
    var seenUrl = {};
    (item.result.findings || []).forEach(function (f) {
      f.sources.forEach(function (s) {
        if (seenUrl[s.url]) return; seenUrl[s.url] = 1;
        var li = el('li'), a = el('a', null, s.title); a.href = s.url; a.target = '_blank'; a.rel = 'noopener';
        li.appendChild(a); li.appendChild(el('small', null, '支持：' + f.label)); ul.appendChild(li);
      });
    });
    if (item.market) {
      var li = el('li'); li.appendChild(document.createTextNode('eBay 挂牌价（Browse API），查询于 ' + new Date(item.market.fetchedAt).toLocaleString('zh-CN', { hour12: false }) + '；汇率 ECB ' + item.market.fxDate));
      li.appendChild(el('small', null, '支持：市场价格')); ul.appendChild(li);
    }
    if (!ul.children.length) ul.appendChild(el('li', null, '这份报告没有引用外部资料：品牌、型号来自照片读取或 AI 推测，见每条的依据。'));
  }

  // ---------- market + advice ----------
  function guessCurrency() {
    var saved = localStorage.getItem('vi.cur'); if (saved) return saved;
    var tz = ''; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
    if (/Tokyo/.test(tz)) return 'JPY';
    if (/Toronto|Vancouver|Edmonton|Winnipeg|Halifax|Regina|St_Johns|Whitehorse|Montreal/.test(tz)) return 'CAD';
    if (/Shanghai|Chongqing|Harbin|Urumqi/.test(tz)) return 'CNY';
    if (/Hong_Kong/.test(tz)) return 'HKD';
    if (/London/.test(tz)) return 'GBP';
    if (/^Australia/.test(tz)) return 'AUD';
    if (/^Europe/.test(tz)) return 'EUR';
    if (/^America/.test(tz)) return 'USD';
    return 'CAD';
  }
  $('ask-cur').value = guessCurrency();

  function loadMarket(ask) {
    var item = current, r = item.result, pr = $('id-price');
    if (!ask) { pr.textContent = ''; pr.appendChild(el('p', 'meta loading', '正在查 eBay 美国、加拿大、英国、德国、澳洲五个站点的挂牌价…')); }
    var risk = r.checks.some(function (c) { return c.level === 'risk' && (c.kind === 'serial_year' || c.kind === 'caliber'); });
    var body = { brand: r.marketQuery.brand, query: r.marketQuery.query, kind: r.marketQuery.kind || 'watch', line: r.marketQuery.line, context: { confidence: r.confidence, sourcedRisk: risk } };
    if (ask) body.ask = ask;
    var btn = $('ask-go'); btn.disabled = true; btn.setAttribute('aria-busy', 'true');
    return fetch('/v1/market', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (res) { return res.json().catch(function () { return {}; }).then(function (j) { return { ok: res.ok, j: j }; }); })
      .then(function (x) {
        if (x.ok) { item.market = x.j; if (ask) { item.ask = ask; item.advice = x.j.advice; } save(item); }
        if (item !== current) return; // the user has moved on to another item
        if (!x.ok) { marketFailed(); pr.textContent = ''; pr.appendChild(el('p', 'meta', '价格参考暂时查不到：' + ((x.j && x.j.error) || '请稍后再试'))); return; }
        var m = x.j; drawMarket(m);
        if (ask) drawAdvice(m.advice);
        drawPrice();
      })
      .catch(function () { if (item !== current) return; marketFailed(); pr.textContent = ''; pr.appendChild(el('p', 'meta', '价格参考加载失败，请检查网络后再试。')); })
      .then(function () { btn.disabled = false; btn.removeAttribute('aria-busy'); });
  }

  function marketFailed() {
    if (current.market) return;
    $('range').textContent = '没查到';
    $('gauge-note').className = 'gauge-note'; $('gauge-note').textContent = '这次没查到挂牌价。填好报价再点“判断”会重新查。';
  }

  var SITE_ZH = { EBAY_US: '美国', EBAY_CA: '加拿大', EBAY_GB: '英国', EBAY_DE: '德国', EBAY_AU: '澳洲' };
  function drawMarket(m) {
    var pr = $('id-price'); pr.textContent = '';
    if (!m.n || m.median == null) { pr.appendChild(el('p', 'meta', 'eBay 上暂时没有找到足够的 “' + m.q + '” 挂牌，给不出价格区间。')); return; }
    var big = el('p', 'band');
    var lab = el('span', 'lab2');
    lab.appendChild(term(m.exact ? '同款' : '相近款')); lab.appendChild(document.createTextNode((m.usedOnly ? '，二手' : '，含新品') + '，'));
    lab.appendChild(term('挂牌价')); lab.appendChild(document.createTextNode('，')); lab.appendChild(term('中间一半', 'P25–P75'));
    big.appendChild(lab);
    if (m.n < 4) big.appendChild(el('strong', null, '约 CAD ' + cad(m.median))); // with 4 or more, the range is already at the top
    pr.appendChild(big);
    var note = el('p', 'meta');
    note.appendChild(document.createTextNode('搜索 “' + m.q + '”：' + (m.exact ? '标题对得上款式的同款 ' + m.n + ' 条' : '相近款 ' + m.n + ' 条' + (m.exactN ? '（其中标题对得上款式的只有 ' + m.exactN + ' 条，不够单独算）' : '')) + '，'));
    note.appendChild(term('中位数')); note.appendChild(document.createTextNode(' CAD ' + cad(m.median) + '。这是卖家要价，不是'));
    note.appendChild(term('成交价')); note.appendChild(document.createTextNode('，成交通常更低。'));
    pr.appendChild(note);
    if (m.bySite && m.bySite.length) {
      var tb = el('table', 'sites'), cap = el('caption', null, '各国站点对比（中位数，已换算加元）'); tb.appendChild(cap);
      var body = el('tbody');
      m.bySite.forEach(function (x) {
        var tr = el('tr'), th = el('th', null, SITE_ZH[x.marketplace] || x.marketplace); th.scope = 'row';
        tr.appendChild(th); tr.appendChild(el('td', null, x.n + ' 条')); tr.appendChild(el('td', 'num', x.median != null ? 'CAD ' + cad(x.median) : '—'));
        body.appendChild(tr);
      });
      tb.appendChild(body); pr.appendChild(tb);
      pr.appendChild(el('p', 'meta', '条数少于 4 的站点只能参考。eBay 没有日本站，日本二手店价格目前查不到。挂牌价不含运费和进口税。'));
    }
    if (m.listings && m.listings.length) {
      var d = el('details'); d.appendChild(el('summary', null, '看 eBay 上的挂牌（' + m.listings.length + ' 条）'));
      var ol = el('ol', 'listings');
      m.listings.forEach(function (l) {
        var li = el('li'), a = el('a'); a.href = l.url; a.target = '_blank'; a.rel = 'noopener nofollow';
        a.appendChild(el('span', 't', l.title)); a.appendChild(el('span', 'p', l.currency + ' ' + Math.round(l.amount).toLocaleString('en-US')));
        a.appendChild(el('span', 's', (SITE_ZH[l.marketplace] || l.marketplace) + '站，' + (l.same ? '同款' : '相近款') + '，约 CAD ' + cad(l.cad) + (l.condition ? '，' + l.condition : '')));
        li.appendChild(a); ol.appendChild(li);
      });
      d.appendChild(ol); pr.appendChild(d);
    }
  }

  function drawAdvice(a) {
    if (!a) return;
    var box = $('advice'); box.hidden = false;
    box.className = 'advice ' + (TIER_CLASS[a.tier] || 'warn');
    $('tier').textContent = a.label;
    var why = $('tier-why'); why.textContent = '';
    a.reasons.forEach(function (t) { why.appendChild(el('p', null, t)); });
    $('ask').hidden = true; $('dock-ask').textContent = '改报价';
  }

  $('ask').addEventListener('submit', function (ev) {
    ev.preventDefault();
    if (!current || !current.result.marketQuery) return;
    var amt = Number(String($('ask-amt').value).replace(/[^\d.]/g, ''));
    if (!amt || amt <= 0) { $('ask-amt').focus(); $('ask-amt').setAttribute('aria-invalid', 'true'); return; }
    $('ask-amt').removeAttribute('aria-invalid');
    var cur = $('ask-cur').value; localStorage.setItem('vi.cur', cur);
    loadMarket({ amount: amt, currency: cur });
  });

  drawHist(); setState();
})();
