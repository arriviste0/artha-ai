/**
 * Bank Email & SMS Transaction Patterns
 *
 * Each pattern extracts: amount, debit/credit, merchant/VPA, date/time,
 * last 4 digits of account/card, and reference number.
 *
 * Designed so that adding a new email/SMS pattern is a one-line config change!
 */

export type SyncInstrumentType = "bank_account" | "credit_card" | "debit_card"

export interface ParsedTransactionMatch {
  amountRupees: number
  type: "credit" | "debit"
  accountLast4?: string
  merchant?: string
  occurredAt?: Date
  hasExplicitTime?: boolean
  referenceNumber?: string
  bank?: string
  instrumentType?: SyncInstrumentType
}

export interface PatternDefinition {
  name: string
  regex: RegExp
  extract: (m: RegExpExecArray) => Partial<ParsedTransactionMatch> | null
}

function parseAmount(str: string): number {
  return parseFloat(str.replace(/,/g, "").trim()) || 0
}

export const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000 // Indian Standard Time (UTC+05:30)

export type DateWithTimeFlag = Date & { hasExplicitTime?: boolean }

export function parseDate(dateStr?: string, timeStr?: string): DateWithTimeFlag {
  if (!dateStr) {
    const d = new Date() as DateWithTimeFlag
    d.hasExplicitTime = false
    return d
  }
  try {
    const trimmed = dateStr.trim()
    let year = 0
    let month = 0
    let day = 0
    let hour = 12 // default to noon IST if no explicit time in bank alert
    let min = 0
    let sec = 0
    let hasExplicitTime = false

    // Format A: YYYY-MM-DD (e.g. 2024-10-14)
    const ymd = trimmed.match(
      /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/i
    )
    // Format B: DD-MM-YY or DD-MMM-YY or DD MMM YYYY or DDMMMYY (e.g. 14-10-24, 30-OCT-2026, 14 Oct 2026, 24 Oct, 2026, 14Oct26)
    const dmy = trimmed.match(
      /^(\d{1,2})(?:[-/\s]+(\w{3}|\d{1,2})[-/,\s]+|([A-Za-z]{3}))(\d{2,4})(?:\s+(?:at\s+)?(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/i
    )
    // Format C: MMM DD, YYYY (e.g. Oct 14, 2026)
    const mdy = trimmed.match(
      /^([A-Za-z]{3})\s+(\d{1,2}),?\s+(\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/i
    )

    if (ymd) {
      year = parseInt(ymd[1], 10)
      month = parseInt(ymd[2], 10) - 1
      day = parseInt(ymd[3], 10)
      if (ymd[4]) {
        hour = parseInt(ymd[4], 10)
        min = parseInt(ymd[5], 10)
        sec = ymd[6] ? parseInt(ymd[6], 10) : 0
        hasExplicitTime = true
      }
    } else if (dmy) {
      day = parseInt(dmy[1], 10)
      const monthStr = dmy[2] || dmy[3]
      year = parseInt(dmy[4], 10)
      if (year < 100) year += 2000

      if (/^\d+$/.test(monthStr)) {
        month = parseInt(monthStr, 10) - 1
      } else {
        const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
        month = months.indexOf(monthStr.toLowerCase().slice(0, 3))
        if (month === -1) month = 0
      }

      if (dmy[5]) {
        hour = parseInt(dmy[5], 10)
        min = parseInt(dmy[6], 10)
        sec = dmy[7] ? parseInt(dmy[7], 10) : 0
        hasExplicitTime = true
      }
    } else if (mdy) {
      const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
      month = months.indexOf(mdy[1].toLowerCase().slice(0, 3))
      if (month === -1) month = 0
      day = parseInt(mdy[2], 10)
      year = parseInt(mdy[3], 10)
      if (year < 100) year += 2000
      if (mdy[4]) {
        hour = parseInt(mdy[4], 10)
        min = parseInt(mdy[5], 10)
        sec = mdy[6] ? parseInt(mdy[6], 10) : 0
        hasExplicitTime = true
      }
    }

    if (timeStr && !hasExplicitTime) {
      const tm = timeStr.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/)
      if (tm) {
        hour = parseInt(tm[1], 10)
        min = parseInt(tm[2], 10)
        sec = tm[3] ? parseInt(tm[3], 10) : 0
        hasExplicitTime = true
      }
    }

    if (year > 0) {
      // In India, bank dates are in IST (UTC+05:30)
      const utcMs = Date.UTC(year, month, day, hour, min, sec) - IST_OFFSET_MS
      const d = new Date(utcMs) as DateWithTimeFlag
      d.hasExplicitTime = hasExplicitTime
      return d
    }

    // 2. Standard ISO or fallback parsing
    const combined = timeStr ? `${trimmed} ${timeStr.trim()}` : trimmed
    const d = new Date(combined) as DateWithTimeFlag
    if (!isNaN(d.getTime())) {
      d.hasExplicitTime = Boolean(timeStr || trimmed.includes("T"))
      return d
    }
  } catch {
    // fallback to current date
  }
  const fallback = new Date() as DateWithTimeFlag
  fallback.hasExplicitTime = false
  return fallback
}


function cleanMerchant(str?: string): string {
  if (!str) return "Bank Transfer"
  let clean = str.trim()

  // If merchant has "(VPA: ...)" or "(UPI: ...)", remove that parenthetical handle
  if (/\((?:VPA|UPI)[^)]*\)/i.test(clean)) {
    clean = clean.replace(/\((?:VPA|UPI)[^)]*\)/gi, " ").trim()
  } else {
    // Otherwise if merchant has a human/shop name in parentheses e.g. "******3569@ybl (RAM MANU SINGH PAN SHOP)", prefer the name inside parens
    const parenMatch = clean.match(/\(([^)]+)\)/)
    if (parenMatch && parenMatch[1].trim().length > 1) {
      clean = parenMatch[1].trim()
    }
  }

  // Strip leading prefixes
  clean = clean.replace(/^(to\s+|towards\s+|at\s+|by\s+|from\s+|vpa\s+|sender:\s*|info:\s*|merchant:\s*)/i, "").trim()
  // Strip trailing balance/limit/reference/timezone noise
  clean = clean.replace(/\s+(?:avl\.?\s*(?:bal(?:ance)?|limit)|available\s+(?:bal(?:ance)?|credit\s+limit|limit)|trxn\.?\s*ref|auth\.?\s*code|not\s+you\?).*$/i, "").trim()
  // Strip trailing artifacts like "UPI", "via UPI", punctuation
  clean = clean.replace(/(?:\s+(?:via\s+)?upi|\s+ref|\s+rrn)[.:]?$/i, "").trim()
  clean = clean.replace(/[.,;:]+$/, "").trim()
  return clean || "Bank Transfer"
}

export function detectInstrumentType(text: string): SyncInstrumentType {
  if (/\bcredit\s*card\b/i.test(text)) return "credit_card"
  if (/\bdebit\s*card\b/i.test(text)) return "debit_card"
  return "bank_account"
}

export function detectBankName(text: string): string | undefined {
  if (/\bhdfc\b/i.test(text)) return "HDFC Bank"
  if (/\bicici\b/i.test(text)) return "ICICI Bank"
  if (/\bsbi\s*card\b/i.test(text)) return "SBI Card"
  if (/\bsbi\b|\bstate bank of india\b/i.test(text)) return "State Bank of India"
  if (/\baxis\b/i.test(text)) return "Axis Bank"
  if (/\bkotak\b/i.test(text)) return "Kotak Mahindra Bank"
  if (/\bidfc\b/i.test(text)) return "IDFC FIRST Bank"
  if (/\bindusind\b/i.test(text)) return "IndusInd Bank"
  if (/\byes\s*bank\b/i.test(text)) return "Yes Bank"
  if (/\brbl\b/i.test(text)) return "RBL Bank"
  if (/\bamex\b|\bamerican\s*express\b/i.test(text)) return "American Express"
  if (/\bfederal\s*bank\b/i.test(text)) return "Federal Bank"
  if (/\bpnb\b|\bpunjab\s*national\b/i.test(text)) return "Punjab National Bank"
  if (/\bcanara\b/i.test(text)) return "Canara Bank"
  if (/\bbank\s*of\s*baroda\b|\bbob\b/i.test(text)) return "Bank of Baroda"
  return undefined
}

function parseNeftReferenceDetails(details?: string): { merchant: string; referenceNumber?: string } {
  if (!details) return { merchant: "Bank Deposit" }
  const clean = details.trim()
  const parts = clean.split("-").map((p) => p.trim()).filter(Boolean)
  if (parts.length >= 3) {
    const namePart = parts.find(
      (p) => /^[A-Za-z\s.]{4,}$/.test(p) && !/^(neft|imps|rtgs|upi|ach|cr|dr)/i.test(p)
    )
    const refPart = parts.slice(-1)[0]
    return {
      merchant: cleanMerchant(namePart || parts[2] || parts[1]),
      referenceNumber: refPart && /[0-9]/.test(refPart) ? refPart : undefined,
    }
  }
  return { merchant: cleanMerchant(clean) }
}

const INVALID_REF_TOKENS = new Set([
  "hdfc", "bank", "icici", "sbi", "axis", "kotak", "pnb", "bob", "idfc", "indusind", "yes", "canara", "federal", "union", "rbl", "paytm", "airtel",
  "upi", "imps", "neft", "rtgs", "rrn", "utr", "txn", "ref", "reference",
  "dr", "cr", "null", "undefined", "none", "na", "to", "from", "is",
  "dear", "customer", "your", "account", "ending", "towards", "vpa",
  "no", "num", "number", "at", "on", "in", "by", "rs", "inr"
])

export function extractReferenceNumber(text: string): string | undefined {
  if (!text) return undefined

  const patterns = [
    /\b(?:upi\s+(?:transaction\s+)?(?:reference|ref)\b(?:\s+(?:number|no\.?|num))?(?:\s+is)?|(?:reference|ref)\b(?:\s+(?:number|no\.?|num))?(?:\s+is)?|rrn|utr|auth\s*code)\s*[:#.]?\s*(?:[A-Za-z]{1,12}\s+)*([A-Za-z0-9]{4,})/gi,
    /\b(?:reference|ref|txn\s*id)\b\s*[:#.]?\s*(?:[A-Za-z]{1,12}\s+)*([A-Za-z0-9]{4,})/gi,
  ]

  for (const regex of patterns) {
    let match: RegExpExecArray | null
    while ((match = regex.exec(text)) !== null) {
      const candidate = match[1]?.trim().replace(/[.,;:]+$/, "")
      if (!candidate) continue

      const lower = candidate.toLowerCase()
      if (INVALID_REF_TOKENS.has(lower)) continue
      if (candidate.length < 4) continue
      if (/^[A-Za-z]+$/.test(candidate) && candidate.length < 6) continue

      return candidate
    }
  }

  return undefined
}

const CARD_DATE_RE =
  String.raw`(\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\w{3}[-/]\d{2,4}|\d{1,2}[-/]\d{1,2}[-/]\d{2,4}|\d{1,2}\s+[A-Za-z]{3},?\s+\d{2,4}|\d{1,2}[A-Za-z]{3}\d{2,4}|[A-Za-z]{3}\s+\d{1,2},?\s+\d{2,4})`
const CARD_TIME_RE = String.raw`(\d{1,2}:\d{2}(?::\d{2})?)`

export const TRANSACTION_PATTERNS: PatternDefinition[] = [
  // 0A. Credit/Debit Card Refund or Credit:
  // "Refund of Rs. 450.00 credited to your HDFC Bank Credit Card ending 1234 from SWIGGY on 15-10-2026."
  // Also supports "... on 15-10-2026 from SWIGGY"
  {
    name: "card_credit_refund",
    regex: new RegExp(
      String.raw`(?:(?:Refund|Reversal)\s+of\s+)?(?:Rs\.?|INR|₹)\s*([\d,]+(?:\.\d{1,2})?)\s+(?:has been\s+|is\s+)?(?:successfully\s+)?(?:credited|refunded|reversed)\s+(?:to|on)\s+(?:your\s+)?(?:[A-Za-z ]+\s+)?(?:Credit Card|Debit Card|Card)\s*(?:no\.?|number|ending(?:\s+in)?|[*xX]+)?\s*[*xX]*(\d{4})?(?:\s+(?:from|by|at)\s+([^\n,.]+?))?(?:\s+on\s+${CARD_DATE_RE})?(?:\s+(?:from|by|at)\s+([^\n,.]+?))?(?:\.|\s+Ref|\s+Avl|$)`,
      "i"
    ),
    extract: (m) => ({
      amountRupees: parseAmount(m[1]),
      type: "credit",
      accountLast4: m[2],
      occurredAt: parseDate(m[4]),
      merchant: cleanMerchant(m[3] || m[5] || "Card Refund"),
      referenceNumber: extractReferenceNumber(m.input),
      bank: detectBankName(m.input),
      instrumentType: detectInstrumentType(m.input),
    }),
  },

  // 0B. Credit Card Bill Payment Received:
  // "Payment of Rs. 12,000.00 received towards your HDFC Bank Credit Card ending 1234 on 22-10-26"
  {
    name: "card_payment_received",
    regex: new RegExp(
      String.raw`Payment\s+of\s+(?:Rs\.?|INR|₹)\s*([\d,]+(?:\.\d{1,2})?)\s+(?:has been\s+|is\s+)?received\s+(?:towards|for)\s+(?:your\s+)?(?:[A-Za-z ]+\s+)?(?:Credit Card|Card)\s*(?:no\.?|number|ending(?:\s+in)?|[*xX]+)?\s*[*xX]*(\d{4})?(?:.*?on\s+${CARD_DATE_RE})?`,
      "i"
    ),
    extract: (m) => ({
      amountRupees: parseAmount(m[1]),
      type: "credit",
      accountLast4: m[2],
      occurredAt: parseDate(m[3]),
      merchant: "Credit Card Payment",
      referenceNumber: extractReferenceNumber(m.input),
      bank: detectBankName(m.input),
      instrumentType: "credit_card",
    }),
  },

  // 0C. Card Alert ("Thank you for using your HDFC Bank Credit Card ending 1234 for Rs 1,500.00 at SWIGGY on 14-10-2026 19:30:15")
  {
    name: "card_thank_you_using",
    regex: new RegExp(
      String.raw`Thank you for using\s+(?:your\s+)?(?:[A-Za-z ]+\s+)?(?:Credit Card|Debit Card|Card)\s*(?:no\.?|number|ending(?:\s+in)?|[*xX]+)?\s*[*xX]*(\d{4})\s+for\s+(?:Rs\.?|INR|₹)\s*([\d,]+(?:\.\d{1,2})?)\s+(?:at|on|towards)\s+([^\n,.]+?)\s+on\s+${CARD_DATE_RE}(?:\s+${CARD_TIME_RE})?`,
      "i"
    ),
    extract: (m) => ({
      amountRupees: parseAmount(m[2]),
      type: "debit",
      accountLast4: m[1],
      merchant: cleanMerchant(m[3]),
      occurredAt: parseDate(m[4], m[5]),
      referenceNumber: extractReferenceNumber(m.input),
      bank: detectBankName(m.input),
      instrumentType: detectInstrumentType(m.input),
    }),
  },

  // 0D. ICICI/SBI Card Alert ("Your ICICI Bank Credit Card XX1234 has been used for a transaction of INR 2,500.00 on Oct 14, 2026 at 19:30:00. Info: AMAZON.")
  {
    name: "card_used_for_txn",
    regex: new RegExp(
      String.raw`(?:Your\s+)?(?:[A-Za-z ]+\s+)?(?:Credit Card|Debit Card|Card)\s*(?:no\.?|number|ending(?:\s+in)?|[*xX]+)?\s*[*xX]*(\d{4})\s+(?:has been\s+|was\s+)?used\s+(?:for\s+(?:a\s+transaction\s+of\s+)?)?(?:Rs\.?|INR|₹)\s*([\d,]+(?:\.\d{1,2})?)\s+on\s+${CARD_DATE_RE}(?:\s+(?:at\s+)?${CARD_TIME_RE})?(?:.*?(?:at|Info:|Merchant:)\s*([^\n,.]+))?`,
      "i"
    ),
    extract: (m) => ({
      amountRupees: parseAmount(m[2]),
      type: "debit",
      accountLast4: m[1],
      occurredAt: parseDate(m[3], m[4]),
      merchant: cleanMerchant(m[5] || "Card Purchase"),
      referenceNumber: extractReferenceNumber(m.input),
      bank: detectBankName(m.input),
      instrumentType: detectInstrumentType(m.input),
    }),
  },

  // 0E. Card Alert ("INR 1,200.00 debited/spent on HDFC Bank Credit Card XX1234 on 14-OCT-26 at MYNTRA")
  {
    name: "card_spent_on_date_at",
    regex: new RegExp(
      String.raw`(?:Rs\.?|INR|₹)\s*([\d,]+(?:\.\d{1,2})?)\s+(?:has been\s+|is\s+)?(?:spent|debited|charged|used)\s+(?:on|from|via|using)\s+(?:your\s+)?(?:[A-Za-z ]+\s+)?(?:Credit Card|Debit Card|Card)\s*(?:no\.?|number|ending(?:\s+in)?|[*xX]+)?\s*[*xX]*(\d{4})?\s+on\s+${CARD_DATE_RE}(?:\s+${CARD_TIME_RE})?(?:\s+IST)?\s+(?:at|for|to|towards)\s+([^\n,.]+)`,
      "i"
    ),
    extract: (m) => ({
      amountRupees: parseAmount(m[1]),
      type: "debit",
      accountLast4: m[2],
      occurredAt: parseDate(m[3], m[4]),
      merchant: cleanMerchant(m[5]),
      referenceNumber: extractReferenceNumber(m.input),
      bank: detectBankName(m.input),
      instrumentType: detectInstrumentType(m.input),
    }),
  },

  // 0E2. Card Alert ("INR 850.00 debited from your HDFC Bank Debit Card ending 4321 at UBER INDIA on 16-10-26.")
  {
    name: "card_amount_debited_at_on",
    regex: new RegExp(
      String.raw`(?:Rs\.?|INR|₹)\s*([\d,]+(?:\.\d{1,2})?)\s+(?:has been\s+|is\s+)?(?:spent|debited|charged|used)\s+(?:on|from|via|using)\s+(?:your\s+)?(?:[A-Za-z ]+\s+)?(?:Credit Card|Debit Card|Card)\s*(?:no\.?|number|ending(?:\s+in)?|[*xX]+)?\s*[*xX]*(\d{4})?\s+(?:at|for|to|towards)\s+([^\n,.]+?)\s+on\s+${CARD_DATE_RE}(?:\s+${CARD_TIME_RE})?`,
      "i"
    ),
    extract: (m) => ({
      amountRupees: parseAmount(m[1]),
      type: "debit",
      accountLast4: m[2],
      merchant: cleanMerchant(m[3]),
      occurredAt: parseDate(m[4], m[5]),
      referenceNumber: extractReferenceNumber(m.input),
      bank: detectBankName(m.input),
      instrumentType: detectInstrumentType(m.input),
    }),
  },

  // 0F. Transaction of Rs X on Credit/Debit Card ("Transaction of INR 1,999.00 on IDFC FIRST Bank Credit Card ending 1234 at NYKAA on 14-10-26")
  {
    name: "card_txn_of_amount",
    regex: new RegExp(
      String.raw`(?:A\s+)?transaction\s+of\s+(?:Rs\.?|INR|₹)\s*([\d,]+(?:\.\d{1,2})?)\s+(?:has been made\s+)?(?:on|via|using)\s+(?:your\s+)?(?:[A-Za-z ]+\s+)?(?:Credit Card|Debit Card|Card)\s*(?:no\.?|number|ending(?:\s+in)?|[*xX]+)?\s*[*xX]*(\d{4})?\s+(?:at\s+([^\n,.]+?)\s+)?on\s+${CARD_DATE_RE}(?:\s+${CARD_TIME_RE})?`,
      "i"
    ),
    extract: (m) => ({
      amountRupees: parseAmount(m[1]),
      type: "debit",
      accountLast4: m[2],
      merchant: cleanMerchant(m[3] || "Card Purchase"),
      occurredAt: parseDate(m[4], m[5]),
      referenceNumber: extractReferenceNumber(m.input),
      bank: detectBankName(m.input),
      instrumentType: detectInstrumentType(m.input),
    }),
  },

  // 0G. ATM Withdrawal via Debit Card ("ATM withdrawal of Rs. 5,000.00 on Debit Card XX4321 on 14-10-26" or "Rs. 5,000.00 withdrawn from ATM using Debit Card XX4321 on 14-10-26")
  {
    name: "atm_debit_card_withdrawal",
    regex: new RegExp(
      String.raw`(?:ATM\s+withdrawal\s+of\s+|withdrawn\s+)(?:Rs\.?|INR|₹)\s*([\d,]+(?:\.\d{1,2})?)[^\n]*?(?:Debit Card|Card)\s*(?:no\.?|number|ending(?:\s+in)?|[*xX]+)?\s*[*xX]*(\d{4})?(?:[^\n]*?on\s+${CARD_DATE_RE})?`,
      "i"
    ),
    extract: (m) => ({
      amountRupees: parseAmount(m[1]),
      type: "debit",
      accountLast4: m[2],
      merchant: "ATM Cash Withdrawal",
      occurredAt: parseDate(m[3]),
      referenceNumber: extractReferenceNumber(m.input),
      bank: detectBankName(m.input),
      instrumentType: "debit_card",
    }),
  },

  // 1. HDFC Email Debit: "Rs.25.00 is debited from your account ending 6934 towards VPA ******3569@ybl (RAM MANU SINGH PAN SHOP) on 31-10-26."
  {
    name: "hdfc_debit_vpa_account_ending",
    regex: /(?:Rs\.?|INR)\s*([\d,]+(?:\.\d{1,2})?)\s+(?:is|has been)\s+debited from your (?:[A-Za-z ]+\s+)?account (?:ending\s+(?:in\s+)?|[*xX]*)(\d{4})\s+(?:towards|to)\s+(?:VPA\s+)?(.+?)\s+on\s+(\d{1,2}[-/]\w{3}[-/]\d{2,4}|\d{1,2}[-/]\d{1,2}[-/]\d{2,4})/i,
    extract: (m) => ({
      amountRupees: parseAmount(m[1]),
      type: "debit",
      accountLast4: m[2],
      merchant: cleanMerchant(m[3]),
      occurredAt: parseDate(m[4]),
      referenceNumber: extractReferenceNumber(m.input),
      bank: "HDFC Bank",
    }),
  },

  // 2. HDFC Account Update UPI Credit Email:
  // "View: Account update for your HDFC Bank A/c... Rs.644.00 has been successfully credited to your HDFC Bank account ending in 6934. Transaction Details: a. Date: 01-11-26 b. Sender: ARNAV RANGWANI (VPA: ******1683@kotakbank) c. UPI Reference No.: 667120585733"
  {
    name: "hdfc_credit_account_update_vpa",
    regex: /(?:Rs\.?|INR)\s*([\d,]+(?:\.\d{1,2})?)\s+has been\s+(?:successfully\s+)?credited to your (?:[A-Za-z ]+\s+)?account (?:ending\s+(?:in\s+)?|[*xX]*)(\d{4}).*?Date:\s*(\d{1,2}[-/]\w{3}[-/]\d{2,4}|\d{1,2}[-/]\d{1,2}[-/]\d{2,4}).*?Sender:\s*([^\n(]+?)(?:\s*\(VPA:[^)]+\))?(?:\s+[a-z]\.|\s+UPI|\s+Need Help|\.|$)/i,
    extract: (m) => ({
      amountRupees: parseAmount(m[1]),
      type: "credit",
      accountLast4: m[2],
      occurredAt: parseDate(m[3]),
      merchant: cleanMerchant(m[4]),
      referenceNumber: extractReferenceNumber(m.input),
      bank: "HDFC Bank",
    }),
  },

  // 3. HDFC Deposit Alert (NEFT / IMPS / RTGS Salary Credit):
  // "❗ New Deposit Alert: Check your A/c balance now! HDFC BANK Dear Customer, You have received a credit in your HDFC Bank account. Details of the transaction: Amount received: INR 53,661.00 Account: XX6934 Date: 30-OCT-2026 Reference Details: NEFT Cr-DEUT0784BBY-SIEMENS HEALTHINEERS INDIA LLP-Pranshu Patel-DEUTH00630304527 Available Balance: INR 62,263.35"
  {
    name: "hdfc_deposit_alert_neft",
    regex: /received a credit in your (?:[A-Za-z ]+\s+)?account.*?Amount(?: received)?:\s*(?:Rs\.?|INR)\s*([\d,]+(?:\.\d{1,2})?).*?Account:\s*[*xX]*(\d{4}).*?Date:\s*(\d{1,2}[-/]\w{3}[-/]\d{2,4}|\d{1,2}[-/]\d{1,2}[-/]\d{2,4}).*?Reference Details:\s*([^\n]+?)(?:Available Balance|For real-time|\.|$)/i,
    extract: (m) => {
      const parsedNeft = parseNeftReferenceDetails(m[4])
      return {
        amountRupees: parseAmount(m[1]),
        type: "credit",
        accountLast4: m[2],
        occurredAt: parseDate(m[3]),
        merchant: parsedNeft.merchant,
        referenceNumber: parsedNeft.referenceNumber || extractReferenceNumber(m.input),
        bank: "HDFC Bank",
      }
    },
  },

  // 4. HDFC Email Credit (Inline VPA): "Rs.500.00 is credited to your account ending 6934 from VPA user@upi (SENDER NAME) on 31-10-26."
  {
    name: "hdfc_credit_vpa_account_ending",
    regex: /(?:Rs\.?|INR)\s*([\d,]+(?:\.\d{1,2})?)\s+(?:is|has been)\s+(?:successfully\s+)?credited to your (?:[A-Za-z ]+\s+)?account (?:ending\s+(?:in\s+)?|[*xX]*)(\d{4})\s+(?:from|by)\s+(?:VPA\s+)?(.+?)\s+on\s+(\d{1,2}[-/]\w{3}[-/]\d{2,4}|\d{1,2}[-/]\d{1,2}[-/]\d{2,4})/i,
    extract: (m) => ({
      amountRupees: parseAmount(m[1]),
      type: "credit",
      accountLast4: m[2],
      merchant: cleanMerchant(m[3]),
      occurredAt: parseDate(m[4]),
      referenceNumber: extractReferenceNumber(m.input),
      bank: "HDFC Bank",
    }),
  },

  // 5. HDFC Email/SMS Credit: "Rs.50,000.00 has been credited to account **1234 on 01-OCT-24 by UPI ref no 427512345678."
  {
    name: "hdfc_credit_email",
    regex: /(?:Rs\.?|INR)\s*([\d,]+(?:\.\d{1,2})?)\s+(?:has been|is)\s+(?:successfully\s+)?credited to (?:your\s+)?(?:A\/C|account|card)\s*[*xX]*(\d{4})\s+on\s+(\d{1,2}[-/]\w{3}[-/]\d{2,4}|\d{1,2}[-/]\d{1,2}[-/]\d{2,4})(?:.*?(?:by|from)\s+([^\n,.]+?))?/i,
    extract: (m) => ({
      amountRupees: parseAmount(m[1]),
      type: "credit",
      accountLast4: m[2],
      occurredAt: parseDate(m[3]),
      merchant: cleanMerchant(m[4] || "Deposit / Transfer"),
      referenceNumber: extractReferenceNumber(m.input),
      bank: "HDFC Bank",
    }),
  },

  // 6. Indian Bank SMS / Email: "A/C ending in 6934 credited with/by Rs 500.00 on 31-10-26 by/from Z"
  {
    name: "account_credited_with_amount",
    regex: /(?:your\s+)?(?:A\/C|account|card)\s*(?:ending\s+(?:in\s+)?|[*xX]*)(\d{4})\s+(?:is|has been)?\s*(?:successfully\s+)?credited\s+(?:with|by)\s+(?:Rs\.?|INR)\s*([\d,]+(?:\.\d{1,2})?)\s+on\s+(\d{1,2}[-/]\w{3}[-/]\d{2,4}|\d{1,2}[-/]\d{1,2}[-/]\d{2,4})(?:.*?(?:by|from)\s+([^\n,.]+?))?(?:\.|\s+UPI|\s+Ref|$)/i,
    extract: (m) => ({
      amountRupees: parseAmount(m[2]),
      type: "credit",
      accountLast4: m[1],
      occurredAt: parseDate(m[3]),
      merchant: cleanMerchant(m[4] || "Credit Transfer"),
      referenceNumber: extractReferenceNumber(m.input),
    }),
  },

  // 7. Generic Credit: "INR 10,000.00 credited to A/C **1234 on 15-OCT-24 by UPI Ref 428901234567"
  {
    name: "generic_credit_alert",
    regex: /(?:credited[!\s]+)?(?:Rs\.?|INR)\s*([\d,]+(?:\.\d{1,2})?)\s+(?:is\s+|has been\s+)?(?:successfully\s+)?credited\s+to\s+(?:A\/C|account|card)\s*(?:ending\s+(?:in\s+)?|[*xX]*)(\d{4})\s+on\s+(\d{1,2}[-/]\w{3}[-/]\d{2,4}|\d{1,2}[-/]\d{1,2}[-/]\d{2,4})(?:.*?(?:by|from)\s+([^\n,.]+?))?.*?Ref\s*(?:no\.?)?\s*(\w+)/i,
    extract: (m) => ({
      amountRupees: parseAmount(m[1]),
      type: "credit",
      accountLast4: m[2],
      occurredAt: parseDate(m[3]),
      merchant: cleanMerchant(m[4] || "Credit Transfer"),
      referenceNumber: m[5] || extractReferenceNumber(m.input),
    }),
  },

  // 8. HDFC Email/SMS Debit: "Rs.1,250.00 has been debited from account **1234 to VPA swiggy@icici on 15-OCT-24. Your UPI transaction reference number is 428912345678."
  {
    name: "hdfc_debit_vpa_email",
    regex: /(?:Rs\.?|INR)\s*([\d,]+(?:\.\d{1,2})?)\s+has been debited from account\s*[*xX]*(\d{4})\s+to\s+(?:VPA\s+)?([^\s,]+@[^\s,]+|.+?)\s+on\s+(\d{1,2}[-/]\w{3}[-/]\d{2,4})/i,
    extract: (m) => ({
      amountRupees: parseAmount(m[1]),
      type: "debit",
      accountLast4: m[2],
      merchant: cleanMerchant(m[3]),
      occurredAt: parseDate(m[4]),
      referenceNumber: extractReferenceNumber(m.input),
      bank: "HDFC Bank",
    }),
  },

  // 9. Card Spent / Debited Alert: "Alert: You've spent Rs. 450.00 on HDFC Bank Card ending 5678 at SWIGGY on 2024-10-14 19:30:15. Auth code: 123456."
  {
    name: "hdfc_card_spent",
    regex: new RegExp(
      String.raw`(?:spent|debited|charged|used)\s+(?:Rs\.?|INR|₹)\s*([\d,]+(?:\.\d{1,2})?)\s+(?:on|from|via|using)\s+(?:your\s+)?(?:[A-Za-z ]+\s+)?(?:Card|Credit Card|Debit Card)[^0-9\n]*(\d{4})\s+(?:at|for|towards)\s+([^\n,.]+?)\s+on\s+${CARD_DATE_RE}(?:\s+${CARD_TIME_RE})?`,
      "i"
    ),
    extract: (m) => ({
      amountRupees: parseAmount(m[1]),
      type: "debit",
      accountLast4: m[2],
      merchant: cleanMerchant(m[3]),
      occurredAt: parseDate(m[4], m[5]),
      referenceNumber: extractReferenceNumber(m.input),
      bank: detectBankName(m.input) || "HDFC Bank",
      instrumentType: detectInstrumentType(m.input),
    }),
  },

  // 10. HDFC SMS Sent via UPI: "Sent Rs.250.00 from HDFC Bank A/C *1234 to ZOMATO via UPI Ref 428901234567 on 15-10-24"
  {
    name: "hdfc_sms_sent_upi",
    regex: /Sent\s+(?:Rs\.?|INR)\s*([\d,]+(?:\.\d{1,2})?)\s+from\s+HDFC Bank\s+A\/C\s*[*xX]*(\d{4})\s+to\s+([^\n,.]+?)\s+(?:via UPI\s+)?Ref\s*(\w+)\s+on\s+(\d{1,2}[-/]\d{1,2}[-/]\d{2,4}|\d{1,2}[-/]\w{3}[-/]\d{2,4})/i,
    extract: (m) => ({
      amountRupees: parseAmount(m[1]),
      type: "debit",
      accountLast4: m[2],
      merchant: cleanMerchant(m[3]),
      referenceNumber: m[4],
      occurredAt: parseDate(m[5]),
      bank: "HDFC Bank",
    }),
  },

  // 11. HDFC / Indian Bank SMS Debited: "Rs 1500.00 debited from HDFC Bank A/C **1234 on 12-OCT-24 to AMAZON. Ref 428612345678"
  {
    name: "hdfc_sms_debited_to",
    regex: /(?:Rs\.?|INR)\s*([\d,]+(?:\.\d{1,2})?)\s+debited from\s+(?:[A-Za-z ]+\s+)?A\/C\s*[*xX]*(\d{4})\s+on\s+(\d{1,2}[-/]\w{3}[-/]\d{2,4}|\d{1,2}[-/]\d{1,2}[-/]\d{2,4})\s+(?:to|towards|for)\s+([^\n,.]+?)(?:\.|$).*?Ref\s*(?:no\.?)?\s*(\w+)/i,
    extract: (m) => ({
      amountRupees: parseAmount(m[1]),
      type: "debit",
      accountLast4: m[2],
      occurredAt: parseDate(m[3]),
      merchant: cleanMerchant(m[4]),
      referenceNumber: m[5],
      bank: "HDFC Bank",
    }),
  },

  // 12. Generic UPI Debit: "Debited! INR 320.00 from a/c **8899 on 18-Oct-24 to BLINKIT UPI Ref 429212345678"
  {
    name: "generic_upi_debit",
    regex: /(?:debited|paid|transferred)[!\s]+(?:Rs\.?|INR)\s*([\d,]+(?:\.\d{1,2})?)\s+from\s+(?:a\/c|acc|card)\s*[*xX]*(\d{4})\s+on\s+(\d{1,2}[-/]\w{3}[-/]\d{2,4}|\d{1,2}[-/]\d{1,2}[-/]\d{2,4})\s+(?:to|for)\s+([^\n,.]+?)(?:UPI\s+)?Ref\s*(\w+)/i,
    extract: (m) => ({
      amountRupees: parseAmount(m[1]),
      type: "debit",
      accountLast4: m[2],
      occurredAt: parseDate(m[3]),
      merchant: cleanMerchant(m[4]),
      referenceNumber: m[5],
    }),
  },

  // 13. Fallback Broad Debit Pattern (matches standard banking SMS formats)
  {
    name: "broad_debit_pattern",
    regex: new RegExp(
      String.raw`(?:Rs\.?|INR|₹)\s*([\d,]+(?:\.\d{1,2})?)\s*(?:has been\s+|is\s+)?(?:debited|spent|paid|withdrawn|charged)[^\d\n]*[*xX]*(\d{4})?.*?on\s+${CARD_DATE_RE}.*?(?:to|at|for|towards)\s+([^\n,.]+?)(?:\.|\s+Ref|\s+Avl|$)`,
      "i"
    ),
    extract: (m) => ({
      amountRupees: parseAmount(m[1]),
      type: "debit",
      accountLast4: m[2],
      occurredAt: parseDate(m[3]),
      merchant: cleanMerchant(m[4]),
      referenceNumber: extractReferenceNumber(m.input),
      bank: detectBankName(m.input),
      instrumentType: detectInstrumentType(m.input),
    }),
  },

  // 14. Fallback Broad Credit Pattern (matches standard banking SMS & email credit formats)
  {
    name: "broad_credit_pattern",
    regex: new RegExp(
      String.raw`(?:Rs\.?|INR|₹)\s*([\d,]+(?:\.\d{1,2})?)\s*(?:has been\s+|is\s+)?(?:successfully\s+)?(?:credited|deposited|received)[^\d\n]*[*xX]*(\d{4})?.*?(?:on\s+${CARD_DATE_RE})?.*?(?:from|by)\s+([^\n,.]+?)(?:\.|\s+Ref|\s+UPI|\s+Avl|$)`,
      "i"
    ),
    extract: (m) => ({
      amountRupees: parseAmount(m[1]),
      type: "credit",
      accountLast4: m[2],
      occurredAt: parseDate(m[3]),
      merchant: cleanMerchant(m[4] || "Credit Deposit"),
      referenceNumber: extractReferenceNumber(m.input),
      bank: detectBankName(m.input),
      instrumentType: detectInstrumentType(m.input),
    }),
  },
]

