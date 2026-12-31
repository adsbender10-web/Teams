import type { Metadata } from "next";
import { Account } from "@/components/account";
import { MailSettings } from "@/components/mail-settings";
import { PushSettings } from "@/components/push";
import { mailSettings } from "@/server/emails";
import { ownerName } from "@/server/people";
import { clientOrLead } from "../../client";

export const metadata: Metadata = { title: "Settings" };

export default async function ClientSettings() {
  const { viewer } = await clientOrLead();
  const [settings, owner] = await Promise.all([mailSettings(viewer), ownerName(viewer)]);
  return (
    <div className="mx-auto w-full max-w-2xl px-5 py-9">
      <h1 className="mb-7 text-[2rem] sm:text-[2.5rem]">Settings</h1>
      <Account viewer={viewer} owner={owner} />
      <h2 className="mt-11 text-lg">Emails you get</h2>
      <MailSettings settings={settings} role="client" owner={owner} />
      <h2 className="mt-11 text-lg">Notifications</h2>
      <PushSettings userId={viewer.id} about="News about your project, on your phone or computer within about a minute. Switch it on once on each device." />
    </div>
  );
}
