<p align="center">
  <img src="frontend/public/knowterra.svg" width="88" height="88" alt="KnowTerra 知洲 Logo" />
</p>

<h1 align="center">KnowTerra · 知洲</h1>

<p align="center">
  将 PDF / PPTX 课件转化为可探索的三维知识群岛、证据驱动微课与交互实验的学习空间
</p>

<p align="center">
  <a href="https://0x1ce3.github.io/knowterra/"><img src="https://img.shields.io/badge/GitHub%20Pages-%E5%9C%A8%E7%BA%BF%E9%9D%99%E6%80%81%E9%A2%84%E8%A7%88-2563EB?style=flat-square&logo=githubpages&logoColor=white" alt="在线静态预览" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-111723?style=flat-square" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/Python-3.11%2B-3776AB?style=flat-square&logo=python&logoColor=white" alt="Python 3.11+" />
  <img src="https://img.shields.io/badge/Node.js-22.12%2B-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js 22.12+" />
  <img src="https://img.shields.io/badge/FastAPI-0.115%2B-009688?style=flat-square&logo=fastapi&logoColor=white" alt="FastAPI" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=111723" alt="React 19" />
  <img src="https://img.shields.io/badge/Three.js-WebGL2-111723?style=flat-square&logo=threedotjs&logoColor=white" alt="Three.js WebGL2" />
</p>

---

## 简介

**KnowTerra（知洲）** 是一个面向高校与自主学习场景的生成式知识地图与微课学习平台。它从原始教学课件（`PDF` / `PPTX`）中抽取结构化知识图谱，将其组织为可缩放、可漫游的三维浮空知识群岛；学习者可以沿推荐路线探索每个知识点，在阅读舱中对照原课件出处阅读微课、操作可视化交互实验、完成测验与错题复盘，并随时向带来源引用的 AI 导师提问。

---

## 核心特性

- **三维知识群岛（WebGL2 / Three.js）**：按章节与先修依赖生成多层级浮空大陆、岛内聚落与探索秘境，支持轨道漫游、路线引导、生态演进与探索/掌握进度可视化。
- **课件解析与知识建图**：支持上传含可选中文本的 `PDF` 与 `PPTX`（单文件上限 12 MB、最多 120 页/张、10 万字符），自动提炼知识层级、先修关系与原页/原图索引。
- **证据驱动微课与阅读舱**：基于原课件内容生成分节微课，内置规则校验、质量复核与出处溯源，支持直接跳转查看对应原页文本或渲染图。
- **交互实验与测验闭环**：内置数据结构与二叉树遍历等可单步推演的交互实验，支持可点击预测关卡、随堂测验、错题回看与学习进度持久化。
- **AI 导师问答**：对接 OpenAI 兼容对话接口（支持华为云 ModelArts MaaS、Ollama 等本地或云端服务），结合当前节点与原课件片段作答。
- **教师工作台与发布管理**：支持教师审核微课草稿、发布定稿、审计知识覆盖与导出核验记录。
- **本地离线 & 云端双模式**：默认零外部依赖，开箱使用 SQLite 与内置《数据结构》《二叉树的遍历》示例课程；生产环境可无缝切换至 PostgreSQL + 对象存储（OBS）。

---

## 技术栈

| 层级 | 技术选型 |
| --- | --- |
| **前端** | React 19、TypeScript、Vite 7、Tailwind CSS v4、shadcn/ui、Three.js、React Flow、Recharts、KaTeX |
| **后端** | Python 3.11+、FastAPI、Uvicorn、httpx、pypdf、pypdfium2、python-pptx、Pillow |
| **数据与存储** | SQLite（默认本地 `.data/knowterra.sqlite3`）、PostgreSQL（`psycopg`）、对象存储（OBS） |
| **容器与运维** | Docker 多阶段构建、Docker Compose、systemd / ECS 健康检查脚本 |

---

## 快速开始

### 环境要求

- **Python** `>= 3.11`
- **Node.js** `>= 22.12`（含 `npm`）

### 1. 安装依赖（全部隔离在项目目录内）

```powershell
python scripts/setup.py
```

该脚本会自动创建项目内虚拟环境 `.venv/`、安装后端依赖并执行 `npm --prefix frontend ci`。也可以手动安装：

```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -r requirements.txt
npm --prefix frontend ci
```

### 2. 离线体验（无需配置模型密钥）

```powershell
python scripts/start_dev.py --offline
```

启动后浏览器访问 `http://127.0.0.1:5173/?project=binary-tree-traversal`，即可直接体验内置三维知识群岛、交互实验与测验，离线进度独立保存。

### 3. 完整本地开发模式

```powershell
# 同时启动后端 (8765) 与前端 Vite 热更新 (5173)
python scripts/start_dev.py
```

或分别构建静态资源并由后端单端口提供服务（`http://127.0.0.1:8765`）：

```powershell
npm --prefix frontend run build
python scripts/start_dev.py --backend-only
```

> 仅调试三维资产与材质时，可运行 `npm --prefix frontend run dev` 并访问 `http://127.0.0.1:5173/asset-lab.html`。

### 4. 纯静态预览版（GitHub Pages / 无后端无数据库）

在线预览地址：<https://0x1ce3.github.io/knowterra/>（推送 `main` 后由 `.github/workflows/pages.yml` 自动构建部署）。

本地构建静态预览包：

```powershell
python scripts/export_static_preview.py
$env:VITE_STATIC_PREVIEW="1"
$env:VITE_BASE="/knowterra/"
npm --prefix frontend run build
```

静态版内置三套示范课程（`3.3 二叉树的遍历`、`3.1 树与树的表示`、`[演示]数据结构`），进度与测验记录保存在浏览器 `localStorage` 中；课件上传生成与实时 AI 问答需部署完整后端。

---

## 环境配置

内置示例课程无需配置模型即可运行；导入自定义课件建图、生成新微课与实时 AI 问答需要配置模型接口。

可使用交互式 TUI 工具生成 `.env`，或直接复制 `.env.example` 为 `.env` 后编辑：

```powershell
python scripts/configure_env.py
```

| 环境变量 | 必填 | 说明 |
| --- | --- | --- |
| `KNOWTERRA_MODEL_URL` | 生成/问答必填 | OpenAI 兼容接口基础地址（如 `http://127.0.0.1:11434/v1`）或完整 `/chat/completions` 地址 |
| `KNOWTERRA_MODEL_NAME` | 生成/问答必填 | 主对话/生成模型标识 |
| `KNOWTERRA_API_KEY` | 视服务端要求 | 接口密钥；本地无鉴权模型服务可留空 |
| `KNOWTERRA_FAST_MODEL_NAME` | 可选 | 轻量模型标识，用于测验核验与单题修复 |
| `KNOWTERRA_MODEL_VISION` | 可选 | 设为 `true` 时启用图像输入（仅所选模型支持多模态时开启） |
| `KNOWTERRA_DB_PATH` | 可选 | SQLite 数据库路径，默认 `.data/knowterra.sqlite3` |
| `KNOWTERRA_DATABASE_URL` | 可选（云端） | PostgreSQL 连接串；配置后替代本地 SQLite |
| `KNOWTERRA_OBS_*` | 可选（云端） | 华为云 OBS 对象存储配置，详见 [deploy/.env.production.example](deploy/.env.production.example) |

---

## 项目结构

```text
knowterra/
├── backend/
│   ├── knowterra/          # FastAPI 应用、课件解析、微课生成/校验流水线、存储层与内置课程
│   ├── tests/              # 后端 unittest 测试套件
│   └── requirements.txt    # 含 PostgreSQL 驱动的生产后端依赖
├── frontend/
│   ├── public/
│   │   └── knowterra.svg   # 项目 SVG Logo / Favicon
│   ├── src/
│   │   ├── asset-lab/      # 三维岛屿、水晶、奇观模型与预览台
│   │   ├── components/     # 大世界画布、阅读舱、交互实验、AI 导师、教师工作台、shadcn/ui 控件
│   │   └── lib/            # WebGL 场景引擎、着色器、学习路线与 API 客户端
│   └── tests/              # 前端 Node 单元测试
├── scripts/                # 环境初始化、开发启动、配置 TUI、微课评测与云端健康检查脚本
├── deploy/                 # ECS Docker Compose、CCE YAML 与生产运维模板
├── docs/                   # 规划书、验收记录与运维手册
├── Dockerfile              # 前后端一体化多阶段镜像构建
└── requirements.txt        # 本地开发 Python 依赖
```

---

## 测试与评测

### 自动化测试与构建

```powershell
# 后端单元测试
$env:PYTHONPATH = "backend"
.\.venv\Scripts\python -m unittest discover -s backend/tests

# 前端单元测试
node --test frontend/tests/*.test.mjs

# 前端类型检查与生产构建
npm --prefix frontend run build
```

### 微课生成回归评测

项目内置基于人工核对课件的微课回归评测脚本，评测结果默认输出至 `.data/maas-eval/`，不会影响业务数据：

```powershell
python scripts/evaluate_maas.py run --case stable-merge
python scripts/evaluate_maas.py run --repeats 3
python scripts/evaluate_maas.py verify <报告路径>
```

---

## 容器与云端部署

### Docker 构建与运行

```bash
docker build -t knowterra:local .
docker run --rm -p 8765:8765 --env-file .env knowterra:local
```

容器内置 `/api/status` 健康检查。生产级 ECS / CCE 部署、环境变量模板与故障排查请参考：

- [部署与运维手册](docs/知洲_华为云部署与运维手册.md)
- [ECS Compose 模板](deploy/ecs/docker-compose.yml) 与 [故障排查指南](deploy/ecs/troubleshooting.md)
- 云端健康检查脚本：`python scripts/cloud_healthcheck.py`

---

## 开发团队

由 KnowTerra 参赛团队维护：

- [@Hachimi2333](https://github.com/Hachimi2333)
- [@huoshan0112](https://github.com/huoshan0112)
- [@LinXi-account233](https://github.com/LinXi-account233)

---

## 许可证

本项目基于 [MIT License](LICENSE) 开源。
