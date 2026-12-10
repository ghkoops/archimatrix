# archimatrix live editor: browser editor with SVG preview and downloads (.am, SVG, PNG, ASCII).
#   docker build -t archimatrix-editor .
#   docker run --rm -p 8080:8080 archimatrix-editor   → http://localhost:8080

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN npm run gen && npm run web:build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8080
COPY --from=build /app/web/server.mjs web/server.mjs
COPY --from=build /app/web/dist web/dist
USER node
EXPOSE 8080
CMD ["node", "web/server.mjs"]
