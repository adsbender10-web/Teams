"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import type { Section } from "@/lib/labels";
import { deviceName } from "@/lib/device";
import { appUrl, needsSetting, samePlace } from "@/lib/hosted";
import { acceptInvite, countReset, readInvite, signIn, signOut, type Viewer, type Visitor } from "@/server/accounts";
import { removeLogo, saveLogo } from "@/server/brand";
import { addHoliday, clockIn, clockOut, removeHoliday, setDay, setShift, setTimes } from "@/server/attendance";
import type { Kind } from "@/lib/billing";
import { acceptQuotation, addPayment, cancelBill, copyBill, createLead, declineQuotation, deleteDraft, makeClient, removePayment, saveBillingDetails, saveBuyer, saveDraft, sendBill, setReminders } from "@/server/billing";
import { commentOnDocument, deleteDocument } from "@/server/documents";
import { emailInvite, emailPasswordChanged, emailReset, emailSignUp, sendTest, setMail, type MailKind } from "@/server/emails";
import { NotFoundError, UserError } from "@/server/errors";
import { acceptOwnership, cancelHandover, finishHandover, offerOwnership } from "@/server/handover";
import { markRead } from "@/server/notices";
import { addMember, editPerson, inviteClient, inviteMember, newLink, removeMember, setRemoved, setSwitch } from "@/server/people";
import { changeName, changeOwnEmail, changePassword, renameAgency, signOutOthers } from "@/server/profile";
import { saveReportSettings, writeReport } from "@/server/reports";
import { answer, askLeave, askTimes, takeBack } from "@/server/requests";
import { addRequirement } from "@/server/requirements";
import { setStorageLimit } from "@/server/room";
import { clearSessionCookie, currentViewer, rememberAgency, sessionToken, setSessionCookie } from "@/server/session";
import { askToSignUp, finishSignUp } from "@/server/sign-up";
import { setPaused, setSignUps } from "@/server/site";
import { commentOnTask, createTask, deleteTask, moveTask, updateTask } from "@/server/tasks";
import { addItem, deleteItem, letIn, openSecret, saveRecovery, saveVaultPassword, setUpVault, startAgain, startVault, updateItem } from "@/server/vault";
import { archiveWorkspace, createWorkspace, reopenWorkspace, setCall, setStage, setWaiting, updateDetails } from "@/server/workspaces";

export type Result = { error?: string; link?: string; emailed?: string; notEmailed?: string; goTo?: string; sealed?: string };

const get = (form: FormData, name: string) => String(form.get(name) ?? "");
const fields = (form: FormData) => Object.fromEntries([...form.entries()].filter(([key]) => !key.startsWith("$")));

/** Signs the person in, runs the change, refreshes what they see, and turns problems into plain messages. */
async function change(run: (viewer: Viewer) => Promise<Result | void>): Promise<Result> {
  const viewer = await currentViewer();
  if (!viewer) redirect("/sign-in");
  const result = await explain(() => run(viewer));
  // A link is shown only once. Refreshing now could take the window showing it away, so that waits until it's closed.
  if (!result.error && !result.link) revalidatePath("/", "layout");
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
async function linkMaker(page = "invite"): Promise<(token: string) => string> {
  const host = (await headers()).get("host");
  needsSetting("APP_URL");
  return (token) => `${process.env.NODE_ENV === "production" ? appUrl() : `http://${host}`}/${page}/${token}`;
}

/** Emails the link if email is set up. The owner always gets it to copy too. */
async function inviteLink(viewer: Viewer, token: string): Promise<Result> {
  const link = (await linkMaker())(token);
  return { link, ...(await emailInvite(viewer, token, link)) };
}

/**
 * Who is asking, as far as it can be known. Hosts put the real address in x-real-ip, or last in x-forwarded-for.
 * What stands before that in x-forwarded-for can be made up, so it's never used.
 */
async function visitor(): Promise<Visitor> {
  const all = await headers();
  const ip = all.get("x-real-ip")?.trim() || all.get("x-forwarded-for")?.split(",").at(-1)?.trim();
  return { ip: ip || undefined, device: deviceName(all.get("user-agent")) };
}

export async function signInAction(form: FormData): Promise<Result> {
  const from = await visitor();
  const result = await explain(async () => { await setSessionCookie(await signIn(get(form, "email"), get(form, "password"), from)); });
  if (!result.error) redirect(samePlace(get(form, "to")));
  return result;
}

/** Answers the same way for every address, and sends the email afterwards, so even the time it takes says nothing. */
export async function forgotAction(form: FormData): Promise<Result> {
  const email = get(form, "email");
  const from = await visitor();
  const result = await explain(() => countReset(email, from));
  if (result.error) return result;
  const urlFor = await linkMaker();
  after(() => emailReset(email, urlFor));
  redirect("/forgot?sent=yes");
}

/** Like a forgotten password: the same answer for every address, and the email afterwards. */
export async function signUpAction(form: FormData): Promise<Result> {
  const from = await visitor();
  let email = "";
  const result = await explain(async () => { email = await askToSignUp(get(form, "email"), from); });
  if (result.error) return result;
  const urlFor = await linkMaker("sign-up");
  after(() => emailSignUp(email, urlFor));
  redirect("/sign-up?sent=yes");
}

export async function finishSignUpAction(form: FormData): Promise<Result> {
  const from = await visitor();
  const result = await explain(async () => { await setSessionCookie(await finishSignUp(get(form, "token"), fields(form), from)); });
  if (!result.error) redirect("/");
  return result;
}

export const setSignUpsAction = async (on: boolean) => change((viewer) => setSignUps(viewer, on));
export const setPausedAction = async (form: FormData) => change((viewer) => setPaused(viewer, get(form, "agencyId"), get(form, "paused") === "yes"));

export async function acceptInviteAction(form: FormData): Promise<Result> {
  const from = await visitor();
  const result = await explain(async () => {
    const before = await readInvite(get(form, "token"));
    await setSessionCookie(await acceptInvite(get(form, "token"), get(form, "password"), from));
    if (before?.returning) after(() => emailPasswordChanged(before.email));
  });
  if (!result.error) redirect("/");
  return result;
}

export async function signOutAction(): Promise<void> {
  const [token, viewer] = [await sessionToken(), await currentViewer()];
  if (viewer) await rememberAgency(viewer.orgId); // Their sign-in page keeps the agency’s name and logo.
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
  return { goTo: samePlace(get(form, "back") || "/week") };
});
export const reopenWorkspaceAction = async (form: FormData) => change(async (viewer) => {
  const { lead } = await reopenWorkspace(viewer, get(form, "workspaceId"));
  return { goTo: lead ? "/billing/leads" : `/w/${get(form, "workspaceId")}` };
});

export const changeNameAction = async (form: FormData) => change((viewer) => changeName(viewer, get(form, "name")));
export const saveLogoAction = async (form: FormData) => change((viewer) => saveLogo(viewer, fields(form)));
export const removeLogoAction = async () => change((viewer) => removeLogo(viewer));
export const renameAgencyAction = async (form: FormData) => change((viewer) => renameAgency(viewer, get(form, "name")));
export const changeOwnEmailAction = async (form: FormData) => change((viewer) => changeOwnEmail(viewer, get(form, "password"), get(form, "email")));
export const changePasswordAction = async (form: FormData) => change(async (viewer) => {
  await changePassword(viewer, (await sessionToken())!, get(form, "current"), get(form, "password"));
  after(() => emailPasswordChanged(viewer.email));
});
export const signOutOthersAction = async () => change(async (viewer) => signOutOthers(viewer, (await sessionToken())!));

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
export const editPersonAction = async (form: FormData) => change(async (viewer) => {
  const token = await editPerson(viewer, get(form, "userId"), fields(form));
  return token ? inviteLink(viewer, token) : {};
});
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

// Quotations and invoices.
export const saveBillingDetailsAction = async (form: FormData) => change(async (viewer) => {
  await saveBillingDetails(viewer, fields(form));
  return { goTo: samePlace(get(form, "back") || "/billing") };
});
export const setRemindersAction = async (on: boolean) => change((viewer) => setReminders(viewer, on === true));
export const saveBuyerAction = async (form: FormData) => change((viewer) => saveBuyer(viewer, get(form, "workspaceId"), fields(form)));
export const createLeadAction = async (form: FormData) => change(async (viewer) => ({ goTo: `/billing/new?kind=quotation&for=${await createLead(viewer, fields(form))}` }));
export const makeClientAction = async (form: FormData) => change(async (viewer) => {
  await makeClient(viewer, get(form, "workspaceId"), fields(form));
  return { goTo: `/w/${get(form, "workspaceId")}/people` };
});
export const saveDraftAction = async (form: FormData) => change(async (viewer) => ({ goTo: `/billing/${await saveDraft(viewer, fields(form))}` }));
export const deleteDraftAction = async (form: FormData) => change(async (viewer) => {
  await deleteDraft(viewer, get(form, "id"));
  return { goTo: get(form, "kind") === "quotation" ? "/billing/quotations" : "/billing" };
});
export const copyBillAction = async (form: FormData) => change(async (viewer) => ({ goTo: `/billing/${await copyBill(viewer, get(form, "id"), (get(form, "as") || undefined) as Kind | undefined)}/edit` }));
export const sendBillAction = async (form: FormData) => change(async (viewer) => {
  const { token } = await sendBill(viewer, get(form, "id"), get(form, "email"));
  return token ? inviteLink(viewer, token) : {};
});
export const cancelBillAction = async (form: FormData) => change((viewer) => cancelBill(viewer, get(form, "id"), get(form, "reason")));
export const acceptQuotationAction = async (form: FormData) => change(async (viewer) => {
  const invoice = await acceptQuotation(viewer, get(form, "id"));
  return viewer.role === "client" ? { goTo: `/home/billing/${invoice}` } : {};
});
export const declineQuotationAction = async (form: FormData) => change((viewer) => declineQuotation(viewer, get(form, "id"), get(form, "reason")));
export const addPaymentAction = async (form: FormData) => change((viewer) => addPayment(viewer, get(form, "id"), fields(form)));
export const removePaymentAction = async (form: FormData) => change((viewer) => removePayment(viewer, get(form, "paymentId")));

export const clockInAction = async () => change((viewer) => clockIn(viewer));
export const clockOutAction = async () => change((viewer) => clockOut(viewer));
export const setShiftAction = async (form: FormData) => change((viewer) => setShift(viewer, get(form, "userId"), get(form, "remove") ? null : { ...fields(form), days: form.getAll("days") }));
export const setDayAction = async (form: FormData) => change((viewer) => setDay(viewer, get(form, "userId"), get(form, "day"), get(form, "result")));
const times = (form: FormData) => { const outs = form.getAll("out").map(String); return form.getAll("in").map((it, i) => [String(it), outs[i] ?? ""]); };
export const setTimesAction = async (form: FormData) => change((viewer) => setTimes(viewer, get(form, "userId"), get(form, "day"), times(form)));
export const askTimesAction = async (form: FormData) => change((viewer) => askTimes(viewer, get(form, "day"), times(form), get(form, "reason")));
export const askLeaveAction = async (form: FormData) => change((viewer) => askLeave(viewer, fields(form)));
export const takeBackAction = async (form: FormData) => change((viewer) => takeBack(viewer, get(form, "id")));
export const answerAction = async (form: FormData) => change((viewer) => answer(viewer, get(form, "id"), get(form, "yes") === "yes", get(form, "words")));
export const addHolidayAction = async (form: FormData) => change((viewer) => addHoliday(viewer, fields(form)));
export const removeHolidayAction = async (form: FormData) => change((viewer) => removeHoliday(viewer, get(form, "day")));

export const writeReportAction = async (form: FormData) => change((viewer) => writeReport(viewer, get(form, "day"), fields(form)));
export const saveReportSettingsAction = async (form: FormData) => change((viewer) => saveReportSettings(viewer, fields(form)));

export const setMailAction = async (kind: MailKind, on: boolean) => change((viewer) => setMail(viewer, kind, on === true));
export const sendTestAction = async () => change((viewer) => sendTest(viewer));

export const markReadAction = async (id?: string) => change((viewer) => markRead(viewer, id));
