FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json ./
COPY src ./src
RUN npx tsc --outDir dist

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
RUN apk add --no-cache ffmpeg
RUN node -e "require('bcrypt')"
COPY --from=build /app/dist ./dist
COPY migrations ./migrations
RUN mkdir -p /data/recordings && chown node:node /data /data/recordings && chmod 0700 /data/recordings
EXPOSE 3000
USER node
CMD ["node", "dist/main.js"]
