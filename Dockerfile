FROM node:24-bookworm-slim
WORKDIR /app
RUN mkdir -p /app/.valkyrie && chown node:node /app/.valkyrie && chmod 700 /app/.valkyrie
COPY accounts.js embeddings.js assistant.js activity.js vectors.js forecast.js panels.js research.js knowledge.js memory.js server.js telemetry.js agents.js investigation.js engine.js healthcheck.js ./
COPY map.js index.html app.js style.css ./
USER 1000:1000
ENV VALKYRIE_CONTAINER=1
EXPOSE 8787
HEALTHCHECK --interval=10s --timeout=4s --start-period=5s --retries=3 CMD ["node","healthcheck.js"]
CMD ["node","server.js"]
