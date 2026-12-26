# 刷题小程序镜像 —— 核心仅用 Node 内置模块，Excel/Word 解析库可选
FROM node:18-alpine

WORKDIR /app

# 安装可选解析库（xlsx / mammoth / jszip），缺失时仅影响 Excel/Word 格式
COPY package.json ./
RUN npm install --omit=dev

# 复制源码（文档识别器与 Excel/Word 解析线程需与 server.js 同目录）
COPY server.js question-import.js xlsx-parse-worker.js docx-parse-worker.js ./
COPY public ./public

# 数据目录挂载为卷，保证题库/错题/进度持久化
ENV DATA_DIR=/data
ENV PORT=8848
RUN mkdir -p /data
VOLUME ["/data"]

EXPOSE 8848

CMD ["node", "server.js"]
