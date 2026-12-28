import type {
  Buyer,
  CreateOrderRequestInput,
  CreateOrderRequestResponse,
  MarketplaceListing,
  SimulatePaymentInput,
  Transaction,
} from "@/types/database";

export interface BuyerTransactionView {
  transaction: Transaction;
  farmerName: string;
  farmLocation: string;
  farmerContactNumber: string | null;
  listingStatus: MarketplaceListing["Status"] | null;
}

export interface OrderDetailView {
  transaction: Transaction;
  listing: MarketplaceListing | null;
  farmer: {
    FarmerID: string;
    FullName: string;
    FarmLocation: string;
    ContactNumber: string | null;
  } | null;
}

export interface UpsertBuyerProfileInput {
  FullName: string;
  ContactNumber: string;
  Location: string;
}

export interface SimulatePaymentResponse {
  success: boolean;
  outcome: SimulatePaymentInput["outcome"];
  transaction: Transaction;
  autoDeclinedCount: number;
}

export class BuyerApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "BuyerApiError";
    this.status = status;
  }
}

async function apiFetch<T>(
  url: string,
  idToken: string,
  init: RequestInit = {}
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${idToken}`);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(url, {
    ...init,
    headers,
    cache: "no-store",
  });

  const data = (await res.json().catch(() => null)) as
    | (T & { error?: string })
    | null;

  if (!res.ok) {
    throw new BuyerApiError(
      res.status,
      data?.error || `Request failed (${res.status}).`
    );
  }

  if (!data) {
    throw new BuyerApiError(500, "Empty response received from server.");
  }

  return data;
}

export async function fetchBuyerProfile(
  idToken: string
): Promise<Buyer | null> {
  const res = await apiFetch<{ success: boolean; buyer: Buyer | null }>(
    "/api/buyers/profile",
    idToken
  );
  return res.buyer ?? null;
}

export async function saveBuyerProfile(
  idToken: string,
  input: UpsertBuyerProfileInput
): Promise<Buyer> {
  const res = await apiFetch<{ success: boolean; buyer: Buyer }>(
    "/api/buyers/profile",
    idToken,
    {
      method: "PUT",
      body: JSON.stringify(input),
    }
  );
  return res.buyer;
}

export async function submitOrderRequest(
  idToken: string,
  input: CreateOrderRequestInput
): Promise<CreateOrderRequestResponse> {
  return apiFetch<CreateOrderRequestResponse>("/api/orders/request", idToken, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function fetchMyRequests(
  idToken: string
): Promise<BuyerTransactionView[]> {
  const res = await apiFetch<{
    success: boolean;
    requests: BuyerTransactionView[];
  }>("/api/orders/my-requests", idToken);
  return res.requests ?? [];
}

export async function fetchOrderDetail(
  idToken: string,
  transactionId: string
): Promise<OrderDetailView> {
  return apiFetch<OrderDetailView>(
    `/api/orders/${encodeURIComponent(transactionId)}`,
    idToken
  );
}

export async function simulateGcashPayment(
  idToken: string,
  input: Omit<SimulatePaymentInput, "provider">
): Promise<SimulatePaymentResponse> {
  const payload: SimulatePaymentInput = {
    ...input,
    provider: "simulated_gcash",
  };
  return apiFetch<SimulatePaymentResponse>("/api/payments/simulate", idToken, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}