import type { Metadata } from "next";
import { Account } from "@/components/account";
import { AgencySettings } from "@/components/agency-settings";
import { MailSettings } from "@/components/mail-settings";
import { PushSettings } from "@/components/push";
import { mailSettings } from "@/server/emails";
import { ownerName } from "@/server/people";
import { requireTeam } from "@/server/session";

export const metadata: Metadata = { title: "Settings" };

export default async function Settings() {
  const viewer = await requireTeam();
  const [settings, owner] = await Promise.all([mailSettings(viewer), ownerName(viewer)]);
  return (
    <div className="max-w-2xl px-5 py-7 lg:px-9">
      <h1 className="mb-7 text-[2rem] sm:text-[2.5rem]">Settings</h1>
      <Account viewer={viewer} owner={owner} />
      <h2 className="mt-11 text-lg">Emails you get</h2>
      <MailSettings settings={settings} role={viewer.role} owner="" />
      <h2 className="mt-11 text-lg">Notifications</h2>
      <PushSettings userId={viewer.id} about="Everything that reaches your inbox, on your phone or computer within about a minute. Switch it on once on each device." />
      {viewer.role === "owner" && <AgencySettings viewer={viewer} />}
    </div>
  );
}
