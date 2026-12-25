"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import type { Section } from "@/lib/labels";
import { appUrl, needsSetting, samePlace } from "@/lib/hosted";
import { acceptInvite, countReset, signIn, signOut, type Viewer } from "@/server/accounts";
import { clockIn, clockOut, setDay, setShift } from "@/server/attendance";
import { commentOnDocument, deleteDocument } from "@/server/documents";
import { emailInvite, emailReset, sendTest, setMail } from "@/server/emails";
import { NotFoundError, UserError } from "@/server/errors";
import { acceptOwnership, cancelHandover, finishHandover, offerOwnership } from "@/server/handover";
import { markRead } from "@/server/notices";
import { addMember, inviteClient, inviteMember, newLink, removeMember, setRemoved, setSwitch } from "@/server/people";
import { addRequirement } from "@/server/requirements";
import { setStorageLimit } from "@/server/room";
import { clearSessionCookie, currentViewer, sessionToken, setSessionCookie } from "@/server/session";
import { commentOnTask, createTask, deleteTask, moveTask, updateTask } from "@/server/tasks";
import { addItem, deleteItem, letIn, openSecret, saveRecovery, saveVaultPassword, setUpVault, startAgain, startVault, updateItem } from "@/server/vault";
import { archiveWorkspace, createWorkspace, setCall, setStage, setWaiting, updateDetails } from "@/server/workspaces";

export type Result = { error?: string; link?: string; emailed?: string; notEmailed?: string; goTo?: string; sealed?: string };

const get = (form: FormData, name: string) => String(form.get(name) ?? "");
const fields = (form: FormData) => Object.fromEntries([...form.entries()].filter(([key]) => !key.startsWith("$")));

/** Signs the person in, runs the change, refreshes what they see, and turns problems into plain messages. */
async function change(run: (viewer: Viewer) => Promise<Result | void>): Promise<Result> {
  const viewer = await currentViewer();
  if (!viewer) redirect("/sign-in");
  const result = await explain(() => run(viewer));
  if (!result.error) revalidatePath("/", "layout");
  return result;
}

async function explain(run: () => Promise<Result | void>): Promise<Result> {
  try {
    return (await run()) ?? {};
  } catch (error) {
    if (error instanceof UserError) return { error: error.message };
    if (error instanceof NotFoundError) return { error: "This is no longer available. Reload the page to see what changed." };
    throw error;
  }
}

/** Where a link to choose a password points. On the real website never the address in the request, which anyone can make up. */
async function linkMaker(): Promise<(token: string) => string> {
  const host = (await headers()).get("host");
  needsSetting("APP_URL");
  return (token) => `${process.env.NODE_ENV === "production" ? appUrl() : `http://${host}`}/invite/${token}`;
}

/** Emails the link if email is set up. The owner always gets it to copy too. */
async function inviteLink(viewer: Viewer, token: string): Promise<Result> {
  const link = (await linkMaker())(token);
  return { link, ...(await emailInvite(viewer, token, link)) };
}

export async function signInAction(form: FormData): Promise<Result> {
  const result = await explain(async () => { await setSessionCookie(await signIn(get(form, "email"), get(form, "password"))); });
  if (!result.error) redirect(samePlace(get(form, "to")));
  return result;
}

/** Answers the same way for every address, and sends the email afterwards, so even the time it takes says nothing. */
export async function forgotAction(form: FormData): Promise<Result> {
  const email = get(form, "email");
  const result = await explain(() => countReset(email));
  if (result.error) return result;
  const urlFor = await linkMaker();
  after(() => emailReset(email, urlFor));
  redirect("/forgot?sent=yes");
}

export async function acceptInviteAction(form: FormData): Promise<Result> {
  const result = await explain(async () => { await setSessionCookie(await acceptInvite(get(form, "token"), get(form, "password"))); });
  if (!result.error) redirect("/");
  return result;
}

export async function signOutAction(): Promise<void> {
  const token = await sessionToken();
  if (token) await signOut(token);
  await clearSessionCookie();
}

export const createWorkspaceAction = async (form: FormData) => change(async (viewer) => {
  const { id, inviteToken } = await createWorkspace(viewer, fields(form));
  return { goTo: `/w/${id}/details`, ...(inviteToken ? await inviteLink(viewer, inviteToken) : {}) };
});
export const updateDetailsAction = async (form: FormData) => change((viewer) => updateDetails(viewer, get(form, "workspaceId"), fields(form)));
export const setStageAction = async (workspaceId: string, stage: string) => change((viewer) => setStage(viewer, workspaceId, stage));
export const setWaitingAction = async (form: FormData) => change((viewer) => setWaiting(viewer, get(form, "workspaceId"), get(form, "waitingFor")));
export const setCallAction = async (form: FormData) => change((viewer) => setCall(viewer, get(form, "workspaceId"), fields(form)));
export const archiveWorkspaceAction = async (form: FormData) => change(async (viewer) => {
  await archiveWorkspace(viewer, get(form, "workspaceId"));
  return { goTo: "/week" };
});

const taskFields = (form: FormData) => ({ ...fields(form), assignees: form.getAll("assignees").map(String) });
export const createTaskAction = async (form: FormData) => change(async (viewer) => { await createTask(viewer, get(form, "workspaceId"), taskFields(form)); });
export const updateTaskAction = async (form: FormData) => change((viewer) => updateTask(viewer, get(form, "taskId"), taskFields(form)));
export const moveTaskAction = async (taskId: string, status: string) => change((viewer) => moveTask(viewer, taskId, status));
export const deleteTaskAction = async (form: FormData) => change(async (viewer) => {
  await deleteTask(viewer, get(form, "taskId"));
  return { goTo: `/w/${get(form, "workspaceId")}/tasks` };
});
export const commentOnTaskAction = async (form: FormData) => change((viewer) => commentOnTask(viewer, get(form, "id"), get(form, "body")));

export const commentOnDocumentAction = async (form: FormData) => change((viewer) => commentOnDocument(viewer, get(form, "id"), get(form, "body")));
export const deleteDocumentAction = async (form: FormData) => change(async (viewer) => {
  await deleteDocument(viewer, get(form, "documentId"));
  return { goTo: `/w/${get(form, "workspaceId")}/documents` };
});

export const setStorageLimitAction = async (form: FormData) => change((viewer) => setStorageLimit(viewer, get(form, "workspaceId"), get(form, "limit")));

export const addRequirementAction = async (form: FormData) => change((viewer) => addRequirement(viewer, get(form, "workspaceId"), get(form, "body")));

export const inviteClientAction = async (form: FormData) => change(async (viewer) => inviteLink(viewer, await inviteClient(viewer, get(form, "workspaceId"), get(form, "email"))));
export const inviteMemberAction = async (form: FormData) => change(async (viewer) => inviteLink(viewer, await inviteMember(viewer, fields(form), get(form, "workspaceId") || undefined)));
export const newLinkAction = async (form: FormData) => change(async (viewer) => inviteLink(viewer, await newLink(viewer, get(form, "userId"))));
export const addMemberAction = async (form: FormData) => change((viewer) => addMember(viewer, get(form, "workspaceId"), get(form, "userId")));
export const removeMemberAction = async (form: FormData) => change((viewer) => removeMember(viewer, get(form, "workspaceId"), get(form, "userId")));
export const setSwitchAction = async (workspaceId: string, userId: string, section: string, on: boolean) => change((viewer) => setSwitch(viewer, workspaceId, userId, section as Section, on));
export const setRemovedAction = async (form: FormData) => change((viewer) => setRemoved(viewer, get(form, "userId"), get(form, "removed") === "yes"));

// The vault. The browser seals everything before calling these, so only scrambled text passes through here.
export const setUpVaultAction = async (keys: unknown) => change((viewer) => setUpVault(viewer, keys));
export const saveVaultPasswordAction = async (keys: unknown) => change((viewer) => saveVaultPassword(viewer, keys));
export const saveRecoveryAction = async (recovery: unknown) => change((viewer) => saveRecovery(viewer, recovery));
export const startAgainAction = async () => change((viewer) => startAgain(viewer));
export const startVaultAction = async (workspaceId: string, shares: unknown) => change((viewer) => startVault(viewer, workspaceId, shares));
export const letInAction = async (workspaceId: string, share: unknown) => change((viewer) => letIn(viewer, workspaceId, share));
export const addItemAction = async (workspaceId: string, item: unknown) => change((viewer) => addItem(viewer, workspaceId, item));
export const updateItemAction = async (workspaceId: string, itemId: string, label: unknown, secret?: unknown) => change((viewer) => updateItem(viewer, workspaceId, itemId, label, secret));
export const deleteItemAction = async (form: FormData) => change((viewer) => deleteItem(viewer, get(form, "workspaceId"), get(form, "itemId")));
export const openSecretAction = async (workspaceId: string, itemId: string) => change(async (viewer) => ({ sealed: await openSecret(viewer, workspaceId, itemId) }));
export const closeVaultAction = async (form: FormData) => change((viewer) => setSwitch(viewer, get(form, "workspaceId"), get(form, "userId"), "vault", false));

export const offerOwnershipAction = async (form: FormData) => change((viewer) => offerOwnership(viewer, get(form, "userId")));
export const cancelHandoverAction = async () => change((viewer) => cancelHandover(viewer));
export const acceptOwnershipAction = async (keys: unknown) => change((viewer) => acceptOwnership(viewer, keys));
export const finishHandoverAction = async (password: string, shares: unknown) => change((viewer) => finishHandover(viewer, password, shares));

export const clockInAction = async () => change((viewer) => clockIn(viewer));
export const clockOutAction = async () => change((viewer) => clockOut(viewer));
export const setShiftAction = async (form: FormData) => change((viewer) => setShift(viewer, get(form, "userId"), get(form, "remove") ? null : { ...fields(form), days: form.getAll("days") }));
export const setDayAction = async (form: FormData) => change((viewer) => setDay(viewer, get(form, "userId"), get(form, "day"), get(form, "result")));

export const setMailAction = async (kind: "work" | "attendance", on: boolean) => change((viewer) => setMail(viewer, kind, on === true));
export const sendTestAction = async () => change((viewer) => sendTest(viewer));

export const markReadAction = async (id?: string) => change((viewer) => markRead(viewer, id));
