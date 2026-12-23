import Link from "next/link";
import { button } from "@/components/ui";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-md px-6 py-24">
      <h1 className="text-2xl">You can’t open this page</h1>
      <p className="mt-2 mb-6 text-soft">It may have been removed, or you may not have access to it. If you need it, ask the person who runs the workspace.</p>
      <Link href="/" className={button("primary")}>Go to my page</Link>
    </main>
  );
}
