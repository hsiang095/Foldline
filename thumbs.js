/*
 * Foldline — 預覽縮圖（使用 pdf.js，只用來畫預覽，不影響輸出的 PDF）
 *
 * - pdf.js 在第一次需要時才載入（vendor/pdfjs.min.js），不拖慢首頁。
 * - 透過 http(s) 開啟時使用 Web Worker；直接以 file:// 開啟時瀏覽器不允許
 *   建立 Worker，改為在主執行緒執行（載入 worker 腳本當作 fake worker）。
 * - 縮圖依序排隊產生並快取，選項改變重畫預覽時不需重新渲染。
 * - 一律在本機處理，不會上傳任何資料。
 */
(function (root) {
  'use strict';

  var THUMB_WIDTH = 220; // CSS px；實際會乘上 devicePixelRatio（最多 2）
  var libPromise = null;

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = function () { reject(new Error('無法載入 ' + src)); };
      document.head.appendChild(s);
    });
  }

  function loadLib() {
    if (!libPromise) {
      libPromise = loadScript('vendor/pdfjs.min.js').then(function () {
        var lib = root.pdfjsLib;
        if (!lib) throw new Error('pdf.js 載入失敗');
        if (location.protocol === 'file:') {
          // file:// 無法建立 Worker：預先載入 worker 腳本，pdf.js 會改在主執行緒執行
          return loadScript('vendor/pdfjs.worker.min.js').then(function () { return lib; });
        }
        lib.GlobalWorkerOptions.workerSrc = 'vendor/pdfjs.worker.min.js';
        return lib;
      });
      libPromise.catch(function () { libPromise = null; });
    }
    return libPromise;
  }

  var current = null; // { doc, cache: {pageNum: url}, waiting: {pageNum: [cb]}, queue: [], busy }

  /** 開啟一份 PDF 準備產生縮圖。bytes 會被複製，不影響呼叫端。 */
  function open(bytes) {
    close();
    var session = { doc: null, cache: {}, waiting: {}, queue: [], busy: false, closed: false };
    current = session;
    session.ready = loadLib().then(function (lib) {
      var data = new Uint8Array(bytes.slice(0));
      return lib.getDocument({ data: data, isEvalSupported: false }).promise;
    }).then(function (doc) {
      if (session.closed) { doc.destroy(); return null; }
      session.doc = doc;
      pump(session);
      return doc;
    });
    session.ready.catch(function (err) {
      session.failed = true;
      if (root.console) console.warn('Foldline：縮圖無法產生，改用數字預覽。', err);
      flushFailures(session);
    });
    return session.ready;
  }

  function close() {
    if (!current) return;
    var s = current;
    current = null;
    s.closed = true;
    Object.keys(s.cache).forEach(function (k) { if (s.cache[k]) URL.revokeObjectURL(s.cache[k]); });
    if (s.doc) s.doc.destroy();
  }

  /**
   * 取得第 pageNum 頁（1 起算）的縮圖網址。已快取就立刻回呼；
   * 失敗時回呼 null（呼叫端保持只顯示頁碼）。
   */
  function request(pageNum, cb) {
    var s = current;
    if (!s) return;
    if (s.cache[pageNum] !== undefined) { cb(s.cache[pageNum]); return; }
    if (s.failed) { cb(null); return; }
    if (!s.waiting[pageNum]) {
      s.waiting[pageNum] = [];
      s.queue.push(pageNum);
    }
    s.waiting[pageNum].push(cb);
    pump(s);
  }

  function flushFailures(s) {
    Object.keys(s.waiting).forEach(function (k) {
      s.waiting[k].forEach(function (cb) { cb(null); });
    });
    s.waiting = {};
    s.queue = [];
  }

  // 一次只渲染一頁，避免大檔案時佔滿記憶體與 CPU
  function pump(s) {
    if (s.busy || !s.doc || s.closed || !s.queue.length) return;
    var pageNum = s.queue.shift();
    s.busy = true;
    renderPage(s.doc, pageNum).then(function (url) {
      return url;
    }, function () {
      return null;
    }).then(function (url) {
      s.busy = false;
      if (s.closed) { if (url) URL.revokeObjectURL(url); return; }
      s.cache[pageNum] = url;
      (s.waiting[pageNum] || []).forEach(function (cb) { cb(url); });
      delete s.waiting[pageNum];
      // 讓出主執行緒，畫面保持順暢
      setTimeout(function () { pump(s); }, 0);
    });
  }

  function renderPage(doc, pageNum) {
    return doc.getPage(pageNum).then(function (page) {
      var base = page.getViewport({ scale: 1 }); // 已套用頁面的 /Rotate
      var dpr = Math.min(root.devicePixelRatio || 1, 2);
      var scale = (THUMB_WIDTH * dpr) / Math.max(base.width, base.height * 0.7);
      var vp = page.getViewport({ scale: scale });
      var canvas = document.createElement('canvas');
      canvas.width = Math.ceil(vp.width);
      canvas.height = Math.ceil(vp.height);
      var ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      return page.render({ canvasContext: ctx, viewport: vp }).promise.then(function () {
        page.cleanup();
        return new Promise(function (resolve) {
          canvas.toBlob(function (blob) {
            canvas.width = canvas.height = 0;
            resolve(blob ? URL.createObjectURL(blob) : null);
          }, 'image/jpeg', 0.85);
        });
      });
    });
  }

  root.FoldlineThumbs = { open: open, close: close, request: request };
})(typeof self !== 'undefined' ? self : this);
