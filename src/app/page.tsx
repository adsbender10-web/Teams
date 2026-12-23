import { redirect } from "next/navigation";
import { currentViewer } from "@/server/session";

export default async function Start() {
  const viewer = await currentViewer();
  redirect(!viewer ? "/sign-in" : viewer.role === "client" ? "/home" : "/week");
}
