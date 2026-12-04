/**
 * Bank Alert Senders & Detection Configuration
 *
 * All bank senders and SMS headers are configured here in one editable place.
 * To support another bank, simply add an entry to BANK_CONFIGS.
 */

export interface BankSenderConfig {
  bankId: string
  bankName: string
  // Email senders or domains used by the bank for transaction alerts
  emailSenders: string[]
  // Sender headers used by SMS gateways in India (usually 6 characters, e.g. "HDFCBK")
  smsHeaders: string[]
}

export const BANK_CONFIGS: BankSenderConfig[] = [
  {
    bankId: "hdfc",
    bankName: "HDFC Bank",
    emailSenders: [
      "alerts@hdfcbank.bank.in",
      "instaalerts@hdfcbank.bank.in",
      "alert@hdfcbank.bank.in",
      "alerts@hdfcbank.net",
      "instaalerts@hdfcbank.net",
      "alert@hdfcbank.net",
      "hdfcbankalerts@hdfcbank.net",
      "creditcards@hdfcbank.net",
      "cards@hdfcbank.net",
      "alerts@hdfcbank.com",
      "instaalerts@hdfcbank.com",
      "hdfcbankalerts@hdfcbank.com",
      "alerts@hdfcbank.in",
      "alerts@hdfc.bank.in",
    ],
    smsHeaders: ["HDFCBK", "HDFCBN", "HDFCAL", "HDFCCC", "HDFCTx", "HDFCSM"],
  },
  {
    bankId: "icici",
    bankName: "ICICI Bank",
    emailSenders: [
      "alerts@icicibank.com",
      "bankingalerts@icicibank.com",
      "credit_cards@icicibank.com",
      "creditcards@icicibank.com",
    ],
    smsHeaders: ["ICICIB", "ICICIT", "ICICIP", "ICICIA", "ICICIC"],
  },
  {
    bankId: "sbi",
    bankName: "State Bank of India",
    emailSenders: [
      "alerts@sbi.co.in",
      "cbalert@sbi.co.in",
      "alerts@sbicard.com",
      "noreply@sbicard.com",
      "onlinesbicard@sbicard.com",
    ],
    smsHeaders: ["SBIINB", "SBIPSG", "SBISMS", "ATMSBI", "SBICRD", "SBICARD"],
  },
  {
    bankId: "axis",
    bankName: "Axis Bank",
    emailSenders: ["alerts@axisbank.com", "creditcard.alerts@axisbank.com"],
    smsHeaders: ["AXISBK", "AXISBN", "AXISTX", "AXISCC"],
  },
  {
    bankId: "kotak",
    bankName: "Kotak Mahindra Bank",
    emailSenders: [
      "alerts@kotak.com",
      "bankalerts@kotak.com",
      "kotakbank@kotak.com",
      "creditcard@kotak.com",
    ],
    smsHeaders: ["KOTAKB", "KOTAKC", "KMBLBK"],
  },
  {
    bankId: "pnb",
    bankName: "Punjab National Bank",
    emailSenders: ["alerts@pnb.co.in", "ebank@pnb.co.in", "alerts@pnb.bank.in"],
    smsHeaders: ["PNBSMS", "PNBBNK"],
  },
  {
    bankId: "bob",
    bankName: "Bank of Baroda",
    emailSenders: ["alerts@bankofbaroda.com", "bobalert@bankofbaroda.co.in"],
    smsHeaders: ["BOBSMS", "BOBALT"],
  },
  {
    bankId: "idfc",
    bankName: "IDFC FIRST Bank",
    emailSenders: ["alerts@idfcfirstbank.com", "bankalerts@idfcfirstbank.com"],
    smsHeaders: ["IDFCFB", "IDFCSM"],
  },
  {
    bankId: "indusind",
    bankName: "IndusInd Bank",
    emailSenders: ["alerts@indusind.com", "reachus@indusind.com"],
    smsHeaders: ["INDBNK", "INDSMS"],
  },
  {
    bankId: "yes",
    bankName: "Yes Bank",
    emailSenders: ["alerts@yesbank.in", "yestouch@yesbank.in"],
    smsHeaders: ["YESBNK", "YESSMS"],
  },
  {
    bankId: "canara",
    bankName: "Canara Bank",
    emailSenders: ["alerts@canarabank.com", "canarabankalerts@canarabank.com"],
    smsHeaders: ["CANBNK", "CANSMS"],
  },
  {
    bankId: "federal",
    bankName: "Federal Bank",
    emailSenders: ["alerts@federalbank.co.in", "contact@federalbank.co.in"],
    smsHeaders: ["FEDBNK", "FEDALT"],
  },
  {
    bankId: "union",
    bankName: "Union Bank of India",
    emailSenders: ["alerts@unionbankofindia.bank.in", "alerts@unionbankofindia.com"],
    smsHeaders: ["UBININ", "UNIONB"],
  },
  {
    bankId: "rbl",
    bankName: "RBL Bank",
    emailSenders: ["alerts@rblbank.com"],
    smsHeaders: ["RBLBNK"],
  },
  {
    bankId: "paytm",
    bankName: "Paytm Payments Bank",
    emailSenders: ["alerts@paytmbank.com"],
    smsHeaders: ["PAYTMB"],
  },
  {
    bankId: "airtel",
    bankName: "Airtel Payments Bank",
    emailSenders: ["alerts@airtelbank.com"],
    smsHeaders: ["AIRBNK"],
  },
]

/**
 * Returns all configured email senders across all banks for Gmail queries.
 */
export function getAllBankEmailSenders(): string[] {
  return BANK_CONFIGS.flatMap((b) => b.emailSenders)
}

/**
 * Returns all configured SMS headers across all banks.
 */
export function getAllSmsHeaders(): string[] {
  return BANK_CONFIGS.flatMap((b) => b.smsHeaders)
}

/**
 * Common bank transaction keywords to catch alert emails from ANY Indian bank.
 */
/**
 * Common bank transaction keywords to catch alert emails from ANY Indian bank.
 */
export const TRANSACTION_SEARCH_KEYWORDS = [
  '"debited from"',
  '"credited to"',
  '"spent on"',
  '"is debited"',
  '"is credited"',
  '"account ending"',
  '"Credit Card"',
  '"Debit Card"',
  '"Card ending"',
  '"spent using"',
  '"used for"',
  '"debited on"',
  '"VPA"',
  '"UPI Ref"',
  '"InstaAlerts"',
  '"transaction reference"',
  '"transaction alert"',
  '"credited in"',
  '"received a credit"',
  '"credited with"',
  '"Deposit Alert"',
  '"Account update"',
  '"credited"',
]

/**
 * Build Gmail search query string for bank alert emails.
 * Matches known bank senders OR general Indian bank transaction keywords.
 * Subtracts a 2-day buffer so that timezone variations and boundary hours
 * on the start date are never missed. Deduplication prevents duplicates.
 */
export function buildGmailQuery(fromDate: Date, senders: string[] = getAllBankEmailSenders()): string {
  const fromStr = senders.map((s) => `from:${s}`).join(" OR ")
  const keywordsStr = TRANSACTION_SEARCH_KEYWORDS.join(" OR ")
  const bufferedDate = new Date(fromDate.getTime() - 2 * 24 * 60 * 60 * 1000)
  const year = bufferedDate.getFullYear()
  const month = String(bufferedDate.getMonth() + 1).padStart(2, "0")
  const day = String(bufferedDate.getDate()).padStart(2, "0")
  const afterStr = `after:${year}/${month}/${day}`

  return `(${fromStr} OR (${keywordsStr})) ${afterStr}`
}

/**
 * Search only broker and investment-platform mail. The parser still requires
 * concrete purchase details before creating a holding.
 */
export function buildInvestmentGmailQuery(fromDate: Date): string {
  const providers = [
    "groww.in",
    "zerodha.com",
    "kite.zerodha.com",
    "upstox.com",
    "angelone.in",
    "angelbroking.com",
    "paytmmoney.com",
    "kuvera.in",
    "indmoney.com",
  ]
  const providerQuery = providers.map((provider) => `from:${provider}`).join(" OR ")
  const keywords = [
    '"contract note"',
    '"order executed"',
    '"order confirmation"',
    '"trade confirmation"',
    '"SIP successful"',
    '"units allotted"',
    '"mutual fund purchase"',
  ].join(" OR ")
  const bufferedDate = new Date(fromDate.getTime() - 2 * 24 * 60 * 60 * 1000)
  const year = bufferedDate.getFullYear()
  const month = String(bufferedDate.getMonth() + 1).padStart(2, "0")
  const day = String(bufferedDate.getDate()).padStart(2, "0")

  return `(${providerQuery}) (${keywords}) after:${year}/${month}/${day}`
}

/**
 * Strict OTP / Security Code Detector
 * If a message matches ANY of these terms, it MUST BE DROPPED IMMEDIATELY.
 * Never store or log these messages.
 */
export const OTP_DETECTION_REGEX =
  /\b(otp|one time password|verification code|secret code|login code|do not share|valid for \d+ (?:min|sec)|authorization code|pin code)\b/i

export function isOtpMessage(text: string): boolean {
  return OTP_DETECTION_REGEX.test(text)
}

/**
 * Non-Transaction / Failed Payment Detector
 * Drops payment failure emails or notifications where no funds were actually transferred.
 */
export const NON_TRANSACTION_REGEX =
  /\b(payment failed|transaction failed|payment unsuccessful|transaction declined|mandate failed|auto-debit failed|in case your money has been debited|total amount due|minimum amount due|payment due date|statement is generated)\b/i

/**
 * Voucher / Coupon / Promotional Offer Detector
 * Skips emails and SMS alerts that are vouchers, coupons, promo codes, gift cards,
 * reward point summaries, or promotional cashback offers rather than real money transactions.
 */
export const VOUCHER_COUPON_REGEX = new RegExp(
  [
    // Explicit voucher / coupon / promo / discount code terms
    String.raw`\b(?:e-?voucher|gift\s*voucher|discount\s*voucher|shopping\s*voucher|cashback\s*voucher|brand\s*voucher|voucher\s*code|coupon\s*code|promo\s*code|discount\s*code|gift\s*code)\b`,
    // Voucher / coupon combined with worth, credited, issued, unlocked, etc.
    String.raw`\b(?:voucher|coupon)\s+(?:worth|of|for|code|credited|issued|unlocked|delivered|ready|valid|inside|waiting|applied)\b`,
    // Monetary amount directly qualifying a voucher, coupon, or gift card
    String.raw`(?:rs\.?|inr|₹)\s*[\d,]+(?:\.\d{1,2})?\s+(?:[a-z0-9&'-]+\s+){0,3}(?:voucher|coupon|gift\s*card|discount\s*code)\b`,
    // Promotional action verbs targeting vouchers / coupons / gift cards / offers
    String.raw`\b(?:unlock(?:ed)?|claim|win|won|avail|grab|enjoy|get|earn(?:ed)?|redeem)\s+(?:a\s+|an\s+|your\s+)?(?:complimentary\s+|free\s+|flat\s+|up\s*to\s*)?(?:(?:rs\.?|inr|₹)\s*[\d,]+(?:\.\d{1,2})?\s+)?(?:[a-z0-9&'-]+\s+){0,3}(?:voucher|coupon|gift\s*card|cashback\s*offer)\b`,
    // Conditional spend-to-earn promo offers
    String.raw`\bspend\s+(?:rs\.?|inr|₹)?\s*[\d,]+(?:\.\d{1,2})?\s+(?:or\s+more\s+)?(?:and|to)\s+(?:get|earn|unlock|win|avail|receive)\b`,
    // Flat/percentage off promotional discounts or explicit promo code usage
    String.raw`\b(?:flat|up\s*to)\s+(?:rs\.?|inr|₹)?\s*[\d,]+(?:\.\d{1,2})?\s*(?:%|off|discount)\b`,
    String.raw`\b(?:use|apply|enter)\s+(?:promo\s+|coupon\s+|voucher\s+)?code\b`,
    // Reward points alerts (not currency debits/credits)
    String.raw`\breward\s+points?\s+(?:earned|credited|redeemed|expiring|balance|summary)\b`,
  ].join("|"),
  "i"
)

export function isVoucherOrCouponAlert(text: string): boolean {
  if (!text) return false
  if (VOUCHER_COUPON_REGEX.test(text)) return true
  // Also catch any direct "voucher" or "coupon" mention in the alert header/lead (before marketing footers)
  const lead = text.slice(0, 350)
  return /\b(voucher|e-?voucher|coupon)\b/i.test(lead)
}

export function isNonTransactionAlert(text: string): boolean {
  return NON_TRANSACTION_REGEX.test(text) || isVoucherOrCouponAlert(text)
}

