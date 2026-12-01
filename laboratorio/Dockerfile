FROM node:24-bookworm-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DB_PATH=/app/data/agenda.sqlite
ENV PUBLIC_URL=https://chat.saomanuel.sp.gov.br/lab/ BASE_PATH=/lab COOKIE_SECURE=1
WORKDIR /app
COPY --chown=node:node package.json server.mjs deployment.config.mjs ./
COPY --chown=node:node public ./public
COPY --chown=node:node scripts ./scripts
RUN mkdir -p /app/data /app/backups && chown -R node:node /app/data /app/backups
USER node
EXPOSE 3000
VOLUME ["/app/data"]
CMD ["node", "scripts/start-production.mjs"]
