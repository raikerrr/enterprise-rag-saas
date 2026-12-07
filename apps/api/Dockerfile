FROM node:22-alpine AS base
ENV CI=true
RUN npm install -g pnpm@10

FROM base AS build
WORKDIR /app
COPY package.json pnpm-lock.yaml* ./
RUN pnpm install --no-frozen-lockfile --config.dangerouslyAllowAllBuilds=true
COPY tsconfig.json ./
COPY src ./src
RUN pnpm run build

FROM base AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY package.json pnpm-lock.yaml* ./
RUN pnpm install --prod --no-frozen-lockfile --config.dangerouslyAllowAllBuilds=true
COPY --from=build /app/dist ./dist
EXPOSE 5000
CMD ["node", "dist/server.js"]
