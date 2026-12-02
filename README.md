# Foldline

**Turn any PDF into a print-ready booklet, right in your browser.**

Foldline 是一個純前端的 PDF 小冊子拼版工具。上傳一份一般頁序的 PDF，它會在瀏覽器裡把頁面重新排列成騎馬釘小冊子的拼版，輸出 A4 橫向、每面兩頁的新 PDF。雙面列印、整疊對摺、沿摺線釘兩針，就是頁序正確的 A5 小冊子。

- **完全在本機處理**：PDF 不會上傳到任何伺服器，沒有後端。
- **離線可用**：pdf-lib 已放在 `vendor/`，不依賴 CDN。
- **保留向量品質**：用 pdf-lib 的 `embedPage` 把原始頁面嵌入為 Form XObject，文字與圖片不會被轉成點陣圖。

## 功能

- 拖放或點選上傳 PDF，顯示頁數、第一頁尺寸、要補幾頁空白、需要幾張 A4
- 自動補空白頁到 4 的倍數（補在最後，或補在封底前）
- 左翻 / 右翻（直排、日文漫畫）
- 短邊翻頁 / 長邊翻頁（長邊模式會把背面整張轉 180°，給只有長邊選項的超商事務機使用；旋轉直接寫進內容串流，不依賴 `/Rotate`）
- 出血處理：有 TrimBox 時預設以 TrimBox 裁切，否則可手動輸入裁切 mm（四邊相同，或上下左右分別設定）
- 內側留白（裝訂邊）、疊紙補償（creep）
- 不縮放置中（預設）或縮放至符合半張紙，維持原比例不變形
- 摺線輔助標記
- 「列印說明」分頁
- 頁序預覽：用 pdf.js 在本機渲染每頁縮圖，標示原始頁碼（縮圖只用於預覽，輸出仍是向量）
- 沒有檔案時可載入 8 頁測試用 PDF，預覽頁序（僅供預覽，不能產生小冊子）

## 使用方式

1. 開啟網頁，把 PDF 拖進上傳區。
2. 視需要調整選項，按「產生小冊子 PDF」，下載 `原檔名_booklet.pdf`。
3. 列印：
   - 紙張 A4，縮放 **100% / 實際大小**（不要「縮放至符合頁面」）。
   - 選「短邊翻頁」模式 → 印表機設定 **雙面、短邊裝訂**。
   - 選「長邊翻頁」模式 → 印表機設定 **雙面、長邊裝訂**（超商通常只有這個）。
   - 不同印表機對長邊／短邊的定義可能不同，**先印一張確認**：對摺後第 1 頁的背面應是第 2 頁，且上下方向正確。
4. 第 1 張放最外面疊好，整疊對摺，用長臂釘書機沿摺線釘兩針。

## 拼版公式

輸入 `n` 頁，補空白頁到 4 的倍數 `N`，共 `N/4` 張紙。第 `i` 張（從 0 起）：

| | 左 | 右 |
|---|---|---|
| 正面 | N − 2i | 2i + 1 |
| 背面 | 2i + 2 | N − 2i − 1 |

輸出順序：第 1 張正面、第 1 張背面、第 2 張正面……右翻本時每一面左右互換。長邊翻頁時背面整張繞中心旋轉 180°。

疊紙補償：第 `i` 張紙的頁面往摺線方向多推 `creep × i`；內側留白則讓每頁往外推 `gutter`。合併後的水平位移為 `gutter − creep × i`（左右對稱）。

## 專案結構

```
index.html               介面
app.js                   介面邏輯
imposition.js            拼版純函式（無依賴，可單獨測試）
booklet.js               用 pdf-lib 產生小冊子 PDF（以及預覽用的測試 PDF）
thumbs.js                預覽縮圖（pdf.js，第一次需要時才載入）
vendor/pdf-lib.min.js    pdf-lib 1.17.1（MIT）
vendor/pdfjs.*.js        pdf.js 3.11.174 legacy build（Apache-2.0），只用於預覽縮圖
tests/index.html         在瀏覽器執行單元測試
tests/imposition.test.js 單元測試（瀏覽器與 Node 皆可執行）
```

## 本機測試

不需要安裝任何東西，直接用瀏覽器開啟 `index.html` 即可使用。

若想用本機伺服器（較接近 GitHub Pages 的環境）：

```sh
python3 -m http.server 8000
# 開啟 http://localhost:8000/
```

單元測試：

```sh
# 方法一：瀏覽器開啟 tests/index.html（或 http://localhost:8000/tests/）
# 方法二：若有安裝 Node.js
node tests/imposition.test.js
```

## 部署到 GitHub Pages

1. 把整個專案 push 到 GitHub repository 的 `main` 分支（檔案放在根目錄）。
2. 到 repository 的 **Settings → Pages**。
3. **Source** 選 **Deploy from a branch**，Branch 選 **`main`**，資料夾選 **`/ (root)`**，按 Save。
4. 等一兩分鐘，網址會是 `https://<你的帳號>.github.io/<repository 名稱>/`。

專案沒有建置步驟，根目錄的 `.nojekyll` 讓 GitHub Pages 直接提供原始檔案。

## 原始碼與更新紀錄

- 原始碼：https://github.com/hsiang095/Foldline
- 版本更新紀錄：網頁上方的「更新紀錄」分頁（`index.html` 中的 `#panel-changelog`）

## 授權

MIT License，見 [LICENSE](LICENSE)。

內含的 [pdf-lib](https://github.com/Hopding/pdf-lib) 為 MIT 授權，授權條款見 `vendor/pdf-lib.LICENSE.md`；[pdf.js](https://github.com/mozilla/pdf.js) 為 Apache-2.0 授權，見 `vendor/pdfjs.LICENSE`。
