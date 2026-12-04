import { NextRequest, NextResponse } from "next/server"
import mongoose from "mongoose"
import { withAuth } from "@/lib/with-auth"
import { connectDB } from "@/lib/db"
import Transaction from "@/models/transaction"
import AuditLog from "@/models/audit-log"
import PayeeProfile from "@/models/payee-profile"
import { clearPayeeConfirmRedoStack } from "@/lib/categorization/confirm-history"

export const POST = withAuth(async (req: NextRequest, { userId }) => {
  await connectDB()
  const userObjectId = new mongoose.Types.ObjectId(userId)

  let body: { transactionIds?: string[] } = {}
  try {
    body = (await req.json()) as { transactionIds?: string[] }
  } catch {
    // optional body
  }

  const query: Record<string, unknown> = {
    userId: userObjectId,
    categoryConfirmedByUser: { $ne: true },
  }

  if (body.transactionIds && Array.isArray(body.transactionIds) && body.transactionIds.length > 0) {
    const validIds = body.transactionIds
      .filter((id) => mongoose.isValidObjectId(id))
      .map((id) => new mongoose.Types.ObjectId(id))
    if (validIds.length > 0) {
      query._id = { $in: validIds }
    }
  }

  // 1. Fetch all unconfirmed transactions
  const txns = await Transaction.find(query).lean()
  if (txns.length === 0) {
    return NextResponse.json({
      success: true,
      confirmedCount: 0,
      updatedPayeesCount: 0,
      message: "No unconfirmed transactions found",
    })
  }

  // 2. Group by (payeeKey, direction) to update PayeeProfiles
  const payeeMap = new Map<
    string,
    { payeeKey: string; direction: "credit" | "debit"; category: string; count: number }
  >()

  for (const t of txns) {
    const pKey =
      t.payeeKey ||
      (t.merchant || t.description || "")
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "_")
        .slice(0, 30)

    if (!pKey || !t.category) continue

    const mapKey = `${pKey}:${t.type}`
    const existing = payeeMap.get(mapKey)
    if (existing) {
      existing.count += 1
      existing.category = t.category
    } else {
      payeeMap.set(mapKey, {
        payeeKey: pKey,
        direction: t.type as "credit" | "debit",
        category: t.category,
        count: 1,
      })
    }
  }

  // Snapshot existing payee profiles before updating
  const payeeItems = Array.from(payeeMap.values())
  const existingProfiles = await Promise.all(
    payeeItems.map((item) =>
      PayeeProfile.findOne({
        userId: userObjectId,
        payeeKey: item.payeeKey,
        direction: item.direction,
      }).lean()
    )
  )

  const payeeBeforeSnapshots = payeeItems.map((item, idx) => ({
    payeeKey: item.payeeKey,
    direction: item.direction,
    previousUserConfirmedCategory: existingProfiles[idx]?.userConfirmedCategory ?? null,
    previousLocked: Boolean(existingProfiles[idx]?.locked),
  }))

  // 3. Upsert PayeeProfiles so future transactions from these payees are auto-categorized
  const profilePromises = payeeItems.map(async (item) => {
    return PayeeProfile.findOneAndUpdate(
      { userId: userObjectId, payeeKey: item.payeeKey, direction: item.direction },
      {
        userConfirmedCategory: item.category,
        locked: true,
        lastCategory: item.category,
        lastSeen: new Date(),
        $inc: { txnCount: item.count },
        $set: { [`categoryCounts.${item.category}`]: item.count },
      },
      { upsert: true, returnDocument: "after" }
    )
  })

  // 4. Update all target transactions
  const txnIds = txns.map((t) => t._id)
  await Promise.all([
    ...profilePromises,
    Transaction.updateMany(
      { _id: { $in: txnIds } },
      { $set: { categoryConfirmedByUser: true, needsReview: false } }
    ),
  ])

  await clearPayeeConfirmRedoStack(userId)

  // 5. Audit log with undo + redo snapshot
  const snapshot = txns.map((t) => ({
    transactionId: t._id.toString(),
    previousCategory: t.category,
    previousBudgetId: t.budgetId ? t.budgetId.toString() : null,
    previousCategoryConfirmedByUser: Boolean(t.categoryConfirmedByUser),
    previousNeedsReview: Boolean(t.needsReview),
  }))

  const afterSnapshot = txns.map((t) => ({
    transactionId: t._id.toString(),
    category: t.category,
    budgetId: t.budgetId ? t.budgetId.toString() : null,
  }))

  const log = await AuditLog.create({
    userId,
    entity: "PayeeProfile",
    entityId: userObjectId,
    action: "bulk_recategorize",
    before: { snapshot, payeeProfiles: payeeBeforeSnapshots },
    after: {
      confirmedCount: txns.length,
      payeesUpdated: payeeMap.size,
      snapshot: afterSnapshot,
      payeeUpdates: payeeItems.map((p) => ({
        payeeKey: p.payeeKey,
        direction: p.direction,
        category: p.category,
      })),
    },
  })

  return NextResponse.json({
    success: true,
    confirmedCount: txns.length,
    updatedPayeesCount: payeeMap.size,
    undoId: (log as unknown as { _id: { toString(): string } })._id.toString(),
  })
})
