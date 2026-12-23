import type { Metadata } from "next";
import { MailSettings } from "@/components/mail-settings";
import { mailSettings } from "@/server/emails";
import { requireTeam } from "@/server/session";

export const metadata: Metadata = { title: "Email settings" };

export default async function Settings() {
  const viewer = await requireTeam();
  return (
    <div className="max-w-2xl px-5 py-7 lg:px-9">
      <h1 className="text-[1.625rem]">Emails you get</h1>
      <MailSettings settings={await mailSettings(viewer)} role={viewer.role} owner="" />
    </div>
  );
}
