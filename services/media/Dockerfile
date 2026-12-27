FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY services/media/package*.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY src/lib/comms/voiceToken.ts src/lib/comms/mediaRoom.ts ./src/lib/comms/
COPY services/media/*.ts ./services/media/
COPY services/media/client/ ./services/media/client/
WORKDIR /app/services/media
RUN ln -s /app/node_modules ./node_modules && cp /app/package.json . && npm run build
WORKDIR /app
RUN npm prune --omit=dev --ignore-scripts --no-audit --no-fund
FROM node:24-bookworm-slim
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/services/media/dist ./dist
COPY --chown=node:node services/media/client/index.html services/media/client/style.css ./client/
USER node
CMD ["node", "dist/server.mjs"]
