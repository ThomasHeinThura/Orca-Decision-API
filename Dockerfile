FROM node:22-alpine

LABEL org.opencontainers.image.title="orca-decision-api"
LABEL org.opencontainers.image.description="Microsoft Decision 1.1 integration for Orca Desktop and CLI coding agents"
LABEL org.opencontainers.image.source="https://github.com/ThomasHeinThura/Orca-Decision-API"
LABEL org.opencontainers.image.licenses="Apache-2.0"

ENV NODE_ENV=production

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src

RUN addgroup -S orca && adduser -S orca -G orca \
  && chown -R orca:orca /app

USER orca

CMD ["node", "src/server.js"]
