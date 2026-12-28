import { NextRequest, NextResponse } from "next/server";
import {
  getBuyerProfile,
  upsertBuyerProfile,
  UpsertBuyerProfileInput,
} from "@/lib/orderEngine";
import { handleApiError, parseJsonBody, requireAuth } from "@/lib/serverAuth";

export async function GET(req: NextRequest) {
  try {
    const user = await requireAuth(req);
    const buyer = await getBuyerProfile(user.uid);
    return NextResponse.json({ success: true, buyer });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const user = await requireAuth(req);
    const body = await parseJsonBody<UpsertBuyerProfileInput>(req);
    const buyer = await upsertBuyerProfile(user.uid, user.email, body);
    return NextResponse.json({ success: true, buyer });
  } catch (err) {
    return handleApiError(err);
  }
}