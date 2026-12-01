import { NextResponse } from "next/server";
import { handleEditChat } from "@/lib/ads/edit-chat-server";
import { adsErrorResponse } from "@/lib/ads/workspace";

/**
 * Turn one sentence ("make the headline say Fresh bread every morning") into a proposed edit.
 * Body {message} up to 500 characters. Answers {ok:true, patch, summary} or {ok:false, message}; it never queues or
 * applies anything: the panel shows the summary and the customer confirms through POST .../edit. Paid workspaces only.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const result = await handleEditChat(id, await request.json().catch(() => null));
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
