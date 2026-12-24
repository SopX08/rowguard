FROM node:24-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY public ./public
COPY drizzle ./drizzle
ENV HOST=0.0.0.0 PORT=4173 DATA_FILE=/data/rowguard.sqlite
EXPOSE 4173
CMD ["node", "src/server.mjs"]
