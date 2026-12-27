# Node 24 runs TypeScript as is and has SQLite built in, so there is nothing to install.
FROM node:24-alpine
WORKDIR /app
COPY package.json app.ts checks.ts limit.ts server.ts stats.ts ./
RUN mkdir /data && chown node:node /data
VOLUME /data
ENV DATABASE_PATH=/data/checks.db PORT=3000
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO /dev/null "http://127.0.0.1:${PORT}/health" || exit 1
CMD ["node", "server.ts"]
