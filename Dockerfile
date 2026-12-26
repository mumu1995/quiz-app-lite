# 刷题小程序镜像 —— 零三方依赖，仅用 Node 内置模块
FROM node:18-alpine

WORKDIR /app

# 安装可选解析库（xlsx / mammoth），缺失时仅影响 Excel/Word 格式
COPY package.json ./
RUN npm install --omit=dev

# 复制源码
COPY server.js ./
COPY public ./public

# 数据目录挂载为卷，保证题库/错题/进度持久化
ENV DATA_DIR=/data
ENV PORT=8848
RUN mkdir -p /data
VOLUME ["/data"]

EXPOSE 8848

CMD ["node", "server.js"]
