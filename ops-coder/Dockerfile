FROM node:24-slim
# git: clone/push; ripgrep: Codex searches with rg; openssl: Prisma engines (engine/kly postinstall + tests).
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates ripgrep openssl procps && rm -rf /var/lib/apt/lists/*
# Codex CLI (pinned, same as blog-engine) + Railway CLI (deploys engine/kly/blog-engine with RAILWAY_TOKEN).
RUN npm i -g @openai/codex@0.167.0 @railway/cli@5.77.1 && codex --version && railway --version
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY start.sh ./start.sh
ENV NODE_ENV=production OPS_CODER_DATA=/data
CMD ["sh", "start.sh"]
