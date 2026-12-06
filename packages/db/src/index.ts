import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  commaMdPrisma?: PrismaClient;
};

export const prisma: PrismaClient =
  globalForPrisma.commaMdPrisma ??
  new PrismaClient({
    log:
      process.env.NODE_ENV === "development"
        ? ["error", "warn"]
        : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.commaMdPrisma = prisma;
}

export * from "@prisma/client";
