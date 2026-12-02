/*
 * Foldline — 介面邏輯
 * 所有處理都在瀏覽器內完成，沒有任何網路請求。
 */
(function () {
  'use strict';
  var PDFLib = window.PDFLib;
  var Imp = window.FoldlineImposition;
  var Booklet = window.FoldlineBooklet;
  var Thumbs = window.FoldlineThumbs;

  var $ = function (id) { return document.getElementById(id); };
  var state = { name: null, loaded: null, isTest: false, downloadUrl: null, busy: false, token: 0, genToken: 0 };
  // token：每次取消／換檔就 +1，較晚才完成的舊讀取結果會被丟棄。
  // genToken：每次清除下載（換設定、取消、重新產生）就 +1，舊的產生結果不會再顯示。
  var PREVIEW_SHEETS = 16;

  // ---------- 小工具 ----------

  function ptToMm(pt) { return pt * 25.4 / 72; }

  var KNOWN_SIZES = [
    ['A3', 297, 420], ['A4', 210, 297], ['A5', 148, 210], ['A6', 105, 148],
    ['B5', 182, 257], ['B6', 128, 182], ['Letter', 215.9, 279.4], ['Legal', 215.9, 355.6]
  ];
  function describeSize(wPt, hPt) {
    var w = ptToMm(wPt), h = ptToMm(hPt);
    var s = Math.round(w) + ' × ' + Math.round(h) + ' mm';
    var a = Math.min(w, h), b = Math.max(w, h);
    for (var i = 0; i < KNOWN_SIZES.length; i++) {
      var k = KNOWN_SIZES[i];
      if (Math.abs(a - k[1]) < 2 && Math.abs(b - k[2]) < 2) {
        return s + '（' + k[0] + (w > h ? ' 橫向' : '') + '）';
      }
    }
    return s;
  }

  function num(id) {
    var v = parseFloat($(id).value);
    return isFinite(v) && v > 0 ? v : 0;
  }
  function radio(name) {
    var el = document.querySelector('input[name="' + name + '"]:checked');
    return el ? el.value : null;
  }

  function readOptions() {
    return {
      binding: radio('binding'),
      duplex: radio('duplex'),
      useTrimBox: $('useTrim').checked && !$('useTrim').disabled,
      cropMm: { top: num('cTop'), right: num('cRight'), bottom: num('cBottom'), left: num('cLeft') },
      gutterMm: num('gutter'),
      creepMm: num('creep'),
      fitToHalf: $('fit').checked,
      padMode: $('padMode').value,
      foldMarks: $('foldMarks').checked
    };
  }

  function showError(msg) {
    var e = $('error');
    e.textContent = msg;
    e.hidden = !msg;
  }

  function setStatus(html) { $('status').innerHTML = html || ''; }

  function clearDownload() {
    state.genToken++;
    if (state.downloadUrl) URL.revokeObjectURL(state.downloadUrl);
    state.downloadUrl = null;
    $('download').hidden = true;
  }


  function baseName(name) {
    return (name || 'document').replace(/\.pdf$/i, '');
  }

  // ---------- 載入檔案 ----------

  /** 回到「沒有檔案」的初始狀態（取消按鈕、換檔前都會呼叫） */
  function resetFile() {
    state.token++;
    state.loaded = null;
    state.name = null;
    state.isTest = false;
    Thumbs.close();
    showError('');
    clearDownload();
    setStatus('');
    $('info').hidden = true;
    $('filebar').hidden = true;
    $('drop').hidden = false;
    var trim = $('useTrim');
    trim.disabled = false;
    trim.checked = false;
    $('trimState').textContent = '';
    syncCropVisibility();
    updateGoState();
    renderPreview();
  }

  /** 產生按鈕：需要已載入真正的 PDF；測試用 PDF 只能預覽 */
  function updateGoState() {
    $('go').disabled = !state.loaded || state.isTest || state.busy;
    $('testNote').hidden = !state.isTest;
    $('testBadge').hidden = !state.isTest;
  }

  async function handleFile(file) {
    resetFile();
    var token = state.token;
    if (!file) return;
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
      showError('請選擇 PDF 檔案（.pdf）。');
      return;
    }
    if (file.size > Booklet.MAX_FILE_BYTES) {
      showError('檔案過大（' + Math.round(file.size / 1024 / 1024) + ' MB）。上限是 ' +
        Math.round(Booklet.MAX_FILE_BYTES / 1024 / 1024) + ' MB，請先壓縮或分割 PDF。');
      return;
    }
    setStatus('<span class="spinner" aria-hidden="true"></span> 讀取中…');
    try {
      var bytes = await file.arrayBuffer();
      if (token !== state.token) return; // 讀取期間已取消或換檔
      await loadBytes(bytes, file.name, false, token);
      if (token === state.token) setStatus('');
    } catch (err) {
      if (token !== state.token) return;
      setStatus('');
      showError(err && err.name === 'FoldlineError' ? err.message : '讀取失敗：' + (err && err.message ? err.message : err));
    }
  }

  async function loadBytes(bytes, name, isTest, token) {
    var loaded = await Booklet.loadPdf(PDFLib, bytes);
    if (token !== state.token) return; // 已取消或換了別的檔案
    state.loaded = loaded;
    state.name = name;
    state.isTest = !!isTest;
    Thumbs.open(bytes); // 背景載入預覽縮圖；失敗時預覽維持只顯示頁碼

    var trim = $('useTrim');
    trim.disabled = !loaded.hasTrimBox;
    trim.checked = loaded.hasTrimBox;
    $('trimState').textContent = loaded.hasTrimBox ? '偵測到 TrimBox，預設以 TrimBox 裁切。' : '這份 PDF 沒有 TrimBox，請手動輸入四邊要裁掉的 mm。';
    syncCropVisibility();

    $('i-name').textContent = isTest ? '測試用 PDF（8 頁 A5，僅供預覽）' : name;
    $('i-pages').textContent = loaded.pageCount + ' 頁';
    $('i-size').textContent = describeSize(loaded.firstPage.widthPt, loaded.firstPage.heightPt);
    updateCounts();
    $('info').hidden = false;
    $('filebar').hidden = false;
    $('drop').hidden = true;
    updateGoState();
    renderPreview();
  }

  function updateCounts() {
    if (!state.loaded) return;
    var n = state.loaded.pageCount;
    var N = Imp.paddedPageCount(n);
    $('i-blank').textContent = (N - n) + ' 頁（共 ' + N + ' 頁）';
    $('i-sheets').textContent = (N / 4) + ' 張（雙面）';
  }

  function syncCropVisibility() {
    var trim = $('useTrim');
    $('crop').hidden = trim.checked && !trim.disabled;
    $('cropSameRow').hidden = $('crop').hidden; // 用 TrimBox 時不需要手動裁切
  }

  // 「四邊相同」：上下左右四格都保留，改其中一格時其他三格跟著改
  var CROP_IDS = ['cTop', 'cRight', 'cBottom', 'cLeft'];
  function syncCropValues(fromId) {
    if (!$('cropSame').checked) return;
    var v = $(fromId).value;
    CROP_IDS.forEach(function (id) { if (id !== fromId) $(id).value = v; });
  }
  CROP_IDS.forEach(function (id) {
    $(id).addEventListener('input', function () { syncCropValues(id); });
  });
  // 勾選「四邊相同」時，以「上」的數值為準統一四邊
  function onCropSameChange() {
    syncCropValues('cTop');
  }

  // ---------- 預覽 ----------

  function renderPreview() {
    var box = $('sheets');
    box.innerHTML = '';
    var note = $('previewNote');
    $('empty').hidden = !!state.loaded;
    note.hidden = !state.loaded;
    if (!state.loaded) {
      $('stats').textContent = '';
      return;
    }
    var opts = readOptions();
    var n = state.loaded.pageCount;
    var N = Imp.paddedPageCount(n);
    var seq = Imp.buildPageSequence(n, opts.padMode);
    var sheets = Imp.impose(N, { binding: opts.binding, duplex: opts.duplex });
    $('stats').innerHTML = '';
    [['原始', n + ' 頁'], ['補空白', (N - n) + ' 頁'], ['A4', sheets.length + ' 張'], ['輸出', sheets.length * 2 + ' 頁']]
      .forEach(function (kv, k) {
        if (k) $('stats').appendChild(document.createTextNode(' · '));
        $('stats').appendChild(document.createTextNode(kv[0] + ' '));
        var b = document.createElement('b'); b.textContent = kv[1]; $('stats').appendChild(b);
      });

    sheets.slice(0, PREVIEW_SHEETS).forEach(function (sheet) {
      var row = document.createElement('div');
      row.className = 'sheet';
      var name = document.createElement('div');
      name.className = 'name';
      name.textContent = '第 ' + (sheet.index + 1) + ' 張';
      row.appendChild(name);
      var pair = document.createElement('div');
      pair.className = 'pair';
      pair.appendChild(sideEl('正面・輸出第 ' + (sheet.index * 2 + 1) + ' 頁', sheet.front, seq));
      pair.appendChild(sideEl('背面・輸出第 ' + (sheet.index * 2 + 2) + ' 頁' + (sheet.back.rotate180 ? '・轉 180°' : ''), sheet.back, seq));
      row.appendChild(pair);
      box.appendChild(row);
    });

    var parts = ['角落數字是原始 PDF 的頁碼，「空白」是補上的空白頁。'];
    if (sheets.length > PREVIEW_SHEETS) parts.push('只顯示前 ' + PREVIEW_SHEETS + ' 張，共 ' + sheets.length + ' 張。');
    if (opts.duplex === 'long') parts.push('長邊翻頁模式：背面頁整張轉 180°，所以縮圖是倒過來的，這是預期的結果；印表機沿長邊翻面後會轉正。');
    note.textContent = parts.join(' ');
  }

  function sideEl(caption, side, seq) {
    var wrap = document.createElement('div');
    wrap.className = 'side';
    var cap = document.createElement('div');
    cap.className = 'cap';
    cap.textContent = caption;
    var paper = document.createElement('div');
    paper.className = 'paper';
    var v = Imp.visibleLayout(side); // 輸出 PDF 上實際看到的左右
    var labels = [];
    [v.left, v.right].forEach(function (bookletPage) {
      var src = seq[bookletPage - 1];
      var pg = document.createElement('div');
      pg.className = 'pg' + (src == null ? ' blank' : '') + (v.upsideDown ? ' flip' : '');
      labels.push(src == null ? '空白' : '第 ' + src + ' 頁');
      if (src == null) {
        pg.textContent = '空白';
      } else {
        // 先顯示大頁碼；縮圖產生後頁碼縮到角落
        var num = document.createElement('span');
        num.className = 'num';
        num.textContent = String(src);
        pg.appendChild(num);
        Thumbs.request(src, function (url) {
          if (!url) return;
          var img = document.createElement('img');
          img.className = 'thumb';
          img.alt = '';
          img.src = url;
          pg.insertBefore(img, num);
          pg.classList.add('has-thumb');
        });
      }
      paper.appendChild(pg);
    });
    paper.setAttribute('role', 'img');
    paper.setAttribute('aria-label', '左：' + labels[0] + '，右：' + labels[1] + (v.upsideDown ? '（倒置）' : ''));
    wrap.appendChild(cap);
    wrap.appendChild(paper);
    return wrap;
  }

  // ---------- 產生 ----------

  async function generate() {
    if (!state.loaded || state.isTest || state.busy) return;
    state.busy = true;
    showError('');
    clearDownload();
    $('go').disabled = true;
    setStatus('<span class="spinner" aria-hidden="true"></span> 處理中…');
    var gen = state.genToken;
    var loaded = state.loaded, name = state.name;
    // 讓瀏覽器先畫出「處理中」
    await new Promise(function (r) { setTimeout(r, 30); });
    try {
      var opts = readOptions();
      opts.title = baseName(name) + ' (booklet)';
      var result = await Booklet.buildBooklet(PDFLib, loaded.doc, opts);
      if (gen !== state.genToken) return; // 產生期間改了設定或取消了檔案，丟棄結果
      var filename = baseName(name) + '_booklet.pdf';
      var blob = new Blob([result.bytes], { type: 'application/pdf' });
      state.downloadUrl = URL.createObjectURL(blob);
      var a = $('download');
      a.href = state.downloadUrl;
      a.download = filename;
      a.textContent = '下載 ' + filename;
      a.hidden = false;
      setStatus('<span class="done">完成：' + result.sides.length + ' 頁（' +
        result.sheets.length + ' 張 A4 雙面）</span>');
    } catch (err) {
      if (gen !== state.genToken) return;
      setStatus('');
      showError(err && err.name === 'FoldlineError' ? err.message : '產生失敗：' + (err && err.message ? err.message : err));
    } finally {
      state.busy = false;
      updateGoState();
    }
  }

  // ---------- 事件 ----------

  var drop = $('drop');
  $('file').addEventListener('change', function (e) {
    handleFile(e.target.files && e.target.files[0]);
    e.target.value = '';
  });
  ['dragenter', 'dragover'].forEach(function (t) {
    drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.add('drag'); });
  });
  ['dragleave', 'drop'].forEach(function (t) {
    drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.remove('drag'); });
  });
  drop.addEventListener('drop', function (e) {
    var files = e.dataTransfer && e.dataTransfer.files;
    if (files && files.length > 1) { showError('一次只能處理一個 PDF，已使用第一個檔案。'); }
    handleFile(files && files[0]);
  });
  // 避免拖放到上傳區以外的地方時，瀏覽器直接開啟 PDF
  window.addEventListener('dragover', function (e) { e.preventDefault(); });
  window.addEventListener('drop', function (e) { e.preventDefault(); });

  document.querySelectorAll('.opts input, .opts select').forEach(function (el) {
    el.addEventListener('change', function () {
      if (el.id === 'useTrim') syncCropVisibility();
      if (el.id === 'cropSame') onCropSameChange();
      clearDownload();
      setStatus('');
      renderPreview();
    });
  });

  $('go').addEventListener('click', generate);

  $('cancel').addEventListener('click', resetFile);

  // 測試用 PDF：只載入來預覽頁序，不提供下載、也不能產生小冊子
  async function loadTestPdf() {
    resetFile();
    var token = state.token;
    try {
      var bytes = await Booklet.makeTestPdf(PDFLib, 8);
      if (token !== state.token) return;
      await loadBytes(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), 'foldline_test_8pages.pdf', true, token);
    } catch (err) {
      showError('無法產生測試用 PDF：' + (err && err.message ? err.message : err));
    }
  }
  $('useTest').addEventListener('click', loadTestPdf);

  // ---------- 分頁（#tool / #print / #changelog） ----------
  var TABS = ['tool', 'print', 'changelog'];
  function showTab(name) {
    if (TABS.indexOf(name) === -1) name = 'tool';
    TABS.forEach(function (t) {
      $('tab-' + t).setAttribute('aria-selected', String(t === name));
      $('panel-' + t).hidden = t !== name;
    });
  }
  window.addEventListener('hashchange', function () {
    showTab(location.hash.slice(1));
    window.scrollTo(0, 0);
  });
  showTab(location.hash.slice(1));
  renderPreview();

  if (!PDFLib) {
    showError('找不到 pdf-lib（vendor/pdf-lib.min.js），請確認檔案完整。');
  }
})();
