import mongoose from "mongoose"
import Transaction from "@/models/transaction"
import AuditLog from "@/models/audit-log"
import PayeeProfile from "@/models/payee-profile"

export interface PayeeTxnBeforeSnapshot {
  transactionId: string
  previousCategory: string
  previousBudgetId: string | null
  previousCategoryConfirmedByUser?: boolean
  previousNeedsReview?: boolean
}

export interface PayeeTxnAfterSnapshot {
  transactionId: string
  category: string
  budgetId: string | null
}

export interface PayeeProfileBeforeSnapshot {
  payeeKey: string
  direction: "credit" | "debit"
  previousUserConfirmedCategory: string | null
  previousLocked: boolean
}

export interface PayeeProfileAfterSnapshot {
  payeeKey: string
  direction: "credit" | "debit"
  category: string
}

export interface PayeeHistorySummary {
  undoId: string
  confirmedCount: number
  at: string
  undoneAt?: string
}

export interface PayeeConfirmHistoryState {
  canUndo: boolean
  canRedo: boolean
  undoCount: number
  redoCount: number
  latestUndo: PayeeHistorySummary | null
  latestRedo: PayeeHistorySummary | null
}

export async function getPayeeConfirmHistoryState(
  userId: string
): Promise<PayeeConfirmHistoryState> {
  const [undoLogs, redoLogs] = await Promise.all([
    AuditLog.find({
      userId,
      entity: "PayeeProfile",
      action: "bulk_recategorize",
    })
      .sort({ at: -1, _id: -1 })
      .lean(),
    AuditLog.find({
      userId,
      entity: "PayeeProfile",
      action: "bulk_recategorize_undone",
    })
      .sort({ "after.undoneAt": -1, at: -1, _id: -1 })
      .lean(),
  ])

  const toSummary = (log: (typeof undoLogs)[number]): PayeeHistorySummary => {
    const after = (log.after || {}) as {
      confirmedCount?: number
      updatedCount?: number
      undoneAt?: string
    }
    const before = (log.before || {}) as { snapshot?: unknown[] }
    return {
      undoId: log._id.toString(),
      confirmedCount:
        after.confirmedCount ??
        after.updatedCount ??
        before.snapshot?.length ??
        0,
      at: new Date(log.at).toISOString(),
      undoneAt: after.undoneAt,
    }
  }

  return {
    canUndo: undoLogs.length > 0,
    canRedo: redoLogs.length > 0,
    undoCount: undoLogs.length,
    redoCount: redoLogs.length,
    latestUndo: undoLogs[0] ? toSummary(undoLogs[0]) : null,
    latestRedo: redoLogs[0] ? toSummary(redoLogs[0]) : null,
  }
}

export async function clearPayeeConfirmRedoStack(userId: string): Promise<void> {
  await AuditLog.updateMany(
    { userId, entity: "PayeeProfile", action: "bulk_recategorize_undone" },
    { $set: { action: "bulk_recategorize_cleared" } }
  )
}

export async function undoPayeeConfirm(userId: string, undoId?: string) {
  const query: Record<string, unknown> = {
    userId,
    entity: "PayeeProfile",
    action: "bulk_recategorize",
  }

  if (undoId) {
    if (!mongoose.Types.ObjectId.isValid(undoId)) {
      return { error: "Valid undoId is required", status: 400 as const }
    }
    query._id = new mongoose.Types.ObjectId(undoId)
  }

  const log = await AuditLog.findOne(query).sort({ at: -1, _id: -1 })
  if (!log || !log.before) {
    return { error: "Undo record not found or already restored", status: 404 as const }
  }

  const beforeData = log.before as {
    snapshot?: PayeeTxnBeforeSnapshot[]
    payeeProfiles?: PayeeProfileBeforeSnapshot[]
    payeeKey?: string
    direction?: "credit" | "debit"
    previousCategory?: string
  }

  const snapshot = beforeData.snapshot || []
  let restoredCount = 0

  for (const item of snapshot) {
    if (mongoose.Types.ObjectId.isValid(item.transactionId)) {
      await Transaction.updateOne(
        { _id: new mongoose.Types.ObjectId(item.transactionId), userId },
        {
          $set: {
            category: item.previousCategory,
            budgetId: item.previousBudgetId
              ? new mongoose.Types.ObjectId(item.previousBudgetId)
              : null,
            categoryConfirmedByUser: item.previousCategoryConfirmedByUser ?? false,
            ...(item.previousNeedsReview !== undefined
              ? { needsReview: item.previousNeedsReview }
              : {}),
          },
        }
      )
      restoredCount++
    }
  }

  const userObjectId = new mongoose.Types.ObjectId(userId)

  if (beforeData.payeeProfiles && beforeData.payeeProfiles.length > 0) {
    for (const p of beforeData.payeeProfiles) {
      await PayeeProfile.updateOne(
        {
          userId: userObjectId,
          payeeKey: p.payeeKey,
          direction: p.direction,
        },
        {
          $set: {
            userConfirmedCategory: p.previousUserConfirmedCategory,
            locked: p.previousLocked,
          },
        }
      )
    }
  } else if (beforeData.payeeKey && beforeData.direction) {
    await PayeeProfile.updateOne(
      {
        userId: userObjectId,
        payeeKey: beforeData.payeeKey,
        direction: beforeData.direction,
      },
      {
        $set: {
          userConfirmedCategory: beforeData.previousCategory || null,
          locked: false,
        },
      }
    )
  }

  await AuditLog.updateOne(
    { _id: log._id },
    {
      $set: {
        action: "bulk_recategorize_undone",
        "after.undoneAt": new Date().toISOString(),
      },
    }
  )

  const history = await getPayeeConfirmHistoryState(userId)
  return {
    success: true,
    restoredCount,
    undoId: log._id.toString(),
    history,
  }
}

export async function redoPayeeConfirm(userId: string, undoId?: string) {
  const query: Record<string, unknown> = {
    userId,
    entity: "PayeeProfile",
    action: "bulk_recategorize_undone",
  }

  if (undoId) {
    if (!mongoose.Types.ObjectId.isValid(undoId)) {
      return { error: "Valid undoId is required", status: 400 as const }
    }
    query._id = new mongoose.Types.ObjectId(undoId)
  }

  const log = await AuditLog.findOne(query).sort({
    "after.undoneAt": -1,
    at: -1,
    _id: -1,
  })
  if (!log) {
    return { error: "Nothing to redo", status: 404 as const }
  }

  const beforeData = (log.before || {}) as {
    snapshot?: PayeeTxnBeforeSnapshot[]
    payeeKey?: string
    direction?: "credit" | "debit"
  }
  const afterData = (log.after || {}) as {
    newCategory?: string
    snapshot?: PayeeTxnAfterSnapshot[]
    payeeUpdates?: PayeeProfileAfterSnapshot[]
  }

  let redoneCount = 0

  if (afterData.snapshot && afterData.snapshot.length > 0) {
    for (const item of afterData.snapshot) {
      if (mongoose.Types.ObjectId.isValid(item.transactionId)) {
        await Transaction.updateOne(
          { _id: new mongoose.Types.ObjectId(item.transactionId), userId },
          {
            $set: {
              category: item.category,
              ...(item.budgetId !== undefined
                ? {
                    budgetId: item.budgetId
                      ? new mongoose.Types.ObjectId(item.budgetId)
                      : null,
                  }
                : {}),
              categoryConfirmedByUser: true,
              needsReview: false,
            },
          }
        )
        redoneCount++
      }
    }
  } else if (beforeData.snapshot && beforeData.snapshot.length > 0) {
    for (const item of beforeData.snapshot) {
      if (mongoose.Types.ObjectId.isValid(item.transactionId)) {
        await Transaction.updateOne(
          { _id: new mongoose.Types.ObjectId(item.transactionId), userId },
          {
            $set: {
              ...(afterData.newCategory ? { category: afterData.newCategory } : {}),
              categoryConfirmedByUser: true,
              needsReview: false,
            },
          }
        )
        redoneCount++
      }
    }
  }

  const userObjectId = new mongoose.Types.ObjectId(userId)

  if (afterData.payeeUpdates && afterData.payeeUpdates.length > 0) {
    for (const p of afterData.payeeUpdates) {
      await PayeeProfile.findOneAndUpdate(
        {
          userId: userObjectId,
          payeeKey: p.payeeKey,
          direction: p.direction,
        },
        {
          userConfirmedCategory: p.category,
          locked: true,
          lastCategory: p.category,
          lastSeen: new Date(),
        },
        { upsert: true }
      )
    }
  } else if (beforeData.payeeKey && beforeData.direction && afterData.newCategory) {
    await PayeeProfile.findOneAndUpdate(
      {
        userId: userObjectId,
        payeeKey: beforeData.payeeKey,
        direction: beforeData.direction,
      },
      {
        userConfirmedCategory: afterData.newCategory,
        locked: true,
        lastCategory: afterData.newCategory,
        lastSeen: new Date(),
      },
      { upsert: true }
    )
  }

  await AuditLog.updateOne(
    { _id: log._id },
    {
      $set: {
        action: "bulk_recategorize",
        at: new Date(),
      },
      $unset: { "after.undoneAt": 1 },
    }
  )

  const history = await getPayeeConfirmHistoryState(userId)
  return {
    success: true,
    redoneCount,
    undoId: log._id.toString(),
    history,
  }
}
