# Dockerfile
FROM node:22-alpine

WORKDIR /app

# Build tools for any native addons (e.g. better-sqlite3 on musl) if prebuild is unavailable
RUN apk add --no-cache build-base python3

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

RUN npm run build

ENV NODE_ENV=production
EXPOSE 1337
CMD ["npm", "start"]
