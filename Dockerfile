# Browser and system libraries come with the image; keep its version equal to @playwright/test.
FROM mcr.microsoft.com/playwright:v1.66.0-noble

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build:web

# Everything that must survive an update lives in one folder: /app/data
ENV HOST=0.0.0.0 \
    PORT=8090 \
    TZ=UTC \
    DATA_DIR=/app/data \
    ENV_FILE=/app/data/bot.env \
    DOTENV_CONFIG_PATH=/app/data/bot.env \
    AUTH_DIR=/app/data/auth
VOLUME /app/data
EXPOSE 8090

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8090/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

CMD ["node", "--import", "tsx", "ui/server.ts"]
