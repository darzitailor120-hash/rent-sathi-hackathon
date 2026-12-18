-- Worker heartbeat for monitoring (phase 5). Hand-written foreign keys from phase 4b are kept.
-- CreateTable
CREATE TABLE "worker_heartbeats" (
    "name" TEXT NOT NULL,
    "last_tick_at" TIMESTAMPTZ NOT NULL,
    "last_ok_at" TIMESTAMPTZ,
    "consecutive_failures" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "started_at" TIMESTAMPTZ NOT NULL,
    "version" TEXT,

    CONSTRAINT "worker_heartbeats_pkey" PRIMARY KEY ("name")
);

