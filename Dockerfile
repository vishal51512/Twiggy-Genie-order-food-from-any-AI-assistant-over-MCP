FROM node:24-bookworm-slim AS app
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN --mount=type=secret,id=proxy_ca if [ -f /run/secrets/proxy_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/proxy_ca; fi; \
    npm ci --omit=dev --no-audit --fetch-retries=1 && mkdir -p /data && chown node:node /data
COPY public ./public
COPY views ./views
COPY db ./db
COPY db.js cravings.js planner.js allergens.js server.js web-auth.js commerce.js catalogue.js fixtures.js agent.js client.js voice.js ./
RUN chmod -R a+rX /app
# Gate the runtime image on a disposable, in-memory integration suite.
FROM app AS tested
COPY harness.js safety.test.js import.test.js web-auth.test.js voice.test.js scenarios.js eval.js ./
RUN node --test --test-concurrency=1 && node eval.js && touch /app/verified

FROM app
COPY --from=tested /app/verified /app/verified
ENV DB=/data/twiggy-pgdata PORT=3000
USER node
EXPOSE 3000
CMD ["node","server.js"]
