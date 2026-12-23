import { NextRequest, NextResponse } from "next/server";
import { createOrderRequest } from "@/lib/orderEngine";
import { handleApiError, parseJsonBody, requireAuth } from "@/lib/serverAuth";
import { CreateOrderRequestInput } from "@/types/database";

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth(req);
    const body = await parseJsonBody<CreateOrderRequestInput>(req);
    const result = await createOrderRequest(user.uid, body);
    return NextResponse.json(result, {
      status: result.alreadyRequested ? 200 : 201,
    });
  } catch (err) {
    return handleApiError(err);
  }
}