# 安裝、WebUI 設定與救磚復原指南

**語言 / Language**: [简体中文](../zh-CN/USAGE.md) | **繁體中文 (臺灣)** | [English](../en/USAGE.md) · [返回首頁](../../README_TW.md)

---

## 一、刷入安裝、覆蓋升級與線上更新

1. **首次刷入與音量鍵確認**：
   - 在 **KernelSU**（Official / Next / BakaSU / SukiSU）、**APatch** 或 **Magisk** 管理器中選擇模組 ZIP（或直接由 `KernelSU Modules` 官方套件庫安裝）；
   - 安裝腳本會自動偵測系統語言，並輸出本機 13 項相容性檢測清單與執行規格評級；
   - 首次安裝時請在 **30 秒內按【音量+】確認刷入**（按【音量-】取消退出；無實體音量鍵裝置會自動繼續）。
2. **無感覆蓋升級、WebUI 免重開機熱更新與線上更新**：
   - 覆蓋升級既有版本時，安裝器會**自動略過音量鍵等待**並**自動保留既有的 `/data/adb/modules/bootvine/config.toml` 設定檔**；
   - 安裝器會自動雙向比對後端主程式、畫布宿主與啟動腳本的 SHA-256：若僅 `webroot/*` 前端資源及版本中繼資料變更，於 KernelSU / Magisk / APatch 下將**直接免重開機熱更新生效**；
   - 模組內建 `updateJson` 線上更新源，後續於管理器模組頁下拉重新整理即可檢查 GitHub 最新穩定版、預覽更新紀錄並一鍵升級。

---

## 二、內建 MD3 莫內（Monet）WebUI 使用說明

安裝完成後（無需重開機即可立即設定與預覽），在管理器模組卡片點擊 **WebUI**（Magisk 使用者可搭配 **MMRL** 或 **KsuWebUIStandalone** 開啟）：

- **頂欄捷徑操作與建置簽章驗證**：
  - 點擊右上角 **調色盤圖示** 可切換介面語言（简体中文 / 繁體中文 / English）、深淺色模式（跟隨系統 / 深色 / 淺色）以及 MD3 動態取色種子（系統桌布莫內取色或自訂色盤）；
  - 點擊頂欄 **預覽**（或管理器模組卡片的 **執行 / Action**）可隨時免重開機全螢幕回放開機相依樹動畫；存在未儲存修改時預覽**不會寫入 `config.toml`**，而是將目前草稿以僅存於記憶體的暫存檔（`/dev/bootvine-preview-*.toml`）傳遞給預覽，結束後自動清除，底部儲存列保持可見；
  - WebUI 啟動時會自動透過原生執行檔與前端雙向離線驗證 RSA-2048 官方建置清單簽章（`build-info.js`）與本機已安裝檔案即時 SHA-256（用於防範第三方二次解包竄改，不影響任何功能；詳見 **[安全校驗原因與無惡意程式碼驗證](./SECURITY.md)**）：官方正式版（`release`）驗證通過後不顯示額外橫幅，CI 測試建置、預發布版（Pre-release）及非官方簽章的本機自編譯套件會在頂部以懸浮橫幅顯示對應建置管道提示（可於本次工作階段內點擊關閉，重新開啟 WebUI 後仍會顯示）。
- **五大功能分頁（底部/側邊懸浮膠囊導覽）**：點按分頁，或沿導覽列拖曳滑塊，放開即可切換頁面。再次點按目前分頁可回到頂端。側欄高度不足時，上下滑動可捲動查看其他分頁。
  1. **啟動報告（預設首頁）**：檢視最近一次開機總耗時、Stage 1 / Stage 2 階段拆分、最慢任務排行與依階段/關鍵字篩選的全量節點清單；點擊任一節點即可彈出 **時間來源與信賴度溯源抽屜**（`Exact` / `Derived` / `Estimated` 與原始日誌依據）。
  2. **相容性**：檢視目前生效規格與硬體最高支援規格、裝置環境摘要（含螢幕解析度）及 13 項系統/核心/廠牌探針狀態，支援**一鍵複製測試報告**以便回報 Issue。
  3. **畫布主題**：頂部內建**實機等比硬體畫布即時模擬器**（自動篩選並僅顯示本機支援的同比例解析度檔位，支援方向切換、等比適配/填滿寬度雙向平滑黏性捲動與淡出動畫預覽；淡出背景自動嘗試讀取目前 Android 鎖定畫面靜態桌布，無法取得或動態桌布時自動退回透明棋盤格）；可在 **莫內取色（`monet`）** 與 **7 組內建真彩預設集**間即時切換，並調整 **顯示排版風格（`kmscon` / `console`）**、**開機/預覽方向（`orientation`：跟隨實機 / 鎖定直向 / 鎖定橫向）**、**圖示與符號風格**、**樹狀表欄數佈局**、**終端機網格欄數（字級縮放）**、**文字行高比例**、背景不透明度、退場淡出時長與開孔/曲面安全邊距（所有滑桿均支援防誤觸圓點拖曳手勢，底部懸浮儲存列支援逐步 **撤銷** 與 **儲存**）。在 `>=840px` 寬螢幕/橫向下，左側畫布預覽與右側設定欄為互不牽連的獨立捲動區。
  4. **執行探針**：開關開機自啟、切換版本模式（自動 / 完整版 / 進階版 / 基礎版）、個別開關 `kmsg` / `logcat` / 廠牌探針、調整畫面更新率與預覽倍速、裁剪子面板（含 `pin-timeline` 底部耗時條圖防壓縮鎖定），以及自訂頂欄裝置名稱與忽略錯誤清單。
  5. **日誌設定**：即時檢視記憶體診斷日誌 `/dev/bootvine.log` 與目前 `config.toml` 全文，透過內建 **MD3 資料夾儲存選擇器**（相容 Android 16+ WebView）一鍵匯出完整診斷日誌包、開啟 GitHub 專案首頁或還原預設設定；若啟動時背景探針超過 5 秒仍未就緒，載入畫面會自動彈出日誌匯出與 **前往 GitHub Issue 回報** 入口。

---

## 三、設定檔參考（`/data/adb/modules/bootvine/config.toml`）

除透過 WebUI 視覺化儲存外，亦可直接編輯 `/data/adb/modules/bootvine/config.toml`：

```toml
[timing]
keep-finished-units-for = "1600ms"   # 已完成服務於等待樹中保留顯示後再摺疊的時長
hide-runs-shorter-than = "250ms"     # 底部 Timeline 過濾短於此門檻的瞬時任務
keep-final-frame-for = "2s"          # 預覽回放結束時最後一幀的停留時長
wait-for-display-manager = "5s"      # 顯示服務交握的寬限時間

[android]
enabled-on-boot = true               # 是否於冷啟動時啟用開機畫布
edition-mode = "auto"                # "auto" | "full" | "advanced" | "basic"
fps = 60                             # 繪製幀率上限 (20..=120)
preview-speed = 2.5                  # 桌面預覽回放倍速 (0.5..=6.0)
max-live-seconds = 90                # 冷啟動硬逾時自動結束秒數（防卡死保護）
sf-wait-seconds = 35                 # 等待 SurfaceFlinger 就緒的最大秒數
enable-kmsg = true                   # 擷取核心 /dev/kmsg 服務與早期掛鉤事件
enable-logcat = true                 # 擷取 Framework 單調時鐘 logcat 事件
enable-vendor-probe = true           # 啟用廠牌探針 (phoenix / bootprof / boot_kpi / boot_progress)
show-root-modules = true             # 於 Stage 1 樹中顯示已啟用的 Root 模組
hide-kernel-suffix = true            # 隱藏核心版本號冗長的建置雜湊後綴
custom-host = ""                     # 自訂頂欄裝置名稱（留空則自動讀取機型）
custom-system = ""                   # 自訂頂欄系統韌體名稱（留空則自動讀取 ROM）
extra-daemons = []                   # 額外納入 Stage 1 監控的原生 init 服務名稱
ignored-failures = []                # 於異常面板中忽略的非零結束服務名稱清單

[display]
theme = "tokyo-night"                # "monet" | "tokyo-night" | "catppuccin-mocha" | "gruvbox-dark" | "nord" | "oled-mono" | "phosphor-green" | "amber-crt" | "custom"
style = "kmscon"                     # "kmscon" (現代富渲染) | "console" (原版核心 VT 終端機風格)
orientation = "auto"                 # "auto" (跟隨實機：手機直向/平板橫向) | "portrait" | "landscape"
# monet-seed = "#4f63ac"             # 選用：當 theme = "monet" 且無法讀取系統桌布設定時的退回種子色
columns = 68                         # 終端機網格欄數 (48..=116)，欄數越小字級越大，直立手機建議 62~72
column-layout = "auto"               # "auto" (直立雙欄/寬螢幕多欄) | "compact" | "multi"
pad-top = 0                          # 頂部安全邊距 px（0 = 自動避開狀態列/前鏡頭開孔）
pad-bottom = 0                       # 底部安全邊距 px（0 = 自動留白）
pad-x = 0                            # 左右安全邊距 px（0 = 自動留白）
line-height-percent = 104            # 行高百分比 (94..=140)
nerd-icons = "auto"                  # "auto" | "always" | "never"
bg-opacity = 100                     # 背景不透明度 (40..=100)，100 為純黑 OLED 遮罩，調低可半透明疊加原廠動畫
fade-out-ms = 420                    # 進桌面餘弦平滑淡出時長 ms (0..=1500)

[panels]
show-timeline = true                 # 是否顯示底部最慢任務耗時時間軸
pin-timeline = true                  # 樹狀圖項目過多時仍為底部時間軸保留高度，防止被壓縮隱藏
max-timeline-runs = 5                # 底部時間軸最多顯示的歷史慢速任務筆數 (1..=10)
show-failures = true                 # 是否顯示非零結束服務異常診斷面板
```

### 自訂配色與字型

在 `config.toml` 既有的 `[display]` 中將 `theme` 設為 `"custom"`，再視需要加入或修改下方色值。`0` 到 `15` 對應終端機調色盤的 16 個色槽，也可以沿用舊版色彩名稱與十六進位字串。混用兩種寫法時，未指定的欄位採用上游預設色槽。

```toml
[colors.tree]
failed-unit = 9
running-unit = "#7dcfff"
```

`kmscon` 風格下，`nerd-icons = "auto"` 會在字型缺字時整套切換到 Unicode。`"always"` 強制使用 Nerd Font，適合已確認字型完整的裝置。`"never"` 固定使用 Unicode。

### 執行期記憶體診斷檔案

執行期日誌 `/dev/bootvine.log` 與最近一次開機報告快照 `/dev/bootvine-report.json` 均僅保存於記憶體檔案系統（關機重啟後自動清空，零 `/data` 寫入殘留），可於 **WebUI -> 日誌設定 / 啟動報告** 檢視或透過 ADB 讀取：

```bash
adb shell su -c "cat /dev/bootvine.log"
```

---

## 四、卡開機救磚與無損解除安裝指南

本模組採用 **`skip_mount` 純免掛載設計**（不掛載或修改 `/system`、`/vendor`、`/product` 任何磁碟區檔案，亦不注入永久 SELinux 規則），且守護行程內建 `sf-wait-seconds`（預設 35 秒）與 `max-live-seconds`（預設 90 秒）硬逾時自動退出保護。萬一在極端客製化 ROM 上遇到開機黑畫面、圖層未正常釋放或卡在第一畫面，可任選以下方式無損復原：

1. **方式一：按鍵進入 Android 安全模式自動停用（免電腦，首選）**
   - 長按電源鍵強制重新啟動，於螢幕亮起進入第一畫面/開機階段時**長按或連續點按【音量-】鍵**直至進入系統 **安全模式（Safe Mode）**；
   - KernelSU / APatch / Magisk 偵測到安全模式會自動為所有模組寫入 `disable` 停用標記並略過 `post-fs-data.sh`；
   - 進入桌面後開啟 Root 管理器，保持模組關閉或直接解除安裝，再次正常重開機即可。
2. **方式二：早期 ADB 指令一鍵停用（支援擷取日誌與保留設定）**
   - 若裝置已開啟 USB 偵錯且電腦已授權，可於手機剛重開機亮起螢幕時連接電腦執行：
     ```bash
     # （選用）停用前先匯出記憶體診斷日誌以便回報 Issue
     adb wait-for-device shell su -c "cat /dev/bootvine.log" > bootvine.log

     # 方案 A：建立 disable 標記立即停用模組並結束畫布行程（保留已安裝的模組與設定）
     adb wait-for-device shell su -c "touch /data/adb/modules/bootvine/disable && pkill -f bootvine"

     # 方案 B：僅關閉冷啟動自啟（後續進桌面仍可透過 WebUI / Action 手動預覽除錯）
     adb wait-for-device shell su -c "sed -i 's/enabled-on-boot = true/enabled-on-boot = false/' /data/adb/modules/bootvine/config.toml && pkill -f bootvine"
     ```
3. **方式三：透過自訂 Recovery（TWRP / OrangeFox）或管理器防卡開機保護移除**
   - 重新啟動進入 TWRP / OrangeFox 並解密 `/data` 磁碟區後，刪除 `/data/adb/modules/bootvine` 目錄（或於該目錄下新增空白檔案 `disable`）；
   - 使用 KernelSU 系方案的使用者若開啟了內建 `bootloop` 防護，連續強制重啟達到門檻後亦會自動停用模組。
4. **一般解除安裝與零殘留說明**
   - 日常解除安裝只需在 Root 管理器模組卡片點擊 **解除安裝（Uninstall）** 並重新啟動裝置；
   - 模組所有設定檔均收斂於 `/data/adb/modules/bootvine/` 目錄內，執行期日誌僅寫入記憶體 `/dev/bootvine.log`，解除安裝並重開機後 `/data` 磁碟區**零殘留檔案**。
