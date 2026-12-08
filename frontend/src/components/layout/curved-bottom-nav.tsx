"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BarChart3, Bot, Home, Plus, User } from "lucide-react";
import { cn } from "@/lib/utils";

interface CurvedBottomNavProps {
  aiOpen: boolean;
  txModalOpen: boolean;
  onAddTransaction: () => void;
  onNavigateTab?: () => void;
}

interface TabDef {
  key: string;
  label: string;
  ariaLabel: string;
  href?: string;
  onClick?: () => void;
  icon: React.ComponentType<{ className?: string }>;
}

const TOP_OFFSET = 18;
const BAR_HEIGHT = 64;
const SVG_HEIGHT = TOP_OFFSET + BAR_HEIGHT; // 82
const CORNER_R = 20;
const SIDE_PAD = 18;
const NOTCH_HALF_W = 37;
const NOTCH_DEPTH = 33;
const ORB_SIZE = 46;

function buildNotchedBarPath(width: number, cx: number): string {
  const w = Math.max(260, width);
  const top = TOP_OFFSET;
  const bottom = SVG_HEIGHT - 1;
  const r = CORNER_R;

  const nLeft = Math.max(r, cx - NOTCH_HALF_W);
  const nRight = Math.min(w - r, cx + NOTCH_HALF_W);
  const dipY = top + NOTCH_DEPTH;

  return [
    `M 1 ${top + r}`,
    `Q 1 ${top} ${1 + r} ${top}`,
    `L ${nLeft.toFixed(2)} ${top}`,
    `C ${(nLeft + 10).toFixed(2)} ${top}, ${(cx - 26).toFixed(2)} ${dipY}, ${cx.toFixed(2)} ${dipY}`,
    `C ${(cx + 26).toFixed(2)} ${dipY}, ${(nRight - 10).toFixed(2)} ${top}, ${nRight.toFixed(2)} ${top}`,
    `L ${(w - 1 - r).toFixed(2)} ${top}`,
    `Q ${w - 1} ${top} ${w - 1} ${top + r}`,
    `L ${w - 1} ${bottom - r}`,
    `Q ${w - 1} ${bottom} ${w - 1 - r} ${bottom}`,
    `L ${1 + r} ${bottom}`,
    `Q 1 ${bottom} 1 ${bottom - r}`,
    "Z",
  ].join(" ");
}

export function CurvedBottomNav({
  aiOpen,
  txModalOpen,
  onAddTransaction,
  onNavigateTab,
}: CurvedBottomNavProps) {
  const pathname = usePathname();
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = React.useState(376);

  const activeIndex = React.useMemo(() => {
    if (txModalOpen) return 2;
    if (aiOpen || pathname.startsWith("/ai")) return 3;
    if (pathname.startsWith("/settings") || pathname.startsWith("/auth")) {
      return 4;
    }
    if (
      pathname.startsWith("/analytics") ||
      pathname.startsWith("/reports") ||
      pathname.startsWith("/budgets")
    ) {
      return 1;
    }
    return 0;
  }, [pathname, aiOpen, txModalOpen]);

  const [animIndex, setAnimIndex] = React.useState<number>(activeIndex);
  const animRef = React.useRef<number>(activeIndex);

  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      if (el.clientWidth > 0) {
        setWidth(el.clientWidth);
      }
    };
    update();
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  React.useEffect(() => {
    let rafId = 0;
    const start = animRef.current;
    const target = activeIndex;
    if (Math.abs(target - start) < 0.001) {
      setAnimIndex(target);
      return;
    }
    const duration = 260;
    const t0 = performance.now();

    const step = (now: number) => {
      const elapsed = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - elapsed, 3);
      const current = start + (target - start) * eased;
      animRef.current = current;
      setAnimIndex(current);
      if (elapsed < 1) {
        rafId = requestAnimationFrame(step);
      }
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [activeIndex]);

  const tabs: TabDef[] = [
    { key: "home", label: "Home", ariaLabel: "Home", href: "/", icon: Home },
    {
      key: "analytics",
      label: "Analytics",
      ariaLabel: "Analytics",
      href: "/analytics",
      icon: BarChart3,
    },
    {
      key: "add",
      label: "Add",
      ariaLabel: "Add Transaction",
      onClick: onAddTransaction,
      icon: Plus,
    },
    {
      key: "ai",
      label: "AI",
      ariaLabel: "AI Accountant",
      href: "/ai",
      icon: Bot,
    },
    {
      key: "settings",
      label: "Profile",
      ariaLabel: "Profile",
      href: "/settings",
      icon: User,
    },
  ];

  const slotWidth = (width - SIDE_PAD * 2) / tabs.length;
  const activeCx = SIDE_PAD + (animIndex + 0.5) * slotWidth;
  const pathD = buildNotchedBarPath(width, activeCx);
  const ActiveIcon = tabs[activeIndex]?.icon || Home;

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-2 z-30 px-3 pb-[env(safe-area-inset-bottom)]">
      <nav
        aria-label="Mobile bottom navigation"
        className="pointer-events-auto relative mx-auto w-full select-none"
        style={{ height: `${SVG_HEIGHT}px` }}
      >
        <div ref={containerRef} className="relative h-full w-full">
          {/* Curved Liquid Notch SVG Bar (Crisp White in Light Mode, Pure Black in Dark Mode) */}
          <svg
            width={width}
            height={SVG_HEIGHT}
            viewBox={`0 0 ${width} ${SVG_HEIGHT}`}
            fill="none"
            className="pointer-events-none absolute inset-0 h-full w-full drop-shadow-[0_10px_24px_rgba(14,59,46,0.13)] dark:drop-shadow-[0_12px_28px_rgba(0,0,0,0.85)]"
            aria-hidden="true"
          >
            <path
              d={pathD}
              className="fill-white stroke-[#E4EAE2] dark:fill-[#111111] dark:stroke-white/20"
              strokeWidth="1.25"
            />
          </svg>

          {/* Floating Active Circle Inside the Curved Dip (Forest in Light, Pure Black+White Ring in Dark) */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute flex items-center justify-center rounded-full bg-[#0E3B2E] text-white shadow-[0_10px_22px_rgba(14,59,46,0.38)] dark:bg-[#0A0A0A] dark:text-white dark:shadow-[0_10px_24px_rgba(0,0,0,0.9)] dark:ring-2 dark:ring-white/85"
            style={{
              width: `${ORB_SIZE}px`,
              height: `${ORB_SIZE}px`,
              top: `${TOP_OFFSET - ORB_SIZE / 2 + 4}px`,
              left: `${activeCx - ORB_SIZE / 2}px`,
            }}
          >
            <ActiveIcon
              className={cn(
                "h-5 w-5 text-white transition-transform duration-200",
                activeIndex === 2 ? "stroke-[2.5]" : "stroke-[2.1]",
              )}
            />
          </div>

          {/* Interactive Tab Targets */}
          <div
            className="absolute inset-0 grid grid-cols-5"
            style={{
              paddingLeft: `${SIDE_PAD}px`,
              paddingRight: `${SIDE_PAD}px`,
            }}
          >
            {tabs.map((tab, idx) => {
              const Icon = tab.icon;
              const isSelected = idx === activeIndex;
              const inner = (
                <span className="flex flex-col items-center justify-end gap-0.5">
                  <Icon
                    className={cn(
                      "h-[18px] w-[18px] transition-all duration-200",
                      isSelected
                        ? "scale-75 opacity-0"
                        : "scale-100 text-[#687D73] opacity-100 hover:text-[#0E3B2E] dark:text-white/65 dark:hover:text-white",
                      idx === 2 && "stroke-[2.4]",
                    )}
                  />
                  <span
                    className={cn(
                      "text-[10px] font-medium leading-none transition-colors",
                      isSelected
                        ? "font-semibold text-[#0E3B2E] dark:text-white"
                        : "text-[#7A8D84] dark:text-white/55",
                    )}
                  >
                    {tab.label}
                  </span>
                </span>
              );

              if (tab.href) {
                return (
                  <Link
                    key={tab.key}
                    href={tab.href}
                    onClick={onNavigateTab}
                    aria-label={tab.ariaLabel}
                    aria-current={isSelected ? "page" : undefined}
                    className="flex h-full w-full items-end justify-center pb-2.5 focus:outline-none"
                  >
                    {inner}
                  </Link>
                );
              }

              return (
                <button
                  key={tab.key}
                  type="button"
                  aria-label={tab.ariaLabel}
                  onClick={tab.onClick}
                  className="flex h-full w-full items-end justify-center pb-2.5 focus:outline-none"
                >
                  {inner}
                </button>
              );
            })}
          </div>
        </div>
      </nav>
    </div>
  );
}
