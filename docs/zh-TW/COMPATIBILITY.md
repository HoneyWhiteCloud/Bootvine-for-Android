# 相容性矩陣、三段執行規格與核心設定

**語言 / Language**: [简体中文](../zh-CN/COMPATIBILITY.md) | **繁體中文 (臺灣)** | [English](../en/COMPATIBILITY.md) · [返回首頁](../../README_TW.md)

---

已於 **Android 10、12、13、16、17（SDK 29–37，涵蓋 OnePlus 13 ColorOS 16、HyperOS 4.0、`16KB` 分頁大小映像檔及 AndVM 虛擬化容器環境）** 完成實機與虛擬環境驗證。

## 1. 環境支援矩陣（Support Matrix）

| 維度 | 支援範圍 | 相容細節與說明 |
| :--- | :--- | :--- |
| **Android 版本** | **Android 10 – Android 18**（API `29` – `38`） | Android 12–18（API 31–38）採用 `BLASTBufferQueue`（含 Android 17 兩階段初始化相容）；Android 10–11（API 29–30）自動退回傳統 `Surface` 圖層；內建多來源 SDK 與磁碟區 `build.prop` 直讀防偽裝 |
| **處理器架構** | `arm64-v8a` · `armeabi-v7a` · `x86_64` · `x86` | 支援四大主流 ABI，通用套件刷入時僅依本機架構自動解壓縮對應單一執行檔並配對 64/32 位元 `app_process` |
| **記憶體分頁大小** | `4KB` 與 `16KB`（`ps16k`） | `arm64-v8a` 與 `x86_64` 執行檔預設啟用 `16KB`（`0x4000`）ELF 區段對齊連結，原生相容 Android 15–18 大分頁核心 |
| **Root 方案** | **KernelSU**（含 Next / BakaSU / SukiSU）· **APatch** · **Magisk**（Official / Alpha / Kitsune） | 全程採用 `skip_mount` 免掛載設計，無需任何元模組（Metamodule）或 Zygisk，維持 SELinux `Enforcing` 零規則污染 |
| **WebUI 容器** | KernelSU 系 / APatch 內建 WebUI · **MMRL** · **KsuWebUIStandalone** | Magisk 使用者安裝開源 WebUI 獨立宿主或 MMRL 即可同樣使用完整 MD3 莫內設定介面 |
| **核心執行相依** | `SurfaceFlinger` + `app_process` + `getprop` | 硬性需求僅需基礎 Android 圖形框架；若核心停用 `/dev/kmsg` 或裁切 `logd`，將自動降級至基礎版運作 |

---

## 2. 自動評估的三段執行規格（Adaptive Edition Tiers）

`customize.sh` 刷入預檢與內建 WebUI 會依據目前裝置的核心與系統日誌能力自動評估執行檔位（亦可於 WebUI 或 `config.toml` 中手動指定 `edition-mode`）；三種執行規格均支援切換 `[display] style = "kmscon" | "console"` 雙套顯示風格，並於每次冷啟動或預覽結束時在記憶體 `/dev/bootvine-report.json` 記錄本次開機耗時與節點溯源快照：

| 執行版本 | 判定條件 | 畫面與功能表現 |
| :--- | :--- | :--- |
| **完整版（Full Edition）** | `/dev/kmsg`（含 `PRINTK_TIME` 時間戳記）可讀 **+** `logcat -v monotonic` 正常 **+** 至少命中一項階段探針（OPlus `/proc/phoenix`、MTK/小米/vivo `/proc/bootprof`、高通 `boot_kpi` 或 AOSP `boot_progress_*`） | 雙階段全精度等待樹：包含磁碟區掛載、磁碟檢查、Root 模組樹、Zygote 預載、巢狀於 `PackageManagerService` 下的套件掃描、異常結束診斷面板及最慢任務耗時時間軸 |
| **進階版（Advanced Edition）** | 具備 `/dev/kmsg` 或 `logcat -v monotonic` 至少一路即時日誌串流，但部分核心/階段探針未開啟（或於 WebUI 中手動關閉廠牌探針） | 缺少的探針自動無感隱藏，依靠通用核心/框架日誌與 `ro.boottime.*` 繪製可用的服務等待樹、異常面板與慢速任務時間軸 |
| **基礎版（Basic Edition）** | 核心關閉了 `CONFIG_PRINTK`（或 `printk.devkmsg=off`）**且** ROM 停用了 `logd` 日誌串流（或於 WebUI 手動指定基礎版） | 最精簡結構化呈現：顯示頂部裝置/ROM/核心資訊列、`ro.boottime.*` 核心守護行程啟動時間軸、基礎階段切換與進桌面平滑淡出 |

---

## 3. 自編譯核心建議設定清單（`defconfig` Checklist）

若你為裝置自行編譯 GKI / 第三方核心並希望解鎖 **完整版（Full Edition）** 全部監控細節，請確保開啟以下設定：

```kconfig
# --- 1. 核心日誌、單調時鐘與虛擬檔案系統（完整版建議開啟） ---
CONFIG_PRINTK=y
CONFIG_PRINTK_TIME=y
CONFIG_POSIX_TIMERS=y
CONFIG_PROC_FS=y
CONFIG_TMPFS=y
CONFIG_TMPFS_XATTR=y
# 注意：核心 cmdline 切勿傳入 printk.devkmsg=off

# --- 2. KernelSU / BakaSU 早期掛鉤（使用 KSU 系方案時） ---
CONFIG_KSU=y
# Kprobe 掛鉤方案：
CONFIG_KPROBES=y
CONFIG_KALLSYMS=y
# 或手動系統呼叫掛鉤方案：
# CONFIG_KSU_MANUAL_HOOK=y

# --- 3. GKI 2.0 外部模組相容（維持 KMI 符號 ABI 穩定以正常載入顯示與廠牌探針 ko） ---
CONFIG_MODULES=y
CONFIG_MODVERSIONS=y
```
