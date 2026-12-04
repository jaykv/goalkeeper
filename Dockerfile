# One process serving the interface and the API. No database: state is files under /data.
FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile && pnpm build

FROM node:24-bookworm-slim
# git for repositories; bubblewrap and socat are what the agent sandbox is made of.
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates openssh-client bubblewrap socat ripgrep gh \
  && rm -rf /var/lib/apt/lists/* \
  && npm install -g @anthropic-ai/claude-code && corepack enable \
  && git config --system user.name goalkeeper \
  && git config --system user.email goalkeeper@localhost \
  && git config --system credential.https://github.com.helper '!gh auth git-credential'
# For the Browser use integration, which is off until you turn it on:
# docker compose build --build-arg BROWSER=1
ARG BROWSER=0
RUN if [ "$BROWSER" = 1 ]; then apt-get update && apt-get install -y --no-install-recommends chromium ffmpeg && rm -rf /var/lib/apt/lists/*; fi
ENV AGENT_BROWSER_EXECUTABLE_PATH=/usr/bin/chromium
WORKDIR /app
COPY . .
RUN pnpm install --prod --frozen-lockfile
COPY --from=build /app/dist ./dist
RUN mkdir /data && chown node:node /data
USER node
ENV NODE_ENV=production GOALKEEPER_HOST=0.0.0.0 GOALKEEPER_DATA=/data PORT=4300
VOLUME /data
EXPOSE 4300
HEALTHCHECK CMD node -e "fetch('http://127.0.0.1:4300/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "--import", "tsx", "packages/server/src/main.ts"]
