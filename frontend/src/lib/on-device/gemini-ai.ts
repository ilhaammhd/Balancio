import {
  evaluateAffordability,
  fmtMoney,
  makeIsoDate,
  toCents,
  todayIsoDate,
} from "@/lib/on-device/financial-engine";
import { onDeviceDb } from "@/lib/on-device/ledger-db";
import {
  isDeviceSealedSecret,
  sealSecretForDevice,
  unsealSecretForDevice,
} from "@/lib/security/quantum-vault";
import type {
  AIMessage,
  AIStatus,
  Category,
  DashboardData,
  PeerDebt,
  PendingActionPayload,
  SmartFinancialPlan,
  Transaction,
  WalletSummaryItem,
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

let memoryPlainKeys: string | null = null;
let keyHydrationPromise: Promise<void> | null = null;

/**
 * Unseals device-encrypted Gemini API keys into RAM using the non-extractable
 * AES-256-GCM CryptoKey stored in IndexedDB, and upgrades any legacy plaintext
 * keys in localStorage to `qshield:v1:...` ciphertext automatically.
 */
export function hydrateGeminiKeysFromDeviceVault(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (keyHydrationPromise) return keyHydrationPromise;
  keyHydrationPromise = (async () => {
    const stored = window.localStorage.getItem(GEMINI_KEYS_STORAGE) || "";
    if (!stored) {
      if (memoryPlainKeys === null) memoryPlainKeys = "";
      return;
    }
    if (isDeviceSealedSecret(stored)) {
      const unsealed = await unsealSecretForDevice(stored);
      if (memoryPlainKeys === null) memoryPlainKeys = unsealed;
    } else {
      if (memoryPlainKeys === null) memoryPlainKeys = stored;
      // Upgrade plaintext -> AES-256-GCM sealed ciphertext at rest
      const sealed = await sealSecretForDevice(stored);
      if (sealed && isDeviceSealedSecret(sealed)) {
        try {
          window.localStorage.setItem(GEMINI_KEYS_STORAGE, sealed);
        } catch {
          // ignore storage quota errors
        }
      }
    }
  })();
  return keyHydrationPromise;
}

export function getStoredGeminiKeysRaw(): string {
  if (typeof window === "undefined") return "";
  if (memoryPlainKeys !== null) return memoryPlainKeys;
  const raw = window.localStorage.getItem(GEMINI_KEYS_STORAGE) || "";
  if (isDeviceSealedSecret(raw)) {
    void hydrateGeminiKeysFromDeviceVault();
    return "";
  }
  return raw;
}

export function setStoredGeminiKeysRaw(raw: string): void {
  if (typeof window === "undefined") return;
  const cleaned = raw.trim();
  memoryPlainKeys = cleaned;
  deadKeys.clear();
  cooldownUntil.clear();
  if (!cleaned) {
    window.localStorage.removeItem(GEMINI_KEYS_STORAGE);
    return;
  }
  void sealSecretForDevice(cleaned).then((sealed) => {
    try {
      window.localStorage.setItem(GEMINI_KEYS_STORAGE, sealed);
    } catch {
      // ignore quota error
    }
  });
}

export function parseConfiguredGeminiKeys(): string[] {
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
    model: "Balancio Smart Offline Engine",
    mode: "deterministic_fallback",
    total_keys: allKeys.length,
    active_keys: 0,
    fallback_models: MODELS,
    message:
      "Running 100% offline smart financial engine with multi-turn memory, Indian shorthand parsing (5k / 1.5L), and habit analytics.",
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

function shiftIsoDays(baseIso: string, deltaDays: number): string {
  const [y, m, d] = baseIso.slice(0, 10).split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function shiftMonthsLabel(baseYm: string, addMonths: number): string {
  const [y, m] = baseYm.slice(0, 7).split("-").map(Number);
  if (!y || !m) return baseYm;
  const total = y * 12 + (m - 1) + addMonths;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return `${MONTH_SHORT_NAMES[nm - 1]} ${ny}`;
}

function nextDueIsoForDay(dueDay: number, todayIso: string): string {
  const [y, m] = todayIso.slice(0, 10).split("-").map(Number);
  const cand = makeIsoDate(y, m, dueDay);
  if (cand >= todayIso) return cand;
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  return makeIsoDate(ny, nm, dueDay);
}

/**
 * Smart Indian & global money token parser:
 * Supports `₹12,500`, `15k`, `2.5 thousand`, `1.5L`, `1.5 lakh`, `2 cr`,
 * and avoids mistaking `"12 months"`, `"12%"`, `"5 years"`, or `"15th"` for money!
 */
const RE_SMART_MONEY_TOKEN =
  /(?:[₹$€£]\s*)?(\d[\d,]*(?:\.\d{1,2})?)(?![\d.,])(?:\s*(cr|crores?|l|lac|lacs|lakhs?|k|thousands?)\b)?(?!\s*(?:%|percent|(?:st|nd|rd|th)\b|(?:m|mo|months?|yrs?|years?|days?|d)\b)|(?:st|nd|rd|th|m|mo|d)\b)/gi;

function multiplierForUnit(unit?: string): number {
  if (!unit) return 1;
  const u = unit.toLowerCase();
  if (u === "k" || u.startsWith("thousand")) return 1_000;
  if (u === "l" || u.startsWith("lac") || u.startsWith("lakh")) return 100_000;
  if (u === "cr" || u.startsWith("crore")) return 10_000_000;
  return 1;
}

function extractMoneyAmounts(text: string): number[] {
  const amounts: number[] = [];
  RE_SMART_MONEY_TOKEN.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = RE_SMART_MONEY_TOKEN.exec(text)) !== null) {
    const base = Number.parseFloat(m[1].replace(/,/g, ""));
    if (!Number.isFinite(base) || base <= 0) continue;
    const val = Math.round(base * multiplierForUnit(m[2]) * 100) / 100;
    if (val > 0) amounts.push(val);
  }
  return amounts;
}

// Precompiled intent regexes
const RE_IS_QUESTION =
  /^(?:can|could|should|would|will|how|what|when|where|why|who|whom|is|am|do|did|does|compare|which)\b|\?/i;
const RE_LOG_VERB =
  /\b(?:add|record|log|spent|paid|bought|received|got|credited|earned)\b/i;
const RE_PEER_DEBT_ACTION =
  /\b(?:lent|lend|udhaar|borrowed|borrow)\b|\bowes\s+me\b|\bi\s+owe\b|^owe\s+/i;
const RE_PEER_DEBT_QUERY =
  /\b(?:who\s+owes|owes\s+me|do\s+i\s+owe|whom?\s+do\s+i\s+owe|owe\s+anyone|udhaar|lent\s+out|money\s+lent|borrowed\s+money|peer\s+debts?|splits?\s+(?:status|summary|tracker|bills?)|lend\s*(?:&|and)\s*(?:borrow|split))\b/i;
const RE_WALLET_TRANSFER_ACTION =
  /\b(?:pay\s+(?:off\s+)?(?:my\s+)?credit\s*card|credit\s*card\s+(?:bill\s+)?pay(?:ment|off)|withdraw\s+.*?\bcash\b|\batm\s+withdraw|\btransfer\b.*\b(?:to|from)\b.*\b(?:bank|cash|card|wallet))\b/i;
const RE_WALLETS_QUERY =
  /\b(?:wallets?|accounts?\s+balances?|bank\s+(?:vs|and|or)\s+cash|cash\s+in\s+hand|cash\s+wallet|credit\s*card\s+(?:bill|due|balance|limit|utilization|spend|status)|how\s+much\s+(?:cash|in\s+bank|on\s+(?:my\s+)?card))\b/i;
const RE_IS_INCOME =
  /\b(income|salary|received|got|credited|earned|bonus|freelance|refund|cashback)\b/i;
const RE_APPLY_BUDGETS =
  /\b(?:apply|auto[-\s]?set)\b.*\b(?:budget|limit|cap|recommend)/i;
const RE_SET_CAT_BUDGET =
  /\b(?:set|cap|limit|change|update)\b.*\b(?:budget|limit|cap)\b|\b(?:budget|limit|cap)\b.*\b(?:to|at|for)\b/i;
const RE_CREATE_BILL =
  /\b(?:add|create|set|remind|new)\b.*\b(?:monthly\s+bill|recurring\s+bill|bill|commitment|emi\s+bill)\b/i;
const RE_CREATE_GOAL =
  /\b(?:create|set|start|new)\b.*\b(?:goal|target)\b/i;
const RE_EMI_QUERY =
  /\b(?:emi|installments?|instalments?|no[-\s]?cost|monthly\s+payment)\b/i;
const RE_HEALTH_COACH =
  /\b(?:health\s*score|financial\s*health|save\s+more|cut\s+(?:expenses?|spending|costs?)|wasting|money\s+leak|reduce\s+spending|tips|advice|coach|audit\s+my|improve\s+my)\b/i;
const RE_MONTH_COMPARE =
  /\b(?:last\s+month|previous\s+month|vs\s+last\s+month|month\s+over\s+month|compare\s+months?)\b/i;
const RE_BIGGEST_TX =
  /\b(?:biggest|largest|highest|top\s+\d*\s*(?:expenses?|transactions?|purchases?|spends?)|most\s+expensive)\b/i;
const RE_SIP_PROJECTION =
  /\b(?:sip|compound|invest(?:ing)?)\b.*\b(\d{1,2})\s*(?:yrs?|years?)\b/i;
const RE_GOAL_TIMELINE =
  /\b(?:how\s+long|how\s+many\s+months?|when\s+(?:can|will)\s+i)\b.*\b(?:save|reach|accumulate|build)\b/i;
const RE_WEEK_QUERY =
  /\b(?:this\s+week|last\s+week|weekly|past\s+7\s*days|7\s*days)\b/i;
const RE_BILLS_QUERY =
  /\b(?:upcoming\s+bills?|bills?\s+due|due\s+dates?|unpaid\s+bills?|commitments?|pending\s+bills?|when\s+is\s+(?:my\s+)?(?:rent|emi|bill|electricity|wifi))\b/i;
const RE_PAYDAY_QUERY =
  /\b(?:payday|next\s+salary|days?\s+(?:left|until|to)\s+(?:payday|salary)|will\s+(?:my\s+)?money\s+last|runway|safe\s+daily|per\s+day|daily\s+(?:limit|allowance|budget|safe))\b/i;
const RE_SAVINGS_QUERY =
  /\b(?:how\s+much\s+did\s+i\s+save|savings?\s+(?:rate|progress|status|target|goal|rule)|10%\s*(?:rule|saving|target)|am\s+i\s+saving|hitting\s+(?:my\s+)?10%)\b/i;
const RE_TODAY_SPEND =
  /\btoday\b.*\b(?:spend|spent|expense)|\b(?:spend|spent|expense).*\btoday\b/i;
const RE_AVG_SPEND = /\baverage\b.*\b(?:month|spend|expense)/i;
const RE_AFFORD = /\b(?:can\s+i|afford|buy|purchase|worth\s+buying)\b/i;
const RE_PLAN_QUERY =
  /\b(?:invest|sip|limit|recommend|blueprint|60\/30\/10|50\/30\/20|allocate|plan|budget)\b/i;

const KNOWN_MERCHANTS: ReadonlyArray<[RegExp, string, string]> = [
  [/\bzomato\b/i, "Zomato", "Food"],
  [/\bswiggy\b/i, "Swiggy", "Food"],
  [/\bstarbucks\b/i, "Starbucks", "Food"],
  [/\bzepto\b/i, "Zepto", "Food"],
  [/\bblinkit\b/i, "Blinkit", "Food"],
  [/\binstamart\b/i, "Instamart", "Food"],
  [/\buber\b/i, "Uber", "Travel"],
  [/\bola\b/i, "Ola", "Travel"],
  [/\brapido\b/i, "Rapido", "Travel"],
  [/\birctc\b/i, "IRCTC", "Travel"],
  [/\bindigo\b/i, "IndiGo", "Travel"],
  [/\bamazon\b/i, "Amazon", "Shopping"],
  [/\bflipkart\b/i, "Flipkart", "Shopping"],
  [/\bmyntra\b/i, "Myntra", "Shopping"],
  [/\bajio\b/i, "Ajio", "Shopping"],
  [/\bnetflix\b/i, "Netflix", "Subscriptions"],
  [/\bspotify\b/i, "Spotify", "Subscriptions"],
  [/\byoutube\b/i, "YouTube", "Subscriptions"],
  [/\bprime\b/i, "Amazon Prime", "Subscriptions"],
  [/\bhotstar\b/i, "JioHotstar", "Subscriptions"],
  [/\bicloud\b/i, "Apple iCloud", "Subscriptions"],
  [/\bairtel\b/i, "Airtel", "Bills"],
  [/\bjio\b/i, "Jio", "Bills"],
  [/\bapollo\b/i, "Apollo Pharmacy", "Healthcare"],
];

const KEYWORD_CATEGORY_HINTS: ReadonlyArray<[RegExp, string]> = [
  [
    /\b(food|lunch|dinner|breakfast|brunch|chai|tea|coffee|snack|grocery|groceries|restaurant|cafe|biryani|pizza|burger)\b/i,
    "Food",
  ],
  [
    /\b(auto|cab|taxi|petrol|diesel|fuel|metro|bus|train|flight|toll|parking|travel|trip)\b/i,
    "Travel",
  ],
  [
    /\b(clothes|shirt|shoes|dress|electronics|gadget|headphones|watch|laptop|phone|shopping|gift)\b/i,
    "Shopping",
  ],
  [
    /\b(electricity|water|gas|wifi|broadband|internet|mobile|recharge|dth|utility|bill)\b/i,
    "Bills",
  ],
  [/\b(ott|subscription|membership)\b/i, "Subscriptions"],
  [
    /\b(doctor|medicine|pharmacy|medical|hospital|clinic|health|dental)\b/i,
    "Healthcare",
  ],
  [/\b(rent|landlord|pg|hostel)\b/i, "Rent"],
  [/\b(emi|loan|installment)\b/i, "Loan Repayment"],
];

function inferMerchantAndCategory(
  prompt: string,
  lower: string,
  categories: Category[],
  isIncome: boolean,
): { categoryName: string; merchant?: string } {
  let detectedMerchant: string | undefined;
  let merchantCategory: string | undefined;

  for (const [rx, label, cat] of KNOWN_MERCHANTS) {
    if (rx.test(prompt)) {
      detectedMerchant = label;
      merchantCategory = cat;
      break;
    }
  }

  if (!detectedMerchant) {
    const toAtFor = prompt.match(
      /\b(?:at|to|from)\s+([A-Z][A-Za-z0-9&'-]{1,22}(?:\s+[A-Z][A-Za-z0-9&'-]{1,22})?)/,
    );
    if (toAtFor) detectedMerchant = toAtFor[1].trim();
  }

  for (const c of categories) {
    if (lower.includes(c.name.toLowerCase())) {
      return { categoryName: c.name, merchant: detectedMerchant };
    }
  }

  if (isIncome) {
    return {
      categoryName: "Salary",
      merchant:
        detectedMerchant ||
        (/\bfreelance\b/i.test(prompt)
          ? "Freelance"
          : /\bbonus\b/i.test(prompt)
            ? "Bonus"
            : undefined),
    };
  }

  if (merchantCategory) {
    const existing = categories.find(
      (c) => c.name.toLowerCase() === merchantCategory!.toLowerCase(),
    );
    return {
      categoryName: existing ? existing.name : merchantCategory,
      merchant: detectedMerchant,
    };
  }

  for (const [regex, targetName] of KEYWORD_CATEGORY_HINTS) {
    if (regex.test(prompt)) {
      const existing = categories.find(
        (c) => c.name.toLowerCase() === targetName.toLowerCase(),
      );
      return {
        categoryName: existing ? existing.name : targetName,
        merchant: detectedMerchant,
      };
    }
  }

  return { categoryName: "Food", merchant: detectedMerchant };
}

function inferRelativeDate(prompt: string, todayIso: string): string {
  if (/\byesterday\b/i.test(prompt)) return shiftIsoDays(todayIso, -1);
  if (/\bday\s+before\s+yesterday\b/i.test(prompt)) {
    return shiftIsoDays(todayIso, -2);
  }
  const daysAgo = prompt.match(/\b(\d{1,2})\s*days?\s+ago\b/i);
  if (daysAgo) {
    return shiftIsoDays(todayIso, -Math.min(60, Number.parseInt(daysAgo[1], 10)));
  }
  return todayIso;
}

interface ChatContext {
  dash: DashboardData;
  txs: Transaction[];
  peerDebts: PeerDebt[];
  walletSummaries: WalletSummaryItem[];
  categories: Category[];
  getPlan: () => SmartFinancialPlan;
}

function buildChatContext(
  activeMonth?: string,
  aiConfigured = false,
): ChatContext {
  return onDeviceDb.getChatContext(activeMonth, aiConfigured);
}

/**
 * Multi-turn conversational follow-up resolver (100% offline):
 * Connects short follow-ups like `"what about 8k?"`, `"what if on 6m emi?"`,
 * `"okay log it"`, or `"set budget 6k for it"` to the previous user turn!
 */
function resolveConversationalFollowUp(
  prompt: string,
  history: AIMessage[],
  categories: Category[],
): string {
  const trimmed = prompt.trim();
  const prevUserMsgs = history.filter((m) => m.role === "user");
  const lastUser = prevUserMsgs[prevUserMsgs.length - 1]?.content || "";
  if (!lastUser) return trimmed;

  const amountsNow = extractMoneyAmounts(trimmed);
  const amountsPrev = extractMoneyAmounts(lastUser);

  // Case 1: "Log it" / "Record it" / "Save that expense" after an affordability check
  if (
    /^(?:ok(?:ay)?\s+)?(?:log|record|add|save|buy)\s+(?:it|that|this)\b/i.test(
      trimmed,
    ) &&
    amountsNow.length === 0 &&
    amountsPrev.length > 0
  ) {
    return `Record ${amountsPrev[0]} expense — ${lastUser}`;
  }

  // Case 2: "What if on 6m EMI?" / "Try 12 month EMI at 12%" (inherits price from previous turn)
  if (
    RE_EMI_QUERY.test(trimmed) &&
    amountsNow.length === 0 &&
    amountsPrev.length > 0
  ) {
    return `Should I buy for ${amountsPrev[0]} — ${trimmed}`;
  }

  // Case 3: "What about 8k?" / "How about ₹5,000?" / "And 10k?" (inherits previous Affordability or EMI intent)
  if (
    /^(?:what\s+about|how\s+about|and\s+(?:for|if)?|try|or)\b/i.test(trimmed) &&
    amountsNow.length > 0 &&
    !RE_LOG_VERB.test(trimmed)
  ) {
    if (RE_EMI_QUERY.test(lastUser)) {
      const prevTenure = lastUser.match(/(\d{1,2})\s*(?:-|\s)?\s*(?:months?|mo|m)\b/i)?.[0] || "6 months";
      const prevRate = lastUser.match(/(\d{1,2}(?:\.\d{1,2})?)\s*%/)?.[0] || "0%";
      return `Should I buy for ${amountsNow[0]} on ${prevTenure} EMI at ${prevRate}?`;
    }
    if (RE_AFFORD.test(lastUser)) {
      return `Can I afford ${amountsNow[0]}?`;
    }
  }

  // Case 4: Pronoun resolution ("it" / "that category") when previous turn discussed a specific category
  if (/\b(?:for\s+it|in\s+it|on\s+it|that\s+category)\b/i.test(trimmed)) {
    const prevCat = categories.find((c) =>
      lastUser.toLowerCase().includes(c.name.toLowerCase()),
    );
    if (prevCat) {
      return trimmed.replace(
        /\b(?:for\s+it|in\s+it|on\s+it|that\s+category)\b/gi,
        `for ${prevCat.name}`,
      );
    }
  }

  return trimmed;
}

/**
 * Fast check for 1-tap confirmable write proposals:
 * 1. Apply all recommended budgets
 * 2. Set a custom single-category budget ("Set Food budget to 8k")
 * 3. Create a recurring monthly bill ("Add monthly bill 2500 Wi-Fi on 15th")
 * 4. Create a protected savings goal ("Create goal 1.5L for Emergency Fund")
 * 5. Log expense / income (supports "5k", "1.2L", "120 + 250", merchants, and "yesterday" / "2 days ago")
 */
function tryParseActionProposal(
  prompt: string,
  ctx: ChatContext,
): {
  content: string;
  pendingAction: PendingActionPayload;
  suggestions: string[];
} | null {
  const trimmed = prompt.trim();
  const lower = trimmed.toLowerCase();
  const snap = ctx.dash.snapshot;
  const sym = snap.currency_symbol || "₹";

  // 1. Apply recommended spending limits
  if (RE_APPLY_BUDGETS.test(trimmed)) {
    const plan = ctx.getPlan();
    return {
      content: `I prepared **${plan.category_recommendations.length}** monthly category limits for **${formatHumanMonth(plan.period_month)}** based on your **${sym}${Number(plan.income_basis).toLocaleString("en-IN")}** income.\n\nTap **Confirm & Record** below to apply them.`,
      pendingAction: {
        action_type: "apply_recommended_budgets",
        summary: `Apply ${plan.category_recommendations.length} recommended monthly spending limits for ${plan.period_month}`,
        data: { period_month: plan.period_month },
      },
      suggestions: ["Financial health score", "Upcoming bills", "10% savings status"],
    };
  }

  // 2. Set a single category budget ("Set Food budget to 8k", "Limit Shopping to 6000")
  if (!RE_IS_QUESTION.test(trimmed) && RE_SET_CAT_BUDGET.test(trimmed)) {
    const matchedCat = ctx.categories.find(
      (c) => c.kind !== "income" && lower.includes(c.name.toLowerCase()),
    );
    const amounts = extractMoneyAmounts(trimmed);
    if (matchedCat && amounts.length > 0) {
      const limitAmt = amounts[0];
      return {
        content: `Ready to set your **${matchedCat.name}** monthly budget limit to **${fmtMoney(toCents(limitAmt), sym)}** for **${formatHumanMonth(snap.period_month)}**.\n\nTap **Confirm & Record** below to save it.`,
        pendingAction: {
          action_type: "set_category_budget",
          summary: `Set ${matchedCat.name} budget: ${fmtMoney(toCents(limitAmt), sym)}`,
          data: {
            category_name: matchedCat.name,
            period_month: snap.period_month,
            limit_amount: limitAmt,
          },
        },
        suggestions: [
          `How much did I spend on ${matchedCat.name}?`,
          "Financial health score",
        ],
      };
    }
  }

  // 3. Create an upcoming monthly bill ("Add monthly bill 2500 Wi-Fi due 15th")
  if (!RE_IS_QUESTION.test(trimmed) && RE_CREATE_BILL.test(trimmed)) {
    const amounts = extractMoneyAmounts(trimmed);
    if (amounts.length > 0) {
      const billAmt = amounts[0];
      const dayMatch = trimmed.match(
        /\b(?:on|due|day|every)\s+(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)?\b|\b(\d{1,2})(?:st|nd|rd|th)\b/i,
      );
      const dueDay = Math.min(
        31,
        Math.max(1, Number.parseInt(dayMatch?.[1] || dayMatch?.[2] || "5", 10)),
      );
      const { categoryName, merchant } = inferMerchantAndCategory(
        trimmed,
        lower,
        ctx.categories,
        false,
      );
      const billTitle =
        merchant ||
        (/\brent\b/i.test(trimmed)
          ? "House Rent"
          : /\bwifi|broadband|internet\b/i.test(trimmed)
            ? "Wi-Fi / Broadband"
            : /\belectricity\b/i.test(trimmed)
              ? "Electricity Bill"
              : /\bemi\b/i.test(trimmed)
                ? "Monthly EMI"
                : `${categoryName} Bill`);
      const nextDue = nextDueIsoForDay(dueDay, todayIsoDate());

      return {
        content: `Ready to reserve **${billTitle}** (**${fmtMoney(toCents(billAmt), sym)}/month**, due every **${dueDay}th** — next due **${formatHumanDate(nextDue)}**) before your daily safe spend.\n\nTap **Confirm & Record** below to add this bill.`,
        pendingAction: {
          action_type: "create_commitment",
          summary: `Add Monthly Bill: ${billTitle} (${fmtMoney(toCents(billAmt), sym)})`,
          data: {
            title: billTitle,
            amount: billAmt,
            category_name: categoryName === "Food" ? "Bills" : categoryName,
            due_day: dueDay,
            next_due_date: nextDue,
            frequency: "monthly",
          },
        },
        suggestions: ["What upcoming bills are due?", "Will my money last until payday?"],
      };
    }
  }

  // 4. Create savings goal ("Create goal 1.5L for Emergency Fund")
  if (!RE_IS_QUESTION.test(trimmed) && RE_CREATE_GOAL.test(trimmed)) {
    const amounts = extractMoneyAmounts(trimmed);
    if (amounts.length > 0) {
      const targetAmt = amounts[0];
      const forMatch = trimmed.match(/\bfor\s+([a-zA-Z0-9 &/-]{2,32})$/i);
      const goalName = forMatch ? forMatch[1].trim() : "Protected Savings Goal";
      return {
        content: `Ready to create **${goalName}** with a target of **${fmtMoney(toCents(targetAmt), sym)}**.\n\nTap **Confirm & Record** below to save it.`,
        pendingAction: {
          action_type: "create_savings_goal",
          summary: `Create ${goalName} (${fmtMoney(toCents(targetAmt), sym)})`,
          data: {
            name: goalName,
            target_amount: targetAmt,
          },
        },
        suggestions: [
          `How long to save ${Math.round(targetAmt)}?`,
          "Am I hitting my 10% monthly savings goal?",
        ],
      };
    }
  }

  // 4.5. Record a Lend / Borrow ("Udhaar") entry ("Lent 2k to Rahul for dinner", "Borrowed 1500 from Ameen", "I owe Ameen 500 for cab")
  if (!RE_IS_QUESTION.test(trimmed) && RE_PEER_DEBT_ACTION.test(trimmed)) {
    const amounts = extractMoneyAmounts(trimmed);
    if (amounts.length > 0) {
      const amt = amounts[0];
      const isBorrowed =
        /\b(?:borrowed|borrow)\b|\bi\s+owe\b|^owe\s+/i.test(trimmed);
      const direction: "lent" | "borrowed" = isBorrowed ? "borrowed" : "lent";
      const affectCash =
        direction === "lent" ? true : /\b(?:borrowed|borrow)\b/i.test(trimmed);

      const owesMeMatch = trimmed.match(
        /\b(?!who\b|what\b|someone\b|nobody\b)([A-Za-z][A-Za-z.'-]{1,22})\s+owes\s+me\b/i,
      );
      const iOweMatch = trimmed.match(
        /(?:\bi\s+owe|^owe)\s+(?:to\s+)?(?!for\b|₹|\d)([A-Za-z][A-Za-z.'-]{1,22})/i,
      );
      const toFromMatch = trimmed.match(
        /\b(?:to|from)\s+(?!my\b|bank\b|account\b|for\b|₹|\d)([A-Za-z][A-Za-z.'-]{1,22})/i,
      );
      const verbNameMatch = trimmed.match(
        /\b(?:lent|lend|borrowed|borrow)\s+(?!to\b|from\b|for\b|₹|\d)([A-Za-z][A-Za-z.'-]{1,22})/i,
      );
      const rawPerson =
        owesMeMatch?.[1] ||
        iOweMatch?.[1] ||
        toFromMatch?.[1] ||
        verbNameMatch?.[1] ||
        "Friend";
      const personName =
        rawPerson.charAt(0).toUpperCase() + rawPerson.slice(1);

      const forMatch = trimmed.match(/\bfor\s+([A-Za-z0-9 &/'-]{2,36})$/i);
      const cleanReason = forMatch
        ? forMatch[1].replace(/\b(?:in\s+\d+\s+days?|yesterday|today)\b/gi, "").trim()
        : "";
      const dueInMatch = trimmed.match(/\bin\s+(\d{1,2})\s*days?\b/i);
      const today = todayIsoDate();
      const createdOn = inferRelativeDate(trimmed, today);
      const dueDate = dueInMatch
        ? shiftIsoDays(today, Math.min(90, Number.parseInt(dueInMatch[1], 10)))
        : null;

      const actionDesc =
        direction === "lent"
          ? `**${personName}** owes you **${fmtMoney(toCents(amt), sym)}** *(deducted from current cash until repaid — not counted as spending)*`
          : affectCash
            ? `You borrowed **${fmtMoney(toCents(amt), sym)}** from **${personName}** *(added to cash & reserved for repayment)*`
            : `You owe **${personName}** **${fmtMoney(toCents(amt), sym)}** *(locked in reserved bills so safe daily spend sets it aside)*`;

      return {
        content: `Ready to record in **Lend & Split**: ${actionDesc}${cleanReason ? ` for **${cleanReason}**` : ""}${dueDate ? ` (due **${formatHumanDate(dueDate)}**)` : ""}.\n\nTap **Confirm & Record** below to save it.`,
        pendingAction: {
          action_type: "create_peer_debt",
          summary:
            direction === "lent"
              ? `${personName} owes you ${fmtMoney(toCents(amt), sym)}`
              : `You owe ${personName} ${fmtMoney(toCents(amt), sym)}`,
          data: {
            person_name: personName,
            direction,
            amount: amt,
            created_on: createdOn,
            due_date: dueDate,
            reason: cleanReason || undefined,
            affect_cash_balance: affectCash,
          },
        },
        suggestions: [
          "Who owes me money?",
          "Will my money last until payday?",
        ],
      };
    }
  }

  // 4.8. Wallet Transfer / ATM Cash Withdrawal / Credit Card Bill Payoff
  if (!RE_IS_QUESTION.test(trimmed) && RE_WALLET_TRANSFER_ACTION.test(trimmed)) {
    const amounts = extractMoneyAmounts(trimmed);
    const bankW =
      ctx.walletSummaries.find((s) => s.wallet.kind === "bank")?.wallet ||
      ctx.walletSummaries.find((s) => s.wallet.kind !== "credit_card")?.wallet;
    const cashW = ctx.walletSummaries.find((s) => s.wallet.kind === "cash")?.wallet;
    const cardSummary = ctx.walletSummaries.find(
      (s) => s.wallet.kind === "credit_card",
    );
    const cardW = cardSummary?.wallet;

    const isCardPayoff = /\bcredit\s*card\b/i.test(trimmed);
    const isCashToBank = /\bfrom\s+cash\b.*\bto\s+bank\b/i.test(trimmed);
    const fromW = isCashToBank ? cashW : bankW;
    const toW = isCardPayoff ? cardW : isCashToBank ? bankW : cashW;
    const fallbackCardDue = cardSummary
      ? Math.max(0, Number.parseFloat(cardSummary.current_balance) || 0)
      : 0;
    const transferAmt = amounts[0] || (isCardPayoff ? fallbackCardDue : 0);

    if (fromW && toW && fromW.id !== toW.id && transferAmt > 0) {
      const note = isCardPayoff
        ? "Credit card bill payoff"
        : isCashToBank
          ? "Cash deposit to bank"
          : "ATM / cash transfer";
      return {
        content: `Ready to transfer **${fmtMoney(toCents(transferAmt), sym)}** from **${fromW.name}** to **${toW.name}** *(${isCardPayoff ? "pays down your unpaid credit card bill without double-counting monthly expenses" : "moves funds between wallets without counting as spending"})*.\n\nTap **Confirm & Record** below to save it.`,
        pendingAction: {
          action_type: "transfer_wallet",
          summary: `${fromW.name} -> ${toW.name}: ${fmtMoney(toCents(transferAmt), sym)}`,
          data: {
            from_wallet_id: fromW.id,
            to_wallet_id: toW.id,
            amount: transferAmt,
            transferred_on: inferRelativeDate(trimmed, todayIsoDate()),
            note,
          },
        },
        suggestions: ["Show my wallets & card balance", "Financial health score"],
      };
    }
  }

  // 5. Log an expense or income (supports multi-item "+" addition, "5k"/"1.2L", merchants, wallets & relative dates)
  if (!RE_IS_QUESTION.test(trimmed) && RE_LOG_VERB.test(trimmed)) {
    const amounts = extractMoneyAmounts(trimmed);
    if (amounts.length > 0) {
      const hasPlusCombo = /\+/.test(trimmed) && amounts.length > 1;
      const totalAmount = hasPlusCombo
        ? Math.round(amounts.reduce((a, b) => a + b, 0) * 100) / 100
        : amounts[0];
      const isIncome = RE_IS_INCOME.test(trimmed);
      const { categoryName, merchant } = inferMerchantAndCategory(
        trimmed,
        lower,
        ctx.categories,
        isIncome,
      );
      const matchedWallet =
        ctx.walletSummaries.find((s) =>
          lower.includes(s.wallet.name.toLowerCase()),
        )?.wallet ||
        (!isIncome && /\bcredit\s*card|\bon\s+card|\bvia\s+card|\bcc\b/i.test(trimmed)
          ? ctx.walletSummaries.find((s) => s.wallet.kind === "credit_card")?.wallet
          : /\b(?:in\s+|via\s+|by\s+|with\s+)?cash\b/i.test(trimmed)
            ? ctx.walletSummaries.find((s) => s.wallet.kind === "cash")?.wallet
            : undefined);

      const occDate = inferRelativeDate(trimmed, todayIsoDate());
      const merchantText = merchant ? ` (${merchant})` : "";
      const walletText = matchedWallet ? ` via **${matchedWallet.name}**` : "";
      const sumNote = hasPlusCombo
        ? `Combined items (${amounts.join(" + ")})`
        : undefined;

      return {
        content: `Ready to save **${fmtMoney(toCents(totalAmount), sym)}**${hasPlusCombo ? ` *(${amounts.length} items combined)*` : ""} as ${isIncome ? "income" : "an expense"} under **${categoryName}**${merchantText}${walletText} on **${formatHumanDate(occDate)}**.\n\nTap **Confirm & Record** below to add it to your ledger.`,
        pendingAction: {
          action_type: "add_transaction",
          summary: `Record ${isIncome ? "Income" : "Expense"}: ${fmtMoney(toCents(totalAmount), sym)} (${categoryName}${matchedWallet ? ` · ${matchedWallet.name}` : ""})`,
          data: {
            type: isIncome ? "income" : "expense",
            amount: totalAmount,
            category_name: categoryName,
            occurred_on: occDate,
            wallet_id: matchedWallet?.id,
            merchant,
            notes: sumNote,
          },
        },
        suggestions: [
          "Show my wallets & card balance",
          "How much did I spend today?",
          "Financial health score",
        ],
      };
    }
  }

  return null;
}

/**
 * Computes a deterministic 0-100 Financial Health Score + habit leak diagnosis.
 */
function buildHealthScoreAndLeakCoach(ctx: ChatContext): {
  content: string;
  suggestions: string[];
} {
  const { dash, txs } = ctx;
  const snap = dash.snapshot;
  const sym = snap.currency_symbol || "₹";
  const monthPrefix = snap.period_month.slice(0, 7);

  const incomeCents =
    toCents(snap.monthly_income) ||
    toCents(dash.profile.monthly_income_expected);
  const netSavedCents = Math.max(
    toCents(snap.monthly_savings_contributed),
    Math.max(0, toCents(snap.monthly_net_savings)),
  );
  const tenPctTarget = Math.round(incomeCents * 0.1);

  // Pillar 1: 10% Savings Rule (0-30)
  const savingsPts =
    tenPctTarget > 0
      ? Math.min(30, Math.round((netSavedCents / tenPctTarget) * 30))
      : toCents(snap.available_balance) > 0
        ? 18
        : 0;

  // Pillar 2: Bill Coverage & Runway (0-30)
  const discCents = toCents(snap.discretionary_remaining);
  const runwayPts = snap.is_deficit
    ? 5
    : snap.will_last_until_payday && discCents > 0
      ? 30
      : discCents > 0
        ? 20
        : 10;

  // Pillar 3: Budget Discipline (0-20)
  const statuses = snap.budget_statuses;
  const exceededCount = statuses.filter((b) => b.status === "exceeded").length;
  const warnCount = statuses.filter((b) => b.status === "warning").length;
  const budgetPts =
    statuses.length === 0
      ? 14
      : Math.max(0, 20 - exceededCount * 8 - warnCount * 3);

  // Pillar 4: Weekly Burn vs Safe 7-Day Pace (0-20)
  const weekSpent = toCents(snap.weekly_expenses);
  const safeWeek = toCents(snap.daily_safe_to_spend) * 7;
  const pacePts =
    safeWeek <= 0
      ? 12
      : weekSpent <= safeWeek
        ? 20
        : Math.max(4, 20 - Math.round(((weekSpent - safeWeek) / safeWeek) * 20));

  const score = Math.min(100, savingsPts + runwayPts + budgetPts + pacePts);
  const grade =
    score >= 80
      ? "Excellent"
      : score >= 65
        ? "Healthy"
        : score >= 45
          ? "Needs Attention"
          : "Critical";

  // Find top non-fixed discretionary leak category this month
  const nonFixedCats = snap.category_breakdown.filter(
    (c) => !/^(rent|loan|emi|bills?)$/i.test(c.category_name.trim()),
  );
  const topLeak = nonFixedCats[0] || snap.category_breakdown[0];
  const trimTwentyCents = topLeak ? Math.round(toCents(topLeak.amount) * 0.2) : 0;

  // Largest single outflow this month
  let largestTx: Transaction | null = null;
  for (const tx of txs) {
    if (
      (tx.type === "expense" || tx.type === "deduction") &&
      tx.occurred_on.slice(0, 7) === monthPrefix
    ) {
      if (!largestTx || toCents(tx.amount) > toCents(largestTx.amount)) {
        largestTx = tx;
      }
    }
  }

  const lines: string[] = [
    `### Financial Health Score: **${score} / 100 (${grade})**`,
    `- **10% Monthly Savings:** ${savingsPts}/30 pts (${tenPctTarget > 0 ? `${fmtMoney(netSavedCents, sym)} saved vs ${fmtMoney(tenPctTarget, sym)} target` : "add salary to benchmark"})`,
    `- **Payday Runway & Bills:** ${runwayPts}/30 pts (${fmtMoney(discCents, sym)} free across ${snap.days_until_payday}d)`,
    `- **Budget & Weekly Pace:** ${budgetPts + pacePts}/40 pts (${exceededCount > 0 ? `${exceededCount} category over limit` : warnCount > 0 ? `${warnCount} nearing limit` : "within limits"})`,
  ];

  if (topLeak && trimTwentyCents > 0) {
    lines.push(
      `\n### Fastest Way to Save More`,
      `- **Top Flexible Spend:** **${topLeak.category_name}** (${fmtMoney(toCents(topLeak.amount), sym)} — ${Math.round(Number(topLeak.share_pct))}% of monthly spending)`,
      `- **20% Trim Opportunity:** Cutting **${topLeak.category_name}** by 20% unlocks **+${fmtMoney(trimTwentyCents, sym)}/month** (**+${fmtMoney(trimTwentyCents * 12, sym)}/year**).`,
    );
  }

  if (largestTx) {
    lines.push(
      `- **Biggest Single Outflow:** **${largestTx.merchant || largestTx.category_name}** — ${fmtMoney(toCents(largestTx.amount), sym)} on ${formatHumanDate(largestTx.occurred_on)}`,
    );
  }

  return {
    content: lines.join("\n"),
    suggestions: [
      topLeak
        ? `Set ${topLeak.category_name} budget to ${Math.max(500, Math.round((toCents(topLeak.amount) * 0.8) / 100))}`
        : "Apply recommended budgets",
      "Compare this month vs last month",
      "Show my biggest expenses",
    ],
  };
}

/**
 * Rich, 100% offline financial intelligence engine with contextual next-question suggestions.
 */
function buildOfflineAnswer(
  prompt: string,
  ctx: ChatContext,
): { content: string; suggestions: string[] } {
  const trimmed = prompt.trim();
  const lower = trimmed.toLowerCase();
  const { dash, txs } = ctx;
  const snap = dash.snapshot;
  const sym = snap.currency_symbol || "₹";
  const monthLabel = formatHumanMonth(snap.period_month);
  const paydayLabel = formatHumanDate(snap.effective_payday);

  // 1. Financial Health Score & Habit Leak Coach ("How can I save more?", "Financial health score")
  if (RE_HEALTH_COACH.test(trimmed)) {
    return buildHealthScoreAndLeakCoach(ctx);
  }

  // 2. Compound SIP / Investment Growth Calculator ("Invest 5k per month for 5 years")
  const sipMatch = trimmed.match(RE_SIP_PROJECTION);
  if (sipMatch) {
    const years = Math.min(40, Math.max(1, Number.parseInt(sipMatch[1], 10)));
    const amounts = extractMoneyAmounts(trimmed);
    const monthlySip =
      amounts[0] ||
      Math.max(
        1000,
        Math.round(
          (Number.parseFloat(ctx.getPlan().invest_recommended) || 5000),
        ),
      );
    const months = years * 12;
    const totalInvested = monthlySip * months;

    const calcCorpus = (annualPct: number) => {
      const r = annualPct / 12 / 100;
      return monthlySip * ((Math.pow(1 + r, months) - 1) / r) * (1 + r);
    };
    const equityCorpus = calcCorpus(12);
    const safeCorpus = calcCorpus(7);

    return {
      content: `### ${years}-Year Monthly SIP Projection (${fmtMoney(toCents(monthlySip), sym)}/mo)\n- **Total Money Invested:** ${fmtMoney(toCents(totalInvested), sym)} (${months} months)\n- **Index Equity SIP (~12% p.a.):** **${fmtMoney(toCents(equityCorpus), sym)}** *(+${fmtMoney(toCents(equityCorpus - totalInvested), sym)} wealth gained)*\n- **Conservative Debt / FD (~7% p.a.):** **${fmtMoney(toCents(safeCorpus), sym)}** *(+${fmtMoney(toCents(safeCorpus - totalInvested), sym)} returns)*`,
      suggestions: [
        `If I invest ${Math.round(monthlySip * 1.5)} per month for ${years} years`,
        "Show my Spend & Invest plan",
        "Am I hitting my 10% monthly savings goal?",
      ],
    };
  }

  // 3. Goal Timeline Calculator ("How long to save 1.5 lakh?")
  if (RE_GOAL_TIMELINE.test(trimmed)) {
    const amounts = extractMoneyAmounts(trimmed);
    const targetAmt = amounts[0] || 100_000;
    const existingSaved = Math.max(
      0,
      Number.parseFloat(snap.total_savings_accumulated) || 0,
    );
    const remaining = Math.max(0, targetAmt - existingSaved);
    const incomeNum =
      Number.parseFloat(snap.monthly_income) ||
      Number.parseFloat(dash.profile.monthly_income_expected || "0") ||
      0;
    const currentNetSave = Math.max(
      Number.parseFloat(snap.monthly_savings_contributed) || 0,
      Math.max(0, Number.parseFloat(snap.monthly_net_savings) || 0),
    );
    const monthlyPace = Math.max(currentNetSave, incomeNum * 0.1);

    if (monthlyPace <= 0) {
      return {
        content: `### Goal Timeline (${fmtMoney(toCents(targetAmt), sym)})\nAdd your monthly salary or log an income entry first so I can calculate how many months it takes at your real saving pace.`,
        suggestions: ["Add 45000 salary", "Show my Spend & Invest plan"],
      };
    }

    const monthsNeeded = Math.max(1, Math.ceil(remaining / monthlyPace));
    const boostedPace = monthlyPace + 3000; // +₹100/day boost
    const boostedMonths = Math.max(1, Math.ceil(remaining / boostedPace));
    const finishLabel = shiftMonthsLabel(snap.period_month, monthsNeeded);

    return {
      content: `### Timeline to Save ${fmtMoney(toCents(targetAmt), sym)}\n- **Already Saved in Goals:** ${fmtMoney(toCents(existingSaved), sym)}\n- **Remaining Needed:** ${fmtMoney(toCents(remaining), sym)}\n- **At Your Pace (${fmtMoney(toCents(monthlyPace), sym)}/mo):** **${monthsNeeded} month(s)** (~**${finishLabel}**)\n- **Fast-Track (+${sym}100/day saved):** **${boostedMonths} month(s)** *(saves ${Math.max(0, monthsNeeded - boostedMonths)} mo)*`,
      suggestions: [
        `Create goal ${Math.round(targetAmt)}`,
        "How can I save more money?",
      ],
    };
  }

  // 4. EMI / Installment & Cash-vs-EMI Comparison
  if (RE_EMI_QUERY.test(trimmed)) {
    const tenureMatch = trimmed.match(
      /(\d{1,2})\s*(?:-|\s)?\s*(?:months?|mo|m)\b/i,
    );
    const rateMatch = trimmed.match(/(\d{1,2}(?:\.\d{1,2})?)\s*%/);
    const downMatch = trimmed.match(
      /down\s*payment[^0-9₹$€£]*([₹$€£]?\s*\d[\d,]*(?:\.\d{1,2})?\s*(?:k|l|lac|lakh|cr)?)/i,
    );
    const downPayment = downMatch
      ? extractMoneyAmounts(downMatch[1])[0] || 0
      : 0;
    const cleanedForPrice = downMatch
      ? trimmed.replace(downMatch[0], "")
      : trimmed;
    const moneyAmounts = extractMoneyAmounts(cleanedForPrice);

    const totalPrice = moneyAmounts[0] || 30_000;
    const tenure = tenureMatch
      ? Math.max(1, Number.parseInt(tenureMatch[1], 10))
      : 6;
    const annualRate = rateMatch ? Number.parseFloat(rateMatch[1]) : 0;
    const safeDown = Math.min(totalPrice, downPayment);
    const principal = Math.max(0, totalPrice - safeDown);
    const monthlyRate = annualRate / 12 / 100;
    const emi =
      principal <= 0
        ? 0
        : monthlyRate <= 0
          ? principal / tenure
          : (principal * monthlyRate * Math.pow(1 + monthlyRate, tenure)) /
            (Math.pow(1 + monthlyRate, tenure) - 1);
    const totalInterest = Math.max(0, emi * tenure - principal);

    const discNow = Math.max(
      0,
      Number.parseFloat(snap.discretionary_remaining) || 0,
    );
    const incomeBasis = Math.max(
      Number.parseFloat(snap.monthly_income) || 0,
      Number.parseFloat(dash.profile.monthly_income_expected || "0") || 0,
    );
    const existingBills = dash.upcoming_commitments.reduce(
      (s, c) => s + (Number.parseFloat(c.amount) || 0),
      0,
    );
    const tenPctSavings = incomeBasis * 0.1;
    const newFixedLoad = existingBills + emi;
    const roomAfterSavings =
      incomeBasis > 0
        ? incomeBasis - newFixedLoad - tenPctSavings
        : discNow - safeDown - emi;

    const recommendation =
      discNow >= totalPrice && annualRate > 0
        ? `You already have **${fmtMoney(toCents(discNow), sym)}** in free cash — paying upfront saves **${fmtMoney(toCents(totalInterest), sym)}** in interest while still protecting your bills.`
        : roomAfterSavings >= 0 && safeDown <= discNow
          ? `This **${tenure}-month EMI** fits your monthly cashflow while keeping your **10% monthly savings** (${fmtMoney(toCents(tenPctSavings), sym)}/mo) protected.`
          : `Caution: **${fmtMoney(toCents(emi), sym)}/mo** pushes your fixed bills too high and risks squeezing your **10% monthly savings** — consider a smaller price or waiting ${Math.max(2, Math.ceil(principal / Math.max(1, emi * 1.2)))} months.`;

    return {
      content: `### EMI vs Cash Analysis (${fmtMoney(toCents(totalPrice), sym)})\n${recommendation}\n- **Monthly EMI (${tenure}m @ ${annualRate}%):** **${fmtMoney(toCents(emi), sym)}/mo**\n- **Extra Interest Cost:** ${fmtMoney(toCents(totalInterest), sym)} (Total: ${fmtMoney(toCents(emi * tenure + safeDown), sym)})\n- **New Fixed Monthly Bills:** ${fmtMoney(toCents(newFixedLoad), sym)}/mo\n- **Free Cash Buffer Today:** ${fmtMoney(toCents(discNow), sym)}`,
      suggestions: [
        `Can I afford ${Math.round(totalPrice)} upfront?`,
        `Add monthly bill ${Math.round(emi)} EMI on 5th`,
        `What about ${Math.round(totalPrice * 0.7)}?`,
      ],
    };
  }

  // 5. Month-over-Month Comparison ("Compare this month vs last month")
  if (RE_MONTH_COMPARE.test(trimmed)) {
    const [cy, cm] = snap.period_month.slice(0, 7).split("-").map(Number);
    const prevY = cm === 1 ? cy - 1 : cy;
    const prevM = cm === 1 ? 12 : cm - 1;
    const prevYm = `${prevY}-${String(prevM).padStart(2, "0")}`;
    const curYm = snap.period_month.slice(0, 7);

    let prevInc = 0;
    let prevExp = 0;
    for (const tx of txs) {
      if (tx.occurred_on.slice(0, 7) !== prevYm) continue;
      const c = toCents(tx.amount);
      if (tx.type === "income") prevInc += c;
      else prevExp += c;
    }

    const curInc = toCents(snap.monthly_income);
    const curExp = toCents(snap.total_expenses);
    const deltaLine =
      prevExp > 0
        ? `${curExp <= prevExp ? "Down" : "Up"} **${Math.abs(Math.round(((curExp - prevExp) / prevExp) * 100))}%** (${fmtMoney(Math.abs(curExp - prevExp), sym)} ${curExp <= prevExp ? "less" : "more"} than ${formatHumanMonth(prevYm)})`
        : `No expenses recorded in ${formatHumanMonth(prevYm)}`;

    return {
      content: `### ${formatHumanMonth(curYm)} vs ${formatHumanMonth(prevYm)}\n- **This Month Spent:** **${fmtMoney(curExp, sym)}** (Income: ${fmtMoney(curInc, sym)})\n- **Last Month Spent:** ${fmtMoney(prevExp, sym)} (Income: ${fmtMoney(prevInc, sym)})\n- **Spending Change:** ${deltaLine}\n- **This Month Savings Rate:** **${snap.savings_rate_pct}%**`,
      suggestions: [
        "How can I save more money?",
        "Show my biggest expenses",
        "How much did I spend this week vs last week?",
      ],
    };
  }

  // 6. Biggest / Top Transactions Query ("Show my biggest expenses")
  if (RE_BIGGEST_TX.test(trimmed)) {
    const curYm = snap.period_month.slice(0, 7);
    const monthOutflows = txs
      .filter(
        (t) =>
          (t.type === "expense" || t.type === "deduction") &&
          t.occurred_on.slice(0, 7) === curYm,
      )
      .sort((a, b) => toCents(b.amount) - toCents(a.amount))
      .slice(0, 5);

    const list = (
      monthOutflows.length > 0
        ? monthOutflows
        : txs
            .filter((t) => t.type === "expense" || t.type === "deduction")
            .sort((a, b) => toCents(b.amount) - toCents(a.amount))
            .slice(0, 5)
    )
      .map(
        (t, idx) =>
          `${idx + 1}. **${t.merchant || t.category_name}** (${t.category_name}): **${fmtMoney(toCents(t.amount), sym)}** — ${formatHumanDate(t.occurred_on)}`,
      )
      .join("\n");

    return {
      content: list
        ? `### Top Largest Expenses\n${list}`
        : `### Top Largest Expenses\nNo expenses recorded yet.`,
      suggestions: [
        "How can I save more money?",
        "Where am I spending most?",
      ],
    };
  }

  // 7. Weekly Spending & Week-over-Week Habit Comparison
  if (RE_WEEK_QUERY.test(trimmed)) {
    const today = snap.as_of_date || todayIsoDate();
    const thisWeekStart = shiftIsoDays(today, -6);
    const prevWeekEnd = shiftIsoDays(today, -7);
    const prevWeekStart = shiftIsoDays(today, -13);

    let thisWeekCents = 0;
    let prevWeekCents = 0;
    const weekCats = new Map<string, number>();

    for (const tx of txs) {
      if (tx.type !== "expense" && tx.type !== "deduction") continue;
      const occ = tx.occurred_on.slice(0, 10);
      const c = toCents(tx.amount);
      if (occ >= thisWeekStart && occ <= today) {
        thisWeekCents += c;
        weekCats.set(
          tx.category_name,
          (weekCats.get(tx.category_name) || 0) + c,
        );
      } else if (occ >= prevWeekStart && occ <= prevWeekEnd) {
        prevWeekCents += c;
      }
    }

    const safeWeekCents = toCents(snap.daily_safe_to_spend) * 7;
    const topWeekCat = Array.from(weekCats.entries()).sort(
      (a, b) => b[1] - a[1],
    )[0];
    const diffTrend =
      prevWeekCents > 0
        ? `${thisWeekCents <= prevWeekCents ? "Down" : "Up"} **${Math.abs(Math.round(((thisWeekCents - prevWeekCents) / prevWeekCents) * 100))}%** vs previous 7 days (${fmtMoney(prevWeekCents, sym)})`
        : "No expenses recorded in the previous 7 days";

    return {
      content: `### 7-Day Spending & Habit Check\n- **Last 7 Days Spent:** **${fmtMoney(thisWeekCents, sym)}**\n- **Safe 7-Day Pace:** ${fmtMoney(safeWeekCents, sym)} (${thisWeekCents <= safeWeekCents ? "On safe pace" : `Over safe pace by ${fmtMoney(thisWeekCents - safeWeekCents, sym)}`})\n- **Week-over-Week Trend:** ${diffTrend}${topWeekCat ? `\n- **Top Category This Week:** **${topWeekCat[0]}** (${fmtMoney(topWeekCat[1], sym)})` : ""}`,
      suggestions: [
        "Compare this month vs last month",
        "Financial health score",
        "How much did I spend today?",
      ],
    };
  }

  // 8. Upcoming Bills & Due Dates
  if (RE_BILLS_QUERY.test(trimmed)) {
    const bills = dash.upcoming_commitments;
    if (bills.length === 0) {
      return {
        content: `### Upcoming Bills\nYou have **no unpaid bills** scheduled right now. Say **"Add monthly bill 2500 Wi-Fi due 15th"** or add bills in **Bills & Expenses** so Balancio locks them automatically.`,
        suggestions: [
          "Add monthly bill 2500 Wi-Fi due 15th",
          "Will my money last until payday?",
        ],
      };
    }
    const lines = bills
      .slice(0, 6)
      .map(
        (b) =>
          `- **${b.title}**: **${fmtMoney(toCents(b.amount), sym)}** — due **${formatHumanDate(b.next_due_date)}**`,
      )
      .join("\n");
    const lockedBills = toCents(snap.reserved_commitments);
    const avail = toCents(snap.available_balance);
    return {
      content: `### Upcoming Unpaid Bills (${bills.length})\n${lines}\n\n- **Locked Before Safe Spend:** **${fmtMoney(lockedBills, sym)}**\n- **Coverage Status:** ${avail >= lockedBills ? `100% covered by your ${fmtMoney(avail, sym)} balance` : `Shortfall of ${fmtMoney(lockedBills - avail, sym)} — avoid non-essential spending`}`,
      suggestions: [
        "Will my money last until payday?",
        "Financial health score",
      ],
    };
  }

  // 8.5. Lend, Borrow & Split ("Udhaar") Queries ("Who owes me money?", "Do I owe anyone?")
  const matchedPeerPerson = ctx.peerDebts.find(
    (d) =>
      d.status === "pending" &&
      new RegExp(
        `\\b${d.person_name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`,
        "i",
      ).test(trimmed) &&
      /\b(?:owe|owes|owed|udhaar|lent|borrowed|back|due|pending|pay|split)\b/i.test(
        lower,
      ),
  );
  if (RE_PEER_DEBT_QUERY.test(trimmed) || matchedPeerPerson) {
    const active = ctx.peerDebts.filter(
      (d) => d.status === "pending" && toCents(d.remaining_amount) > 0,
    );
    const lent = active.filter((d) => d.direction === "lent");
    const borrowed = active.filter((d) => d.direction === "borrowed");
    const lentCents = lent.reduce((s, d) => s + toCents(d.remaining_amount), 0);
    const borrowedCents = borrowed.reduce(
      (s, d) => s + toCents(d.remaining_amount),
      0,
    );
    const netCents = lentCents - borrowedCents;

    if (active.length === 0) {
      return {
        content: `### Lend, Borrow & Split Status\nAll settled! Nobody owes you money right now and you don't owe anyone.\n- Say **"Lent 1200 to Rahul for dinner"** or **"I owe Ameen 500 for cab"** to track an entry, or open **Lend & Split** from Home to split a group bill.`,
        suggestions: [
          "Lent 1200 to Rahul for dinner",
          "Financial health score",
        ],
      };
    }

    const formatLine = (d: PeerDebt) =>
      `- **${d.person_name}**: **${fmtMoney(toCents(d.remaining_amount), sym)}**${d.reason ? ` (${d.reason})` : ""}${d.due_date ? ` — due **${formatHumanDate(d.due_date)}**` : ""}`;

    const sections: string[] = [
      `### Lend, Borrow & Split Summary`,
      `- **Friends Owe You:** **${fmtMoney(lentCents, sym)}** (${lent.length} ${lent.length === 1 ? "entry" : "entries"})`,
      `- **You Owe Others:** **${fmtMoney(borrowedCents, sym)}** (${borrowed.length} ${borrowed.length === 1 ? "entry" : "entries"})`,
      `- **Net Position:** **${netCents >= 0 ? "+" : "-"}${fmtMoney(Math.abs(netCents), sym)}**`,
    ];
    if (lent.length > 0) {
      sections.push(`\n### Friends Who Owe You\n${lent.slice(0, 6).map(formatLine).join("\n")}`);
    }
    if (borrowed.length > 0) {
      sections.push(`\n### People You Owe\n${borrowed.slice(0, 6).map(formatLine).join("\n")}`);
    }

    return {
      content: sections.join("\n"),
      suggestions: [
        "Lent 500 to Rahul for lunch",
        "Will my money last until payday?",
        "Financial health score",
      ],
    };
  }

  // 8.8. Multi-Account Wallets (Bank + Cash + Credit Card) Summary Query
  if (RE_WALLETS_QUERY.test(trimmed)) {
    const liquid = toCents(snap.liquid_cash_balance || snap.available_balance);
    const ccDue = toCents(snap.credit_card_due_total || "0");
    const netAvail = toCents(snap.available_balance);
    const lines = ctx.walletSummaries.map((item) => {
      const w = item.wallet;
      const balCents = toCents(item.current_balance);
      if (w.kind === "credit_card") {
        const limitTxt = w.credit_limit
          ? ` / ${fmtMoney(toCents(w.credit_limit), sym)} limit (${item.utilization_pct}% used)`
          : "";
        return `- **${w.name}** *(Credit Card)*: **${fmtMoney(Math.max(0, balCents), sym)} unpaid bill**${limitTxt}${w.due_day ? ` — due every ${w.due_day}th` : ""}`;
      }
      return `- **${w.name}** *(${w.kind === "cash" ? "Cash" : w.kind === "digital_wallet" ? "Digital Wallet" : "Bank / UPI"})*: **${fmtMoney(balCents, sym)}**`;
    });

    return {
      content: `### Multi-Account Wallets (Bank + Cash + Credit Card)\n${lines.join("\n")}\n\n- **Total Liquid Cash (Bank + Cash):** **${fmtMoney(liquid, sym)}**\n- **Unpaid Credit Card Due:** **${fmtMoney(ccDue, sym)}**\n- **Net Spendable Balance:** **${fmtMoney(netAvail, sym)}**`,
      suggestions: [
        ccDue > 0
          ? `Pay credit card bill ${Math.round(ccDue / 100)}`
          : "Withdraw 1000 cash",
        "Will my money last until payday?",
        "Financial health score",
      ],
    };
  }

  // 9. Payday Countdown & Runway
  if (RE_PAYDAY_QUERY.test(trimmed)) {
    return {
      content: `### Payday Runway & Safe Daily Spend\n- **Next Payday:** **${paydayLabel}** (**${snap.days_until_payday} days** left)\n- **Total Balance Today:** ${fmtMoney(toCents(snap.available_balance), sym)}\n- **Locked for Bills & Savings:** ${fmtMoney(toCents(snap.reserved_commitments) + toCents(snap.protected_savings_reserved), sym)}\n- **Free Cash Until Payday:** **${fmtMoney(toCents(snap.discretionary_remaining), sym)}**\n- **Safe Daily Allowance:** **${fmtMoney(toCents(snap.daily_safe_to_spend), sym)}/day**\n- **Runway Verdict:** ${snap.will_last_until_payday ? "Your current spending pace will last comfortably until payday." : "Your current monthly burn pace is tight — stick close to your daily safe allowance."}`,
      suggestions: [
        "What upcoming bills are due?",
        "Can I afford ₹5,000?",
        "How can I save more money?",
      ],
    };
  }

  // 10. Today's spending query
  if (RE_TODAY_SPEND.test(trimmed)) {
    const todayCents = toCents(snap.today_spending);
    const safeCents = toCents(snap.daily_safe_to_spend);
    const statusLine =
      safeCents > 0
        ? todayCents <= safeCents
          ? `You still have **${fmtMoney(safeCents - todayCents, sym)}** left inside today's safe allowance.`
          : `You are **${fmtMoney(todayCents - safeCents, sym)}** above today's safe daily target.`
        : "Add cash or salary to unlock your daily safe target.";
    return {
      content: `### Today's Spending\nToday's recorded spending is **${fmtMoney(todayCents, sym)}**.\n- **Safe Daily Limit:** ${fmtMoney(safeCents, sym)}/day\n- **This Month Total Spent:** ${fmtMoney(toCents(snap.total_expenses), sym)}\n- **Status:** ${statusLine}`,
      suggestions: [
        "How much did I spend this week vs last week?",
        "Will my money last until payday?",
      ],
    };
  }

  // 11. Average monthly spending query
  if (RE_AVG_SPEND.test(trimmed)) {
    return {
      content: `### Average Monthly Spending\nYour average monthly spending is **${fmtMoney(toCents(snap.average_monthly_spending), sym)}** across **${snap.active_spending_months}** active month(s).\n- **This Month (${monthLabel}):** ${fmtMoney(toCents(snap.total_expenses), sym)}\n- **Safe Daily Limit:** ${fmtMoney(toCents(snap.daily_safe_to_spend), sym)}/day`,
      suggestions: [
        "Compare this month vs last month",
        "How can I save more money?",
      ],
    };
  }

  // 12. 10% Monthly Savings Progress & Goals Check
  if (RE_SAVINGS_QUERY.test(trimmed)) {
    const inc =
      toCents(snap.monthly_income) ||
      toCents(dash.profile.monthly_income_expected);
    const tenPct = Math.round(inc * 0.1);
    const netSaved = Math.max(0, toCents(snap.monthly_net_savings));
    const goalContrib = toCents(snap.monthly_savings_contributed);
    const effectiveSaved = Math.max(netSaved, goalContrib);
    const goalLines = dash.savings_goals
      .slice(0, 4)
      .map(
        (g) =>
          `- **${g.name}**: ${fmtMoney(toCents(g.current_amount), sym)} / ${fmtMoney(toCents(g.target_amount), sym)} (**${g.progress_pct}%**)`,
      )
      .join("\n");

    return {
      content: `### 10% Monthly Savings & Goals (${monthLabel})\n- **Saved This Month:** **${fmtMoney(effectiveSaved, sym)}** (${snap.savings_rate_pct}% savings rate)\n- **10% Monthly Target:** ${tenPct > 0 ? `${fmtMoney(tenPct, sym)}/mo (${effectiveSaved >= tenPct ? "Target met" : `${fmtMoney(tenPct - effectiveSaved, sym)} remaining`})` : "Add monthly salary to size your 10% benchmark"}\n- **Protected Reserves Locked:** ${fmtMoney(toCents(snap.protected_savings_reserved), sym)}${goalLines ? `\n\n### Active Savings Goals\n${goalLines}` : ""}`,
      suggestions: [
        "How long to save 2 lakh?",
        "If I invest 5k per month for 5 years",
        "Financial health score",
      ],
    };
  }

  // 13. One-Time Affordability Check ("Can I afford 15k?", "Can I buy for ₹5,000?")
  if (RE_AFFORD.test(trimmed)) {
    const amounts = extractMoneyAmounts(trimmed);
    if (amounts.length > 0) {
      const amt = amounts[0];
      const res = evaluateAffordability(snap, amt);
      return {
        content: `### Can You Spend ${fmtMoney(toCents(amt), sym)}?\n${String(res.verdict)}\n- **Free Cash Before:** ${fmtMoney(toCents(snap.discretionary_remaining), sym)}\n- **Free Cash After:** ${fmtMoney(toCents(String(res.discretionary_after)), sym)}\n- **New Safe Daily Limit:** ${fmtMoney(toCents(String(res.daily_safe_spend_after)), sym)}/day (${snap.days_until_payday} days until ${paydayLabel})`,
        suggestions: [
          `What if on 6m EMI at 12%?`,
          `What about ${Math.max(500, Math.round(amt * 0.6))}?`,
          "Log it",
        ],
      };
    }
  }

  // 14. Merchant Search Inside Chat ("How much did I spend on Zomato / Amazon?")
  const askedMerchant = KNOWN_MERCHANTS.find(([rx]) => rx.test(trimmed));
  if (askedMerchant) {
    const [, merchantLabel] = askedMerchant;
    const mLower = merchantLabel.toLowerCase();
    const matches = txs.filter(
      (t) =>
        (t.merchant || "").toLowerCase().includes(mLower) ||
        (t.notes || "").toLowerCase().includes(mLower),
    );
    const totalCents = matches.reduce((s, t) => s + toCents(t.amount), 0);
    const recentList = matches
      .slice(0, 4)
      .map(
        (t) =>
          `- **${formatHumanDate(t.occurred_on)}**: ${fmtMoney(toCents(t.amount), sym)} (${t.category_name})`,
      )
      .join("\n");

    return {
      content:
        matches.length > 0
          ? `### ${merchantLabel} Spending (${matches.length} entries)\n- **Total Recorded:** **${fmtMoney(totalCents, sym)}**\n${recentList}`
          : `### ${merchantLabel} Spending\nNo transactions mentioning **${merchantLabel}** have been logged yet. Try saying **"Spent 350 at ${merchantLabel}"** to record one.`,
      suggestions: [
        `Spent 350 at ${merchantLabel}`,
        "Show my biggest expenses",
      ],
    };
  }

  // 15. Specific Category Habit Deep-Dive ("How much did I spend on Shopping?")
  const askedCategory = ctx.categories.find(
    (c) =>
      c.kind !== "income" &&
      new RegExp(
        `\\b${c.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`,
        "i",
      ).test(trimmed),
  );
  if (
    askedCategory &&
    /\b(spend|spent|spending|much|habit|total|expense|cost|month|category|limit|budget)\b/i.test(
      lower,
    )
  ) {
    const catLower = askedCategory.name.toLowerCase();
    const monthItem = snap.category_breakdown.find(
      (c) => c.category_name.toLowerCase() === catLower,
    );
    const budgetStatus = snap.budget_statuses.find(
      (b) => b.category_name.toLowerCase() === catLower,
    );
    const planRec = ctx
      .getPlan()
      .category_recommendations.find(
        (r) => r.category_name.toLowerCase() === catLower,
      );

    const monthAmt = monthItem ? toCents(monthItem.amount) : 0;
    const sharePct = monthItem
      ? `${Math.round(Number(monthItem.share_pct))}%`
      : "0%";
    const histAvg = planRec
      ? toCents(planRec.historical_monthly_avg)
      : monthAmt;

    return {
      content: `### ${askedCategory.name} Spending Habits (${monthLabel})\n- **Spent This Month:** **${fmtMoney(monthAmt, sym)}** (${sharePct} of monthly spending)\n- **Historical Monthly Average:** ${fmtMoney(histAvg, sym)}/mo${
        budgetStatus
          ? `\n- **Monthly Budget Limit:** ${fmtMoney(toCents(budgetStatus.limit_amount), sym)} (**${budgetStatus.utilization_pct}% used**, ${
              budgetStatus.status === "exceeded"
                ? `exceeded by ${fmtMoney(Math.abs(toCents(budgetStatus.remaining_amount)), sym)}`
                : `${fmtMoney(toCents(budgetStatus.remaining_amount), sym)} left`
            })`
          : planRec
            ? `\n- **Recommended Monthly Limit:** ${fmtMoney(toCents(planRec.recommended_limit), sym)}/mo`
            : ""
      }`,
      suggestions: [
        `Set ${askedCategory.name} budget to ${Math.max(1000, Math.round((histAvg || 3000) / 100))}`,
        "How can I save more money?",
      ],
    };
  }

  // 16. Spending Limits & 60/30/10 Investment Plan
  if (RE_PLAN_QUERY.test(trimmed)) {
    const plan = ctx.getPlan();
    if (
      toCents(plan.income_basis) <= 0 &&
      plan.category_recommendations.length === 0
    ) {
      return {
        content: `### Your 60 / 30 / 10 Spend & Invest Plan\nAdd your monthly salary or current cash first so I can calculate exact rupee caps for you.\n- **60% Essentials:** Rent, bills, groceries, and travel\n- **30% Lifestyle:** Dining, shopping, and personal wants\n- **10% Monthly Savings:** Emergency reserve and monthly SIP\n\nTap **Get Started** on Home (or say **"Add 45k salary"** right here) to unlock your exact numbers.`,
        suggestions: ["Add 45k salary", "Financial health score"],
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
      content: `### Spend & Invest Plan (${formatHumanMonth(plan.period_month)})\n${plan.headline}\n\n### Recommended Category Limits\n${topCaps}\n\n### 10% Monthly Savings & Investment Split (${fmtMoney(toCents(plan.invest_recommended), sym)}/mo)\n${buckets}`,
      suggestions: [
        "Apply recommended budgets",
        `If I invest ${Math.max(1000, Math.round(Number(plan.invest_recommended) || 5000))} per month for 5 years`,
        "Financial health score",
      ],
    };
  }

  // 17. Friendly empty-vault guide when no money or transactions exist yet
  const hasAnyMoney =
    toCents(snap.available_balance) !== 0 ||
    toCents(snap.monthly_income) > 0 ||
    toCents(snap.total_expenses) > 0;

  if (!hasAnyMoney) {
    return {
      content: `### Let's Set Up Your Money\nYour balance is currently **${sym}0.00** because no cash or salary has been added yet.\n- Tap **Get Started** on the Home screen (or **Try Demo**) to load numbers in seconds\n- Say **"Add 50k salary"** to log your monthly income\n- Say **"Spent 350 at Zomato"** to log an expense`,
      suggestions: ["Add 50k salary", "Spent 350 at Zomato"],
    };
  }

  // 18. Clean plain-English financial snapshot & top habits summary
  const topCats = snap.category_breakdown
    .slice(0, 4)
    .map(
      (c) =>
        `- **${c.category_name}**: ${fmtMoney(toCents(c.amount), sym)} (${Math.round(Number(c.share_pct))}%)`,
    )
    .join("\n");

  return {
    content: `### Financial Summary (${monthLabel})\n- **Total Balance:** ${fmtMoney(toCents(snap.available_balance), sym)}\n- **Kept Aside for Bills & Savings:** ${fmtMoney(toCents(snap.reserved_commitments) + toCents(snap.protected_savings_reserved), sym)}\n- **Free to Spend:** ${fmtMoney(toCents(snap.discretionary_remaining), sym)}\n- **Safe Daily Limit:** **${fmtMoney(toCents(snap.daily_safe_to_spend), sym)}/day** (${snap.days_until_payday} days until ${paydayLabel})\n- **This Month:** ${fmtMoney(toCents(snap.monthly_income), sym)} income / ${fmtMoney(toCents(snap.total_expenses), sym)} spent (${snap.savings_rate_pct}% saved)${topCats ? `\n\n### Top Spending Categories\n${topCats}` : ""}`,
    suggestions: [
      "Financial health score",
      "Compare this month vs last month",
      "Show my biggest expenses",
    ],
  };
}

type GeminiTurn = { role: "user" | "model"; parts: { text: string }[] };

function sanitizeHistory(history: AIMessage[], prompt: string): GeminiTurn[] {
  const turns: GeminiTurn[] = [];
  const raw = [
    ...history.slice(-8).map((m) => ({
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

  const { dash } = ctx;
  const plan = ctx.getPlan();

  const systemInstruction = `You are Balancio, a razor-sharp, proactive Personal AI Accountant running privately on the user's Android phone.
STRICT RULES:
1. NEVER invent or guess numbers. Use ONLY the exact ledger JSON context below.
2. Always quote exact currency (${dash.snapshot.currency_symbol}) amounts and tie advice directly to the user's actual category habits, upcoming bills, daily safe spend, and 10% monthly savings rule.
3. Understand Indian shorthand ("5k" = 5,000, "1.5L" = 1,50,000) and multi-turn follow-ups naturally.
4. Keep answers concise, structured, and actionable in Markdown headings and bullet points.

LIVE LEDGER SNAPSHOT:
${JSON.stringify({
  snapshot: dash.snapshot,
  upcoming_commitments: dash.upcoming_commitments,
  recent_transactions: dash.recent_transactions,
  savings_goals: dash.savings_goals,
  wallet_summaries: ctx.walletSummaries,
  active_peer_debts: ctx.peerDebts.filter((d) => d.status === "pending"),
  spend_and_invest_plan: plan,
})}
`;

  const contents = sanitizeHistory(history, prompt);
  const body = JSON.stringify({
    system_instruction: { parts: [{ text: systemInstruction }] },
    contents,
    generationConfig: {
      temperature: 0.2,
      maxOutputTokens: 750,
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
        } else if (
          res.status === 401 ||
          res.status === 403 ||
          res.status === 400
        ) {
          const errText = await res.text();
          if (
            /API_KEY_INVALID|expired|permission/i.test(errText) ||
            res.status !== 400
          ) {
            deadKeys.add(key);
            keyIsDead = true;
            break;
          }
        }
      } catch (err) {
        const aborted =
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === "AbortError");
        if (aborted) continue;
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

  const ctx = buildChatContext(payload.active_month, true);

  // Resolve multi-turn follow-ups ("what about 8k?", "what if on 6m emi?", "log it")
  const resolvedPrompt = resolveConversationalFollowUp(
    payload.message,
    history,
    ctx.categories,
  );

  // 1. Fast check for confirmable write actions (tx / bill / budget / goal)
  const proposal = tryParseActionProposal(resolvedPrompt, ctx);
  if (proposal) {
    const assistantMsg = onDeviceDb.appendMessage({
      conversation_id: conv.id,
      role: "assistant",
      content: proposal.content,
      tool_name: proposal.pendingAction.action_type,
      tool_result: proposal.pendingAction.data,
      requires_confirmation: true,
      confirmation_status: "pending",
      pending_action: proposal.pendingAction,
      suggestions: proposal.suggestions,
    });
    return {
      conversation_id: conv.id,
      user_message: userMsg,
      assistant_message: assistantMsg,
      data_mutated: false,
    };
  }

  // 2. Try online multi-key Gemini first; only build offline answer when offline or fallback
  const llmReply = await callGeminiWithFailover(resolvedPrompt, history, ctx);
  const offlineFallback = llmReply
    ? null
    : buildOfflineAnswer(resolvedPrompt, ctx);
  const defaultOnlineSuggestions = [
    "Financial health score",
    "Compare this month vs last month",
    "What upcoming bills are due?",
  ];

  const assistantMsg = onDeviceDb.appendMessage({
    conversation_id: conv.id,
    role: "assistant",
    content: llmReply ?? offlineFallback!.content,
    tool_name: llmReply ? "gemini_on_device" : "offline_engine",
    tool_result: null,
    requires_confirmation: false,
    confirmation_status: null,
    pending_action: null,
    suggestions: offlineFallback
      ? offlineFallback.suggestions
      : defaultOnlineSuggestions,
  });

  return {
    conversation_id: conv.id,
    user_message: userMsg,
    assistant_message: assistantMsg,
    data_mutated: false,
  };
}
