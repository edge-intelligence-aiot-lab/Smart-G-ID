"use client";

import React from "react";
import type { TransactionStatus } from "@/types/database";

const STATUS_META: Record<
  TransactionStatus,
  { label: string; className: string }
> = {
  requested: {
    label: "Requested",
    className: "bg-amber-50 text-amber-800 border-amber-200",
  },
  awaiting_payment: {
    label: "Awaiting GCash",
    className: "bg-blue-50 text-blue-700 border-blue-200",
  },
  paid: {
    label: "Paid via GCash",
    className: "bg-emerald-50 text-emerald-700 border-emerald-200",
  },
  completed: {
    label: "Completed",
    className: "bg-teal-50 text-teal-700 border-teal-200",
  },
  declined: {
    label: "Declined",
    className: "bg-rose-50 text-rose-700 border-rose-200",
  },
  cancelled: {
    label: "Cancelled",
    className: "bg-gray-100 text-gray-600 border-gray-200",
  },
  expired: {
    label: "Expired",
    className: "bg-gray-100 text-gray-600 border-gray-200",
  },
};

export function OrderStatusBadge({ status }: { status: TransactionStatus }) {
  const meta = STATUS_META[status] ?? {
    label: status,
    className: "bg-gray-100 text-gray-700 border-gray-200",
  };

  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border whitespace-nowrap ${meta.className}`}
    >
      {meta.label}
    </span>
  );
}