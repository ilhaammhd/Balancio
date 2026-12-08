import * as React from "react";
import { cn } from "@/lib/utils";

interface BrandLogoProps {
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<BrandLogoProps["size"]>, string> = {
  xs: "h-5 w-5 rounded-md",
  sm: "h-8 w-8 rounded-lg",
  md: "h-9 w-9 rounded-xl",
  lg: "h-12 w-12 rounded-2xl",
};

export function BrandLogo({ size = "md", className }: BrandLogoProps) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/icons/logo.png?v=2"
      alt="Balancio"
      width={64}
      height={64}
      className={cn(
        "shrink-0 select-none object-contain shadow-sm ring-1 ring-white/10",
        SIZE_CLASSES[size],
        className,
      )}
    />
  );
}
