ARG NODE_IMAGE=docker.m.daocloud.io/library/node:22-alpine
ARG NGINX_IMAGE=docker.m.daocloud.io/library/nginx:1.27-alpine

FROM ${NODE_IMAGE} AS base
WORKDIR /app
ARG NPM_CONFIG_REGISTRY=https://registry.npmjs.org
ENV NPM_CONFIG_REGISTRY=${NPM_CONFIG_REGISTRY}

FROM base AS development
COPY client/package.json client/package-lock.json* ./
RUN npm install
COPY client/ ./client/
COPY server/tsconfig.json ./server/tsconfig.json
COPY server/src ./server/src
COPY docs/GAME_RULES.md ./docs/GAME_RULES.md
WORKDIR /app/client
EXPOSE 80
CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0", "--port", "80"]

FROM base AS build
COPY client/package.json client/package-lock.json* ./
RUN npm ci
COPY client/ ./client/
COPY server/tsconfig.json ./server/tsconfig.json
COPY server/src ./server/src
COPY docs/GAME_RULES.md ./docs/GAME_RULES.md
WORKDIR /app/client
ARG VITE_SERVER_URL
ARG VITE_SERVER_HTTP_URL
ARG VITE_SERVER_SAME_ORIGIN
ENV VITE_SERVER_URL=${VITE_SERVER_URL}
ENV VITE_SERVER_HTTP_URL=${VITE_SERVER_HTTP_URL}
ENV VITE_SERVER_SAME_ORIGIN=${VITE_SERVER_SAME_ORIGIN}
RUN npm run build

FROM ${NGINX_IMAGE} AS production
COPY client/nginx/default.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/client/dist /usr/share/nginx/html
RUN chmod -R a+rX /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
