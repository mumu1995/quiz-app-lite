# 刷题小程序 quiz-app v1.1.0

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

## 说明
- 核心服务端仅用 Node 内置模块，JSON/CSV/TXT/Markdown 零依赖；Excel(.xlsx/.xls) 与 Word(.docx) 解析依赖 xlsx、mammoth，已列在 package.json。
- 公网部署请务必修改默认管理员密码，建议启用 HTTPS + SECURE_COOKIE=1。
