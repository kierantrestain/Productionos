import { requirePageContext } from "@/server/auth/request";
import { myWork } from "@/server/hub/hub";
import { MyWorkView } from "@/components/hub/my-work";
import { listNotifications } from "@/server/platform/reports";

export const metadata = { title: "My work" };
export default async function MyWorkPage() {
  const ctx = await requirePageContext();
  const [w, n] = await Promise.all([myWork(ctx), listNotifications(ctx, { limit: 20 })]);
  return <MyWorkView name={ctx.name.split(" ")[0]} data={w} notifications={n} />;
}
