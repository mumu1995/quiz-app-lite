# 刷题小程序（quiz-app）v1.2.0

一个自建题库的刷题 Web 应用：支持多用户账号与数据隔离、题库上传（JSON / CSV / TXT / Markdown / Excel / Word）、在线练习、模拟考试、错题集、收藏夹、练习进度持久化，以及管理员后台。

本目录是从 `192.168.1.150` 拷出的程序副本：

- `app/` —— 运行代码（`server.js` + `public/` + Dockerfile）
- `data/` —— 运行时数据副本（`db.json`）

---

## 1. 技术栈

| 层 | 实现 |
|---|---|
| 后端 | Node.js 原生 `http` 模块，无 Web 框架；Node >= 16，Docker 镜像基于 `node:18-alpine` |
| 前端 | 原生 HTML / CSS / JavaScript，无构建步骤，静态文件由后端直接托管 |
| 存储 | 单文件 JSON 数据库 `data/db.json`，启动时加载、变更防抖写盘 |
| 可选依赖 | `xlsx`（Excel 解析）、`mammoth`（Word 解析），缺失时仅影响这两种格式，JSON / CSV / TXT / MD 仍可用 |

启动命令只有一条：`npm start`（等价于 `node server.js`）。

---

## 2. 功能

### 账号与权限
- 注册 / 登录 / 退出 / 修改密码；密码用 `scrypt` 加盐哈希，校验用 `timingSafeEqual`
- 会话存于 `db.sessions`，通过 `HttpOnly; SameSite=Lax` 的 `quiz_sid` Cookie 维持，默认 30 天，HTTPS 部署可加 `Secure`
- 角色分为 `admin` / `user`；第一个注册的用户自动成为管理员，也可通过环境变量预先创建初始管理员
- 可关闭自助注册、开启邀请码注册；邀请码支持有效期、使用次数上限、角色指定、备注、停用/删除
- `AUTH_ENABLED=0` 时进入单机免登录模式，所有操作归属虚拟用户 `_anon`

### 题库
- 上传格式：JSON、CSV、TXT、Markdown、Excel（xlsx/xls）、Word（docx）
- 题型：单选 `single`、多选 `multiple`、判断 `judge`、填空 `fill`
- 支持题干、选项 A–H、答案、解析；支持中文列名和全角字母答案
- 单题库导出 / 批量导出：JSON、CSV、TXT、Markdown；JSON 可无损再次上传
- 题库重命名、标签管理（最多 8 个）、共享开关、多题库合并（可选合并后删除源题库）
- 题库内题目增 / 改 / 删；改动后自动同步所有用户的进度、错题、收藏引用

### 练习与考试
- 顺序 / 随机练习，提交作答后即时判分并显示正确答案与解析
- 练习进度按「用户 + 题库」隔离，包含已答题、正确/错误数、题目顺序、当前位置、完成标记，刷新后继续
- 答错自动进错题集（累计错误次数与最近错误时间），答对自动移出
- 收藏夹可练习；错题集可重做、清空、批量加入（供模拟考试错题归集）
- 模拟考试：选题、计时、交卷、成绩统计、逐题解析、错题归集、重考

### 管理后台（`/admin`，仅管理员）
- 概览统计：用户数、管理员数、题库数、题目数、共享题库数、邀请码数、会话数、错题总数
- 品牌设置：站点名称、Logo（http(s) 链接或上传图片，自动压缩）
- 注册设置：是否开放注册、是否必须邀请码、是否允许普通用户上传、每人题库数量上限
- 邀请码管理、账号管理（改角色 / 重置密码 / 改昵称 / 删除账号）、题库管理
- 整库备份下载与还原（覆盖 `replace` / 合并 `merge` 两种模式）

### 数据兼容
- v1 时代的扁平进度 / 错题 / 收藏数据会被挂到虚拟用户 `_legacy` 下，首位登录者登录后自动认领，历史数据不丢失

---

## 3. 目录结构

```
.
├── server.js            # 后端全部逻辑：数据层、鉴权、API、静态托管
├── question-import.js   # 文档识别解析器（与线上 Pro 版同源）
├── xlsx-parse-worker.js # Excel 独立解析线程（多工作表 / 表头扫描）
├── docx-parse-worker.js # Word 独立解析线程（正文 / 表格 / 图片占位）
├── test/                # 24 个文档识别用例（npm test）
├── package.json         # 名称 quiz-app，版本 1.2.0，依赖 xlsx / mammoth / jszip
├── package-lock.json
├── Dockerfile           # node:18-alpine，DATA_DIR=/data，PORT=8848
├── .dockerignore
└── public/              # 1.1.0 界面，未改动
    ├── index.html       # 主应用（题库 / 练习 / 模拟考试 / 错题集 / 收藏 / 用户）
    ├── app.js           # 主应用逻辑
    ├── exam.js          # 模拟考试逻辑
    ├── editor.js        # 题目编辑器
    ├── style.css
    ├── login.html / login.js
    └── admin.html / admin.js
```

数据文件结构（`db.json`，`version: 2`）：

```js
{
  users:       [{ id, username, displayName, role, createdAt, salt, hash }],
  sessions:    [{ sid, userId, createdAt, expiresAt }],
  banks:       [{ id, name, owner, ownerName, shared, tags, createdAt, questions }],
  progress:    { [userId]: { [bankId]: { answered, correctCount, wrongCount, order, idx, done } } },
  wrong:       { [userId]: { [bankId]: { [questionId]: { count, lastAt } } } },
  favorites:   { [userId]: { [bankId]: [questionId] } },
  inviteCodes: [],
  settings:    { allowRegister, registerCodeRequired, allowUpload, uploadLimit,
                 maxQuestionsPerBank, siteName, logo, updatedAt, updatedBy },
  meta:        { legacyPending, legacyClaimedBy },
  backupInfo:  { createdAt }
}
```

---

## 4. 运行

### Docker（推荐）

```bash
docker build -t quiz-app:1.2.0 .

docker run -d --name quiz-app \
  -p 8848:8848 \
  -v /path/to/quiz-data:/data \
  -e INIT_ADMIN_USER=admin \
  -e INIT_ADMIN_PASS='your-password' \
  quiz-app:1.2.0
```

**`/data` 必须挂载持久卷**，否则容器重建后题库、账号、进度全部丢失。访问 `http://<主机>:8848`。

### 本地直接运行

```bash
npm install
DATA_DIR=./data PORT=8848 npm start
```

### 环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `8848` | 监听端口 |
| `DATA_DIR` | `./data`（Docker 内 `/data`） | 数据目录，存放 `db.json` |
| `AUTH_ENABLED` | 开启 | 设为 `0` 关闭登录，进入单机免登录模式 |
| `ALLOW_REGISTER` | 开启 | 设为 `0` 关闭自助注册 |
| `REGISTER_CODE` | 空 | 固定邀请码；留空表示不强制邀请码（后台仍可开启） |
| `SITE_NAME` | 空 | 默认站点名称，留空显示「刷题小程序」 |
| `SESSION_DAYS` | `30` | 会话有效期（天） |
| `SECURE_COOKIE` | 关闭 | HTTPS 反代部署时设为 `1` |
| `INIT_ADMIN_USER` / `INIT_ADMIN_PASS` | 空 | 首次启动自动创建的初始管理员；同名账号已存在则跳过 |
| `MAX_QUESTIONS_PER_BANK` | 空 | 免登录模式下单题库题目数上限 |

> HTTPS  termination 交给 Nginx / 反代完成，程序本身只提供 HTTP 明文服务。

---

## 5. 题库文件格式

### JSON

```json
{
  "name": "示例题库",
  "questions": [
    {
      "type": "single",
      "question": "题干",
      "options": ["选项A", "选项B", "选项C", "选项D"],
      "answer": "A",
      "explanation": "解析"
    }
  ]
}
```

也接受顶层为数组，或 `{ data: [...] }`；`type` 可写中文（单选/多选/判断/填空），缺省按单选处理。

### CSV / Excel

第一行表头，支持的中英文列名：

- 题型：`type` / `题型`
- 题干：`question` / `题目` / `题干`
- 选项：`optionA`–`optionH`、`选项A`–`选项H`，或直接用 `a`–`h` 作列名
- 答案：`answer` / `答案`
- 解析：`explanation` / `解析` / `分析`

答案可写字母（`A`、`AB`）、序号（`3`），判断题可写 `对/错/正确/错误/true/false`。没有「题型」列时按答案自动推断：判断词 → 判断，无选项有答案 → 填空，多个字母答案 → 多选，否则单选。

### TXT / Markdown / Word

识别常见排版：题号行（`1.` / `1、` / `（1）` / `第一题`）、选项行（`A.` / `A、` / `(A)` / `甲乙丙丁` / `①②③④` / 同行内联 `A. xxx B. xxx`）、`答案：` 与 `解析：` 行。支持从网页、Word、微信复制的文本，Markdown 标记会被剥离。多题连续且无空行时，按「答案」行切分。

### 与线上 Pro 版对齐的文档识别规则

v1.2.0 起，上传文档统一由 `question-import.js` 及 Excel/Word 独立解析线程识别，界面与交互保持 1.1.0 不变：

- **格式与命名**：支持 JSON / CSV / TSV / TXT / Markdown / Excel（`.xlsx` `.xls` `.xlsm`）/ Word（`.docx`）；格式留空或为 `auto` 时按扩展名与内容嗅探。名称留空时按「填写名称 > 文件名（去扩展名，≤60 字）> 文件内 `name` > 格式默认名 > 未命名题库」决定。
- **表格类**：支持多工作表、表头不在首行、中英文表头别名、无表头按常见列顺序兜底、独立答案表按题号回填、合计/汇总行过滤；CSV/TSV 自动识别 BOM、`sep=` 行、逗号/分号/制表符与引号内逗号。
- **文本类**：Markdown 表格优先解析，剩余正文按文本规则识别；支持同行选项、中文/圈号标记、答案换行、末尾答案速查回填。
- **Word**：同时识别正文、表格与图片占位标记，支持题型分区与题首分值，过滤封面与考生信息表。
- **JSON**：兼容数组、`questions`/`data`/`list`/`items`/`result` 包装及字段别名、答案数组与填空备选答案。
- **识别上限**：单文件 5MB（Word 8MB），上传请求体 96MB，单题最多 10 个选项，正文提取上限 2MB。
- **一致性验证**：`npm test` 运行与 Pro 版相同的 24 个文档识别用例。

---

## 6. 接口概览

所有 `/api/*` 返回 JSON `{ ok: true/false, ... }`。除认证接口和 `/api/brand` 外均需登录，管理接口还需 `role=admin`。完整路径见 `server.js` 的 `handleApi()`。

| 分组 | 接口 |
|---|---|
| 认证 | `GET /api/auth/me`、`POST /api/auth/register`、`POST /api/auth/login`、`POST /api/auth/logout`、`POST /api/auth/password` |
| 用户 | `GET /api/users`、`PATCH /api/users/:id`、`DELETE /api/users/:id`、`GET /api/brand` |
| 管理 | `GET /api/admin/overview`、`PUT /api/admin/settings`、`GET|POST /api/admin/invites`、`PATCH|DELETE /api/admin/invites/:code`、`GET /api/admin/backup`、`POST /api/admin/restore` |
| 题库 | `GET|POST /api/banks`、`PATCH|DELETE /api/banks/:id`、`GET|POST /api/banks/:id/questions`、`PATCH|DELETE /api/banks/:id/questions/:qid`、`GET /api/banks/:id/export?format=`、`GET /api/banks/export-all?format=`、`POST /api/banks/merge` |
| 作答与进度 | `POST /api/banks/:id/answer`、`GET /api/progress/:id`、`POST /api/progress/:id/next`、`POST /api/progress/:id/reset` |
| 错题 | `GET /api/wrong/:id`、`POST /api/wrong/:id/clear`、`POST /api/wrong/:id/add` |
| 收藏 | `GET /api/fav/:id`、`POST /api/fav/:id/toggle`、`POST /api/fav/:id/clear` |

页面路由：`/`（登录后可进）、`/login`、`/admin`（仅管理员），其余为 `public/` 下静态文件。静态资源设置 `Cache-Control: no-cache`，部署后无需担心浏览器缓存旧 JS/CSS。

---

## 7. 备份与恢复

- 下载：管理后台「备份与还原 → 下载整库备份」，或 `GET /api/admin/backup`，得到完整的 `quiz-backup-<时间戳>.json`
- 还原：`POST /api/admin/restore`，`{ mode: "replace" | "merge", content: "<备份 JSON 文本>" }`
  - `replace`：完全覆盖现有数据（会重新应用初始管理员配置），当前会话可能失效
  - `merge`：保留现有账号、设置与会话，追加题库和缺失用户
- 升级 / 迁移前建议先手动复制 `data/db.json`

---

## 8. 已知边界

- 全部数据在一个 JSON 文件里，写盘有 50ms 防抖；适合单机 / 单进程部署，不适合多实例并发写
- 程序本身不提供 HTTPS，也没有邮箱找回密码；忘记密码需管理员在后台重置
- 填空题判分为忽略大小写、去首尾空格后的精确相等（兼容识别出的备选答案），不做模糊匹配
- 普通用户受 `allowUpload` 与 `uploadLimit` 限制，管理员不受限
- `maxQuestionsPerBank` 在数据结构中默认 0（不限制），当前后台设置接口不修改该项；如需要限制，使用 `MAX_QUESTIONS_PER_BANK` 环境变量
- 上传请求体上限 96 MB（单文件 5MB / Word 8MB），整库还原上限 64 MB

---

## 9. 许可证

`package.json` 标注为 MIT。
