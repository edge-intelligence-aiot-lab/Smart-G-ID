import { NextRequest, NextResponse } from "next/server";
import { processSimulatedPayment } from "@/lib/orderEngine";
import { handleApiError, parseJsonBody, requireAuth } from "@/lib/serverAuth";
import { SimulatePaymentInput } from "@/types/database";

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth(req);
    const body = await parseJsonBody<SimulatePaymentInput>(req);
    const result = await processSimulatedPayment(user.uid, body);
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}