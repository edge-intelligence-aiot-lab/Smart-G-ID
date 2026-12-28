import { NextRequest, NextResponse } from "next/server";
import { getBuyerTransactions } from "@/lib/orderEngine";
import { handleApiError, requireAuth } from "@/lib/serverAuth";

export async function GET(req: NextRequest) {
  try {
    const user = await requireAuth(req);
    const requests = await getBuyerTransactions(user.uid);
    return NextResponse.json({ success: true, requests });
  } catch (err) {
    return handleApiError(err);
  }
}