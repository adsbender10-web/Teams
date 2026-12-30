ALTER TABLE "bills" DROP CONSTRAINT "bills_sent_complete";--> statement-breakpoint
ALTER TABLE "billing_settings" ALTER COLUMN "name" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "billing_settings" ALTER COLUMN "address" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "billing_settings" ALTER COLUMN "gstin" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "billing_settings" ALTER COLUMN "due_days" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "bills" ALTER COLUMN "due_days" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "buyers" ALTER COLUMN "name" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "buyers" ALTER COLUMN "address" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "buyers" ALTER COLUMN "state" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "billing_settings" ADD COLUMN "country" text;--> statement-breakpoint
ALTER TABLE "billing_settings" ADD COLUMN "state" text;--> statement-breakpoint
ALTER TABLE "buyers" ADD COLUMN "country" text;--> statement-breakpoint
ALTER TABLE "bills" ADD CONSTRAINT "bills_sent_complete" CHECK ("bills"."status" = 'draft' or ("bills"."number" is not null and "bills"."issued_on" is not null and "bills"."seller" is not null and "bills"."buyer" is not null));--> statement-breakpoint
UPDATE "billing_settings" SET "country" = 'IN', "state" = left("gstin", 2);--> statement-breakpoint
UPDATE "buyers" SET "country" = 'IN';
