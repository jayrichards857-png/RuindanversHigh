# Two images from one file:
#   app    the website and the app. Small, and without the tools to change the database.
#   jobs   the commands: migrate, backup, restore, create a school (see scripts/realpass.ts).
#
#   docker build --target app  -t realpass .
#   docker build --target jobs -t realpass-jobs .
#
# deploy/compose.yaml builds and connects both.

FROM node:26-bookworm-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS build
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Optional, public: where the website's request-a-demo form posts to.
ARG NEXT_PUBLIC_DEMO_REQUEST_ENDPOINT=
RUN REALPASS_STANDALONE=1 npm run build

FROM base AS jobs
# pg_dump and pg_restore must be the same version as the database (16), so they come from PostgreSQL's own packages.
RUN apt-get update && apt-get install -y --no-install-recommends postgresql-common ca-certificates \
 && /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y \
 && apt-get install -y --no-install-recommends postgresql-client-16 \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY scripts scripts
COPY db db
COPY src src
RUN mkdir /backups && chown node:node /backups
USER node
CMD ["npm", "run", "-s", "maintenance"]

FROM base AS app
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "server.js"]
