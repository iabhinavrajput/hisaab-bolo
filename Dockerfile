# ---- build the React UI ----
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY . .
RUN npm run build

# ---- small runtime image ----
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=3000 DATA_DIR=/app/data
COPY package.json package-lock.json ./
# npm is only needed to install. Removing it afterwards keeps its own packages
# (and their vulnerabilities) out of the running image; the app needs just node.
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force \
  && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn* /usr/local/bin/yarn /usr/local/bin/yarnpkg
COPY server ./server
COPY src/lib ./src/lib
COPY --from=build /app/dist ./dist
# Alpine often fixes a package before the node image is built again. The pipeline passes the
# day, so that a cached layer is never older than that.
ARG OS_UPDATES=none
RUN echo "Alpine updates: $OS_UPDATES" && apk upgrade --no-cache
RUN mkdir -p /app/data && chown -R node:node /app
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "server/index.js"]
