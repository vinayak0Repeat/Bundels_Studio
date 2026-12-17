FROM node:22-alpine
RUN apk add --no-cache openssl

EXPOSE 3000

WORKDIR /app

ENV NODE_ENV=production
# Placeholder so `prisma generate` can run during build; the real
# DATABASE_URL is injected at runtime (e.g. by Render) and overrides this.
ENV DATABASE_URL="postgresql://placeholder:placeholder@localhost:5432/placeholder"

COPY package.json package-lock.json* ./

RUN npm ci --omit=dev && npm cache clean --force

COPY . .

RUN npx prisma generate

RUN npm run build

CMD ["npm", "run", "docker-start"]
