FROM node:24-alpine
ENV NODE_ENV=production TZ=Europe/Paris
RUN apk add --no-cache tzdata bzip2
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src ./src
COPY public ./public
RUN mkdir -p /app/data && chown node:node /app/data
USER node
ENV DATA_DIR=/app/data HOST=0.0.0.0 PORT=3090 DECOMPRESSOR=bzip2
EXPOSE 3090
HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- http://127.0.0.1:3090/healthz || exit 1
CMD ["node", "src/server.js"]
