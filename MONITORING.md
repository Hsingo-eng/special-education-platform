# 監控測試帳號

監控帳號使用獨立的 `monitor` 角色，不放在 Google 試算表的 `users` 工作表中。登入後，平台各主要模組只會回傳 `monitoring.js` 中的合成資料；非 GET 請求一律回傳 403，未列入合成資料清單的 API 回傳 404。監控帳號也無法建立 Socket.IO 連線，因此不會接收真實使用者的即時事件。

## Railway 設定

在 Railway 服務的 Variables 新增：

- `MONITOR_USERNAME`：監控帳號名稱，必須與 `users` 工作表中的帳號不同。
- `MONITOR_PASSWORD`：至少 20 個字元的隨機密碼。

兩個變數都必須設定；只設定其中一個會讓服務啟動失敗。憑證只放在 Railway Variables，不要提交到程式碼、試算表或版本控制。設定後重新部署即可登入。刪除或輪替變數不會立即撤銷已簽發的 JWT；監控 token 最長仍可使用 1 天。
