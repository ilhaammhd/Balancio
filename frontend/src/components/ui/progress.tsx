import * as React from "react";
import { cn } from "@/lib/utils";

interface ProgressProps {
  value: number;
  indicatorClassName?: string;
  className?: string;
}

export function Progress({
  value,
  indicatorClassName,
  className,
}: ProgressProps) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  return (
    <div
      className={cn(
        "h-2 w-full overflow-hidden rounded-full bg-secondary",
        className,
      )}
    >
      <div
        className={cn(
          "h-full rounded-full bg-primary transition-all duration-300",
          indicatorClassName,
        )}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}

