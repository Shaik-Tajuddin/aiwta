FROM alpine:3.22
RUN apk add --no-cache nodejs
WORKDIR /app
COPY apps/golden-site/package.json apps/golden-site/server.js ./
COPY apps/golden-site/public ./public
EXPOSE 8080
USER nobody
CMD ["node", "server.js"]
