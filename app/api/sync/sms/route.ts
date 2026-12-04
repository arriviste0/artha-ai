import { NextResponse, type NextRequest } from "next/server"
import { auth } from "@/lib/auth"
import { connectDB } from "@/lib/db"
import SyncConnection from "@/models/sync-connection"
import { parseTransactionAlert } from "@/lib/sync/parser"
import { deduplicateTransactions } from "@/lib/sync/dedupe"
import { persistSyncedTransactions } from "@/lib/sync/persist"

interface IncomingSmsItem {
  text: string
  date?: string
}

export async function POST(req: NextRequest) {
  await connectDB()

  let userId: string | null = null

  // 1. Authenticate via iOS Shortcut webhook token OR x-secret header OR NextAuth session
  const { searchParams } = new URL(req.url)
  const token = searchParams.get("token") || req.headers.get("x-secret") || req.headers.get("x-token")

  if (token) {
    const connection = await SyncConnection.findOne({ webhookToken: token })
    if (connection) {
      userId = connection.userId.toString()
    }
  }

  if (!userId) {
    const session = await auth()
    if (session?.user?.id) {
      userId = session.user.id
    }
  }

  if (!userId) {
    return NextResponse.json({ error: "Unauthorized. Missing valid session or token." }, { status: 401 })
  }

  // 2. Parse request body
  let rawBody: unknown
  try {
    rawBody = await req.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  const items: IncomingSmsItem[] = []

  if (typeof rawBody === "object" && rawBody !== null) {
    const bodyObj = rawBody as Record<string, unknown>

    if (typeof bodyObj.text === "string" && bodyObj.text.trim()) {
      // Single text or multi-line pasted text
      const lines = bodyObj.text
        .split(/\n{2,}|\r\n{2,}/) // Split if multiple SMS messages are separated by blank lines
        .map((l) => l.trim())
        .filter(Boolean)

      const singleDate = lines.length === 1 && typeof bodyObj.date === "string" ? bodyObj.date : undefined

      for (const line of lines) {
        items.push({ text: line, date: singleDate })
      }
    } else if (Array.isArray(bodyObj.messages)) {
      for (const m of bodyObj.messages) {
        if (typeof m?.text === "string" && m.text.trim()) {
          items.push({ text: m.text.trim(), date: m.date })
        }
      }
    }
  }

  if (items.length === 0) {
    return NextResponse.json({ error: "No SMS text provided to parse" }, { status: 400 })
  }

  // 3. Parse each SMS (Regex first, LLM fallback, ignoring OTPs)
  const parsedCandidates = []
  let unparseableCount = 0

  for (const item of items) {
    const itemDate = item.date ? new Date(item.date) : undefined
    const parsed = await parseTransactionAlert(item.text, "sms_sync", itemDate)
    if (parsed) {
      parsedCandidates.push(parsed)
    } else {
      unparseableCount++
    }
  }

  if (parsedCandidates.length === 0) {
    return NextResponse.json({
      syncedCount: 0,
      skippedCount: 0,
      unparseableCount,
      transactions: [],
      message: unparseableCount > 0 ? "SMS messages could not be parsed as financial transactions" : "No transactions found",
    })
  }

  // 4. Deduplicate (by ref number or amount + time + merchant)
  const { newTransactions, duplicateCount } = await deduplicateTransactions(userId, parsedCandidates)

  if (newTransactions.length === 0) {
    return NextResponse.json({
      syncedCount: 0,
      skippedCount: duplicateCount,
      unparseableCount,
      transactions: [],
      message: "All parsed transactions were already recorded (duplicates skipped)",
    })
  }

  // 5 & 6. Account resolution & save transactions (Store ONLY parsed fields, never full SMS body)
  const { inserted, batchId } = await persistSyncedTransactions({
    userId,
    items: newTransactions,
    source: "sms_sync",
  })

  return NextResponse.json({
    syncedCount: inserted.length,
    skippedCount: duplicateCount,
    unparseableCount,
    transactions: inserted,
    batchId,
    message: `Successfully synced ${inserted.length} transactions from SMS`,
  })
}
