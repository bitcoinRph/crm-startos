CREATE TABLE "mcpIdempotencyKey" (
    "id" TEXT NOT NULL,
    "caller" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "tool" TEXT NOT NULL,
    "argsHash" TEXT NOT NULL,
    "result" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "mcpIdempotencyKey_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "mcpIdempotencyKey_caller_key_key" ON "mcpIdempotencyKey"("caller", "key");

CREATE INDEX "mcpIdempotencyKey_expiresAt_idx" ON "mcpIdempotencyKey"("expiresAt");
