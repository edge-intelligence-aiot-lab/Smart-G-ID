import { NextRequest, NextResponse } from "next/server";
import { completeOrder } from "@/lib/orderEngine";
import { handleApiError, requireAuth } from "@/lib/serverAuth";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireAuth(req);
    const { id } = await context.params;
    const transaction = await completeOrder(user.uid, id);
    return NextResponse.json({ success: true, transaction });
  } catch (err) {
    return handleApiError(err);
  }
}