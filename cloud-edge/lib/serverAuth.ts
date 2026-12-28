import { NextRequest, NextResponse } from "next/server";
import { getAuth } from "firebase-admin/auth";
import "@/lib/firebaseAdmin";

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export interface AuthenticatedUser {
  uid: string;
  email: string;
}

/**
 * Verifies the Firebase ID token from the `Authorization: Bearer <token>` header.
 */
export async function requireAuth(
  req: NextRequest
): Promise<AuthenticatedUser> {
  const authHeader = req.headers.get("authorization") || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);

  if (!match || !match[1]) {
    throw new ApiError(401, "Missing or invalid Authorization header.");
  }

  try {
    const decoded = await getAuth().verifyIdToken(match[1].trim());
    return {
      uid: decoded.uid,
      email: decoded.email || "",
    };
  } catch (err) {
    console.warn("Firebase ID token verification failed:", err);
    throw new ApiError(401, "Invalid or expired authentication token.");
  }
}

/**
 * Parses a JSON request body and throws a 400 ApiError on malformed JSON.
 */
export async function parseJsonBody<T = Record<string, unknown>>(
  req: NextRequest
): Promise<T> {
  try {
    const body = await req.json();
    if (!body || typeof body !== "object") {
      throw new ApiError(400, "Request body must be a JSON object.");
    }
    return body as T;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(400, "Invalid JSON request body.");
  }
}

/**
 * Formats ApiError and unexpected server errors into a consistent JSON response.
 */
export function handleApiError(err: unknown): NextResponse {
  if (err instanceof ApiError) {
    return NextResponse.json(
      { success: false, error: err.message },
      { status: err.status }
    );
  }

  console.error("Unhandled API error:", err);
  const message =
    err instanceof Error ? err.message : "Internal server error.";
  return NextResponse.json(
    { success: false, error: message },
    { status: 500 }
  );
}

/**
 * Recursively converts Firestore Timestamps and Dates into plain ISO strings
 * so documents can safely cross Next.js Server Action and JSON boundaries.
 */
export function sanitizeFirestoreDoc<T>(data: unknown): T {
  const convert = (value: unknown): unknown => {
    if (value === null || value === undefined) return value;

    if (value instanceof Date) {
      return value.toISOString();
    }

    if (typeof value === "object") {
      const maybeTimestamp = value as { toDate?: () => Date };
      if (typeof maybeTimestamp.toDate === "function") {
        return maybeTimestamp.toDate().toISOString();
      }

      if (Array.isArray(value)) {
        return value.map(convert);
      }

      const out: Record<string, unknown> = {};
      for (const [key, entry] of Object.entries(
        value as Record<string, unknown>
      )) {
        if (entry !== undefined) {
          out[key] = convert(entry);
        }
      }
      return out;
    }

    return value;
  };

  return convert(data) as T;
}