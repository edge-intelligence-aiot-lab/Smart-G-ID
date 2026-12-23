import { NextRequest, NextResponse } from "next/server";
import { approveOrder } from "@/lib/orderEngine";
import { handleApiError, parseJsonBody, requireAuth } from "@/lib/serverAuth";
import { ApproveOrderInput } from "@/types/database";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireAuth(req);
    const { id } = await context.params;
    const body = await parseJsonBody<ApproveOrderInput>(req).catch(
      () => ({} as ApproveOrderInput)
    );
    const transaction = await approveOrder(user.uid, id, body);
    return NextResponse.json({ success: true, transaction });
  } catch (err) {
    return handleApiError(err);
  }
}