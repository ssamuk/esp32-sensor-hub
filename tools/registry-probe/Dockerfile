FROM node:24-bookworm-slim
WORKDIR /probe
COPY --chown=node:node probe.mjs ./probe.mjs
USER node
CMD ["node", "probe.mjs"]
