-- CreateEnum
CREATE TYPE "ParticipantRole" AS ENUM ('OWNER', 'EDITOR', 'VIEWER');

-- CreateEnum
CREATE TYPE "DrawingTool" AS ENUM ('PENCIL', 'ERASER', 'HIGHLIGHTER');

-- CreateEnum
CREATE TYPE "RoomVisibility" AS ENUM ('PUBLIC', 'PRIVATE');

-- CreateEnum
CREATE TYPE "StrokeDeletionReason" AS ENUM ('UNDO', 'ERASE', 'CLEAR');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "display_name" VARCHAR(64) NOT NULL,
    "email" VARCHAR(255),
    "color" VARCHAR(9) NOT NULL DEFAULT '#4F46E5',
    "is_anonymous" BOOLEAN NOT NULL DEFAULT true,
    "last_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rooms" (
    "id" UUID NOT NULL,
    "code" VARCHAR(8) NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "visibility" "RoomVisibility" NOT NULL DEFAULT 'PUBLIC',
    "password_hash" VARCHAR(255),
    "max_participants" INTEGER NOT NULL DEFAULT 50,
    "owner_id" UUID,
    "stroke_sequence" INTEGER NOT NULL DEFAULT 0,
    "last_activity_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "rooms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "room_participants" (
    "id" UUID NOT NULL,
    "room_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "ParticipantRole" NOT NULL DEFAULT 'EDITOR',
    "socket_id" VARCHAR(64),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "joined_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "left_at" TIMESTAMPTZ(3),
    "cursor_x" DOUBLE PRECISION,
    "cursor_y" DOUBLE PRECISION,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "room_participants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "strokes" (
    "id" UUID NOT NULL,
    "room_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "tool" "DrawingTool" NOT NULL,
    "color" VARCHAR(9) NOT NULL,
    "brush_size" DOUBLE PRECISION NOT NULL,
    "opacity" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "sequence" INTEGER NOT NULL,
    "point_count" INTEGER NOT NULL,
    "points" JSONB NOT NULL,
    "min_x" DOUBLE PRECISION NOT NULL,
    "min_y" DOUBLE PRECISION NOT NULL,
    "max_x" DOUBLE PRECISION NOT NULL,
    "max_y" DOUBLE PRECISION NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "deletion_reason" "StrokeDeletionReason",

    CONSTRAINT "strokes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stroke_points" (
    "id" UUID NOT NULL,
    "stroke_id" UUID NOT NULL,
    "idx" INTEGER NOT NULL,
    "x" DOUBLE PRECISION NOT NULL,
    "y" DOUBLE PRECISION NOT NULL,
    "pressure" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "stroke_points_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "room_snapshots" (
    "id" UUID NOT NULL,
    "room_id" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "stroke_count" INTEGER NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "room_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "users_deleted_at_idx" ON "users"("deleted_at");

-- CreateIndex
CREATE INDEX "users_last_seen_at_idx" ON "users"("last_seen_at");

-- CreateIndex
CREATE INDEX "users_is_anonymous_last_seen_at_idx" ON "users"("is_anonymous", "last_seen_at");

-- CreateIndex
CREATE UNIQUE INDEX "rooms_code_key" ON "rooms"("code");

-- CreateIndex
CREATE INDEX "rooms_last_activity_at_idx" ON "rooms"("last_activity_at");

-- CreateIndex
CREATE INDEX "rooms_deleted_at_idx" ON "rooms"("deleted_at");

-- CreateIndex
CREATE INDEX "rooms_owner_id_idx" ON "rooms"("owner_id");

-- CreateIndex
CREATE INDEX "rooms_deleted_at_last_activity_at_idx" ON "rooms"("deleted_at", "last_activity_at");

-- CreateIndex
CREATE INDEX "room_participants_room_id_is_active_idx" ON "room_participants"("room_id", "is_active");

-- CreateIndex
CREATE INDEX "room_participants_user_id_idx" ON "room_participants"("user_id");

-- CreateIndex
CREATE INDEX "room_participants_socket_id_idx" ON "room_participants"("socket_id");

-- CreateIndex
CREATE UNIQUE INDEX "room_participants_room_id_user_id_key" ON "room_participants"("room_id", "user_id");

-- CreateIndex
CREATE INDEX "strokes_room_id_sequence_idx" ON "strokes"("room_id", "sequence");

-- CreateIndex
CREATE INDEX "strokes_room_id_deleted_at_sequence_idx" ON "strokes"("room_id", "deleted_at", "sequence");

-- CreateIndex
CREATE INDEX "strokes_room_id_user_id_deleted_at_idx" ON "strokes"("room_id", "user_id", "deleted_at");

-- CreateIndex
CREATE INDEX "strokes_room_id_user_id_deletion_reason_sequence_idx" ON "strokes"("room_id", "user_id", "deletion_reason", "sequence");

-- CreateIndex
CREATE INDEX "strokes_user_id_idx" ON "strokes"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "strokes_room_id_sequence_key" ON "strokes"("room_id", "sequence");

-- CreateIndex
CREATE INDEX "stroke_points_stroke_id_idx" ON "stroke_points"("stroke_id");

-- CreateIndex
CREATE UNIQUE INDEX "stroke_points_stroke_id_idx_key" ON "stroke_points"("stroke_id", "idx");

-- CreateIndex
CREATE INDEX "room_snapshots_room_id_created_at_idx" ON "room_snapshots"("room_id", "created_at");

-- CreateIndex
CREATE INDEX "room_snapshots_room_id_deleted_at_sequence_idx" ON "room_snapshots"("room_id", "deleted_at", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "room_snapshots_room_id_sequence_key" ON "room_snapshots"("room_id", "sequence");

-- AddForeignKey
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "room_participants" ADD CONSTRAINT "room_participants_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "room_participants" ADD CONSTRAINT "room_participants_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "strokes" ADD CONSTRAINT "strokes_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "strokes" ADD CONSTRAINT "strokes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stroke_points" ADD CONSTRAINT "stroke_points_stroke_id_fkey" FOREIGN KEY ("stroke_id") REFERENCES "strokes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "room_snapshots" ADD CONSTRAINT "room_snapshots_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;
