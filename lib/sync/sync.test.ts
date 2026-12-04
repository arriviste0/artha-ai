import { describe, it, expect } from "vitest"
import {
  isOtpMessage,
  isVoucherOrCouponAlert,
  isNonTransactionAlert,
  buildGmailQuery,
  getAllBankEmailSenders,
} from "./config"
import { extractReferenceNumber } from "./patterns"
import { parseTransactionAlert } from "./parser"
import { deduplicateTransactions } from "./dedupe"
import { cleanHtmlToText } from "./gmail"

describe("Bank Alert Sync Tests", () => {
  describe("Config & Senders", () => {
    it("should include HDFC bank senders", () => {
      const senders = getAllBankEmailSenders()
      expect(senders).toContain("alerts@hdfcbank.net")
    })

    it("should build proper Gmail query with after date including 2-day safety buffer", () => {
      const date = new Date("2024-10-05T00:00:00Z")
      const query = buildGmailQuery(date, ["alerts@hdfcbank.net"])
      expect(query).toContain("from:alerts@hdfcbank.net")
      expect(query).toContain("after:2024/10/03")
    })
  })

  describe("OTP Protection (Security Rule)", () => {
    it("should detect and reject OTP messages", () => {
      const otp1 = "Your HDFC Bank NetBanking OTP is 492011. Do not share this OTP with anyone."
      const otp2 = "One Time Password for your transaction is 829104. Valid for 5 min."
      const otp3 = "Secret code for login verification is 123456"

      expect(isOtpMessage(otp1)).toBe(true)
      expect(isOtpMessage(otp2)).toBe(true)
      expect(isOtpMessage(otp3)).toBe(true)
    })

    it("should not flag normal transactions as OTP", () => {
      const txn = "Rs. 1,250.00 has been debited from account **1234 to VPA swiggy@icici on 15-OCT-24."
      expect(isOtpMessage(txn)).toBe(false)
    })

    it("parseTransactionAlert must return null for OTP messages", async () => {
      const otpMsg = "OTP for Txn on card ending 1234 is 987654. Valid for 10 min. Do not share."
      const result = await parseTransactionAlert(otpMsg, "sms_sync")
      expect(result).toBeNull()
    })
  })

  describe("Pattern Parsing", () => {
    it("should parse HDFC debit alert email with VPA", async () => {
      const text =
        "Dear Customer, Rs.1,250.00 has been debited from account **1234 to VPA swiggy@icici on 15-OCT-24. Your UPI transaction reference number is 428912345678."
      const res = await parseTransactionAlert(text, "email_sync")

      expect(res).not.toBeNull()
      expect(res?.amountPaise).toBe(125000)
      expect(res?.type).toBe("debit")
      expect(res?.accountNumberMasked).toBe("XX1234")
      expect(res?.referenceNumber).toBe("428912345678")
      expect(res?.merchant).toContain("swiggy@icici")
      expect(res?.category).toBe("Food & Dining")
    })

    it("should parse HDFC credit alert email", async () => {
      const text =
        "Dear Customer, Rs.50,000.00 has been credited to account **1234 on 01-OCT-24 by UPI ref no 427512345678."
      const res = await parseTransactionAlert(text, "email_sync")

      expect(res).not.toBeNull()
      expect(res?.amountPaise).toBe(5000000)
      expect(res?.type).toBe("credit")
      expect(res?.accountNumberMasked).toBe("XX1234")
      expect(res?.referenceNumber).toBe("427512345678")
    })

    it("should parse HDFC card spent alert", async () => {
      const text =
        "Alert: You've spent Rs. 450.00 on HDFC Bank Card ending 5678 at SWIGGY on 2024-10-14 19:30:15. Auth code: 123456."
      const res = await parseTransactionAlert(text, "email_sync")

      expect(res).not.toBeNull()
      expect(res?.amountPaise).toBe(45000)
      expect(res?.type).toBe("debit")
      expect(res?.merchant).toBe("SWIGGY")
      expect(res?.accountNumberMasked).toBe("XX5678")
      expect(res?.referenceNumber).toBe("123456")
      expect(res?.category).toBe("Food & Dining")
    })

    it("should parse HDFC UPI SMS", async () => {
      const sms = "Sent Rs.250.00 from HDFC Bank A/C *1234 to ZOMATO via UPI Ref 428901234567 on 15-10-24"
      const res = await parseTransactionAlert(sms, "sms_sync")

      expect(res).not.toBeNull()
      expect(res?.amountPaise).toBe(25000)
      expect(res?.type).toBe("debit")
      expect(res?.merchant).toBe("ZOMATO")
      expect(res?.accountNumberMasked).toBe("XX1234")
      expect(res?.referenceNumber).toBe("428901234567")
      expect(res?.category).toBe("Food & Dining")
    })

    it("should parse user's HDFC VPA email with merchant in parens", async () => {
      const email = `Dear Customer,

Greetings from HDFC Bank!

Rs.25.00 is debited from your account ending 6934 towards VPA ******3569@ybl (RAM MANU SINGH PAN SHOP) on 31-10-26.`

      const res = await parseTransactionAlert(email, "email_sync")

      expect(res).not.toBeNull()
      expect(res?.amountPaise).toBe(2500)
      expect(res?.type).toBe("debit")
      expect(res?.merchant).toBe("RAM MANU SINGH PAN SHOP")
      expect(res?.accountNumberMasked).toBe("XX6934")
      expect(res?.category).toBe("Food & Dining")
      expect(res?.bank).toBe("HDFC Bank")
    })

    it("should parse generic Indian bank alert (SBI / ICICI)", async () => {
      const iciciSms = "INR 350.00 debited from A/C **4321 on 25-10-24 to BLINKIT UPI Ref 429212345678"
      const res = await parseTransactionAlert(iciciSms, "sms_sync")

      expect(res).not.toBeNull()
      expect(res?.amountPaise).toBe(35000)
      expect(res?.type).toBe("debit")
      expect(res?.merchant).toBe("BLINKIT")
      expect(res?.category).toBe("Food & Dining")
    })
    it("should parse user's 10000 alert towards PATEL VED RITESHKUMAR", async () => {
      const text = "Rs.10000.00 is debited from your account ending 6934 towards VPA ******3272@pthdfc (PATEL VED RITESHKUMAR) on 31-10-26. UPI transaction reference no.: 132122110"
      const res = await parseTransactionAlert(text, "email_sync")

      expect(res).not.toBeNull()
      expect(res?.amountPaise).toBe(1000000)
      expect(res?.merchant).toBe("PATEL VED RITESHKUMAR")
      expect(res?.referenceNumber).toBe("132122110")
    })

    it("should parse user's 2000 alert towards KOHINOOR OPTICS with reference 13212 and Healthcare category", async () => {
      const emailDate = new Date("2026-10-31T07:09:00.000Z")
      const text = `HDFC Bank InstaAlerts
31 Oct 2026, 12:39 (16 hours ago)
Rs.2000.00 is debited from your account ending 6934 towards VPA ***************3876@hdfcbank (KOHINOOR OPTICS) on 31-10-26. UPI transaction reference no.: 13212`
      const res = await parseTransactionAlert(text, "email_sync", emailDate)

      expect(res).not.toBeNull()
      expect(res?.amountPaise).toBe(200000)
      expect(res?.merchant).toBe("KOHINOOR OPTICS")
      expect(res?.referenceNumber).toBe("13212")
      expect(res?.category).toBe("Healthcare")
      // Should preserve the 07:09:00 time from emailDate instead of midnight
      expect(res?.occurredAt.getUTCHours()).toBe(7)
      expect(res?.occurredAt.getUTCMinutes()).toBe(9)
    })

    it("should parse VPA containing dots accurately", async () => {
      const text =
        "Rs.1500.00 is debited from your account ending 6934 towards VPA pranshu.patel@okhdfcbank (PRANSHU PATEL) on 31-10-26. UPI transaction reference no.: 987654321"
      const res = await parseTransactionAlert(text, "email_sync")

      expect(res).not.toBeNull()
      expect(res?.amountPaise).toBe(150000)
      expect(res?.merchant).toBe("PRANSHU PATEL")
      expect(res?.referenceNumber).toBe("987654321")
    })

    it("should NOT drop two identical amount transactions to same person if they have different reference numbers", async () => {
      const tx1 = await parseTransactionAlert(
        "Rs.2000.00 is debited from your account ending 6934 towards VPA ******3876@hdfcbank (KOHINOOR OPTICS) on 31-10-26. UPI transaction reference no.: 13212",
        "email_sync"
      )
      const tx2 = await parseTransactionAlert(
        "Rs.2000.00 is debited from your account ending 6934 towards VPA ******3876@hdfcbank (KOHINOOR OPTICS) on 31-10-26. UPI transaction reference no.: 13213",
        "email_sync"
      )

      expect(tx1).not.toBeNull()
      expect(tx2).not.toBeNull()

      const { newTransactions, duplicateCount } = await deduplicateTransactions("test_user_repeat", [tx1!, tx2!])
      expect(newTransactions).toHaveLength(2)
      expect(duplicateCount).toBe(0)
    })

    it("cleanHtmlToText should strip style, script, comments and HTML entities", () => {
      const html = `<html>
        <head>
          <style type="text/css">
            <!-- HDFC BANK --> @media screen { body { color: red; } }
          </style>
        </head>
        <body>
          <script>console.log('secret');</script>
          <p>Dear Customer, Rs.10000.00 is debited from account ending 6934 &amp; &nbsp; towards VPA user@upi.</p>
        </body>
      </html>`

      const text = cleanHtmlToText(html)
      expect(text).not.toContain("HDFC BANK")
      expect(text).not.toContain("console.log")
      expect(text).not.toContain("@media")
      expect(text).toContain("Rs.10000.00 is debited from account ending 6934 & towards VPA user@upi.")
    })

    it("extractReferenceNumber should never extract bank name or blacklisted tokens", () => {
      // Even if "HDFC" or "Bank" appears right after the reference label, skip it and extract the real number
      const text1 = "UPI transaction reference no.: HDFC Bank 132122110737 on 31-10-26"
      expect(extractReferenceNumber(text1)).toBe("132122110737")

      const text2 = "Your UPI transaction reference number is 428912345678."
      expect(extractReferenceNumber(text2)).toBe("428912345678")

      const text3 = "Alert: txn id: 987654321 is completed"
      expect(extractReferenceNumber(text3)).toBe("987654321")
    })

    it("should correctly sync real HDFC email text without reference number collision", async () => {
      const rawHtml = `<style type="text/css"><!-- HDFC BANK --> body { color: #000; }</style>
        <p>Dear Customer,</p>
        <p>Greetings from HDFC Bank!</p>
        <p>Rs.10000.00 is debited from your account ending 6934 towards VPA ******3272@pthdfc (PATEL VED RITESHKUMAR) on 31-10-26. UPI transaction reference no.: 132122110737.</p>`

      const cleanText = cleanHtmlToText(rawHtml)
      const res = await parseTransactionAlert(cleanText, "email_sync")

      expect(res).not.toBeNull()
      expect(res?.amountPaise).toBe(1000000)
      expect(res?.merchant).toBe("PATEL VED RITESHKUMAR")
      expect(res?.referenceNumber).toBe("132122110737")
      expect(res?.referenceNumber).not.toBe("HDFC")
    })

    it("should parse real HDFC Account update UPI credit alert email", async () => {
      const email = `View: Account update for your HDFC Bank A/c HDFC BANK Dear Customer, Greetings from HDFC Bank! We're writing to inform you that Rs.644.00 has been successfully credited to your HDFC Bank account ending in 6934. Transaction Details: a. Date: 01-11-26 b. Sender: ARNAV RANGWANI (VPA: ******1683@kotakbank) c. UPI Reference No.: 667120585733 Need Help? India (Toll-Free): 1800 258 6161 International: 91 22 6160 6160 Or, you can visit your nearest HDFC Bank branch. Thank you for banking with HDFC Bank. Warm Regards, HDFC Bank For more details on Service charges and Fees, click here. © HDFC Bank`

      const res = await parseTransactionAlert(email, "email_sync")

      expect(res).not.toBeNull()
      expect(res?.amountPaise).toBe(64400)
      expect(res?.type).toBe("credit")
      expect(res?.merchant).toBe("ARNAV RANGWANI")
      expect(res?.description).toBe("Received from ARNAV RANGWANI")
      expect(res?.accountNumberMasked).toBe("XX6934")
      expect(res?.referenceNumber).toBe("667120585733")
      expect(res?.bank).toBe("HDFC Bank")
      // Must be November 1, 2026, NOT January 11, 2026
      expect(res?.occurredAt.getUTCMonth()).toBe(10) // 0-indexed: 10 is November
      expect(res?.occurredAt.getUTCDate()).toBe(1)
      expect(res?.occurredAt.getUTCFullYear()).toBe(2026)
    })

    it("should parse real HDFC New Deposit Alert NEFT credit email", async () => {
      const email = `❗ New Deposit Alert: Check your A/c balance now! HDFC BANK Dear Customer, You have received a credit in your HDFC Bank account. Details of the transaction: Amount received: INR 53,661.00 Account: XX6934 Date: 30-OCT-2026 Reference Details: NEFT Cr-DEUT0784BBY-SIEMENS HEALTHINEERS INDIA LLP-Pranshu Patel-DEUTH00630304527 Available Balance: INR 62,263.35 For real-time account balance, please call 1800 270 3333.`

      const res = await parseTransactionAlert(email, "email_sync")

      expect(res).not.toBeNull()
      expect(res?.amountPaise).toBe(5366100)
      expect(res?.type).toBe("credit")
      expect(res?.merchant).toBe("SIEMENS HEALTHINEERS INDIA LLP")
      expect(res?.description).toBe("Received from SIEMENS HEALTHINEERS INDIA LLP")
      expect(res?.accountNumberMasked).toBe("XX6934")
      expect(res?.referenceNumber).toBe("DEUTH00630304527")
      expect(res?.bank).toBe("HDFC Bank")
      expect(res?.occurredAt.getUTCMonth()).toBe(9) // 0-indexed: 9 is October
      expect(res?.occurredAt.getUTCDate()).toBe(30)
      expect(res?.occurredAt.getUTCFullYear()).toBe(2026)
    })

    it("should drop payment failure notifications and not create transactions", async () => {
      const email = `Payment failed for Circle Store Circle Store Circle Store ₹ 4,318 .00 Payment Failed In case your money has been debited, it will be credited to your bank account within 5-7 business days. Payment Id pay_Trgz9NrgUlAvFZ Attempted On 24 Oct, 2026 02:45:16 PM IST`

      const res = await parseTransactionAlert(email, "email_sync")
      expect(res).toBeNull()
    })

    it("should parse Indian bank SMS credit alert", async () => {
      const sms = "Your A/C ending in 6934 credited with Rs.500.00 on 31-10-26 by VPA friend@upi. UPI Ref 829102938475"
      const res = await parseTransactionAlert(sms, "sms_sync")

      expect(res).not.toBeNull()
      expect(res?.amountPaise).toBe(50000)
      expect(res?.type).toBe("credit")
      expect(res?.accountNumberMasked).toBe("XX6934")
      expect(res?.referenceNumber).toBe("829102938475")
    })

    it("should resolve early morning IST emails without rolling over to next day", async () => {
      // Email received at 02:20 AM IST on 30 Oct 2026 -> UTC is 2026-10-29T20:50:15.000Z
      const emailDate = new Date("2026-10-29T20:50:15.000Z")
      const email = `❗ New Deposit Alert: Check your A/c balance now! HDFC BANK Dear Customer, You have received a credit in your HDFC Bank account. Details of the transaction: Amount received: INR 53,661.00 Account: XX6934 Date: 30-OCT-2026 Reference Details: NEFT Cr-DEUT0784BBY-SIEMENS HEALTHINEERS INDIA LLP-Pranshu Patel-DEUTH00630304527 Available Balance: INR 62,263.35`

      const res = await parseTransactionAlert(email, "email_sync", emailDate)

      expect(res).not.toBeNull()
      // In IST (Asia/Kolkata), this must strictly be 30 Oct 2026
      const istString = res?.occurredAt.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })
      expect(istString).toContain("30/10/2026")
      expect(istString).toContain("2:20:15")
    })

    it("should resolve midnight IST debit alerts (e.g. Shankar Pan Shop) accurately on 31 Oct", async () => {
      // Email received at 00:14 AM IST on 31 Oct 2026 -> UTC is 2026-10-30T18:44:25.000Z
      const emailDate = new Date("2026-10-30T18:44:25.000Z")
      const email = `Rs.170.00 is debited from your account ending 6934 towards VPA ******3569@ybl (SHANKAR PAN SHOP) on 31-10-26.`

      const res = await parseTransactionAlert(email, "email_sync", emailDate)

      expect(res).not.toBeNull()
      const istString = res?.occurredAt.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })
      expect(istString).toContain("31/10/2026")
      expect(istString).toContain("12:14:25")
    })
  })

  describe("Credit Card & Debit Card Transactions", () => {
    it("should parse HDFC Credit Card Thank You alert", async () => {
      const email =
        "Dear Cardmember, Thank you for using your HDFC Bank Credit Card ending 1234 for Rs 1,500.00 at SWIGGY on 14-10-2026 19:30:15."
      const res = await parseTransactionAlert(email, "email_sync")

      expect(res).not.toBeNull()
      expect(res?.amountPaise).toBe(150000)
      expect(res?.type).toBe("debit")
      expect(res?.accountNumberMasked).toBe("XX1234")
      expect(res?.merchant).toBe("SWIGGY")
      expect(res?.bank).toBe("HDFC Bank")
      expect(res?.instrumentType).toBe("credit_card")
    })

    it("should parse ICICI Credit Card used-for alert", async () => {
      const email =
        "Dear Customer, Your ICICI Bank Credit Card XX5678 has been used for a transaction of INR 2,499.00 on Oct 14, 2026 at 19:30:00. Info: AMAZON."
      const res = await parseTransactionAlert(email, "email_sync")

      expect(res).not.toBeNull()
      expect(res?.amountPaise).toBe(249900)
      expect(res?.type).toBe("debit")
      expect(res?.accountNumberMasked).toBe("XX5678")
      expect(res?.merchant).toBe("AMAZON")
      expect(res?.bank).toBe("ICICI Bank")
      expect(res?.instrumentType).toBe("credit_card")
    })

    it("should parse Debit Card spent/debited alert", async () => {
      const sms =
        "INR 850.00 debited from your HDFC Bank Debit Card ending 4321 at UBER INDIA on 16-10-26."
      const res = await parseTransactionAlert(sms, "sms_sync")

      expect(res).not.toBeNull()
      expect(res?.amountPaise).toBe(85000)
      expect(res?.type).toBe("debit")
      expect(res?.accountNumberMasked).toBe("XX4321")
      expect(res?.merchant).toBe("UBER INDIA")
      expect(res?.instrumentType).toBe("debit_card")
    })

    it("should parse Axis / SBI Credit Card spent on DATE at MERCHANT", async () => {
      const sms =
        "INR 1,450.00 spent on Axis Bank Credit Card XX9012 on 19-10-26 at ZOMATO. Avl Limit: INR 85,000.00"
      const res = await parseTransactionAlert(sms, "sms_sync")

      expect(res).not.toBeNull()
      expect(res?.amountPaise).toBe(145000)
      expect(res?.type).toBe("debit")
      expect(res?.accountNumberMasked).toBe("XX9012")
      expect(res?.merchant).toBe("ZOMATO")
      expect(res?.bank).toBe("Axis Bank")
      expect(res?.instrumentType).toBe("credit_card")
    })

    it("should parse Debit Card ATM withdrawal", async () => {
      const sms =
        "ATM withdrawal of Rs. 5,000.00 on SBI Debit Card ending 4321 on 14-10-26."
      const res = await parseTransactionAlert(sms, "sms_sync")

      expect(res).not.toBeNull()
      expect(res?.amountPaise).toBe(500000)
      expect(res?.type).toBe("debit")
      expect(res?.accountNumberMasked).toBe("XX4321")
      expect(res?.merchant).toBe("ATM Cash Withdrawal")
      expect(res?.instrumentType).toBe("debit_card")
    })

    it("should parse Credit Card refund as credit", async () => {
      const email =
        "Refund of Rs. 450.00 has been credited to your HDFC Bank Credit Card ending 1234 from SWIGGY on 15-10-2026."
      const res = await parseTransactionAlert(email, "email_sync")

      expect(res).not.toBeNull()
      expect(res?.amountPaise).toBe(45000)
      expect(res?.type).toBe("credit")
      expect(res?.accountNumberMasked).toBe("XX1234")
      expect(res?.merchant).toBe("SWIGGY")
      expect(res?.instrumentType).toBe("credit_card")
    })

    it("should NOT drop a genuine card transaction with a benign marketing footer", async () => {
      const email =
        "Alert: You've spent Rs. 450.00 on HDFC Bank Credit Card ending 5678 at SWIGGY on 2024-10-14 19:30:15. Auth code: 123456. Avl Limit: INR 95,000.00. Visit our portal for exciting offers and vouchers."
      const res = await parseTransactionAlert(email, "email_sync")

      expect(res).not.toBeNull()
      expect(res?.amountPaise).toBe(45000)
      expect(res?.merchant).toBe("SWIGGY")
      expect(res?.instrumentType).toBe("credit_card")
    })
  })

  describe("Voucher, Coupon & Promo Filtering", () => {
    it("should skip voucher unlocked alerts on Credit Card", async () => {
      const email =
        "Congratulations! You have unlocked a Rs. 500 Amazon e-voucher on your HDFC Credit Card ending 1234. Voucher code: AMZ500."
      expect(isVoucherOrCouponAlert(email)).toBe(true)
      const res = await parseTransactionAlert(email, "email_sync")
      expect(res).toBeNull()
    })

    it("should skip coupon / promo discount alerts on Debit Card", async () => {
      const sms =
        "Use coupon code HDFC250 to get flat Rs. 250 off on Flipkart with your HDFC Bank Debit Card ending 4321!"
      expect(isVoucherOrCouponAlert(sms)).toBe(true)
      const res = await parseTransactionAlert(sms, "sms_sync")
      expect(res).toBeNull()
    })

    it("should skip voucher credited messages that mimic credit alerts", async () => {
      const email =
        "Rs. 500.00 Amazon Gift Voucher credited to your HDFC Credit Card XX1234 on 15-10-26. Claim now!"
      expect(isNonTransactionAlert(email)).toBe(true)
      const res = await parseTransactionAlert(email, "email_sync")
      expect(res).toBeNull()
    })

    it("should skip spend-and-earn voucher offers", async () => {
      const sms =
        "Spend Rs. 5,000 on your SBI Credit Card ending 1234 and get a Rs. 500 Swiggy voucher!"
      expect(isVoucherOrCouponAlert(sms)).toBe(true)
      const res = await parseTransactionAlert(sms, "sms_sync")
      expect(res).toBeNull()
    })

    it("should skip credit card bill due reminders", async () => {
      const email =
        "Your HDFC Bank Credit Card XX1234 statement is generated. Total Amount Due: Rs. 15,400.00. Minimum Amount Due: Rs. 770.00."
      expect(isNonTransactionAlert(email)).toBe(true)
      const res = await parseTransactionAlert(email, "email_sync")
      expect(res).toBeNull()
    })
  })
})

