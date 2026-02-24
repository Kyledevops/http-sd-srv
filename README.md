# Prometheus HTTP SD 管理後台

這是一個基於 **Go (Gin)** 和 **Vue 3** 開發的 Prometheus HTTP Service Discovery (HTTP SD) 管理系統。
它提供了一個現代化的 Web 介面來管理 Prometheus 的抓取目標 (Targets)，並提供標準的 HTTP SD JSON 格式供 Prometheus 使用。

## ✨ 功能特色

- **二級分組架構**: 支援 `Job Group` (頁籤分類) 與 `Target Group` (Job 內部的標籤匯總) 的結構。
- **現代化 UI**: 基於 GitHub 風格設計的暗色主題界面，支援行內刪除確認。
- **即時生效**: 修改設定後立即反映，API 提供標準 Prometheus JSON 格式。
- **數據驗證**: 支援 IP:Port 格式校驗與自動路徑解析（自動添加 `__metrics_path__`）。
- **數據持久化**: 使用 SQLite (`data/config.db`)。
- **備份與還原**: 提供全量備份 (Backup) 與追加式還原 (Restore) 功能。

## 🚀 快速開始

### 本地開發

```bash
# 安裝依賴
go mod download

# 啟動服務 (預設埠號 8000)
go run cmd/http-sd-srv/main.go
```

### 使用 Docker / Make

```bash
# 使用 Makefile 構建與部署
make build
make deploy

# 或使用 Docker Compose 直連
docker-compose up -d
```

## 📖 使用指南

### 1. 配置 Prometheus

在您的 `prometheus.yml` 中添加如下 `http_sd_configs`:

```yaml
scrape_configs:
  - job_name: 'dynamic-targets'
    http_sd_configs:
      # 獲取特定 Group (分頁) 的所有目標
      - url: 'http://<your-service>:8000/api/sd/<group>'
      # 獲取特定 Group 下特定 Job 的目標
      - url: 'http://<your-service>:8000/api/sd/<group>/<job>'
      # 獲取 "default" Group 的目標
      - url: 'http://<your-service>:8000/api/sd'
```

### 2. Web 界面操作

1.  **分頁管理**: 系統預設提供 `default` 分組。你可以在建立 Job 時指定新的 `Group`，側邊欄會自動按 Group 分類顯示。
2.  **層級結構**: 
    - **Job**: 對應 Prometheus 的 `job` 標籤。
    - **Target Group**: 對應 Prometheus 的一組配置（例如同一組 Labels 的 Targets）。
3.  **自動解析**: 在 Address 輸入框輸入 `1.2.3.4:9090/metrics`，系統會自動在該 Target 上添加 `__metrics_path__` 標籤。
4.  **持久化分組**: 即使分組下沒有 Job，分組名稱也會被保留在資料庫中。

## 🛠 技術棧

-   **Backend**: Go 1.26+, Gin, GORM (SQLite)
-   **Frontend**: Vue 3 (CDN), Vanilla CSS
-   **Ops**: Docker (Multi-stage build), Kubernetes

## 📂 專案結構

-   `cmd/http-sd-srv/`: Go 入口程式碼。
-   `internal/`: 後端核心邏輯 (API, Models, Database)。
-   `static/`: 前端靜態資源 (HTML/CSS/JS)。
-   `data/`: 數據存儲目錄 (SQLite db 存放處)。
-   `deployment.yml`: Kubernetes 部署清單。
-   `Makefile`: 自動化構建工具。
