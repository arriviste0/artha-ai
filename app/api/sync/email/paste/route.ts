import { NextResponse, type NextRequest } from "next/server"
import { withAuth } from "@/lib/with-auth"
import { connectDB } from "@/lib/db"
import { parseTransactionAlert } from "@/lib/sync/parser"
import { deduplicateTransactions } from "@/lib/sync/dedupe"
import { persistSyncedTransactions } from "@/lib/sync/persist"

export const POST = withAuth(async (req: NextRequest, { userId }) => {
  await connectDB()

  let rawBody: unknown
  try {
    rawBody = await req.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  const bodyObj = (rawBody || {}) as { text?: string }
  if (typeof bodyObj.text !== "string" || !bodyObj.text.trim()) {
    return NextResponse.json({ error: "No email text provided to parse" }, { status: 400 })
  }

  // Split multiple email snippets if separated by blank lines or headers
  const chunks = bodyObj.text
    .split(/\n{2,}|\r\n{2,}/)
    .map((s) => s.trim())
    .filter(Boolean)

  const parsedCandidates = []
  let unparseableCount = 0

  for (const chunk of chunks) {
    const parsed = await parseTransactionAlert(chunk, "email_sync")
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
      message: unparseableCount > 0 ? "Email text could not be parsed as a financial transaction" : "No transactions found",
    })
  }

  // Deduplicate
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

  // Account resolution & save transactions
  const { inserted, batchId } = await persistSyncedTransactions({
    userId,
    items: newTransactions,
    source: "email_sync",
  })

  return NextResponse.json({
    syncedCount: inserted.length,
    skippedCount: duplicateCount,
    unparseableCount,
    transactions: inserted,
    batchId,
    message: `Successfully synced ${inserted.length} transactions from email`,
  })
})
