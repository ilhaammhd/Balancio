"use client";

import * as React from "react";
import { Check, Loader2, Menu, Send, User, X } from "lucide-react";
import Link from "next/link";
import { FormattedAiMessage } from "@/components/ai/formatted-ai-message";
import { useFinance } from "@/components/finance/finance-provider";
import { Badge } from "@/components/ui/badge";
import { BrandLogo } from "@/components/ui/brand-logo";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import type { AIMessage, AIStatus } from "@/lib/types";
import { cn, formatCurrency } from "@/lib/utils";

const QUICK_PROMPTS = [
  { label: "Health Score", prompt: "What is my financial health score and how can I save more?" },
  {
    label: "Spend & Invest",
    prompt:
      "Analyse my spending, recommend monthly spending limits, and show how I should spend and invest.",
  },
  { label: "This Week", prompt: "How much did I spend this week vs last week?" },
  { label: "Vs Last Month", prompt: "Compare this month vs last month" },
  { label: "Upcoming Bills", prompt: "What upcoming bills are due?" },
  { label: "Wallets & Card", prompt: "Show my wallets and credit card balance" },
  { label: "Who Owes Me?", prompt: "Who owes me money and do I owe anyone?" },
  { label: "10% Savings", prompt: "Am I hitting my 10% monthly savings goal?" },
  { label: "Afford 15k?", prompt: "Can I afford 15k?" },
  {
    label: "EMI Check",
    prompt: "Should I buy for 60k on a 12-month EMI at 12%?",
  },
];

export function AIPanel({
  onClose,
  onOpenMenu,
}: {
  onClose?: () => void;
  onOpenMenu?: () => void;
}) {
  const {
    dashboard,
    activeMonth,
    notifyDataMutated,
    pendingPrompt,
    clearPendingPrompt,
    openTxModal,
    showToast,
  } = useFinance();

  const [status, setStatus] = React.useState<AIStatus | null>(null);
  const [conversationId, setConversationId] = React.useState<string | undefined>();
  const [messages, setMessages] = React.useState<AIMessage[]>([]);
  const [input, setInput] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const [confirmingId, setConfirmingId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [ready, setReady] = React.useState(false);
  const scrollRef = React.useRef<HTMLDivElement>(null);
  // Refs give synchronous guards (no double-send on fast taps) and let the
  // send callback stay stable while always using the latest conversation.
  const sendingRef = React.useRef(false);
  const conversationIdRef = React.useRef<string | undefined>(undefined);

  React.useEffect(() => {
    let active = true;
    async function init() {
      try {
        const [st, convs] = await Promise.all([
          api.getAiStatus(),
          api.listConversations(),
        ]);
        if (!active) return;
        setStatus(st);
        // Don't clobber a conversation that started while we were loading.
        if (convs.length > 0 && !conversationIdRef.current) {
          const latestId = convs[0].id;
          conversationIdRef.current = latestId;
          setConversationId(latestId);
          const msgs = await api.listMessages(latestId);
          if (active) setMessages(msgs);
        }
      } catch {
        // handled gracefully in UI
      } finally {
        if (active) setReady(true);
      }
    }
    void init();
    return () => {
      active = false;
    };
  }, []);

  React.useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, sending]);

  const sendMessage = React.useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || sendingRef.current) return;
      sendingRef.current = true;
      setSending(true);
      setError(null);
      setInput("");

      try {
        const res = await api.sendAiChat({
          message: trimmed,
          conversation_id: conversationIdRef.current,
          active_month: activeMonth,
        });
        conversationIdRef.current = res.conversation_id;
        setConversationId(res.conversation_id);
        setMessages((prev) => [...prev, res.user_message, res.assistant_message]);
        if (res.data_mutated) {
          notifyDataMutated();
        }
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Failed to reach AI Accountant.",
        );
      } finally {
        sendingRef.current = false;
        setSending(false);
      }
    },
    [activeMonth, notifyDataMutated],
  );

  // Send a prompt queued from another screen only after history has loaded,
  // so it lands in the right conversation and is never silently dropped.
  React.useEffect(() => {
    if (!ready || !pendingPrompt || sendingRef.current) return;
    const p = pendingPrompt;
    clearPendingPrompt();
    void sendMessage(p);
  }, [ready, pendingPrompt, clearPendingPrompt, sendMessage, sending]);

  async function handleConfirm(
    messageId: string,
    decision: "confirm" | "reject",
  ) {
    setConfirmingId(messageId);
    setError(null);
    try {
      const res = await api.confirmAiAction(messageId, decision);
      if (conversationId) {
        const updatedMsgs = await api.listMessages(conversationId);
        setMessages(updatedMsgs);
      } else {
        setMessages((prev) =>
          prev.map((m) => (m.id === messageId ? res.message : m)),
        );
      }
      if (res.data_mutated) {
        showToast("Confirmed — ledger and limits updated.");
        notifyDataMutated();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Confirmation failed.");
    } finally {
      setConfirmingId(null);
    }
  }

  const snap = dashboard?.snapshot;
  const currency = snap?.currency_code || "INR";

  return (
    <div className="flex h-full flex-col bg-transparent">
      {/* Panel Header */}
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div className="flex items-center gap-2.5">
          {onOpenMenu && (
            <button
              type="button"
              onClick={onOpenMenu}
              aria-label="Open navigation"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-secondary text-foreground transition-colors hover:bg-secondary/80"
            >
              <Menu className="h-4 w-4" />
            </button>
          )}
          <BrandLogo size="sm" />
          <div>
            <p className="text-sm font-semibold tracking-tight text-foreground">
              Balancio AI
            </p>
            <div className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-primary" />
              <span className="text-[11px] text-muted-foreground">
                {status?.llm_configured
                  ? status.total_keys && status.total_keys > 1
                    ? `LLM Connected (${status.active_keys ?? status.total_keys}/${status.total_keys} keys)`
                    : "LLM Connected"
                  : "Engine Mode"}
              </span>
            </div>
          </div>
        </div>
        {onClose && (
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            onClick={onClose}
            aria-label="Close AI Accountant panel"
          >
            <X className="h-4 w-4" />
          </Button>
        )}
      </div>

      {/* Live Financial Context Pill */}
      {snap && (
        <div className="border-b border-border bg-muted/45 px-4 py-2.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-muted-foreground">Safe daily spend</span>
            <span className="font-mono font-semibold tabular-nums text-primary">
              {formatCurrency(snap.daily_safe_to_spend, currency)}/day
            </span>
          </div>
          <div className="mt-1 flex items-center justify-between text-[11px]">
            <span className="text-muted-foreground">Discretionary left</span>
            <span className="font-mono tabular-nums text-foreground">
              {formatCurrency(snap.discretionary_remaining, currency)} (
              {snap.days_until_payday}d)
            </span>
          </div>
        </div>
      )}

      {/* Subtle Optional Gemini Keys Tip when running offline engine */}
      {status && !status.llm_configured && (
        <div className="flex items-center justify-between gap-2 border-b border-border bg-secondary/45 px-4 py-2 text-[11px] text-muted-foreground">
          <span>On-Phone Instant AI active</span>
          <Link
            href="/settings"
            onClick={onClose}
            className="font-medium text-foreground underline hover:opacity-80"
          >
            Add Gemini Key
          </Link>
        </div>
      )}

      {/* Conversation History */}
      <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto p-4">
        {messages.length === 0 ? (
          <div className="solid-surface space-y-3 rounded-2xl p-4">
            <p className="text-xs font-medium text-foreground">
              Ask Balancio anything about your recorded finances:
            </p>
            <ul className="space-y-1.5 text-xs text-muted-foreground">
              <li>&bull; How much did I spend this week vs last week?</li>
              <li>&bull; What upcoming bills are due &amp; will my money last?</li>
              <li>&bull; Should I buy ₹30,000 on a 6-month EMI at 12%?</li>
              <li>&bull; Spent 250 on Zomato / Received 5000 bonus</li>
            </ul>
          </div>
        ) : (
          messages.map((msg, msgIdx) => {
            const isUser = msg.role === "user";
            const isLatestAssistant =
              !isUser && msgIdx === messages.length - 1;
            return (
              <div key={msg.id} className="space-y-1.5">
                <div
                  className={cn(
                    "flex gap-2.5",
                    isUser ? "justify-end" : "justify-start",
                  )}
                >
                {!isUser && (
                  <BrandLogo size="sm" className="mt-0.5 h-6 w-6 rounded-lg" />
                )}
                <div
                  className={cn(
                    "max-w-[86%] space-y-2 rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed",
                    isUser
                      ? "bg-[#0E3B2E] text-white dark:bg-white dark:text-black"
                      : "solid-surface text-foreground",
                  )}
                >
                  {isUser ? (
                    <div className="whitespace-pre-wrap">{msg.content}</div>
                  ) : (
                    <FormattedAiMessage content={msg.content} />
                  )}

                  {msg.requires_confirmation && (
                    <div className="mt-2 rounded-xl border border-primary/35 bg-primary/10 p-2.5">
                      {msg.confirmation_status === "pending" ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            size="sm"
                            className="h-7 gap-1 px-2.5 text-xs"
                            disabled={confirmingId === msg.id}
                            onClick={() => void handleConfirm(msg.id, "confirm")}
                          >
                            <Check className="h-3 w-3" />
                            Confirm &amp; Record
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2.5 text-xs"
                            disabled={confirmingId === msg.id}
                            onClick={() => void handleConfirm(msg.id, "reject")}
                          >
                            Cancel
                          </Button>
                        </div>
                      ) : (
                        <Badge
                          variant={
                            msg.confirmation_status === "confirmed"
                              ? "default"
                              : "outline"
                          }
                          className="text-[10px]"
                        >
                          {msg.confirmation_status === "confirmed"
                            ? "Confirmed & Recorded"
                            : "Cancelled"}
                        </Badge>
                      )}
                    </div>
                  )}
                </div>
                {isUser && (
                  <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground">
                    <User className="h-3.5 w-3.5" />
                  </div>
                )}
                </div>

                {isLatestAssistant &&
                  msg.suggestions &&
                  msg.suggestions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pl-8 pt-0.5">
                      {msg.suggestions.map((sug) => (
                        <button
                          key={sug}
                          type="button"
                          disabled={sending}
                          onClick={() => void sendMessage(sug)}
                          className="rounded-full border border-border bg-secondary/55 px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:border-primary/50 hover:bg-secondary"
                        >
                          {sug} &rarr;
                        </button>
                      ))}
                    </div>
                  )}
              </div>
            );
          })
        )}

        {sending && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
            <span>Checking Balancio engine...</span>
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </div>
        )}
      </div>

      {/* Quick Action Chips (Horizontal Single-Row Rail) */}
      <div className="border-t border-border px-3 py-2">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <button
            type="button"
            onClick={() => openTxModal("expense")}
            className="shrink-0 whitespace-nowrap rounded-full border border-primary/40 bg-primary/15 px-2.5 py-1 text-[11px] font-medium text-primary transition-colors hover:bg-primary/25"
          >
            + Quick Entry
          </button>
          {QUICK_PROMPTS.map((q) => (
            <button
              key={q.label}
              type="button"
              onClick={() => void sendMessage(q.prompt)}
              className="shrink-0 whitespace-nowrap rounded-full border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
            >
              {q.label}
            </button>
          ))}
        </div>
      </div>

      {/* Input Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendMessage(input);
        }}
        className="border-t border-border p-3"
      >
        <div className="flex items-center gap-2 rounded-xl border border-input bg-background/90 px-3 py-1.5 focus-within:ring-2 focus-within:ring-primary/50">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask your accountant..."
            className="w-full bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
            disabled={sending}
          />
          <Button
            type="submit"
            size="icon"
            className="h-7 w-7 shrink-0 rounded-lg"
            disabled={!input.trim() || sending}
            aria-label="Send message"
          >
            <Send className="h-3.5 w-3.5" />
          </Button>
        </div>
      </form>
    </div>
  );
}
