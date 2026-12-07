# KonnectS API (Express + Gemini) for Cloud Run. Firebase Hosting serves the website and forwards /api/** here.
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npx esbuild server.ts --bundle --platform=node --format=cjs --packages=external --outfile=dist/server.cjs \
 && npx esbuild gateway/index.ts --bundle --platform=node --format=cjs --packages=external --outfile=dist/gateway.cjs

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY --from=build /app/dist ./dist
# security.ts reads the Firebase web apiKey from this file to verify ID tokens
COPY firebase-applet-config.json ./
EXPOSE 8080
CMD ["node", "dist/gateway.cjs"]
