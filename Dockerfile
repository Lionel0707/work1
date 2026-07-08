FROM node:20-alpine AS frontend-build

WORKDIR /app/frontend

COPY frontend/package*.json ./
RUN npm install

COPY frontend/ ./
RUN npm run build

FROM node:20-alpine

WORKDIR /app

COPY backend/package*.json ./
RUN npm install --omit=dev

COPY backend/src ./src
COPY --from=frontend-build /app/frontend/dist ./public

ENV NODE_ENV=production
ENV SERVE_FRONTEND=true

EXPOSE 4000

CMD ["npm", "start"]
