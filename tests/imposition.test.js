/*
 * 拼版演算法單元測試
 *
 * 執行方式（擇一）：
 *   - Node：  node tests/imposition.test.js
 *   - 瀏覽器：開啟 tests/index.html
 */
(function (root) {
  'use strict';
  var Imp = typeof module === 'object' && module.exports
    ? require('../imposition.js')
    : root.FoldlineImposition;

  var results = [];
  function test(name, fn) {
    try {
      fn();
      results.push({ name: name, ok: true });
    } catch (e) {
      results.push({ name: name, ok: false, error: e && e.message ? e.message : String(e) });
    }
  }
  function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }
  function eq(actual, expected, msg) {
    var a = JSON.stringify(actual), b = JSON.stringify(expected);
    if (a !== b) throw new Error((msg ? msg + ': ' : '') + 'expected ' + b + ', got ' + a);
  }

  /** 把拼版結果變成 [[正面左, 正面右], [背面左, 背面右], ...]（旋轉前座標） */
  function flat(N, opts) {
    return Imp.outputSides(Imp.impose(N, opts)).map(function (s) { return [s.left, s.right]; });
  }

  // ---------- 基本頁序 ----------

  test('paddedPageCount 補到 4 的倍數', function () {
    eq([1, 2, 3, 4, 5, 8, 9, 10, 24].map(Imp.paddedPageCount), [4, 4, 4, 4, 8, 8, 12, 12, 24]);
  });

  test('n=4（左翻）', function () {
    eq(flat(4), [[4, 1], [2, 3]]);
  });

  test('n=8（左翻）', function () {
    eq(flat(8), [[8, 1], [2, 7], [6, 3], [4, 5]]);
  });

  test('n=10 → N=12，空白頁補在最後', function () {
    var n = 10, N = Imp.paddedPageCount(n);
    eq(N, 12);
    eq(Imp.buildPageSequence(n, 'end'), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, null, null]);
    eq(flat(N), [[12, 1], [2, 11], [10, 3], [4, 9], [8, 5], [6, 7]]);
    // 映射到原始頁碼：第 1 張正面左邊（小冊子第 12 頁）與背面右邊（第 11 頁）都是空白
    var seq = Imp.buildPageSequence(n, 'end');
    var sides = Imp.outputSides(Imp.impose(N));
    eq([seq[sides[0].left - 1], seq[sides[0].right - 1]], [null, 1]);
    eq([seq[sides[1].left - 1], seq[sides[1].right - 1]], [2, null]);
  });

  test('n=24（左翻）與題目範例一致', function () {
    var f = flat(24);
    eq(f.length, 12, '6 張紙 × 正反 = 12 面');
    eq(f[0], [24, 1], '第 1 張正面');
    eq(f[1], [2, 23], '第 1 張背面');
    eq(f[2], [22, 3], '第 2 張正面');
    eq(f[3], [4, 21], '第 2 張背面');
    eq(f[10], [14, 11], '第 6 張正面');
    eq(f[11], [12, 13], '第 6 張背面（中央跨頁）');
  });

  test('右翻本 n=8：每面左右互換', function () {
    eq(flat(8, { binding: 'rtl' }), [[1, 8], [7, 2], [3, 6], [5, 4]]);
  });

  test('右翻本 n=24：每面都是左翻的左右互換', function () {
    var l = flat(24), r = flat(24, { binding: 'rtl' });
    l.forEach(function (pair, k) { eq(r[k], [pair[1], pair[0]], '第 ' + (k + 1) + ' 面'); });
  });

  test('每個頁碼 1..N 剛好出現一次', function () {
    [4, 8, 12, 24, 40].forEach(function (N) {
      ['ltr', 'rtl'].forEach(function (binding) {
        var all = [];
        flat(N, { binding: binding }).forEach(function (p) { all.push(p[0], p[1]); });
        all.sort(function (a, b) { return a - b; });
        var expected = [];
        for (var i = 1; i <= N; i++) expected.push(i);
        eq(all, expected, 'N=' + N + ' ' + binding);
      });
    });
  });

  test('impose 拒絕非 4 的倍數', function () {
    var threw = false;
    try { Imp.impose(10); } catch (e) { threw = true; }
    assert(threw, 'N=10 應該丟出錯誤');
  });

  test('補空白頁在封底前（before-back）', function () {
    eq(Imp.buildPageSequence(10, 'before-back'), [1, 2, 3, 4, 5, 6, 7, 8, 9, null, null, 10]);
    eq(Imp.buildPageSequence(8, 'before-back'), [1, 2, 3, 4, 5, 6, 7, 8]);
  });

  // ---------- 長邊翻頁：背面旋轉 ----------

  test('長邊翻頁：只有背面 rotate180，旋轉後看到的左右互換', function () {
    var sides = Imp.outputSides(Imp.impose(8, { duplex: 'long' }));
    sides.forEach(function (s, k) {
      eq(s.rotate180, k % 2 === 1, '第 ' + (k + 1) + ' 頁 rotate180');
    });
    var v = Imp.visibleLayout(sides[1]); // 第 1 張背面，旋轉前 [2, 7]
    eq([v.left, v.right, v.upsideDown], [7, 2, true]);
    var f = Imp.visibleLayout(sides[0]);
    eq([f.left, f.right, f.upsideDown], [8, 1, false]);
  });

  test('短邊翻頁：沒有任何頁面旋轉', function () {
    Imp.outputSides(Imp.impose(24, { duplex: 'short' })).forEach(function (s) {
      eq(s.rotate180, false);
    });
  });

  // ---------- 翻頁正確性條件 ----------
  // 同一張紙：正面右半（或左半）那一頁，背後必須是它的下一頁：
  //   正面的 2i+1 → 背後是 2i+2；正面的 N−2i → 背後是 N−2i−1。
  // 用 pageBehind() 模擬實體翻面，檢查短邊/長邊 × 左翻/右翻 × N=4,8,10(→12),24。
  [4, 8, 10, 24].forEach(function (n) {
    var N = Imp.paddedPageCount(n);
    ['short', 'long'].forEach(function (duplex) {
      ['ltr', 'rtl'].forEach(function (binding) {
        test('翻頁條件 n=' + n + ' duplex=' + duplex + ' binding=' + binding, function () {
          var sheets = Imp.impose(N, { duplex: duplex, binding: binding });
          eq(sheets.length, N / 4, '紙張數');
          sheets.forEach(function (sheet) {
            var i = sheet.index;
            var front = Imp.visibleLayout(sheet.front);
            assert(!front.upsideDown, '正面不應旋轉');
            // 正面哪一側是 2i+1、哪一側是 N−2i
            var oddPos = binding === 'ltr' ? 'right' : 'left';
            var evenPos = binding === 'ltr' ? 'left' : 'right';
            eq(front[oddPos], 2 * i + 1, '第 ' + (i + 1) + ' 張正面 ' + oddPos);
            eq(front[evenPos], N - 2 * i, '第 ' + (i + 1) + ' 張正面 ' + evenPos);
            eq(Imp.pageBehind(sheet, oddPos, duplex), 2 * i + 2,
              '第 ' + (i + 1) + ' 張：' + (2 * i + 1) + ' 的背後');
            eq(Imp.pageBehind(sheet, evenPos, duplex), N - 2 * i - 1,
              '第 ' + (i + 1) + ' 張：' + (N - 2 * i) + ' 的背後');
          });
        });
      });
    });
  });

  // ---------- 疊紙補償 / 內側留白 ----------

  test('sheetOffset = gutter − creep × 張數', function () {
    eq(Imp.sheetOffset(0, 10, 2), 10);
    eq(Imp.sheetOffset(1, 10, 2), 8);
    eq(Imp.sheetOffset(5, 0, 1), -5);
    eq(Imp.sheetOffset(3, 0, 0), 0);
  });

  test('mmToPt', function () {
    assert(Math.abs(Imp.mmToPt(25.4) - 72) < 1e-9);
    assert(Math.abs(Imp.mmToPt(210) - 595.2756) < 1e-3);
  });

  // ---------- 旋轉頁面的裁切換算 ----------
  // 用向量旋轉獨立推算：PDF 邊的外法向量順時針轉 rot 度後，指向畫面上的哪一邊。
  test('cropToPdfSides 與 /Rotate（順時針）的幾何一致', function () {
    var names = ['top', 'right', 'bottom', 'left'];
    var normals = { top: [0, 1], right: [1, 0], bottom: [0, -1], left: [-1, 0] };
    function cw90(v) { return [v[1], -v[0]]; }
    function sideOf(v) {
      for (var k in normals) if (normals[k][0] === v[0] && normals[k][1] === v[1]) return k;
    }
    var crop = { top: 1, right: 2, bottom: 3, left: 4 }; // 每邊不同，才能分辨
    [0, 90, 180, 270].forEach(function (rot) {
      var got = Imp.cropToPdfSides(crop, rot);
      names.forEach(function (pdfSide, k) {
        var v = normals[pdfSide];
        for (var i = 0; i < rot / 90; i++) v = cw90(v);
        eq(got[k], crop[sideOf(v)], 'rot=' + rot + ' PDF ' + pdfSide);
      });
    });
  });

  // ---------- 輸出 ----------
  var passed = results.filter(function (r) { return r.ok; }).length;
  var summary = passed + ' / ' + results.length + ' passed';

  if (typeof module === 'object' && module.exports) {
    results.forEach(function (r) {
      console.log((r.ok ? '  ✓ ' : '  ✗ ') + r.name + (r.ok ? '' : '\n      ' + r.error));
    });
    console.log(summary);
    if (passed !== results.length) process.exitCode = 1;
  } else {
    root.FoldlineTestResults = { results: results, passed: passed, total: results.length, summary: summary };
  }
})(typeof self !== 'undefined' ? self : this);
