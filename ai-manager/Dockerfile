FROM node:22-alpine
WORKDIR /app
COPY --chown=node:node package.json server.mjs logic.mjs manager.mjs executors.mjs projects.mjs worker-protocol.mjs ./
USER node
ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080
CMD ["node","server.mjs"]
