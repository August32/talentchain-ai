# 2026AI数字化人才平台 Frontend Dockerfile (Node 22 + pnpm Build -> Nginx Static SPA)
FROM node:22-alpine AS builder

WORKDIR /build

RUN npm --registry=https://registry.npmmirror.com install -g pnpm@9

COPY package.json pnpm-lock.yaml .npmrc ./
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm build

FROM nginx:1.27-alpine

COPY --from=builder /build/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
