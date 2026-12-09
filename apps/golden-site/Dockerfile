FROM node:22.16.0-alpine
WORKDIR /app
COPY apps/golden-site/package.json ./package.json
COPY apps/golden-site/server.js ./server.js
COPY apps/golden-site/public ./public
EXPOSE 8080
USER node
CMD ["node", "server.js"]
