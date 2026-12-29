# syntax=docker/dockerfile:1

# Built with this folder as its context: docker build adapters/opengym
#
# No install step, because the adapter has no dependencies. The same base as the Dockerfile of Haelan
# itself, which scripts/test/workflow-action-pins.test.ts holds it to.
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f
WORKDIR /app
ENV NODE_ENV=production
COPY package.json NOTICE.md ./
COPY src src

# Only /data is written, and what it knows of earlier rounds has to outlive the container.
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]

# The start period is for a first round, which sends the whole history.
HEALTHCHECK --interval=60s --timeout=5s --start-period=5m --retries=1 \
  CMD ["node", "src/healthcheck.ts"]
CMD ["node", "src/index.ts"]
