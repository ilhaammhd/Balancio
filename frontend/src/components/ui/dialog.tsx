"use client";

import * as React from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  className?: string;
}

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  className,
}: DialogProps) {
  React.useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onOpenChange(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onOpenChange]);

  if (!open) return null;

  return (
    <div
      className="absolute inset-0 z-50 flex items-end justify-center p-0"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dialog-title"
    >
      <div
        className="absolute inset-0 bg-black/45 backdrop-blur-[2px] transition-opacity"
        onClick={() => onOpenChange(false)}
      />
      <div
        className={cn(
          "liquid-glass relative z-10 flex max-h-[90%] w-full flex-col overflow-hidden rounded-t-3xl text-foreground shadow-2xl transition-all duration-200",
          className,
        )}
      >
        <div className="shrink-0 border-b border-border px-5 pb-3.5 pt-3">
          <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-foreground/20" />
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2
                id="dialog-title"
                className="text-base font-bold tracking-tight text-foreground"
              >
                {title}
              </h2>
              {description && (
                <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                  {description}
                </p>
              )}
            </div>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 shrink-0 rounded-full bg-secondary/70"
              onClick={() => onOpenChange(false)}
              aria-label="Close dialog"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          {children}
        </div>
      </div>
    </div>
  );
}
