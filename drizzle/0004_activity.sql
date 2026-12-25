CREATE TABLE "activity" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "activity_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"workspace_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"section" text NOT NULL,
	"kind" text NOT NULL,
	"subject" text,
	"detail" text,
	"item_id" uuid,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "activity" ADD CONSTRAINT "activity_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity" ADD CONSTRAINT "activity_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "activity_workspace" ON "activity" USING btree ("workspace_id","id");--> statement-breakpoint
-- Fills in the past from what was already saved. Only where it is known who did it, so finished tasks and old access changes are left out.
INSERT INTO "activity" ("workspace_id", "actor_id", "section", "kind", "subject", "detail", "item_id", "at")
SELECT "workspace_id", "actor_id", "section", "kind", left("subject", 200), left("detail", 200), "item_id", "at" FROM (
	SELECT w."id" AS "workspace_id", o."id" AS "actor_id", 'details' AS "section", 'client.added' AS "kind", NULL AS "subject", NULL AS "detail", NULL::uuid AS "item_id", w."created_at" AS "at"
		FROM "workspaces" w JOIN "users" o ON o."org_id" = w."org_id" AND o."role" = 'owner'
	UNION ALL
	SELECT s."workspace_id", o."id", 'details', 'stage.set', NULL, CASE s."stage" WHEN 'planning' THEN 'Planning' WHEN 'development' THEN 'In development' WHEN 'review' THEN 'In review' ELSE 'Live' END, NULL, s."at"
		FROM (SELECT *, row_number() OVER (PARTITION BY "workspace_id" ORDER BY "at") AS "n" FROM "stage_changes") s
		JOIN "workspaces" w ON w."id" = s."workspace_id" JOIN "users" o ON o."org_id" = w."org_id" AND o."role" = 'owner' WHERE s."n" > 1
	UNION ALL
	SELECT "workspace_id", "created_by", 'details', 'request.added', NULL, "body", NULL, "created_at" FROM "requirements"
	UNION ALL
	SELECT "workspace_id", "created_by", 'tasks', 'task.added', "title", NULL, "id", "created_at" FROM "tasks"
	UNION ALL
	SELECT t."workspace_id", c."author_id", 'tasks', 'task.commented', t."title", NULL, t."id", c."created_at" FROM "comments" c JOIN "tasks" t ON t."id" = c."task_id"
	UNION ALL
	SELECT d."workspace_id", v."uploaded_by", 'documents', CASE WHEN v."number" = 1 THEN 'file.added' ELSE 'file.version' END, d."name", CASE WHEN v."number" > 1 THEN 'Version ' || v."number" END, d."id", v."created_at"
		FROM "versions" v JOIN "documents" d ON d."id" = v."document_id"
	UNION ALL
	SELECT d."workspace_id", c."author_id", 'documents', 'file.commented', d."name", NULL, d."id", c."created_at" FROM "comments" c JOIN "documents" d ON d."id" = c."document_id"
	UNION ALL
	SELECT "workspace_id", "created_by", 'vault', 'vault.added', NULL, NULL, NULL, "created_at" FROM "vault_items"
) past ORDER BY "at";
