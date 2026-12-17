# Browser and system libraries come with the image; keep its version equal to @playwright/test.
FROM mcr.microsoft.com/playwright:v1.66.0-noble

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build:web

ENV TZ=UTC
CMD ["npx", "tsx", "ui/server.ts"]
