"use client";

import * as React from "react";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";

export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return (
      <Button
        variant="outline"
        size="sm"
        className="h-8 gap-2 rounded-full px-3 text-xs font-medium"
        aria-label="Toggle theme"
      >
        <Sun className="h-3.5 w-3.5 opacity-50" />
        <span>Theme</span>
      </Button>
    );
  }

  const isDark = resolvedTheme === "dark";
  const nextTheme = isDark ? "light" : "dark";

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-8 gap-2 rounded-full px-3 text-xs font-medium"
      onClick={() => {
        setTheme(nextTheme);
        void api.updateProfile({ theme: nextTheme }).catch(() => {});
      }}
      aria-label={`Switch to ${nextTheme} mode`}
    >
      {isDark ? (
        <>
          <Sun className="h-3.5 w-3.5 text-foreground" />
          <span>Light</span>
        </>
      ) : (
        <>
          <Moon className="h-3.5 w-3.5 text-foreground" />
          <span>Dark</span>
        </>
      )}
    </Button>
  );
}
