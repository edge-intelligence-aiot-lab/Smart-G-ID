import { NextRequest, NextResponse } from "next/server";
import { getOrderDetailForUser } from "@/lib/orderEngine";
import { handleApiError, requireAuth } from "@/lib/serverAuth";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireAuth(req);
    const { id } = await context.params;
    const detail = await getOrderDetailForUser(user.uid, id);
    return NextResponse.json({ success: true, ...detail });
  } catch (err) {
    return handleApiError(err);
  }
}