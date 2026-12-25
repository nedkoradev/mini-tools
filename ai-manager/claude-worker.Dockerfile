FROM node:22-slim
ENV DISABLE_AUTOUPDATER=1 NODE_ENV=production
RUN npm install --global --no-audit --no-fund @anthropic-ai/claude-code@2.1.358 \
 && claude --version | grep -F 2.1.358
WORKDIR /app
COPY --chown=node:node package.json claude-worker.mjs projects.mjs logic.mjs worker-protocol.mjs ./
USER node
CMD ["node","claude-worker.mjs"]
