CREATE TABLE "sign_ups" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "organisations" ADD COLUMN "runs_site" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "organisations" ADD COLUMN "sign_ups_open" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "organisations" ADD COLUMN "storage_limit_mb" integer;--> statement-breakpoint
ALTER TABLE "organisations" ADD COLUMN "paused_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "organisations_one_runs_site" ON "organisations" USING btree ("runs_site") WHERE "organisations"."runs_site";--> statement-breakpoint
UPDATE "organisations" SET "runs_site" = true WHERE "id" = (SELECT "id" FROM "organisations" ORDER BY "created_at", "id" LIMIT 1);
