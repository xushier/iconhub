# syntax=docker/dockerfile:1

# ---------- 构建阶段：安装依赖并构建前端 ----------
FROM node:20-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
COPY server/package.json ./server/package.json
COPY web/package.json ./web/package.json
RUN npm ci --no-audit --no-fund

COPY shared ./shared
COPY server ./server
COPY web ./web
RUN npm run build --workspace web \
 && npm prune --omit=dev

# ---------- 运行阶段 ----------
FROM node:20-bookworm-slim AS runtime

ENV NODE_ENV=production \
    PORT=8080 \
    DATA_DIR=/app/data \
    REPO_PATH=/repo \
    GIT_SSH_COMMAND="ssh -o StrictHostKeyChecking=accept-new"

# git 用于提交/推送；python3 + pillow 仅在「外部脚本」构建模式下需要；
# fontconfig + fonts-noto-cjk 供内置合图与 SVG 文本渲染使用
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      git python3 python3-pip ca-certificates openssh-client fontconfig fonts-noto-cjk tini \
 && pip3 install --no-cache-dir --break-system-packages pillow \
 && rm -rf /var/lib/apt/lists/* \
 && git config --global --add safe.directory '*'

WORKDIR /app
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/server ./server
COPY --from=build /app/shared ./shared
COPY --from=build /app/web/dist ./web/dist

RUN mkdir -p /app/data /repo
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "server/src/index.js"]
