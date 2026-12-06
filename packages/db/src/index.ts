import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  convertkitPrisma?: PrismaClient;
};

export const prisma: PrismaClient =
  globalForPrisma.convertkitPrisma ??
  new PrismaClient({
    log:
      process.env.NODE_ENV === "development"
        ? ["error", "warn"]
        : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.convertkitPrisma = prisma;
}

export * from "@prisma/client";
