"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BarChart3, Bot, Home, Plus, Settings } from "lucide-react";
import { cn } from "@/lib/utils";

interface CurvedBottomNavProps {
  aiOpen: boolean;
  txModalOpen: boolean;
  onOpenAi: () => void;
  onAddTransaction: () => void;
}

interface TabDef {
  key: string;
  ariaLabel: string;
  href?: string;
  onClick?: () => void;
  icon: React.ComponentType<{ className?: string }>;
}

const TOP_OFFSET = 18;
const BAR_HEIGHT = 60;
const SVG_HEIGHT = TOP_OFFSET + BAR_HEIGHT; // 78
const CORNER_R = 16;
const SIDE_PAD = 22;
const NOTCH_HALF_W = 37;
const NOTCH_DEPTH = 33;
const ORB_SIZE = 44;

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
  onOpenAi,
  onAddTransaction,
}: CurvedBottomNavProps) {
  const pathname = usePathname();
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = React.useState(380);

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
      // Smooth cubic ease-out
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
    { key: "home", ariaLabel: "Home", href: "/", icon: Home },
    {
      key: "analytics",
      ariaLabel: "Analytics",
      href: "/analytics",
      icon: BarChart3,
    },
    {
      key: "add",
      ariaLabel: "Add Transaction",
      onClick: onAddTransaction,
      icon: Plus,
    },
    {
      key: "ai",
      ariaLabel: "AI Accountant",
      onClick: onOpenAi,
      icon: Bot,
    },
    {
      key: "settings",
      ariaLabel: "Profile",
      href: "/settings",
      icon: Settings,
    },
  ];

  const slotWidth = (width - SIDE_PAD * 2) / tabs.length;
  const activeCx = SIDE_PAD + (animIndex + 0.5) * slotWidth;
  const pathD = buildNotchedBarPath(width, activeCx);
  const ActiveIcon = tabs[activeIndex]?.icon || Home;

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-2.5 z-30 px-3.5 pb-[env(safe-area-inset-bottom)] lg:hidden">
      <nav
        aria-label="Mobile bottom navigation"
        className="pointer-events-auto relative mx-auto max-w-md select-none"
        style={{ height: `${SVG_HEIGHT}px` }}
      >
        <div ref={containerRef} className="relative h-full w-full">
          {/* Curved Liquid Notch SVG Bar */}
          <svg
            width={width}
            height={SVG_HEIGHT}
            viewBox={`0 0 ${width} ${SVG_HEIGHT}`}
            fill="none"
            className="pointer-events-none absolute inset-0 h-full w-full drop-shadow-[0_14px_28px_rgba(0,0,0,0.45)]"
            aria-hidden="true"
          >
            <path
              d={pathD}
              className="fill-[#0A0A0C] stroke-black/10 dark:fill-[#141417] dark:stroke-white/25"
              strokeWidth="1.35"
            />
          </svg>

          {/* Floating Active Circle Inside the Curved Dip */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute flex items-center justify-center rounded-full bg-[#0A0A0C] text-white shadow-[0_8px_20px_rgba(0,0,0,0.45)] dark:bg-[#0B0B0D] dark:ring-2 dark:ring-white/85"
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

          {/* Interactive Tab Targets Spanning Full Height (including raised orb) */}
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
                <>
                  <Icon
                    className={cn(
                      "h-5 w-5 transition-all duration-200",
                      isSelected
                        ? "scale-75 opacity-0"
                        : "scale-100 text-white/75 opacity-100 hover:text-white",
                      idx === 2 && "stroke-[2.4]",
                    )}
                  />
                  <span className="sr-only">{tab.ariaLabel}</span>
                </>
              );

              if (tab.href) {
                return (
                  <Link
                    key={tab.key}
                    href={tab.href}
                    aria-label={tab.ariaLabel}
                    aria-current={isSelected ? "page" : undefined}
                    className="flex h-full w-full items-end justify-center pb-[20px] focus:outline-none"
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
                  className="flex h-full w-full items-end justify-center pb-[20px] focus:outline-none"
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
