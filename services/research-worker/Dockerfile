FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
COPY packages ./packages
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY src ./src
COPY browser-extension/packet.js ./browser-extension/packet.js
COPY services ./services
USER node
ENV NODE_ENV=production
CMD ["node", "--conditions=react-server", "--import", "tsx", "services/research-worker/entrypoint.cjs"]
