/*
 * Foldline — PDF 產生（使用 pdf-lib）
 *
 * 依賴：imposition.js（FoldlineImposition）、pdf-lib（PDFLib）。
 * 兩者都以參數傳入或從全域取得，所以同一份程式碼可以在瀏覽器和測試頁面中共用。
 * 所有處理都在本機（瀏覽器）完成，不會上傳任何資料。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./imposition.js'));
  } else {
    root.FoldlineBooklet = factory(root.FoldlineImposition);
  }
})(typeof self !== 'undefined' ? self : this, function (Imp) {
  'use strict';

  // A4 橫向（pt）
  var SHEET_W = 841.89;
  var SHEET_H = 595.28;
  // A5 直向（pt）
  var A5_W = 419.53;
  var A5_H = 595.28;

  var MAX_FILE_BYTES = 200 * 1024 * 1024;

  /** 給 UI 顯示的錯誤，訊息已是繁體中文。 */
  function FoldlineError(message) {
    var e = new Error(message);
    e.name = 'FoldlineError';
    return e;
  }

  /**
   * 讀取並檢查 PDF。回傳 { doc, pageCount, firstPage: {widthPt, heightPt}, hasTrimBox }
   */
  async function loadPdf(PDFLib, bytes) {
    if (!bytes || bytes.byteLength === 0) {
      throw FoldlineError('檔案是空的，請確認選擇的是正確的 PDF。');
    }
    if (bytes.byteLength > MAX_FILE_BYTES) {
      throw FoldlineError('檔案過大（超過 ' + Math.round(MAX_FILE_BYTES / 1024 / 1024) +
        ' MB）。瀏覽器可能記憶體不足，請先壓縮或分割 PDF 後再試。');
    }
    var head = new Uint8Array(bytes.slice ? bytes.slice(0, 1024) : bytes);
    var headStr = '';
    for (var i = 0; i < head.length; i++) headStr += String.fromCharCode(head[i]);
    if (headStr.indexOf('%PDF-') === -1) {
      throw FoldlineError('這個檔案不是 PDF 格式（找不到 PDF 檔頭）。');
    }

    var doc;
    try {
      doc = await PDFLib.PDFDocument.load(bytes, { updateMetadata: false });
    } catch (err) {
      if (err && (err.name === 'EncryptedPDFError' || /encrypt/i.test(String(err.message)))) {
        throw FoldlineError('這份 PDF 有加密或密碼保護，無法處理。請先用原始軟體匯出未加密的版本。');
      }
      throw FoldlineError('無法讀取這份 PDF，檔案可能已損毀。（' + (err && err.message ? err.message : err) + '）');
    }

    var pages;
    try {
      pages = doc.getPages();
    } catch (err) {
      throw FoldlineError('PDF 頁面結構損毀，無法讀取頁面。');
    }
    if (pages.length === 0) {
      throw FoldlineError('這份 PDF 沒有任何頁面。');
    }

    var first = displayedBox(PDFLib, pages[0], { useTrimBox: false });
    var hasTrimBox = pages.some(function (p) { return !!rawTrimBox(PDFLib, p); });
    return {
      doc: doc,
      pageCount: pages.length,
      firstPage: { widthPt: first.dispW, heightPt: first.dispH },
      hasTrimBox: hasTrimBox
    };
  }

  /** 頁面若明確設定 TrimBox 則回傳 {x,y,width,height}，否則 null。 */
  function rawTrimBox(PDFLib, page) {
    try {
      var entry = page.node.get(PDFLib.PDFName.of('TrimBox'));
      if (!entry) return null;
      var b = page.getTrimBox();
      if (!(b.width > 0 && b.height > 0)) return null;
      return b;
    } catch (e) {
      return null;
    }
  }

  function normalizeRotation(page) {
    var a = 0;
    try { a = page.getRotation().angle || 0; } catch (e) { a = 0; }
    a = ((Math.round(a / 90) * 90) % 360 + 360) % 360;
    return a;
  }

  /**
   * 算出這一頁要嵌入的範圍（PDF 座標）與顯示尺寸。
   *   useTrimBox 且頁面有 TrimBox → 用 TrimBox
   *   否則 → CropBox（沒有則為 MediaBox）四邊各裁掉 cropMm
   * 頁面若有 /Rotate 90/270，顯示寬高互換。
   * 註：cropMm 的上下左右是以「顯示方向」為準，這裡依旋轉角度換算回 PDF 座標。
   */
  function displayedBox(PDFLib, page, opts) {
    var box = null;
    if (opts.useTrimBox) box = rawTrimBox(PDFLib, page);
    var rot = normalizeRotation(page);
    if (!box) {
      var c = page.getCropBox();
      var m = opts.cropMm || {};
      // 顯示方向的上右下左，換算成未旋轉 PDF 座標的上右下左
      var cut = Imp.cropToPdfSides({ // [top, right, bottom, left]（PDF 座標，pt）
        top: Imp.mmToPt(m.top), right: Imp.mmToPt(m.right),
        bottom: Imp.mmToPt(m.bottom), left: Imp.mmToPt(m.left)
      }, rot);
      box = {
        x: c.x + cut[3],
        y: c.y + cut[2],
        width: c.width - cut[1] - cut[3],
        height: c.height - cut[0] - cut[2]
      };
      if (!(box.width > 1 && box.height > 1)) {
        throw FoldlineError('裁切的毫米數太大，頁面已經被裁到沒有內容了。');
      }
    }
    var swap = rot === 90 || rot === 270;
    return {
      box: box,
      rotation: rot,
      dispW: swap ? box.height : box.width,
      dispH: swap ? box.width : box.height
    };
  }

  /**
   * 產生小冊子 PDF。
   * options:
   *   binding: 'ltr' | 'rtl'
   *   duplex: 'short' | 'long'
   *   useTrimBox: boolean
   *   cropMm: { top, right, bottom, left }
   *   gutterMm, creepMm: number
   *   fitToHalf: boolean
   *   padMode: 'end' | 'before-back'
   *   foldMarks: boolean
   * 回傳 { bytes: Uint8Array, sheets, sides, sequence, N }
   */
  async function buildBooklet(PDFLib, srcDoc, options) {
    options = options || {};
    var srcPages = srcDoc.getPages();
    var n = srcPages.length;
    var N = Imp.paddedPageCount(n);
    var sequence = Imp.buildPageSequence(n, options.padMode);
    var sheets = Imp.impose(N, { binding: options.binding, duplex: options.duplex });
    var sides = Imp.outputSides(sheets);
    var gutterPt = Imp.mmToPt(options.gutterMm);
    var creepPt = Imp.mmToPt(options.creepMm);

    var out = await PDFLib.PDFDocument.create();
    out.setTitle(options.title || 'Booklet');
    out.setCreator('Foldline');
    out.setProducer('Foldline (pdf-lib)');

    // 每個原始頁面只嵌入一次（Form XObject，保留向量內容）。
    // 必須「一次」用 embedPages 嵌入全部頁面：pdf-lib 會共用同一個物件複製器，
    // 多頁共用的字型、圖片只複製一份。若逐頁呼叫 embedPage，每頁都會各複製一份，
    // 輸出檔案會膨脹成原檔的好幾倍（例如內嵌中文字型的 PDF）。
    var infos = srcPages.map(function (p) { return displayedBox(PDFLib, p, options); });
    var boxes = infos.map(function (info) {
      var b = info.box;
      return { left: b.x, bottom: b.y, right: b.x + b.width, top: b.y + b.height };
    });
    var embedded;
    try {
      embedded = await out.embedPages(srcPages, boxes);
    } catch (err) {
      // 找出是哪一頁有問題，讓錯誤訊息更具體
      for (var k = 0; k < n; k++) {
        try {
          await (await PDFLib.PDFDocument.create()).embedPage(srcPages[k], boxes[k]);
        } catch (pageErr) {
          throw FoldlineError('第 ' + (k + 1) + ' 頁無法處理，PDF 可能已損毀。（' + (pageErr && pageErr.message ? pageErr.message : pageErr) + '）');
        }
      }
      throw FoldlineError('PDF 頁面無法處理，檔案可能已損毀。（' + (err && err.message ? err.message : err) + '）');
    }

    var ops = PDFLib;
    var halfW = SHEET_W / 2;

    sides.forEach(function (side) {
      var page = out.addPage([SHEET_W, SHEET_H]);
      var offset = Imp.sheetOffset(side.sheet, gutterPt, creepPt);

      if (side.rotate180) {
        // 長邊翻頁的背面：整張繞紙張中心旋轉 180°，直接寫進內容串流
        // 矩陣 [-1 0 0 -1 W H]：(x, y) → (W − x, H − y)
        page.pushOperators(
          ops.pushGraphicsState(),
          ops.concatTransformationMatrix(-1, 0, 0, -1, SHEET_W, SHEET_H)
        );
      }

      [['left', 0, -1], ['right', halfW, 1]].forEach(function (slot) {
        var bookletPage = side[slot[0]];
        var srcNum = sequence[bookletPage - 1];
        if (srcNum == null) return; // 空白頁
        var idx = srcNum - 1;
        var info = infos[idx];
        var emb = embedded[idx];
        var x0 = slot[1];
        var dir = slot[2]; // 左半往左為「外」，右半往右為「外」

        var scale = 1;
        if (options.fitToHalf) {
          scale = Math.min(halfW / info.dispW, SHEET_H / info.dispH);
        }
        var w = info.dispW * scale;
        var h = info.dispH * scale;
        // 置中後再加上內側留白 / 疊紙補償的水平位移
        var X = x0 + (halfW - w) / 2 + dir * offset;
        var Y = (SHEET_H - h) / 2;

        // 依 /Rotate 決定 drawPage 的錨點（drawPage 的 rotate 為逆時針，/Rotate 為順時針）
        var ew = info.box.width * scale;
        var eh = info.box.height * scale;
        var drawX = X, drawY = Y;
        if (info.rotation === 90) { drawY = Y + ew; }
        else if (info.rotation === 180) { drawX = X + ew; drawY = Y + eh; }
        else if (info.rotation === 270) { drawX = X + eh; }

        // 剪裁在半張紙內，避免頁面過大或位移後跑到另一半
        page.pushOperators(
          ops.pushGraphicsState(),
          ops.rectangle(x0, 0, halfW, SHEET_H),
          ops.clip(),
          ops.endPath()
        );
        page.drawPage(emb, {
          x: drawX,
          y: drawY,
          xScale: scale,
          yScale: scale,
          rotate: ops.degrees(-info.rotation)
        });
        page.pushOperators(ops.popGraphicsState());
      });

      if (side.rotate180) {
        page.pushOperators(ops.popGraphicsState());
      }

      if (options.foldMarks) {
        page.drawLine({
          start: { x: halfW, y: 0 },
          end: { x: halfW, y: SHEET_H },
          thickness: 0.3,
          color: ops.rgb(0.75, 0.75, 0.75)
        });
      }
    });

    var bytes = await out.save();
    return { bytes: bytes, sheets: sheets, sides: sides, sequence: sequence, N: N };
  }

  /**
   * 測試用 PDF：count 頁 A5，每頁大字頁碼、頂端箭頭與 TOP 字樣，
   * 列印對摺後可以檢查頁序與上下方向。
   */
  async function makeTestPdf(PDFLib, count) {
    count = count || 8;
    var doc = await PDFLib.PDFDocument.create();
    doc.setTitle('Foldline test booklet (' + count + ' pages)');
    doc.setCreator('Foldline');
    var bold = await doc.embedFont(PDFLib.StandardFonts.HelveticaBold);
    var reg = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
    var ink = PDFLib.rgb(0.1, 0.1, 0.12);
    var soft = PDFLib.rgb(0.55, 0.55, 0.6);
    for (var i = 1; i <= count; i++) {
      var p = doc.addPage([A5_W, A5_H]);
      // 外框（距邊 10 mm）
      var m = Imp.mmToPt(10);
      p.drawRectangle({ x: m, y: m, width: A5_W - 2 * m, height: A5_H - 2 * m, borderColor: soft, borderWidth: 1 });
      // 大頁碼
      var label = String(i);
      var size = 200;
      var tw = bold.widthOfTextAtSize(label, size);
      p.drawText(label, { x: (A5_W - tw) / 2, y: A5_H / 2 - size * 0.35, size: size, font: bold, color: ink });
      // 頂端箭頭與 TOP
      var cx = A5_W / 2, top = A5_H - m - 18;
      p.drawSvgPath('M 0 0 L 14 18 L -14 18 Z', { x: cx, y: top + 4, color: ink, scale: 1 });
      // drawSvgPath 的 y 軸向下，上面的三角形尖端朝上
      var t = 'TOP';
      p.drawText(t, { x: cx - bold.widthOfTextAtSize(t, 14) / 2, y: top - 34, size: 14, font: bold, color: ink });
      // 頁尾
      var foot = 'Foldline test page ' + i + ' / ' + count;
      p.drawText(foot, { x: (A5_W - reg.widthOfTextAtSize(foot, 9)) / 2, y: m + 12, size: 9, font: reg, color: soft });
    }
    return doc.save();
  }

  return {
    SHEET_W: SHEET_W,
    SHEET_H: SHEET_H,
    A5_W: A5_W,
    A5_H: A5_H,
    MAX_FILE_BYTES: MAX_FILE_BYTES,
    loadPdf: loadPdf,
    buildBooklet: buildBooklet,
    makeTestPdf: makeTestPdf
  };
});
