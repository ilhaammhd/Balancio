import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatCurrency(
  amount: number | string | null | undefined,
  currencyCode = "INR",
): string {
  const numeric =
    typeof amount === "string" ? Number.parseFloat(amount) : (amount ?? 0);
  const safeValue = Number.isFinite(numeric) ? numeric : 0;

  try {
    return new Intl.NumberFormat(currencyCode === "INR" ? "en-IN" : "en-US", {
      style: "currency",
      currency: currencyCode,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(safeValue);
  } catch {
    return `${currencyCode} ${safeValue.toFixed(2)}`;
  }
}

