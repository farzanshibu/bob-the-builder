// Prisma 7 no longer reads .env by itself, no longer accepts a `url` in the
// schema, and no longer takes its seed command from package.json. All three
// live here now. Without the dotenv import every CLI command fails with
// "Environment variable not found: DATABASE_URL".
import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: {
    url: process.env.DATABASE_URL
  },
  migrations: {
    seed: "tsx prisma/seed.ts"
  }
});
