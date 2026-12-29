import { sql } from "drizzle-orm";
import {
  bigint, boolean, check, date, foreignKey, index, integer, pgEnum, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid,
} from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().defaultRandom();
const at = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => at("created_at").notNull().defaultNow();

export const role = pgEnum("role", ["owner", "member", "client"]);
export const stage = pgEnum("stage", ["planning", "development", "review", "live"]);
export const taskStatus = pgEnum("task_status", ["todo", "doing", "done"]);
export const priority = pgEnum("priority", ["low", "normal", "high"]);

/** An agency. Everything hangs off one, so a second agency never needs a rebuild. */
export const organisations = pgTable("organisations", {
  id: id(),
  name: text("name").notNull(),
  timezone: text("timezone").notNull().default("Asia/Kolkata"),
  createdAt: createdAt(),
});

export const users = pgTable("users", {
  id: id(),
  orgId: uuid("org_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  email: text("email").notNull(),
  role: role("role").notNull(),
  jobTitle: text("job_title"),
  /** Empty until the person opens their invite and chooses a password. */
  passwordHash: text("password_hash"),
  disabledAt: at("disabled_at"),
  /** Which news also goes out by email. */
  mailWork: boolean("mail_work").notNull().default(true),
  mailAttendance: boolean("mail_attendance").notNull().default(true),
  /** When news was last emailed, so busy days don't fill anyone's mailbox. */
  mailedAt: at("mailed_at"),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("users_email").on(sql`lower(${t.email})`),
  index("users_org").on(t.orgId),
  /** Never two owners, whatever goes wrong. */
  uniqueIndex("users_one_owner").on(t.orgId).where(sql`${t.role} = 'owner'`),
]);

/** An offer to make someone else the owner, until it is finished or taken back. One at a time. */
export const handovers = pgTable("handovers", {
  orgId: uuid("org_id").primaryKey().references(() => organisations.id, { onDelete: "cascade" }),
  toUserId: uuid("to_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  /** Set once they accepted. */
  readyAt: at("ready_at"),
  createdAt: createdAt(),
});

/** Only a hash of the session token is stored, so a copied database cannot be used to sign in. */
export const sessions = pgTable("sessions", {
  tokenHash: text("token_hash").primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: at("expires_at").notNull(),
  createdAt: createdAt(),
}, (t) => [index("sessions_user").on(t.userId)]);

/** One link to choose a password. Also used when someone is locked out. */
export const invites = pgTable("invites", {
  tokenHash: text("token_hash").primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: at("expires_at").notNull(),
  createdAt: createdAt(),
}, (t) => [index("invites_user").on(t.userId)]);

export const signInAttempts = pgTable("sign_in_attempts", {
  key: text("key").primaryKey(),
  count: integer("count").notNull(),
  resetsAt: at("resets_at").notNull(),
});

export const workspaces = pgTable("workspaces", {
  id: id(),
  orgId: uuid("org_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  project: text("project").notNull(),
  colour: text("colour").notNull(),
  stage: stage("stage").notNull().default("planning"),
  /** What the client still has to send, for example "Booking API key". */
  waitingFor: text("waiting_for"),
  waitingSince: date("waiting_since"),
  startedOn: date("started_on"),
  launchOn: date("launch_on"),
  about: text("about"),
  location: text("location"),
  contactName: text("contact_name"),
  contactEmail: text("contact_email"),
  contactPhone: text("contact_phone"),
  notes: text("notes"),
  meetUrl: text("meet_url"),
  nextCallAt: at("next_call_at"),
  /** How much this client's files may take, all versions together. */
  storageLimitMb: integer("storage_limit_mb").notNull().default(250),
  archivedAt: at("archived_at"),
  createdAt: createdAt(),
}, (t) => [index("workspaces_org").on(t.orgId)]);

export const stageChanges = pgTable("stage_changes", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  stage: stage("stage").notNull(),
  at: at("at").notNull().defaultNow(),
}, (t) => [index("stage_changes_workspace").on(t.workspaceId)]);

/** A team member in a workspace, with the owner's four switches. */
export const members = pgTable("members", {
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  tasks: boolean("tasks").notNull().default(true),
  documents: boolean("documents").notNull().default(true),
  details: boolean("details").notNull().default(false),
  vault: boolean("vault").notNull().default(false),
}, (t) => [primaryKey({ columns: [t.workspaceId, t.userId] }), index("members_user").on(t.userId)]);

/** The client's login for a workspace. One for now; a table so more can be added later. */
export const clientLogins = pgTable("client_logins", {
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
}, (t) => [primaryKey({ columns: [t.workspaceId, t.userId] }), index("client_logins_user").on(t.userId)]);

export const requirements = pgTable("requirements", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  body: text("body").notNull(),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index("requirements_workspace").on(t.workspaceId)]);

export const tasks = pgTable("tasks", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  description: text("description"),
  status: taskStatus("status").notNull().default("todo"),
  priority: priority("priority").notNull().default("normal"),
  dueOn: date("due_on"),
  requirementId: uuid("requirement_id").references(() => requirements.id, { onDelete: "set null" }),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  doneAt: at("done_at"),
  createdAt: createdAt(),
}, (t) => [index("tasks_workspace").on(t.workspaceId), index("tasks_due").on(t.dueOn)]);

export const assignees = pgTable("assignees", {
  taskId: uuid("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
}, (t) => [primaryKey({ columns: [t.taskId, t.userId] }), index("assignees_user").on(t.userId)]);

export const documents = pgTable("documents", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  createdAt: createdAt(),
}, (t) => [index("documents_workspace").on(t.workspaceId)]);

export const versions = pgTable("versions", {
  id: id(),
  documentId: uuid("document_id").notNull().references(() => documents.id, { onDelete: "cascade" }),
  number: integer("number").notNull(),
  /** Random name of the stored file. Never built from what the person called it. */
  storageKey: text("storage_key").notNull(),
  fileName: text("file_name").notNull(),
  size: integer("size").notNull(),
  uploadedBy: uuid("uploaded_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [unique("versions_number").on(t.documentId, t.number)]);

/** Files still arriving, and the room they take. Gone once the file is a version, or after an hour. */
export const uploads = pgTable("uploads", {
  key: text("key").primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  size: integer("size").notNull(),
  createdAt: createdAt(),
});

export const comments = pgTable("comments", {
  id: id(),
  taskId: uuid("task_id").references(() => tasks.id, { onDelete: "cascade" }),
  documentId: uuid("document_id").references(() => documents.id, { onDelete: "cascade" }),
  authorId: uuid("author_id").notNull().references(() => users.id),
  body: text("body").notNull(),
  createdAt: createdAt(),
}, (t) => [
  check("comments_one_parent", sql`(${t.taskId} is null) <> (${t.documentId} is null)`),
  index("comments_task").on(t.taskId),
  index("comments_document").on(t.documentId),
]);

/** Someone's vault keys. The private one is sealed in their browser, so nothing here can open anything. */
export const vaultKeys = pgTable("vault_keys", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  publicKey: text("public_key").notNull(),
  salt: text("salt").notNull(),
  iterations: integer("iterations").notNull(),
  privateKey: text("private_key").notNull(),
  /** The same private key, sealed with the owner's recovery key. */
  recovery: text("recovery"),
  createdAt: createdAt(),
});

/** A workspace's vault key, sealed so that only this person can use it. No row, no way in. */
export const vaultAccess = pgTable("vault_access", {
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  sealedKey: text("sealed_key").notNull(),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.workspaceId, t.userId] }), index("vault_access_user").on(t.userId)]);

/** Both the name and the secret are sealed in the browser. */
export const vaultItems = pgTable("vault_items", {
  id: uuid("id").primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  /** Emptied when the item is deleted. The name stays, so the access log still makes sense. */
  secret: text("secret"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
  /** When the secret itself last changed, and by whom. They know it without ever opening it. Empty on older items: whoever saved it. */
  changedAt: at("changed_at").notNull().defaultNow(),
  changedBy: uuid("changed_by").references(() => users.id),
  deletedAt: at("deleted_at"),
}, (t) => [index("vault_items_workspace").on(t.workspaceId)]);

export const vaultOpenings = pgTable("vault_openings", {
  id: id(),
  itemId: uuid("item_id").notNull().references(() => vaultItems.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id),
  at: at("at").notNull().defaultNow(),
}, (t) => [index("vault_openings_item").on(t.itemId, t.at)]);

/** When a team member works. Their results keep a copy, so changing a shift never rewrites the past. */
export const shifts = pgTable("shifts", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  /** "10:00", in the agency's time zone. An end before the start means the next morning. */
  startsAt: text("starts_at").notNull(),
  endsAt: text("ends_at").notNull(),
  /** 1 is Monday, 7 is Sunday. */
  days: integer("days").array().notNull(),
  /** Work needed for a full day. Half of it counts as a half day. */
  fullMinutes: integer("full_minutes").notNull(),
  setAt: at("set_at").notNull().defaultNow(),
});

/** One person's shift on one day. A shift past midnight belongs to the day it started. */
export const attendance = pgTable("attendance", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  day: date("day").notNull(),
  startsAt: at("starts_at").notNull(),
  endsAt: at("ends_at").notNull(),
  fullMinutes: integer("full_minutes").notNull(),
  /** Worked in total. Filled in when the shift ends. */
  minutes: integer("minutes").notNull().default(0),
  /** Empty until the shift ends, unless the owner decided it. */
  result: text("result", { enum: ["full", "half", "short", "absent", "leave"] }),
  decidedByOwner: boolean("decided_by_owner").notNull().default(false),
  /** Set once the end of the shift was dealt with and everyone told. */
  closedAt: at("closed_at"),
}, (t) => [primaryKey({ columns: [t.userId, t.day] }), index("attendance_open").on(t.endsAt).where(sql`${t.closedAt} is null`)]);

/** Each time someone clocked in, and out again. */
export const punches = pgTable("punches", {
  id: id(),
  userId: uuid("user_id").notNull(),
  day: date("day").notNull(),
  inAt: at("in_at").notNull(),
  outAt: at("out_at"),
}, (t) => [
  foreignKey({ columns: [t.userId, t.day], foreignColumns: [attendance.userId, attendance.day] }).onDelete("cascade"),
  index("punches_day").on(t.userId, t.day),
  uniqueIndex("punches_one_open").on(t.userId).where(sql`${t.outAt} is null`),
]);

/** News waiting to be emailed. A sent email is deleted from here, so no copy of its text is kept. Invites never pass through, because their links are secret. */
export const emails = pgTable("emails", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  html: text("html").notNull(),
  tries: integer("tries").notNull().default(0),
  nextTryAt: at("next_try_at").notNull().defaultNow(),
  /** Why the last try didn't work, in plain words. */
  problem: text("problem"),
  gaveUpAt: at("gave_up_at"),
  createdAt: createdAt(),
}, (t) => [index("emails_waiting").on(t.nextTryAt).where(sql`${t.gaveUpAt} is null`)]);

/** Who did what in a workspace. Names are copied, so an entry still reads well after the thing itself is gone. */
export const activity = pgTable("activity", {
  /** Counts up, so it is also the order things happened in. */
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  actorId: uuid("actor_id").notNull().references(() => users.id),
  /** Which switch someone needs to see it. "people" is for the owner only. */
  section: text("section", { enum: ["tasks", "documents", "details", "vault", "people"] }).notNull(),
  /** One of the kinds in src/lib/activity.ts. */
  kind: text("kind").notNull(),
  subject: text("subject"),
  detail: text("detail"),
  /** The task or document, which may have been deleted since. */
  itemId: uuid("item_id"),
  at: at("at").notNull().defaultNow(),
}, (t) => [index("activity_workspace").on(t.workspaceId, t.id)]);

export const notices = pgTable("notices", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  /** Empty for news about the team rather than a client. */
  workspaceId: uuid("workspace_id").references(() => workspaces.id, { onDelete: "cascade" }),
  /** Which switch the person needs. If it is turned off later, the notice disappears too. */
  section: text("section", { enum: ["tasks", "documents", "details", "vault", "attendance", "team"] }).notNull(),
  title: text("title").notNull(),
  detail: text("detail"),
  href: text("href").notNull(),
  /** Newer news on the same topic replaces older news nobody has read yet, such as a corrected status. */
  topic: text("topic"),
  readAt: at("read_at"),
  /** Set once it went into an email. */
  emailedAt: at("emailed_at"),
  createdAt: createdAt(),
}, (t) => [index("notices_user").on(t.userId, t.createdAt), index("notices_to_email").on(t.createdAt).where(sql`${t.emailedAt} is null and ${t.readAt} is null`)]);
