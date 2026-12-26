# 刷题小程序 quiz-app v1.2.0

本地部署的多用户单实例刷题程序：一个 Node 进程 + 一个 JSON 数据文件，自建题库、自动错题集、练习进度持久化。

## 快速启动

### 方式一：Docker Compose（推荐）
```bash
docker compose up -d --build
```
浏览器打开 http://localhost:8848 。数据保存在 `quiz-data` 卷中，删除容器不会丢失。

### 方式二：本地 Node（>=16）
```bash
npm install
npm start
```
默认 http://localhost:8848 ，数据文件 `./data/db.json`。

首次使用先注册：第一个注册的账号自动成为管理员；也可以在 `docker-compose.yml` 里预设 `INIT_ADMIN_USER` / `INIT_ADMIN_PASS`。默认初始管理员 admin/123456 仅空库首次初始化生效，登录后请立刻改密。

## 常用环境变量
| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| PORT | 8848 | 服务端口 |
| DATA_DIR | ./data | 数据目录（Docker 内为 /data） |
| AUTH_ENABLED | 1 | 设 0 为免登录单机模式 |
| ALLOW_REGISTER | 1 | 设 0 关闭自助注册 |
| REGISTER_CODE | 空 | 设置后注册须填邀请码 |
| SESSION_DAYS | 30 | 登录有效期（天） |
| INIT_ADMIN_USER / INIT_ADMIN_PASS | 空 | 初始管理员 |
| SECURE_COOKIE | 0 | HTTPS 部署时设 1 |

## 备份
- 后台「/admin → 备份与还原」可一键下载整库 JSON，支持整包还原与合并导入；
- 或直接复制 `data/db.json`（Docker：`docker cp quiz-app:/data/db.json ./db.json`）。

## 题库上传与文档识别规则

文档识别规则与线上 Pro 版 `question-import.js` 对齐，由独立解析器 + Excel/Word 解析线程实现（不阻塞 HTTP 主线程）。

- **支持格式**：JSON / CSV / TSV / TXT / Markdown / Excel（`.xlsx` `.xls` `.xlsm`）/ Word（`.docx`）。格式留空或为 `auto` 时按扩展名与内容自动嗅探。
- **命名优先级**：填写的名称 > 上传文件名（去扩展名，截断 60 字）> 文件内自带 `name` > 格式默认名 > 未命名题库。
- **Excel / CSV / TSV**：支持多工作表、表头不在首行、中英文表头别名、无表头按常见列顺序兜底、独立答案表按题号回填、合计/汇总行过滤；CSV/TSV 自动识别 BOM、`sep=` 行、逗号/分号/制表符与引号内逗号。
- **TXT / Markdown**：Markdown 表格优先解析，剩余正文按文本规则识别；支持有编号/无编号、同行选项、中文/圈号标记、答案换行、末尾答案速查回填。
- **Word**：同时识别正文、表格与图片占位标记；支持题型分区、题首分值、末尾答案表/解析区，自动过滤封面与考生信息表。
- **JSON**：兼容数组、`questions` / `data` / `list` / `items` / `result` 包装，以及 `title`/`stem`/`correctAnswer` 等字段别名、答案数组与填空备选答案。
- **识别上限**：单文件 5MB（Word 8MB），上传请求体 96MB，单题最多 10 个选项，正文提取上限 2MB。
- **一致性验证**：`npm test` 运行与 Pro 版相同的 24 个文档识别用例。

## 说明
- 核心服务端仅用 Node 内置模块，JSON/CSV/TSV/TXT/Markdown 零依赖；Excel(.xlsx/.xls/.xlsm) 与 Word(.docx) 解析依赖 xlsx、mammoth，Word 安全校验可选依赖 jszip，均已列在 package.json。
- 公网部署请务必修改默认管理员密码，建议启用 HTTPS + SECURE_COOKIE=1。
