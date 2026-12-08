import {
  evaluateAffordability,
  fmtMoney,
  toCents,
  todayIsoDate,
} from "@/lib/on-device/financial-engine";
import { onDeviceDb } from "@/lib/on-device/ledger-db";
import type {
  AIMessage,
  AIStatus,
  DashboardData,
  PendingActionPayload,
  SmartFinancialPlan,
} from "@/lib/types";

const GEMINI_KEYS_STORAGE = "balancio_gemini_keys_v1";
const GEMINI_TIMEOUT_MS = 20_000;
const MODELS = [
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-2.0-flash",
];

const deadKeys = new Set<string>();
const cooldownUntil = new Map<string, number>();

export function getStoredGeminiKeysRaw(): string {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem(GEMINI_KEYS_STORAGE) || "";
}

export function setStoredGeminiKeysRaw(raw: string): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(GEMINI_KEYS_STORAGE, raw.trim());
  deadKeys.clear();
  cooldownUntil.clear();
}

export function parseConfiguredGeminiKeys(): string[] {
  // Keys come ONLY from user-entered on-device storage. Never fall back to a
  // NEXT_PUBLIC_* env var: those are baked into the shipped APK bundle.
  const raw = getStoredGeminiKeysRaw();
  const parts = raw
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter((k) => k.length > 15 && !k.toLowerCase().includes("your-"));
  return Array.from(new Set(parts));
}

function getHealthyKeys(): string[] {
  const all = parseConfiguredGeminiKeys();
  const now = Date.now();
  const ready = all.filter((k) => {
    if (deadKeys.has(k)) return false;
    const until = cooldownUntil.get(k) || 0;
    return now >= until;
  });
  if (ready.length > 0) return ready;
  // If all non-dead keys are in temporary cooldown, retry non-dead keys
  return all.filter((k) => !deadKeys.has(k));
}

export function getOnDeviceAiStatus(): AIStatus {
  const allKeys = parseConfiguredGeminiKeys();
  const healthy = getHealthyKeys();
  if (allKeys.length > 0 && healthy.length > 0) {
    return {
      llm_configured: true,
      provider: "gemini",
      model: MODELS[0],
      mode: "llm_tool_calling",
      total_keys: allKeys.length,
      active_keys: healthy.length,
      fallback_models: MODELS.slice(1),
      message: `On-Phone Gemini Active (${healthy.length}/${allKeys.length} key(s) ready with automatic quota failover).`,
    };
  }
  return {
    llm_configured: false,
    provider: "on-device",
    model: "Balancio Offline Engine",
    mode: "deterministic_fallback",
    total_keys: allKeys.length,
    active_keys: 0,
    fallback_models: MODELS,
    message:
      "Running 100% offline on-phone financial engine. Optional: paste free Google Gemini API key(s) in Settings for conversational LLM responses.",
  };
}

const MONTH_LONG_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const MONTH_SHORT_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

function formatHumanMonth(ym: string): string {
  const [y, m] = ym.slice(0, 7).split("-").map(Number);
  return m ? `${MONTH_LONG_NAMES[(m - 1) % 12]} ${y}` : ym;
}

function formatHumanDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return m
    ? `${String(d).padStart(2, "0")} ${MONTH_SHORT_NAMES[(m - 1) % 12]} ${y}`
    : iso;
}

interface ChatContext {
  dash: DashboardData;
  plan: SmartFinancialPlan;
}

function buildChatContext(activeMonth?: string, aiConfigured = false): ChatContext {
  // Single snapshot computation shared by dashboard view + spend/invest plan
  return onDeviceDb.getDashboardWithPlan(activeMonth, aiConfigured);
}

function buildOfflineResponse(
  prompt: string,
  ctx: ChatContext,
): {
  content: string;
  pendingAction: PendingActionPayload | null;
} {
  const lower = prompt.trim().toLowerCase();
  const { dash, plan } = ctx;
  const snap = dash.snapshot;
  const sym = snap.currency_symbol || "₹";
  const monthLabel = formatHumanMonth(snap.period_month);
  const paydayLabel = formatHumanDate(snap.effective_payday);

  // 1. Propose adding a transaction ("add 450 expense for food", "record 2500 shopping")
  const addMatch = prompt.match(
    /\b(?:add|record|log|spent)\b[^0-9₹$€£]*[₹$€£]?\s*(\d+(?:\.\d{1,2})?)/i,
  );
  if (addMatch) {
    const amount = Number.parseFloat(addMatch[1]);
    const isIncome = /\b(income|salary|received|credited|bonus)\b/i.test(prompt);
    const categories = onDeviceDb.listCategories();
    const matchedCat =
      categories.find((c) => lower.includes(c.name.toLowerCase()))?.name ||
      (isIncome ? "Salary" : "Food");

    return {
      content: `Ready to save **${sym}${amount.toLocaleString("en-IN", { minimumFractionDigits: 2 })}** as ${isIncome ? "income" : "an expense"} under **${matchedCat}** (${formatHumanDate(todayIsoDate())}).\n\nTap **Confirm & Record** below to add it to your ledger.`,
      pendingAction: {
        action_type: "add_transaction",
        summary: `Record ${isIncome ? "Income" : "Expense"}: ${sym}${amount.toFixed(2)} (${matchedCat})`,
        data: {
          type: isIncome ? "income" : "expense",
          amount,
          category_name: matchedCat,
          occurred_on: todayIsoDate(),
        },
      },
    };
  }

  // 2. Apply recommended spending limits
  if (/\bapply\b.*\b(budget|limit|cap|recommend)/i.test(prompt)) {
    return {
      content: `I prepared **${plan.category_recommendations.length}** monthly category limits for **${formatHumanMonth(plan.period_month)}** based on your **${sym}${Number(plan.income_basis).toLocaleString("en-IN")}** income.\n\nTap **Confirm & Record** below to apply them.`,
      pendingAction: {
        action_type: "apply_recommended_budgets",
        summary: `Apply ${plan.category_recommendations.length} recommended monthly spending limits for ${plan.period_month}`,
        data: { period_month: plan.period_month },
      },
    };
  }

  // 3. Create savings goal ("create goal 100000 for emergency")
  const goalMatch = prompt.match(
    /\b(?:goal|target)\b[^0-9₹$€£]*[₹$€£]?\s*(\d+(?:\.\d{1,2})?)/i,
  );
  if (goalMatch && /\b(create|set|start|new)\b/i.test(prompt)) {
    const targetAmt = Number.parseFloat(goalMatch[1]);
    return {
      content: `Ready to create a protected savings goal for **${sym}${targetAmt.toLocaleString("en-IN")}**.\n\nTap **Confirm & Record** below to save it.`,
      pendingAction: {
        action_type: "create_savings_goal",
        summary: `Create Protected Savings Goal (${sym}${targetAmt.toFixed(2)})`,
        data: {
          name: "Protected Savings Goal",
          target_amount: targetAmt,
        },
      },
    };
  }

  // 4. Today's spending query ("how much did i spend today")
  if (/\btoday\b/i.test(prompt) && /\b(spend|spent|expense)\b/i.test(prompt)) {
    return {
      content: `### Today's Spending\nToday's total recorded spending is **${fmtMoney(toCents(snap.today_spending), sym)}**.\n- **Safe Daily Limit:** ${fmtMoney(toCents(snap.daily_safe_to_spend), sym)}/day\n- **This Month Total Spent:** ${fmtMoney(toCents(snap.total_expenses), sym)}`,
      pendingAction: null,
    };
  }

  // 4b. Average monthly spending query
  if (/\baverage\b/i.test(prompt) && /\b(month|spend|expense)\b/i.test(prompt)) {
    return {
      content: `### Average Monthly Spending\nYour average monthly spending is **${fmtMoney(toCents(snap.average_monthly_spending), sym)}** across **${snap.active_spending_months}** active month(s).\n- **This Month (${monthLabel}):** ${fmtMoney(toCents(snap.total_expenses), sym)}\n- **Safe Daily Limit:** ${fmtMoney(toCents(snap.daily_safe_to_spend), sym)}/day`,
      pendingAction: null,
    };
  }

  // 5. Affordability check ("can i spend 3000", "afford 5000")
  const affordMatch = prompt.match(
    /\b(?:can i|afford|spend|buy)\b[^0-9₹$€£]*[₹$€£]?\s*(\d+(?:\.\d{1,2})?)/i,
  );
  if (affordMatch) {
    const amt = Number.parseFloat(affordMatch[1]);
    const res = evaluateAffordability(snap, amt);
    return {
      content: `### Can You Spend ${fmtMoney(toCents(amt), sym)}?\n${String(res.verdict)}\n- **Free Cash Before:** ${fmtMoney(toCents(snap.discretionary_remaining), sym)}\n- **Free Cash After:** ${fmtMoney(toCents(String(res.discretionary_after)), sym)}\n- **New Safe Daily Limit:** ${fmtMoney(toCents(String(res.daily_safe_spend_after)), sym)}/day (${snap.days_until_payday} days until ${paydayLabel})`,
      pendingAction: null,
    };
  }

  // 6. Spending limits & investment plan ("invest", "sip", "limit", "how should i spend", "60/30/10")
  if (
    /\b(invest|sip|limit|recommend|blueprint|60\/30\/10|50\/30\/20|allocate|plan|budget)\b/i.test(
      prompt,
    )
  ) {
    if (toCents(plan.income_basis) <= 0 && plan.category_recommendations.length === 0) {
      return {
        content: `### Your 60 / 30 / 10 Spend & Invest Plan\nAdd your monthly salary or current cash first so I can calculate exact rupee caps for you.\n- **60% Essentials:** Rent, bills, groceries, and travel\n- **30% Lifestyle:** Dining, shopping, and personal wants\n- **10% Monthly Savings:** Emergency reserve and monthly SIP\n\nTap **Get Started** on Home (or say **"Add 45000 salary"** right here) to unlock your exact numbers.`,
        pendingAction: null,
      };
    }

    const topCaps = plan.category_recommendations
      .slice(0, 5)
      .map(
        (c) =>
          `- **${c.category_name}** (${c.tier}): Limit **${fmtMoney(toCents(c.recommended_limit), sym)}/mo** (spent ${fmtMoney(toCents(c.current_month_spent), sym)})`,
      )
      .join("\n");
    const buckets = plan.investment_allocations
      .map(
        (b) =>
          `- **${b.bucket_name} (${b.allocation_pct}%)**: **${fmtMoney(toCents(b.monthly_amount), sym)}/mo** — ${b.vehicle_examples}`,
      )
      .join("\n");

    return {
      content: `### Spend & Invest Plan (${formatHumanMonth(plan.period_month)})\n${plan.headline}\n\n### Recommended Category Limits\n${topCaps}\n\n### 10% Monthly Savings & Investment Split (${fmtMoney(toCents(plan.invest_recommended), sym)}/mo)\n${buckets}\n\nSay **"Apply recommended budgets"** to set these limits automatically.`,
      pendingAction: null,
    };
  }

  // 7. Friendly empty-vault guide when no money or transactions have been entered yet
  const hasAnyMoney =
    toCents(snap.available_balance) !== 0 ||
    toCents(snap.monthly_income) > 0 ||
    toCents(snap.total_expenses) > 0;

  if (!hasAnyMoney) {
    return {
      content: `### Let's Set Up Your Money\nYour balance is currently **${sym}0.00** because no cash or salary has been added yet.\n- Tap **Get Started** on the Home screen (or **Try Demo**) to load numbers in seconds\n- Say **"Add 50000 salary"** to log your monthly income\n- Say **"Add 350 expense for Food"** to log an expense`,
      pendingAction: null,
    };
  }

  // 8. Clean plain-English financial snapshot summary
  const topCats = snap.category_breakdown
    .slice(0, 4)
    .map(
      (c) =>
        `- **${c.category_name}**: ${fmtMoney(toCents(c.amount), sym)} (${Math.round(Number(c.share_pct))}%)`,
    )
    .join("\n");

  return {
    content: `### Financial Summary (${monthLabel})\n- **Total Balance:** ${fmtMoney(toCents(snap.available_balance), sym)}\n- **Kept Aside for Bills & Savings:** ${fmtMoney(toCents(snap.reserved_commitments) + toCents(snap.protected_savings_reserved), sym)}\n- **Free to Spend:** ${fmtMoney(toCents(snap.discretionary_remaining), sym)}\n- **Safe Daily Limit:** **${fmtMoney(toCents(snap.daily_safe_to_spend), sym)}/day** (${snap.days_until_payday} days until ${paydayLabel})\n- **This Month:** ${fmtMoney(toCents(snap.monthly_income), sym)} income / ${fmtMoney(toCents(snap.total_expenses), sym)} spent (${snap.savings_rate_pct}% saved)${topCats ? `\n\n### Top Spending Categories\n${topCats}` : ""}`,
    pendingAction: null,
  };
}

type GeminiTurn = { role: "user" | "model"; parts: { text: string }[] };

/**
 * Gemini requires the conversation to start with a `user` turn and to
 * alternate roles. Drop leading `model` turns and merge consecutive
 * same-role turns so we never trigger a 400.
 */
function sanitizeHistory(history: AIMessage[], prompt: string): GeminiTurn[] {
  const turns: GeminiTurn[] = [];
  const raw = [
    ...history.slice(-6).map((m) => ({
      role: (m.role === "assistant" ? "model" : "user") as GeminiTurn["role"],
      text: m.content || "",
    })),
    { role: "user" as const, text: prompt },
  ];
  for (const t of raw) {
    if (!t.text.trim()) continue;
    if (turns.length === 0 && t.role === "model") continue;
    const last = turns[turns.length - 1];
    if (last && last.role === t.role) {
      last.parts[0].text = `${last.parts[0].text}\n\n${t.text}`;
    } else {
      turns.push({ role: t.role, parts: [{ text: t.text }] });
    }
  }
  return turns;
}

async function callGeminiWithFailover(
  prompt: string,
  history: AIMessage[],
  ctx: ChatContext,
): Promise<string | null> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return null;
  }
  const keys = getHealthyKeys();
  if (keys.length === 0) return null;

  const { dash, plan } = ctx;

  const systemInstruction = `You are Balancio, a calm, exact Personal AI Accountant running privately on the user's Android phone.
STRICT RULES:
1. NEVER invent or guess numbers. Use ONLY the exact ledger JSON context below.
2. Always quote exact currency (${dash.snapshot.currency_symbol}) amounts.
3. Keep answers concise, clear, and actionable in Markdown bullet points.

LIVE LEDGER SNAPSHOT:
${JSON.stringify({
  snapshot: dash.snapshot,
  upcoming_commitments: dash.upcoming_commitments,
  savings_goals: dash.savings_goals,
  spend_and_invest_plan: plan,
})}
`;

  const contents = sanitizeHistory(history, prompt);
  const body = JSON.stringify({
    system_instruction: { parts: [{ text: systemInstruction }] },
    contents,
    generationConfig: {
      temperature: 0.2,
      maxOutputTokens: 700,
    },
  });

  for (const key of keys) {
    let keyIsDead = false;
    for (const model of MODELS) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": key,
            },
            body,
            signal: controller.signal,
          },
        );

        if (res.ok) {
          const data = (await res.json()) as {
            candidates?: Array<{
              content?: { parts?: Array<{ text?: string }> };
            }>;
          };
          const text = data.candidates?.[0]?.content?.parts
            ?.map((p) => p.text || "")
            .join("")
            .trim();
          if (text) return text;
        } else if (res.status === 401 || res.status === 403 || res.status === 400) {
          const errText = await res.text();
          if (/API_KEY_INVALID|expired|permission/i.test(errText) || res.status !== 400) {
            deadKeys.add(key);
            keyIsDead = true;
            break; // rotate immediately to next API key
          }
        }
        // 429 / 5xx / empty candidates -> try next fallback model
      } catch (err) {
        const aborted =
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === "AbortError");
        if (aborted) {
          // Timeout is transient: try the next model on this key
          continue;
        }
        // Network error -> move on to next key (or offline engine)
        break;
      } finally {
        clearTimeout(timer);
      }
    }
    if (!keyIsDead) cooldownUntil.set(key, Date.now() + 60_000);
  }

  return null;
}

export async function sendOnDeviceAiChat(payload: {
  message: string;
  conversation_id?: string;
  active_month?: string;
}): Promise<{
  conversation_id: string;
  user_message: AIMessage;
  assistant_message: AIMessage;
  data_mutated: boolean;
}> {
  const conv = onDeviceDb.ensureConversation(
    payload.conversation_id,
    payload.message,
  );
  const history = onDeviceDb.listMessages(conv.id);

  const userMsg = onDeviceDb.appendMessage({
    conversation_id: conv.id,
    role: "user",
    content: payload.message,
    tool_name: null,
    tool_result: null,
    requires_confirmation: false,
    confirmation_status: null,
    pending_action: null,
  });

  // Compute the dashboard snapshot + plan ONCE per message and share it.
  const ctx = buildChatContext(payload.active_month, true);

  // Check deterministic action proposals first (add transaction / apply budgets / create goal)
  const offline = buildOfflineResponse(payload.message, ctx);
  if (offline.pendingAction) {
    const assistantMsg = onDeviceDb.appendMessage({
      conversation_id: conv.id,
      role: "assistant",
      content: offline.content,
      tool_name: offline.pendingAction.action_type,
      tool_result: offline.pendingAction.data,
      requires_confirmation: true,
      confirmation_status: "pending",
      pending_action: offline.pendingAction,
    });
    return {
      conversation_id: conv.id,
      user_message: userMsg,
      assistant_message: assistantMsg,
      data_mutated: false,
    };
  }

  // Otherwise try multi-key Gemini LLM first, falling back seamlessly to offline deterministic engine
  const llmReply = await callGeminiWithFailover(payload.message, history, ctx);

  const assistantMsg = onDeviceDb.appendMessage({
    conversation_id: conv.id,
    role: "assistant",
    content: llmReply || offline.content,
    tool_name: llmReply ? "gemini_on_device" : "offline_engine",
    tool_result: null,
    requires_confirmation: false,
    confirmation_status: null,
    pending_action: null,
  });

  return {
    conversation_id: conv.id,
    user_message: userMsg,
    assistant_message: assistantMsg,
    data_mutated: false,
  };
}
