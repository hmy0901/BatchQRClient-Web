# BatchQRClient Web (`v1.2.4`)

## 🚀 雙平台快速啟動與安裝（免 APK、免 `.ipa`、免 App Store、永不過期）

| 平台 | 一鍵開啟並安裝 | 說明 |
| :--- | :--- | :--- |
| **🤖 Android 一鍵開啟並安裝（Chrome）** | [![Android 一鍵安裝](https://img.shields.io/badge/Android_Chrome-一鍵安裝_PWA-22C55E?style=for-the-badge&logo=googlechrome&logoColor=white)](https://hmy0901.github.io/BatchQRClient-Web/?install=1) | 點擊前往 [`https://hmy0901.github.io/BatchQRClient-Web/?install=1`](https://hmy0901.github.io/BatchQRClient-Web/?install=1)，開啟後點擊「**安裝應用程式**」彈窗即可加入桌面全螢幕執行。 |
| **🍎 iOS 開啟並加入主畫面（Safari）** | [![iOS 加入主畫面](https://img.shields.io/badge/iOS_Safari-加入主畫面-2563EB?style=for-the-badge&logo=safari&logoColor=white)](https://hmy0901.github.io/BatchQRClient-Web/?install=1) | 請使用 **iPhone Safari** 開啟 [`https://hmy0901.github.io/BatchQRClient-Web/?install=1`](https://hmy0901.github.io/BatchQRClient-Web/?install=1)，依畫面圖文指引點選底部「**分享 → 加入主畫面**」即可全螢幕獨立運行。 |

---

純前端跨平台 **Progressive Web App（PWA）**，支援 Android Chrome / Edge 原生一鍵安裝與 iPhone Safari「加入主畫面」全螢幕獨立執行，並與 Android 版 `BatchQRClient v1.2.4` **100% 共用同一個 GitHub Secret Gist 狀態中樞（`batchqr_state.json`）** 與所有加密／授權協定。

## 核心功能

1. **跨平台 PWA 安裝體驗 (`manifest.json` + `sw.js`)**
   - `display: "standalone"` 深色主題 + iOS `apple-mobile-web-app-capable` / `black-translucent` 狀態列。
   - Android Chrome / Edge 透過 `beforeinstallprompt` 支援一鍵喚起系統原生安裝視窗；iOS Safari 自動彈出圖文引導浮層並在頂部保留常駐「安裝教學」按鈕。
   - 支援網址參數自動解析：`?install=1`（觸發安裝引導）、`?id=<shareId>`（雲端受控帳號匯入）、`?code=<BQR...>`（授權碼自動解析）。

2. **Google 登入與雙重持久化裝置綁定 (`BQR1` / `BQR2` / `BQR2A` / `BQRS`)**
   - 固定 `deviceId` 雙重寫入 `localStorage` + `IndexedDB`，防止瀏覽器單層快取清除造成裝置指紋遺失。
   - 產生標準 `BQR1|<email>|<deviceId>|<sig>` QR 碼供主／副管理員掃描核准，支援掃描／相簿匯入／貼上 `BQR2`、`BQR2A`、`BQRS` 自動同步 `gistId` 與受限 `gistToken`。

3. **三層權限治理與 Secret Gist 狀態中樞互通**
   - 支援主管理員 GitHub Device Flow（與 PAT 備援登入）、副管理員指派（指定 Gmail `BQRA` 與現場一次性免填信箱 `BQRA|ANY`）、副管理員配額編輯、臨時更新碼 `BQRU` 控管、單筆刪除與一鍵清理過期／停用紀錄。
   - 所有 QR 碼均高對比放大繪製，支援點擊全螢幕與一鍵儲存高解析 PNG。

4. **純雲端受控憑證分享（零本機密碼 · AES-256-GCM）**
   - 以 Web Crypto API (`crypto.subtle`) 實作與 Android 版完全互通的 **AES-256-GCM** 加解密。
   - 支援「倒數計時 / 指定到期日時 / 無期限」、最大領取人數與限定接收者 Gmail；無金鑰短連結（`?id=<shareId>` 同步相容 `batchqr://import?id=<shareId>`），本機不留存密碼、打卡時即時記憶體解密並於請求後立刻清零，支援隨時「作廢」與「徹底刪除」。

5. **隱私強化與遠端動態設定**
   - 公開程式碼不含任何寫死的目標伺服器端點 URL；綁定並同步私密 Secret Gist 後自動載入端點設定。
   - CORS 轉發代理網址由同網域 `config.json`（Network-First）動態拉取，無需重新建置網頁即可線上更新代理網址；亦可在設定頁開啟「手動鎖定自訂代理網址」。

## 部署 Cloudflare Worker CORS 轉發代理

本專案附帶 [`cloudflare-worker/worker.js`](cloudflare-worker/worker.js)（Cloudflare Workers 免費版每日 100,000 次請求）：

1. 登入 Cloudflare Dashboard → **Workers & Pages** → 建立 Worker 並貼上 `cloudflare-worker/worker.js` 部署（或執行 `cd cloudflare-worker && npx wrangler deploy`）。
2. 建議於 Worker 設定環境變數 `ALLOWED_HOSTS`（逗號分隔允許網域）與 `PROXY_SECRET`（搭配 PWA 的 `X-Proxy-Key`）避免代理遭濫用。
3. 將部署後的 Worker 網址更新至本倉庫的 `public/config.json`（與 `gh-pages` 分支的 `config.json`），所有裝置重開 PWA 即會自動同步。

## 本地開發與測試

```bash
npm install
npm test        # 執行協定與 AES-256-GCM 互通性單元測試
npm run dev     # 本地開發伺服器
npm run build   # 建置 dist/ 靜態檔案
```
