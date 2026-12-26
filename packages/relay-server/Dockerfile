FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json tsconfig.base.json ./
COPY packages/shared ./packages/shared
COPY packages/relay-server ./packages/relay-server
COPY packages/mobile-ui ./packages/mobile-ui

RUN npm install --workspace=@bridgedeck/shared --workspace=@bridgedeck/relay-server --workspace=@bridgedeck/mobile-ui
RUN npm -w @bridgedeck/shared run build && npm -w @bridgedeck/relay-server run build && npm -w @bridgedeck/mobile-ui run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV RELAY_PORT=8787
ENV RELAY_STATIC_DIR=/app/public

COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/packages/relay-server/package.json ./packages/relay-server/package.json
COPY --from=builder /app/packages/relay-server/dist ./packages/relay-server/dist
COPY --from=builder /app/packages/mobile-ui/dist ./public

EXPOSE 8787
CMD ["node", "packages/relay-server/dist/index.js"]
