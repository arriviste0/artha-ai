import { z } from "zod"
import { isOtpMessage, isNonTransactionAlert, isVoucherOrCouponAlert } from "./config"
import {
  TRANSACTION_PATTERNS,
  IST_OFFSET_MS,
  detectInstrumentType,
  detectBankName,
  type SyncInstrumentType,
} from "./patterns"
import { aiGenerate } from "@/lib/ai/provider"
import {
  ALLOWED_CATEGORIES,
  type Category,
  guardCategoryDirection,
} from "@/lib/categorization/categories"
import { runCategorizationPipeline } from "@/lib/categorization/pipeline"
import {
  detectCardBillPayment,
  extractAccountLast4,
  extractStatementTokens,
  isIgnoredNonTransaction,
  maskSensitiveData,
  parseGenericAmount,
} from "./card-bill-detector"

export { ALLOWED_CATEGORIES, type Category }

export interface ParsedSyncTransaction {
  amountPaise: number
  type: "credit" | "debit"
  merchant: string
  description: string
  category: string
  subtype?: string
  cardLast4?: string
  occurredAt: Date
  accountNumberMasked?: string
  referenceNumber?: string
  bank?: string
  instrumentType?: SyncInstrumentType
  source: "email_sync" | "sms_sync"
  payeeKey?: string
  payeeType?: "business" | "person" | "unknown"
  needsReview?: boolean
  rawData?: Record<string, unknown>
}

function isSuspiciousVoucherMerchant(merchant?: string): boolean {
  if (!merchant) return false
  return /\b(voucher|e-?voucher|coupon|promo\s*code|discount\s*code|gift\s*card|reward\s*points?)\b/i.test(
    merchant
  )
}

/**
 * AI-powered transaction categorization using the master pipeline.
 * Runs user rules, learned payee history, brand regex rules, and Groq fallback.
 */
export async function judgeCategoryWithAI(
  merchant: string,
  fullText: string,
  type: "credit" | "debit",
  userId?: string
): Promise<string> {
  const result = await runCategorizationPipeline({
    userId,
    merchant,
    rawText: fullText,
    amountRupees: 0,
    type,
  })
  return result.category
}

function maskAccountNumber(last4?: string): string | undefined {
  if (!last4) return undefined
  const cleaned = last4.replace(/\D/g, "").slice(-4)
  if (!cleaned) return undefined
  return `XX${cleaned}`
}

/**
 * The review queue is useful for malformed real alerts, but it must not turn
 * every unrecognized bank email into a transaction. Keep an intentionally
 * narrow escape hatch for a transaction ID plus amount/reference, which is a
 * common format for otherwise unparseable SMS messages.
 */
function hasFallbackTransactionEvidence(text: string, amount: number): boolean {
  // An alert without a monetary amount cannot become a financial record.
  if (amount <= 0) return false

  if (/\b(?:debited|credited|spent|withdrawn|transferred|deposited|deposit)\b/i.test(text)) {
    return true
  }

  if (/\b(?:payment|transfer)\b[\s\S]{0,50}\b(?:received|successful|processed|completed)\b/i.test(text)) {
    return true
  }

  // A completed AutoPay/NACH/mandate charge is a real debit even when the
  // bank's wording is too unusual for the structured patterns above.
  if (
    /\b(?:auto\s*pay|nach|e[-\s]?mandate)\b/i.test(text) &&
    /\b(?:successful(?:ly)?|processed|completed|executed|paid|debited)\b/i.test(text)
  ) {
    return true
  }

  return (
    /(?:^|[^A-Za-z0-9])(?:txn|transaction)(?=$|[^A-Za-z0-9])/i.test(text) &&
    /(?:^|[^A-Za-z0-9])(?:ref(?:erence)?|utr)[\s:#-]?[A-Za-z0-9]+/i.test(text)
  )
}

const llmResponseSchema = z.object({
  isTransaction: z.boolean(),
  amount: z.number().positive().optional(),
  type: z.enum(["credit", "debit"]).optional(),
  merchant: z.string().optional(),
  occurredAt: z.string().optional(),
  accountLast4: z.string().optional(),
  referenceNumber: z.string().optional(),
  bank: z.string().optional(),
})

/**
 * Fallback LLM parser if regex parsing fails.
 * Guarantees strict JSON output and ignores OTP / non-transactions.
 */
async function parseWithLLM(text: string): Promise<ParsedSyncTransaction | null> {
  const prompt = `You are a financial transaction alert parser for Indian banks (HDFC, ICICI, SBI, Axis, etc.).
Extract structured transaction details from the given email snippet or SMS alert.

Rules:
1. If this message is an OTP, verification code, voucher, e-voucher, coupon, promo/discount code, gift card reward, promotional cashback offer, reward points notice, credit card bill/statement due reminder, or NOT a completed money debit/credit transaction, return strictly:
{ "isTransaction": false }
2. Classify a transaction as a credit card bill payment only when it has explicit bill-settlement language (for example billpay, BBPS, CC/credit-card payment, or payment received toward a card) and represents a bank-account debit or card-account credit. A card number or the words "credit card" alone can describe a normal card purchase, which must remain an expense.
3. If it is a completed financial transaction (including bank transfers, UPI, Credit Card spends/refunds, and Debit Card spends/ATM withdrawals):
- amount: number in INR rupees (e.g. 1250.00)
- type: "debit" or "credit"
- merchant: clean merchant name, VPA or payee/payer name (e.g. "Swiggy", "Zomato", "Amazon")
- occurredAt: ISO 8601 date string. If year is missing, assume current year.
- accountLast4: last 4 digits of the bank account, credit card, or debit card (e.g. "1234")
- referenceNumber: UPI reference number, UTR, auth code, or transaction ID (digits/alphanumeric)
- bank: bank name if mentioned (e.g. "HDFC Bank", "ICICI Bank", "SBI Card")

Alert text:
"""
${text.slice(0, 1000)}
"""

Return STRICT JSON only matching this format:
{
  "isTransaction": true,
  "amount": 100.0,
  "type": "debit",
  "merchant": "Swiggy",
  "occurredAt": "2024-10-15T10:00:00Z",
  "accountLast4": "1234",
  "referenceNumber": "428912345678",
  "bank": "HDFC Bank"
}`

  try {
    const raw = await Promise.race([
      aiGenerate({ prompt, json: true }),
      new Promise<string>((_, reject) =>
        setTimeout(() => reject(new Error("LLM parse timeout")), 5000)
      ),
    ])
    const parsed = llmResponseSchema.parse(JSON.parse(raw))
    if (!parsed.isTransaction || !parsed.amount || !parsed.type) {
      return null
    }

    const merchantName = (parsed.merchant || "Bank Transaction").trim()
    if (isSuspiciousVoucherMerchant(merchantName) || isVoucherOrCouponAlert(merchantName)) {
      return null
    }
    let occurredAt = new Date()
    if (parsed.occurredAt) {
      const parsedDate = new Date(parsed.occurredAt)
      if (!isNaN(parsedDate.getTime())) {
        occurredAt = parsedDate
      }
    }

    const pipelineResult = await runCategorizationPipeline({
      merchant: merchantName,
      rawText: text,
      amountRupees: parsed.amount,
      type: parsed.type,
      occurredAt,
    })

    return {
      amountPaise: Math.round(parsed.amount * 100),
      type: parsed.type,
      merchant: merchantName,
      description: `${parsed.type === "credit" ? "Received from" : "Paid to"} ${pipelineResult.merchantClean || merchantName}`,
      category: pipelineResult.category,
      occurredAt,
      accountNumberMasked: maskAccountNumber(parsed.accountLast4),
      referenceNumber: parsed.referenceNumber?.trim() || undefined,
      bank: parsed.bank?.trim() || detectBankName(text) || undefined,
      instrumentType: detectInstrumentType(text),
      source: "email_sync", // caller can override
      payeeKey: pipelineResult.payeeKey,
      payeeType: pipelineResult.payeeType,
    }
  } catch {
    return null
  }
}

/**
 * Resolves transaction timestamp by reconciling bank alert date and email arrival date.
 * Indian banking alerts (HDFC, SBI, etc.) operate strictly in IST (UTC+05:30).
 *
 * If the email arrived on the same IST calendar day as the alert date, the email timestamp
 * provides the exact time of day.
 * If delayed or separate day, combines bank's IST date with email's IST time.
 */
export function resolveTransactionTimestamp(
  extractedDate: Date,
  hasExplicitTime: boolean,
  emailDate?: Date
): Date {
  if (hasExplicitTime || !emailDate || isNaN(emailDate.getTime())) {
    return extractedDate
  }

  // Get IST calendar day for extracted bank date
  const bankInIST = new Date(extractedDate.getTime() + IST_OFFSET_MS)
  const bankYear = bankInIST.getUTCFullYear()
  const bankMonth = bankInIST.getUTCMonth()
  const bankDay = bankInIST.getUTCDate()

  // Get IST calendar day & time for email date
  const emailInIST = new Date(emailDate.getTime() + IST_OFFSET_MS)
  const emailYear = emailInIST.getUTCFullYear()
  const emailMonth = emailInIST.getUTCMonth()
  const emailDay = emailInIST.getUTCDate()

  // If the bank alert date matches the email's IST date (standard for real-time alerts),
  // use the exact email timestamp.
  if (bankYear === emailYear && bankMonth === emailMonth && bankDay === emailDay) {
    return emailDate
  }

  // If bank alert date is different (e.g. delayed email notification),
  // retain bank's IST calendar date and combine with email's IST time-of-day.
  const hour = emailInIST.getUTCHours()
  const min = emailInIST.getUTCMinutes()
  const sec = emailInIST.getUTCSeconds()
  const ms = emailInIST.getUTCMilliseconds()

  const utcMs = Date.UTC(bankYear, bankMonth, bankDay, hour, min, sec, ms) - IST_OFFSET_MS
  return new Date(utcMs)
}

/**
 * Main parser function:
 * 1. Checks ignore list (OTP, vouchers, coupons, promos, balance-only) -> drops immediately (returns null).
 * 2. Runs generic Credit Card Bill Payment detector.
 * 3. Runs fast regex patterns (bank, UPI, credit card, debit card).
 * 4. Invokes LLM fallback with strict JSON parsing.
 * 5. Routes only evidenced but unparseable transactions to "Needs review".
 */
export async function parseTransactionAlert(
  text: string,
  source: "email_sync" | "sms_sync",
  emailDate?: Date
): Promise<ParsedSyncTransaction | null> {
  // CRITICAL: Ignore OTP, failed payment, voucher/coupon, and non-transaction messages completely.
  if (isOtpMessage(text) || isNonTransactionAlert(text) || isIgnoredNonTransaction(text)) {
    return null
  }

  // 1. Generic Credit Card Bill Payment Detector
  const cardBill = detectCardBillPayment(text)
  if (cardBill.isCardBillPayment) {
    const tokens = extractStatementTokens(text)
    const amount = tokens.amount && tokens.amount > 0 ? tokens.amount : parseGenericAmount(text)
    if (amount > 0) {
      const { bankAcc, cardLast4: extractedCardLast4 } = extractAccountLast4(text)
      const cardLast4 = cardBill.cardLast4 || tokens.cardLast4 || extractedCardLast4
      const issuer = cardBill.issuerGuess || "Card"
      const payeeKey = `${cardBill.issuerGuess?.toLowerCase().replace(/[^a-z0-9]/g, "") || "card"}_${cardLast4 || "unknown"}`
      const direction = cardBill.direction || "debit"
      const accountDigits = bankAcc || (direction === "credit" ? cardLast4 : undefined)

      return {
        amountPaise: Math.round(amount * 100),
        type: direction,
        merchant: issuer !== "unknown" ? `${issuer} Credit Card` : "Credit Card",
        description: `Credit Card Bill Payment (${issuer !== "unknown" ? issuer : "Card"}${cardLast4 ? ` ••${cardLast4}` : ""})`,
        category: "Transfer",
        subtype: "card_bill_payment",
        cardLast4,
        occurredAt: tokens.date || emailDate || new Date(),
        referenceNumber: tokens.refNo,
        accountNumberMasked: maskAccountNumber(accountDigits),
        bank: issuer !== "unknown" ? issuer : undefined,
        instrumentType: direction === "credit" ? "credit_card" : "bank_account",
        source,
        payeeKey,
        payeeType: "business",
        needsReview: cardBill.suggestedTransfer === true,
      }
    }
  }

  // 2. Try fast regex patterns
  for (const pattern of TRANSACTION_PATTERNS) {
    const match = pattern.regex.exec(text)
    if (match) {
      const extracted = pattern.extract(match)
      if (extracted && extracted.amountRupees && extracted.amountRupees > 0 && extracted.type) {
        const merchant = extracted.merchant || "Bank Transaction"
        if (isSuspiciousVoucherMerchant(merchant) || isVoucherOrCouponAlert(merchant)) {
          return null
        }
        const hasExplicitTime = Boolean(
          extracted.hasExplicitTime ??
            (extracted.occurredAt as { hasExplicitTime?: boolean } | undefined)?.hasExplicitTime
        )
        const occurredAt = extracted.occurredAt
          ? resolveTransactionTimestamp(extracted.occurredAt, hasExplicitTime, emailDate)
          : (emailDate ?? new Date())

        const pipelineResult = await runCategorizationPipeline({
          merchant,
          rawText: text,
          amountRupees: extracted.amountRupees,
          type: extracted.type,
          occurredAt,
        })

        const displayName =
          merchant && merchant !== "Bank Transaction" && merchant !== "Bank Transfer"
            ? merchant
            : (pipelineResult.merchantClean || merchant)

        return {
          amountPaise: Math.round(extracted.amountRupees * 100),
          type: extracted.type,
          merchant,
          description: `${extracted.type === "credit" ? "Received from" : "Paid to"} ${displayName}`,
          category: pipelineResult.category,
          occurredAt,
          accountNumberMasked: maskAccountNumber(extracted.accountLast4),
          referenceNumber: extracted.referenceNumber?.trim() || undefined,
          bank: extracted.bank || detectBankName(text) || undefined,
          instrumentType: extracted.instrumentType || detectInstrumentType(text),
          source,
          payeeKey: pipelineResult.payeeKey,
          payeeType: pipelineResult.payeeType,
        }
      }
    }
  }

  // 3. Fallback to LLM if financial indicators or monetary markers are present
  const hasCurrencyAmount = /(?:Rs\.?|INR|₹)\s*[\d,]+(?:\.\d{1,2})?/i.test(text)
  if (
    hasCurrencyAmount ||
    /\b(debited|credited|spent|paid|payment|transferred|withdrawn|received|deposit|debit|credit|billpay|bbps|auto\s*pay|nach|e[-\s]?mandate)\b/i.test(
      text
    )
  ) {
    const llmResult = await parseWithLLM(text)
    if (llmResult) {
      llmResult.source = source
      if (emailDate && (!llmResult.occurredAt || isNaN(llmResult.occurredAt.getTime()))) {
        llmResult.occurredAt = emailDate
      } else if (llmResult.occurredAt && emailDate) {
        llmResult.occurredAt = resolveTransactionTimestamp(llmResult.occurredAt, false, emailDate)
      }
      return llmResult
    }
  }

  // 4. Route only evidenced but unparseable transactions to "Needs review".
  // This prevents newsletters and account notices that slipped through Gmail search
  // from becoming zero-value or false transactions.
  const extractedTokens = extractStatementTokens(text)
  const fallbackAmount =
    extractedTokens.amount && extractedTokens.amount > 0
      ? extractedTokens.amount
      : parseGenericAmount(text)
  if (!hasFallbackTransactionEvidence(text, fallbackAmount)) {
    return null
  }

  const isDebit = /\b(debited|spent|paid|withdrawn|debit)\b/i.test(text)
  const isCredit = !isDebit && /\b(credited|received|cr)\b|\bcredit\b(?!\s*card)/i.test(text)
  const maskedText = maskSensitiveData(text)

  return {
    amountPaise: Math.round(fallbackAmount * 100),
    type: isCredit ? "credit" : "debit",
    merchant: "Unrecognized Transaction",
    description: maskedText.slice(0, 150),
    category: guardCategoryDirection("Other", isCredit ? "credit" : "debit"),
    occurredAt: extractedTokens.date || emailDate || new Date(),
    referenceNumber: extractedTokens.refNo,
    instrumentType: detectInstrumentType(text),
    source,
    needsReview: true,
    rawData: { rawText: maskedText, reason: "needs_review" },
  }
}

