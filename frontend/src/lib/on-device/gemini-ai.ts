import {
  evaluateAffordability,
  fmtMoney,
  toCents,
  todayIsoDate,
} from "@/lib/on-device/financial-engine";
import { onDeviceDb } from "@/lib/on-device/ledger-db";
import type { AIMessage, AIStatus, PendingActionPayload } from "@/lib/types";

const GEMINI_KEYS_STORAGE = "balancio_gemini_keys_v1";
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
  const raw =
    getStoredGeminiKeysRaw() ||
    process.env.NEXT_PUBLIC_GEMINI_API_KEYS ||
    "";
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

function buildOfflineResponse(
  prompt: string,
  activeMonth?: string,
): {
  content: string;
  pendingAction: PendingActionPayload | null;
} {
  const lower = prompt.trim().toLowerCase();
  const dash = onDeviceDb.getDashboard(activeMonth);
  const snap = dash.snapshot;
  const sym = snap.currency_symbol || "₹";
  const plan = onDeviceDb.getBudgetRecommendations(activeMonth);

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
      content: `Ready to record a **${sym}${amount.toLocaleString("en-IN", { minimumFractionDigits: 2 })}** ${isIncome ? "income" : "expense"} under **${matchedCat}** on **${todayIsoDate()}**. Tap **Confirm** below to save it to your phone ledger.`,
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
      content: `I calculated **${plan.category_recommendations.length}** category spending caps for **${plan.period_month}** based on your **${sym}${Number(plan.income_basis).toLocaleString("en-IN")}** income basis. Confirm below to apply all recommended monthly limits.`,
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
      content: `Ready to create a protected savings goal with a target of **${sym}${targetAmt.toLocaleString("en-IN")}**. Confirm below to add it.`,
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

  // 4. Affordability check ("can i spend 3000", "afford 5000")
  const affordMatch = prompt.match(
    /\b(?:can i|afford|spend|buy)\b[^0-9₹$€£]*[₹$€£]?\s*(\d+(?:\.\d{1,2})?)/i,
  );
  if (affordMatch) {
    const amt = Number.parseFloat(affordMatch[1]);
    const res = evaluateAffordability(snap, amt);
    return {
      content: `### Affordability Verdict\n${String(res.verdict)}\n\n- **Free-to-Spend Before:** ${fmtMoney(toCents(snap.discretionary_remaining), sym)}\n- **Free-to-Spend After:** ${fmtMoney(toCents(String(res.discretionary_after)), sym)}\n- **New Daily Safe Allowance:** ${fmtMoney(toCents(String(res.daily_safe_spend_after)), sym)}/day (${snap.days_until_payday} days to payday)`,
      pendingAction: null,
    };
  }

  // 5. Spending limits & investment plan ("invest", "sip", "limit", "how should i spend", "60/30/10")
  if (
    /\b(invest|sip|limit|recommend|blueprint|60\/30\/10|50\/30\/20|allocate|plan|budget)\b/i.test(
      prompt,
    )
  ) {
    const topCaps = plan.category_recommendations
      .slice(0, 5)
      .map(
        (c) =>
          `- **${c.category_name}** (${c.tier}): Cap at **${fmtMoney(toCents(c.recommended_limit), sym)}/mo** *(spent ${fmtMoney(toCents(c.current_month_spent), sym)})*`,
      )
      .join("\n");
    const buckets = plan.investment_allocations
      .map(
        (b) =>
          `- **${b.bucket_name} (${b.allocation_pct}%)**: **${fmtMoney(toCents(b.monthly_amount), sym)}/mo** — ${b.vehicle_examples}`,
      )
      .join("\n");

    return {
      content: `### Spend & Invest Blueprint (${plan.period_month})\n${plan.headline}\n\n**Recommended Category Caps:**\n${topCaps || "- Add income or expenses to generate category caps."}\n\n**Monthly Investment Split (${fmtMoney(toCents(plan.invest_recommended), sym)}/mo):**\n${buckets}\n\n*Tip: Say **"Apply recommended budgets"** to set these caps in 1 tap.*`,
      pendingAction: null,
    };
  }

  // 6. Default exact financial snapshot summary
  const topCats = snap.category_breakdown
    .slice(0, 4)
    .map(
      (c) =>
        `- **${c.category_name}**: ${fmtMoney(toCents(c.amount), sym)} (${c.share_pct}%)`,
    )
    .join("\n");

  return {
    content: `### Your On-Phone Financial Summary (${snap.period_month})\n- **Available Balance:** ${fmtMoney(toCents(snap.available_balance), sym)}\n- **Reserved Bills & Protected Savings:** ${fmtMoney(toCents(snap.reserved_commitments) + toCents(snap.protected_savings_reserved), sym)}\n- **Free-to-Spend Before Payday:** ${fmtMoney(toCents(snap.discretionary_remaining), sym)}\n- **Daily Safe Allowance:** **${fmtMoney(toCents(snap.daily_safe_to_spend), sym)}/day** (${snap.days_until_payday} days until ${snap.effective_payday})\n- **This Month Income / Expenses:** ${fmtMoney(toCents(snap.monthly_income), sym)} in / ${fmtMoney(toCents(snap.total_expenses), sym)} out (Savings rate: ${snap.savings_rate_pct}%)\n\n${topCats ? `**Top Spending Categories:**\n${topCats}` : "*No expenses logged for this month yet.*"}`,
    pendingAction: null,
  };
}

async function callGeminiWithFailover(
  prompt: string,
  history: AIMessage[],
  activeMonth?: string,
): Promise<string | null> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return null;
  }
  const keys = getHealthyKeys();
  if (keys.length === 0) return null;

  const dash = onDeviceDb.getDashboard(activeMonth, true);
  const plan = onDeviceDb.getBudgetRecommendations(activeMonth);

  const systemInstruction = `You are Balancio, a calm, exact Personal AI Accountant running privately on the user's Android phone.
STRICT RULES:
1. NEVER invent or guess numbers. Use ONLY the exact ledger JSON context below.
2. Always quote exact currency (${dash.snapshot.currency_symbol}) amounts.
3. Keep answers concise, clear, and actionable in Markdown bullet points.

LIVE LEDGER SNAPSHOT:
${JSON.stringify(
  {
    snapshot: dash.snapshot,
    upcoming_commitments: dash.upcoming_commitments,
    savings_goals: dash.savings_goals,
    spend_and_invest_plan: plan,
  },
  null,
)}
`;

  const contents = [
    ...history.slice(-6).map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    })),
    { role: "user", parts: [{ text: prompt }] },
  ];

  for (const key of keys) {
    for (const model of MODELS) {
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              system_instruction: { parts: [{ text: systemInstruction }] },
              contents,
              generationConfig: {
                temperature: 0.2,
                maxOutputTokens: 700,
              },
            }),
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
            break; // rotate immediately to next API key
          }
        } else if (res.status === 429 || res.status >= 500) {
          // Try next fallback model on 429/5xx, then cooldown key
          continue;
        }
      } catch {
        // Network error -> fall through to next key or offline engine
        break;
      }
    }
    cooldownUntil.set(key, Date.now() + 60_000);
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

  // Check deterministic action proposals first (add transaction / apply budgets / create goal)
  const offline = buildOfflineResponse(payload.message, payload.active_month);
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
  const llmReply = await callGeminiWithFailover(
    payload.message,
    history,
    payload.active_month,
  );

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
