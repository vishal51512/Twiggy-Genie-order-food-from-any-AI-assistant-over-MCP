FROM node:24-bookworm-slim AS app
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN --mount=type=secret,id=proxy_ca if [ -f /run/secrets/proxy_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/proxy_ca; fi; \
    npm ci --omit=dev --no-audit --fetch-retries=1 && mkdir -p /data && chown node:node /data

# Assemble the runtime from an explicit list, without including tests or local state.
RUN --mount=type=bind,target=/src \
    cp -R /src/public /src/views /src/db . && \
    cp /src/voice.js /src/db.js /src/limits.js /src/cravings.js /src/planner.js /src/allergens.js \
       /src/server.js /src/web-auth.js /src/commerce.js /src/catalogue.js \
       /src/fixtures.js /src/agent.js /src/client.js . && \
    chmod -R a+rX /app
FROM app AS tested
RUN --mount=type=bind,target=/src \
    cp /src/*.test.js /src/harness.js /src/scenarios.js /src/eval.js . && \
    node --test --test-concurrency=1 && node eval.js && touch /app/verified

FROM app
COPY --from=tested /app/verified /app/verified
ENV DB=/data/twiggy-pgdata PORT=3000
USER node
EXPOSE 3000
CMD ["node","server.js"]
