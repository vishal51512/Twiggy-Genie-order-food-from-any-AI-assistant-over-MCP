FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN --mount=type=secret,id=proxy_ca if [ -f /run/secrets/proxy_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/proxy_ca; fi; \
    npm ci --omit=dev --no-audit --fetch-retries=1 && mkdir -p /data && chown node:node /data
COPY public ./public
COPY planner.js allergens.js server.js commerce.js catalogue.js fixtures.js agent.js client.js ./
RUN chmod -R a+rX /app
ENV DB=/data/twiggy.db PORT=3000
USER node
EXPOSE 3000
CMD ["node","server.js"]
