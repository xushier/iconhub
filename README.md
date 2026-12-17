# HD-Icons Studio

面向 [HD-Icons](https://github.com/xushier/HD-Icons) 的图标工作台：素材导入 → 在线排版（圆形 / 圆角矩形 / SVG）→ 无损压缩 → 写入项目目录并手动统一推送。

## 功能

- **素材导入**
  - 批量上传 SVG / PNG / JPG / WebP
  - 粘贴 SVG 源码直接入库，自动读取 `<title>` 作为名称
  - 输入网页链接，扫描页面中的内联 SVG 与图片资源，勾选后批量下载入库
- **在线编辑器（1024 画布）**
  - 拖拽移动、四角缩放、旋转、方向键微调、中心吸附与参考线
  - 圆形（四周留 1px）与圆角矩形（四周留 2px，macOS/iOS 圆角）两套模板
  - 背景：单色 / 渐变 / 透明，轮廓颜色、粗细、透明度，阴影偏移与发光
  - 主体：缩放、阴影、取色 / 反色；一键生成反色变体
  - 预设：智能取色、极简白、深空、品牌色、渐变、描边、柔和、反色
  - 深色 / 浅色 / 透明棋盘格预览，撤销重做，草稿自动保存
- **外观**：暗色 / 亮色 / 跟随系统三档切换，7 套主题色 + 自定义取色；滑块式 Tabs 与模糊质感按钮
- **素材库**
  - 按文件名前缀自动归类文件夹（`adobe-ps` → `adobe`），文件夹栏可直接筛选
  - 支持重命名（可一键推荐名字，实时提示重名）、移动到文件夹、下载原文件、删除
  - 上传时检测同名文件并自动改名（`name-1`），导入结果会标注冲突
- **命名**：自动推荐名称，实时检查待发布队列与仓库中的重名
- **待发布队列**：同一素材可产出多个分类版本，逐个预览、编辑、删除
- **发布**：本地无损压缩或 TinyPNG（可对比择优）→ 原图备份到 `data/originals` → 压缩成品写入 `border-radius` / `circle` / `svg` 分类目录，全程 SSE 日志；支持演练模式（只压缩、不写入项目）。发布不自动提交、不自动推送，也不会自动构建
- **项目文件**：在应用内直接浏览项目中的 `border-radius` / `circle` / `svg` 文件，按前缀分组，支持重命名、跨分类移动、下载、删除、拉取更新、重建 README 与合图，以及一键「推送全部更改」
- **GitHub 自动连接**：只需填写仓库地址、Access Token 和本地项目文件夹；文件夹为空时自动克隆，非空时直接使用已有项目
- **归档**：压缩前的原图与 SVG 保存在 `data/originals`，仓库内只放压缩后的成品
- **重复识别**：完全重复文件、视觉相似图标、与仓库已有文件重复
- **登录认证**：单用户登录，默认 `admin / admin`，可通过 `AUTH_USERNAME`、`AUTH_PASSWORD` 环境变量修改；所有接口都要求登录

## Docker 部署

### 1. 准备

- Docker / Docker Compose
- 一个用于存放项目的本地文件夹（空文件夹也可以，应用会按 GitHub 地址自动克隆）

### 2. 配置

```bash
cp .env.example .env
```

编辑 `.env`：

| 变量 | 说明 | 默认 |
| --- | --- | --- |
| `STUDIO_PORT` | 宿主机访问端口 | `8901` |
| `HD_ICONS_REPO` | 项目文件夹（绝对路径或相对 compose 文件） | `../HD-Icons` |
| `REPO_URL` | GitHub 仓库地址（也可在应用内填写） | 空 |
| `REPO_TOKEN` | GitHub Access Token（也可在应用内填写） | 空 |
| `REPO_PROXY` | 拉取/推送代理，如 `http://127.0.0.1:7890` 或 `socks5h://127.0.0.1:1080`（也可在应用内填写） | 空 |
| `TINIFY_KEY` | TinyPNG API Key，留空则只用本地压缩 | 空 |
| `AUTH_USERNAME` | 登录用户名 | `admin` |
| `AUTH_PASSWORD` | 登录密码 | `admin` |
| `AUTH_SECRET` | 会话签名密钥（可选，留空由密码派生） | 空 |

### 3. 启动

```bash
docker compose up -d --build
```

打开 `http://localhost:8901`，使用默认账号 `admin / admin` 登录（建议先在 `.env` 中修改密码再启动）。登录后进入「设置」填写：

- GitHub 仓库地址：例如 `https://github.com/用户名/HD-Icons.git`
- Access Token：用于自动克隆、拉取与推送，仅保存在本地
- 本地项目文件夹：容器内为 `/repo`；若该文件夹为空，保存后会自动克隆项目，非空则直接使用
- 压缩引擎：自动（有 TinyPNG Key 时优先在线）

### 4. 登录认证

- 默认账号 `admin`、密码 `admin`，通过 `AUTH_USERNAME` / `AUTH_PASSWORD` 环境变量覆盖，修改后重启容器生效
- 登录状态保存在 HttpOnly Cookie 中，有效期 7 天；顶栏右侧的退出按钮可随时注销
- 除 `/api/health` 与登录接口外，所有 API（包含素材、预览、项目文件与发布日志）都需要登录后才能访问

### 5. 推送方式

容器内使用设置中的 Access Token 完成 `git clone / pull / push`，无需在容器里配置 SSH 密钥；Token 通过 HTTPS 地址注入，不会写入仓库配置。

> 提交作者固定为内置的机器人身份，通过 `git -c user.name=...` 传入，无需在容器内配置 git 身份。

### 6. GHCR 镜像

每次推送到 `main` 或推送 `v*` 标签时，`Docker` 工作流都会在原生 `linux/amd64` 与 `linux/arm64` Runner 上分别构建，再合并为多架构镜像（不使用 QEMU）：

- `main` 分支推送：`latest` + `sha-<提交短 SHA>`
- `v*` 标签推送：版本号（如 `v1.0.1`）+ `latest`

```bash
docker pull ghcr.io/xushier/iconhub:latest
```

## 使用流程

1. **导入**：上传 / 粘贴 SVG / 抓取网页 → 素材库（同名自动改名并提示）
2. **整理**：在素材库按前缀文件夹筛选，重命名、移动、下载或删除
3. **编辑**：点选素材 → 选形状与预设 → 拖动、缩放、调参数 → 命名
4. **入队**：「加入待发布」；需要反色版本时点「保存反色变体」；纯 SVG 素材可「仅收录 SVG」
5. **发布**：待发布页勾选条目 → 发布（可先演练）→ 查看实时日志；原图备份到 `data/originals`，压缩成品累积到项目分类目录
6. **推送**：切到「项目」页管理成品——重命名、跨分类移动、下载、删除；「拉取更新」同步远程，「重建 README 与合图」更新文档，最后点「推送全部更改」统一提交并推送
7. 发布完成后，`data/originals`、`data/compressed` 保留本地档案；项目文件夹中的变更在下一次手动推送时进入远程仓库

## 内置构建说明

在「项目」页点击「重建 README 与合图」时，内置构建会：

- 统计 `border-radius` / `circle` / `svg` 三个目录的图标数量
- 在 `docs/preview/icons.png` 生成一张白底总览合图：图标 64px、每行最多 20 个，分类之间自动留白
- 更新仓库 README：优先替换原有的图标预览区（`docs/preview` 或根目录 `_icons` 图片），没有预览区时追加自动区块；自动区块由 `<!-- hd-icons:start -->` 与 `<!-- hd-icons:end -->` 标记，手写内容不会被覆盖
- 清理旧版分类合图与项目根目录遗留的 `_icons.*` 预览图

以上行为固定使用内置实现，不需要仓库脚本；README 与合图只在「项目」页手动重建，发布流程不会调用。

## 数据目录

```
data/
├─ assets/           导入的原始素材
├─ subjects/         主体渲染缓存（含取色/反色版本）
├─ previews/         素材缩略图
├─ originals/        待发布成品原图（未压缩）border-radius/ circle/ svg/
├─ compressed/       压缩后的成品（发布时写入仓库的那一份）
├─ renders/          编辑器渲染缓存
├─ repo-index.json   项目文件索引（缩写略图 / 重名检测用）
├─ repo-hash-cache.json  项目文件哈希缓存
└─ config.json       设置
```

备份 `data/` 即可保留全部素材与配置；`originals/`、`compressed/` 即「本地留原图、仓库放压缩图」的两份存档。

## 本地开发

```bash
npm install
npm run dev     # API :8901 + Vite :5173（/api 已代理）
npm run build   # 构建前端到 web/dist
npm start       # 仅启动 API（同时托管 web/dist）
```

## 常见问题

- **必须运行 `scripts/build.py` 吗**：不需要。README 与合图由内置构建生成，发布时不会执行任何构建脚本。
- **README 更新在哪一段**：内置构建只改写 `<!-- hd-icons:start -->` 与 `<!-- hd-icons:end -->` 之间的内容；仓库 README 没有该标记时会自动追加到末尾。
- **网页抓取失败**：部分站点有防盗链或 TLS 限制，可在浏览器手动下载后上传；抓取失败条目会在导入对话框列出原因。
- **端口冲突**：改 `.env` 中的 `STUDIO_PORT` 后 `docker compose up -d`。
- **仓库内文件权限**：镜像已执行 `git config --global --add safe.directory '*'`，挂载仓库不会因 owner 不同被 git 拒绝。
- **Linux 主机文件属主**：容器默认以 root 运行，写入仓库的文件属主为 root；如需与宿主机用户一致，可在 `docker-compose.yml` 的 `studio` 服务下添加 `user: "${UID}:${GID}"`，并保证 `./data` 该用户可写。
