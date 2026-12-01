import { NextResponse } from "next/server";
import { protectedResourceMetadata } from "@/server/mcp/oauth";
export const dynamic = "force-dynamic";
export function GET() { return NextResponse.json(protectedResourceMetadata()); }
