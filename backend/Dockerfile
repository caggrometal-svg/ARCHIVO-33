FROM node:22-bookworm-slim

USER root
RUN apt-get update \
  && apt-get install -y --no-install-recommends tor ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir -p /tmp/tor \
  && touch /tmp/torrc \
  && chown -R node:node /tmp/tor /tmp/torrc

WORKDIR /app
COPY --chown=node:node package*.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY --chown=node:node . .
USER node
ENV NODE_ENV=production
ENV TOR_SOCKS_URL=socks5h://127.0.0.1:9050
EXPOSE 3000
CMD ["sh", "scripts/start-with-tor.sh"]
