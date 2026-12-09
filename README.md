# BatchQRClient iOS PWA (`v1.2.2`)

純前端 **Progressive Web App（PWA）** 移植版，免 `.ipa`、免 App Store、免重簽永不過期，專為 iPhone Safari「加入主畫面」全螢幕獨立運行設計，並與既有 Android 版 `BatchQRClient v1.2.2` **100% 相容同一個 GitHub Secret Gist 狀態中樞（`batchqr_state.json`）** 與所有加密／授權協定。

## 核心功能一覽

1. **iOS Safari 原生主畫面體驗 (`manifest.json` + `sw.js`)**
   - `display: "standalone"` 深色主題 + `apple-mobile-web-app-capable` / `black-translucent` 狀態列。
   - Service Worker (`sw.js`) 離線靜態快取加速啟動。
   - 支援網址參數自動解析匯入：`?id=<shareId>`（雲端受控憑證）與 `?code=<BQR...>`（`BQR2` / `BQR2A` / `BQRS` / `BQRA` / `BQRU`）。

2. **Google 登入與雙重持久化裝置綁定 (`BQR1` / `BQR2` / `BQR2A` / `BQRS`)**
   - `deviceId` 雙重寫入 `localStorage` + `IndexedDB`，防止 iOS 清除單一儲存層導致裝置指紋遺失。
   - 支援標準 Google OAuth 2.0 登入或直接填入組員 Gmail，產生高對比 `BQR1|<email>|<deviceId>|<sig>` QR 碼供 Android／iOS 管理員掃描核准。
   - 掃描／相簿匯入／貼上 `BQR2`、`BQR2A` 或 `BQRS` 自動寫入 `gistId` 與受限 `gistToken`。

3. **三層權限治理與 Secret Gist 狀態中樞互通**
   - 支援主管理員 GitHub Device Flow（與 PAT 備援登入 `@hmy0901`）、副管理員指派（指定 Gmail `BQRA` 與免填信箱現場一次性認領碼 `BQRA|ANY`）、副管理員配額編輯、臨時更新碼 `BQRU` 控管、單筆刪除與一鍵清理已過期／停用紀錄。
   - 所有 QR 碼均內建高對比白邊放大、點擊全螢幕檢視與一鍵儲存高解析 PNG 圖片。

4. **純雲端受控憑證分享（零本機密碼 · AES-256-GCM）**
   - 以瀏覽器原生 Web Crypto API (`crypto.subtle`) 實作與 Android `AccountShareManager` 完全相容的 **AES-256-GCM**（32-byte 金鑰 + 12-byte IV + 128-bit Tag，URL-safe Base64 無填充）。
   - 支援「倒數計時 / 指定到期日時 / 無期限」、最大領取人數與限定接收者 Gmail。
   - 無金鑰短連結（`?id=<shareId>` 同步相容 `batchqr://import?id=<shareId>`），接收者本機絕不存密碼、隱藏密碼欄、顯示「由 `<sharedByEmail>` 分享」，打卡前即時於記憶體解密並在請求結束後立刻清零。

5. **iPhone 相機即時掃碼與相簿解析**
   - 內建離線打包的 `jsQR` + `qrcode`（零外部不可靠 CDN），支援 iOS Safari 後鏡頭即時掃碼、硬體變焦與「從相簿選取 QR 碼圖片辨識」。

## iPhone 加入主畫面步驟

1. 使用 **iPhone Safari** 開啟部署後的 GitHub Pages 網址：
   `https://hmy0901.github.io/BatchQRClient-iOS-PWA/`
2. 點擊底部工具列中間的 **「分享」圖示** → 往下滑點選 **「加入主畫面」** → 點擊右上角 **「新增」**。
3. 從主畫面圖示啟動 **BatchQR**，即可以全螢幕無網址列模式永久使用。

## 部署 Cloudflare Worker CORS 轉發代理（解決 iOS Safari 跨域打卡限制）

因 iOS Safari 網頁無法直接跨域對 `signin.fcu.edu.tw` 發送 POST 打卡請求，請部署 `cloudflare-worker/worker.js`（Cloudflare Workers 免費方案每日提供 100,000 次請求）：

### 方式 A：Cloudflare Dashboard（免裝 CLI，1 分鐘完成）
1. 登入 [Cloudflare Dashboard](https://dash.cloudflare.com/) → **Workers & Pages** → **Create** → **Create Worker**。
2. 命名為 `batchqrclient-cors-proxy` 並點擊 **Deploy** → 點擊 **Edit code**。
3. 將本倉庫 [`cloudflare-worker/worker.js`](cloudflare-worker/worker.js) 的完整內容覆蓋貼上，點擊右上角 **Deploy**。
4. 複製產出的網址（例如 `https://batchqrclient-cors-proxy.<subdomain>.workers.dev`），貼入 PWA「**設定 → CORS 轉發代理網址**」並儲存。

### 方式 B：Wrangler CLI
```bash
cd cloudflare-worker
npx wrangler deploy
```

> 安全性說明：`worker.js` 預設僅允許轉發至 `*.fcu.edu.tw`、`github.com` 與 `api.github.com`，並可選填環境變數 `PROXY_SECRET` 搭配 PWA 的 `X-Proxy-Key` 保護代理不被他人濫用。

## 本地開發與測試

```bash
npm install
npm test        # 執行與 Android v1.2.2 協定相容性單元測試
npm run dev     # 本地開發伺服器
npm run build   # 建置 dist/ 單頁靜態檔案
```
