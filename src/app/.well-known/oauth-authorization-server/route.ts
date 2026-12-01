import { NextResponse } from "next/server";
import { authorizationServerMetadata } from "@/server/mcp/oauth";
export const dynamic = "force-dynamic";
export function GET() { return NextResponse.json(authorizationServerMetadata()); }
