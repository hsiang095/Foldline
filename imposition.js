/*
 * Foldline — 拼版核心（純函式，不依賴 DOM 或 pdf-lib）
 *
 * 可在瀏覽器（window.FoldlineImposition）與 Node（module.exports）中使用，
 * 方便直接寫單元測試。
 *
 * 名詞：
 *   n        原始 PDF 頁數
 *   N        補空白頁後的頁數（4 的倍數）
 *   「小冊子頁碼」 1..N：小冊子裝訂完成後，讀者看到的第幾頁
 *   sheet    一張 A4 紙，正面（front）和背面（back）各放左右兩個 A5 頁面
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.FoldlineImposition = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** 補到 4 的倍數。n=0 時回傳 0。 */
  function paddedPageCount(n) {
    if (!Number.isInteger(n) || n < 0) throw new Error('頁數必須是非負整數');
    return Math.ceil(n / 4) * 4;
  }

  /**
   * 建立「小冊子頁碼 → 原始頁碼」對照表。
   * 回傳長度 N 的陣列，第 k 個元素（k 從 0 起）代表小冊子第 k+1 頁對應的
   * 原始頁碼（1 起算）；null 代表空白頁。
   *
   * padMode:
   *   'end'          空白頁補在最後（預設）。
   *   'before-back'  空白頁補在最後一頁之前，讓原始最後一頁維持在封底。
   */
  function buildPageSequence(n, padMode) {
    var N = paddedPageCount(n);
    var blanks = N - n;
    var seq = [];
    var i;
    if (padMode === 'before-back' && n >= 2 && blanks > 0) {
      for (i = 1; i <= n - 1; i++) seq.push(i);
      for (i = 0; i < blanks; i++) seq.push(null);
      seq.push(n);
    } else {
      for (i = 1; i <= n; i++) seq.push(i);
      for (i = 0; i < blanks; i++) seq.push(null);
    }
    return seq;
  }

  /**
   * 騎馬釘拼版：計算每張紙正反面的小冊子頁碼（1..N）。
   *
   * 公式（左翻，i 從 0 起）：
   *   正面：左 = N − 2i，     右 = 2i + 1
   *   背面：左 = 2i + 2，     右 = N − 2i − 1
   * 例如 N=8：第 1 張正面 [8, 1]，背面 [2, 7]；第 2 張正面 [6, 3]，背面 [4, 5]。
   *
   * 為什麼這樣排：整疊紙對摺後，第 0 張在最外層。正面右半是封面（第 1 頁），
   * 正面左半是封底（第 N 頁）；翻過來的背面依序是第 2 頁與第 N−1 頁。越內層
   * 的紙，頁碼越往中間靠，最內層那張的背面就是小冊子的正中央跨頁。
   *
   * 右翻本（binding = 'rtl'）：每一面左右互換。
   *
   * 雙面翻頁方式（duplex）：
   *   'short'  短邊翻頁。背面就照上面公式排。
   *   'long'   長邊翻頁。背面排好後整張旋轉 180°；旋轉後左右兩頁的實體位置互換，
   *            內容上下顛倒，印表機沿長邊翻面時會再轉回來。
   *
   * 回傳陣列，每個元素是一張紙：
   *   {
   *     index: i,
   *     front: { left, right, rotate180: false },
   *     back:  { left, right, rotate180: duplex === 'long' }
   *   }
   * 其中 left/right 是「旋轉之前」的排列（也就是畫內容時使用的座標系統）；
   * 若 rotate180 為 true，整面內容會在輸出時繞紙張中心轉 180°。
   * 旋轉後在輸出 PDF 頁面上實際看到的左右，請用 visibleLayout() 取得。
   */
  function impose(N, options) {
    options = options || {};
    var binding = options.binding === 'rtl' ? 'rtl' : 'ltr';
    var duplex = options.duplex === 'long' ? 'long' : 'short';
    if (!Number.isInteger(N) || N <= 0 || N % 4 !== 0) {
      throw new Error('N 必須是 4 的正整數倍');
    }
    var sheets = [];
    for (var i = 0; i < N / 4; i++) {
      var front = { left: N - 2 * i, right: 2 * i + 1 };
      var back = { left: 2 * i + 2, right: N - 2 * i - 1 };
      if (binding === 'rtl') {
        front = { left: front.right, right: front.left };
        back = { left: back.right, right: back.left };
      }
      front.rotate180 = false;
      back.rotate180 = duplex === 'long';
      sheets.push({ index: i, front: front, back: back });
    }
    return sheets;
  }

  /**
   * 把 impose() 的結果攤平成輸出 PDF 的頁面順序：
   * 第 1 張正面、第 1 張背面、第 2 張正面、第 2 張背面……
   * 每個元素：{ sheet, side: 'front'|'back', left, right, rotate180 }
   */
  function outputSides(sheets) {
    var out = [];
    sheets.forEach(function (s) {
      out.push({ sheet: s.index, side: 'front', left: s.front.left, right: s.front.right, rotate180: s.front.rotate180 });
      out.push({ sheet: s.index, side: 'back', left: s.back.left, right: s.back.right, rotate180: s.back.rotate180 });
    });
    return out;
  }

  /** 輸出 PDF 頁面上「肉眼看到」的左右（已套用 180° 旋轉）。 */
  function visibleLayout(side) {
    if (side.rotate180) {
      return { left: side.right, right: side.left, upsideDown: true };
    }
    return { left: side.left, right: side.right, upsideDown: false };
  }

  /**
   * 模擬實體列印：給定正面某個實體位置（'left' | 'right'，以正面朝上看），
   * 回傳背面印在「同一塊紙」上的小冊子頁碼。
   *
   *   短邊翻頁：紙張繞垂直軸翻面 → 正面右半的背後，是背面頁面的左半。
   *   長邊翻頁：紙張繞水平軸翻面 → 正面右半的背後，是背面頁面的右半
   *             （但上下顛倒，所以背面內容要預先轉 180°）。
   */
  function pageBehind(sheet, frontPosition, duplex) {
    var back = visibleLayout(sheet.back);
    if (duplex === 'long') {
      return back[frontPosition];
    }
    return frontPosition === 'left' ? back.right : back.left;
  }

  /**
   * 每張紙的水平位移（pt），正值 = 往外（遠離中央摺線），負值 = 往內。
   *
   *   內側留白 gutter：每頁往外推 gutter。
   *   疊紙補償 creep：騎馬釘疊在一起對摺時，越內層的紙書口越往外突出。
   *       因此第 i 張紙（0 = 最外層）往內推 creep × i，
   *       讓裁切或閱讀時各頁版面對齊。
   *   兩者合併：offset = gutter − creep × i
   *
   * 左右對稱（左頁往左、右頁往右），所以長邊翻頁旋轉 180° 之後依然成立，
   * 不用另外調整。
   */
  function sheetOffset(sheetIndex, gutterPt, creepPt) {
    return (gutterPt || 0) - (creepPt || 0) * sheetIndex;
  }

  /**
   * 把「畫面上看到的」上右下左裁切量，換算成未旋轉 PDF 座標的上右下左。
   * PDF 的 /Rotate 是順時針：/Rotate 90 時，原本頁面的「上緣」會轉到畫面的「右邊」，
   * 所以畫面右邊要裁的量，其實要從 PDF 的上緣裁掉。
   * 回傳 [top, right, bottom, left]（PDF 座標）。
   */
  function cropToPdfSides(crop, rotation) {
    var t = crop.top || 0, r = crop.right || 0, b = crop.bottom || 0, l = crop.left || 0;
    switch (((rotation % 360) + 360) % 360) {
      case 90: return [r, b, l, t];
      case 180: return [b, l, t, r];
      case 270: return [l, t, r, b];
      default: return [t, r, b, l];
    }
  }

  var MM_TO_PT = 72 / 25.4;
  function mmToPt(mm) { return (Number(mm) || 0) * MM_TO_PT; }

  return {
    paddedPageCount: paddedPageCount,
    buildPageSequence: buildPageSequence,
    impose: impose,
    outputSides: outputSides,
    visibleLayout: visibleLayout,
    pageBehind: pageBehind,
    sheetOffset: sheetOffset,
    cropToPdfSides: cropToPdfSides,
    mmToPt: mmToPt,
    MM_TO_PT: MM_TO_PT
  };
});
