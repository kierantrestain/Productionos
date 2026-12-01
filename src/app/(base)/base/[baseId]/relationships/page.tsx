import { loadBaseMeta } from "../load";
import { relationshipGraph } from "@/server/platform/relations";
import { RelationshipDesigner } from "@/components/platform/relationship-designer";
import { BaseHeader } from "@/components/platform/base-header";

export const metadata = { title: "Relationships · Bang On OS" };
export default async function RelationshipsPage({ params }: { params: Promise<{ baseId: string }> }) {
  const { baseId } = await params;
  const { ctx, ...meta } = await loadBaseMeta(baseId);
  const graph = await relationshipGraph(ctx, baseId);
  return (
    <div className="p-base">
      <BaseHeader base={meta.base} role={meta.role} active="relationships" />
      <RelationshipDesigner baseId={baseId} graph={graph} canEdit={meta.canEdit} />
    </div>
  );
}
