# syntax=docker/dockerfile:1
# The build stages have compilers and development packages; the last one only has what runs.
ARG NODE_VERSION=26.15.1

FROM node:${NODE_VERSION}-trixie AS packages
WORKDIR /app
ENV CI=true
# The version of pnpm is in package.json.
COPY package.json ./
RUN npm install --global "$(node -p 'require("./package.json").packageManager.split("+")[0]')"
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/library/package.json packages/library/
COPY packages/schema/package.json packages/schema/
COPY packages/text/package.json packages/text/
COPY tools/netbox/package.json tools/netbox/

FROM packages AS web
RUN pnpm install --frozen-lockfile --filter "@rackplanner/web..."
COPY apps/web apps/web
COPY packages packages
COPY tsconfig.base.json ./
RUN pnpm --filter @rackplanner/web run build

FROM packages AS server
RUN pnpm install --frozen-lockfile --prod --filter "@rackplanner/server..."

FROM node:${NODE_VERSION}-trixie-slim
LABEL org.opencontainers.image.title="RackPlanner" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    DATA_DIR=/data
WORKDIR /app
COPY --from=server /app ./
COPY LICENSE THIRD_PARTY.md ./
COPY packages packages
COPY apps/server/src apps/server/src
COPY apps/server/drizzle apps/server/drizzle
COPY --from=web /app/apps/web/dist apps/web/dist
RUN install --directory --owner node --group node --mode 700 /data
USER node
VOLUME /data
EXPOSE 3000 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --start-interval=2s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
ENTRYPOINT ["node", "apps/server/src/cli.ts"]
CMD ["start"]
