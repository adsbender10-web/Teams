import type { Metadata } from "next";
import { MailSettings } from "@/components/mail-settings";
import { mailSettings } from "@/server/emails";
import { ownerName } from "@/server/people";
import { clientWorkspace } from "../../client";

export const metadata: Metadata = { title: "Email settings" };

export default async function ClientSettings() {
  const { viewer } = await clientWorkspace();
  const [settings, owner] = await Promise.all([mailSettings(viewer), ownerName(viewer)]);
  return (
    <div className="mx-auto w-full max-w-2xl px-5 py-9">
      <h1 className="text-[1.625rem]">Emails you get</h1>
      <MailSettings settings={settings} role="client" owner={owner} />
    </div>
  );
}
