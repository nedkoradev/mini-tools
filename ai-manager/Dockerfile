FROM node:22-alpine
WORKDIR /app
COPY --chown=node:node server.mjs logic.mjs manager.mjs executors.mjs ./
USER node
ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080
CMD ["node","server.mjs"]
