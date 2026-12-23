# 公共 API 地址在构建阶段注入，不传入服务端密钥。
FROM node:22-bookworm-slim AS build
WORKDIR /web
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ARG NEXT_PUBLIC_API_BASE_URL
ARG NEXT_PUBLIC_DEMO=false
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
WORKDIR /web
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=build --chown=node /web/.next ./.next
COPY --from=build /web/node_modules ./node_modules
COPY --from=build /web/package*.json ./
USER node
CMD ["npm","start","--","--hostname","0.0.0.0"]
