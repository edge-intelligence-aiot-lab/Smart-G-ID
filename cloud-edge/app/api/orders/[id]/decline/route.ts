import { NextRequest, NextResponse } from "next/server";
import { declineOrder } from "@/lib/orderEngine";
import { handleApiError, parseJsonBody, requireAuth } from "@/lib/serverAuth";
import { DeclineOrderInput } from "@/types/database";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireAuth(req);
    const { id } = await context.params;
    const body = await parseJsonBody<DeclineOrderInput>(req).catch(
      () => ({} as DeclineOrderInput)
    );
    const transaction = await declineOrder(user.uid, id, body);
    return NextResponse.json({ success: true, transaction });
  } catch (err) {
    return handleApiError(err);
  }
}