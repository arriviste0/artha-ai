import mongoose from "mongoose"
import Account from "@/models/account"
import Transaction, { type ITransaction } from "@/models/transaction"
import AuditLog from "@/models/audit-log"
import SyncConnection from "@/models/sync-connection"
import type { ParsedSyncTransaction } from "./parser"

export interface SyncedTransactionSnapshot {
  _id: string
  accountId: string
  amountPaise: number
  currency: "INR"
  type: "credit" | "debit"
  occurredAt: string
  description: string
  merchant?: string
  category: string
  subtype?: string
  cardLast4?: string
  tags?: string[]
  referenceNumber?: string
  accountNumberMasked?: string
  payeeKey?: string
  payeeType?: "business" | "person" | "unknown"
  source: "email_sync" | "sms_sync"
  needsReview: boolean
  rawData?: Record<string, unknown>
}

export interface SyncBatchSummary {
  batchId: string
  source: "email_sync" | "sms_sync"
  syncedCount: number
  at: string
  undoneAt?: string
}

export interface SyncHistoryState {
  canUndo: boolean
  canRedo: boolean
  undoCount: number
  redoCount: number
  latestUndo: SyncBatchSummary | null
  latestRedo: SyncBatchSummary | null
}

function serializeSnapshot(txn: {
  _id: mongoose.Types.ObjectId
  accountId: mongoose.Types.ObjectId
  amountPaise: number
  currency?: string
  type: "credit" | "debit"
  occurredAt: Date
  description: string
  merchant?: string
  category: string
  subtype?: string
  cardLast4?: string
  tags?: string[]
  referenceNumber?: string
  accountNumberMasked?: string
  payeeKey?: string
  payeeType?: "business" | "person" | "unknown"
  source: string
  needsReview?: boolean
  rawData?: Record<string, unknown>
}): SyncedTransactionSnapshot {
  return {
    _id: txn._id.toString(),
    accountId: txn.accountId.toString(),
    amountPaise: txn.amountPaise,
    currency: (txn.currency as "INR") || "INR",
    type: txn.type,
    occurredAt: new Date(txn.occurredAt).toISOString(),
    description: txn.description,
    merchant: txn.merchant,
    category: txn.category,
    subtype: txn.subtype,
    cardLast4: txn.cardLast4,
    tags: txn.tags || [],
    referenceNumber: txn.referenceNumber,
    accountNumberMasked: txn.accountNumberMasked,
    payeeKey: txn.payeeKey,
    payeeType: txn.payeeType,
    source: txn.source === "sms_sync" ? "sms_sync" : "email_sync",
    needsReview: Boolean(txn.needsReview),
    rawData: txn.rawData,
  }
}

export async function persistSyncedTransactions(params: {
  userId: string
  items: ParsedSyncTransaction[]
  source: "email_sync" | "sms_sync"
  previousLastSyncedAt?: Date | null
  newLastSyncedAt?: Date | null
}) {
  const { userId, items, source, previousLastSyncedAt, newLastSyncedAt } = params
  const userOid = new mongoose.Types.ObjectId(userId)
  const userAccounts = await Account.find({ userId: userOid, isActive: true })

  async function resolveAccount(item: ParsedSyncTransaction): Promise<mongoose.Types.ObjectId> {
    const accountLast4 = item.accountNumberMasked?.replace(/\D/g, "").slice(-4)
    const bankName = item.bank

    if (accountLast4 && userAccounts.length > 0) {
      const matched = userAccounts.find(
        (a) => a.accountNumberMasked && a.accountNumberMasked.endsWith(accountLast4)
      )
      if (matched) return matched._id as mongoose.Types.ObjectId
    }

    if (item.instrumentType === "credit_card") {
      if (accountLast4) {
        const newCardAcc = await Account.create({
          userId: userOid,
          name: `${bankName || "Credit Card"} (••${accountLast4})`,
          type: "credit_card",
          institution: bankName || "Bank",
          accountNumberMasked: `XX${accountLast4}`,
          currentBalancePaise: 0,
          currency: "INR",
          linkedVia: "manual",
        })
        userAccounts.push(newCardAcc)
        return newCardAcc._id as mongoose.Types.ObjectId
      }

      const existingCard = userAccounts.find((a) => a.type === "credit_card")
      if (existingCard) return existingCard._id as mongoose.Types.ObjectId
    }

    if (userAccounts.length > 0) {
      const bankAcc =
        userAccounts.find((a) => a.type === "savings" || a.type === "current") || userAccounts[0]
      return bankAcc._id as mongoose.Types.ObjectId
    }

    const isCreditCard = item.instrumentType === "credit_card"
    const newAcc = await Account.create({
      userId: userOid,
      name: isCreditCard
        ? `${bankName || "Credit Card"} (••${accountLast4 || "0000"})`
        : `${bankName || "HDFC Bank"} (••${accountLast4 || "0000"})`,
      type: isCreditCard ? "credit_card" : "savings",
      institution: bankName || "HDFC Bank",
      accountNumberMasked: accountLast4 ? `XX${accountLast4}` : undefined,
      currentBalancePaise: 0,
      currency: "INR",
      linkedVia: "manual",
    })
    userAccounts.push(newAcc)
    return newAcc._id as mongoose.Types.ObjectId
  }

  const inserted: ITransaction[] = []
  for (const item of items) {
    const accountId = await resolveAccount(item)
    const tags: string[] = []
    if (item.instrumentType === "credit_card") tags.push("credit-card")
    else if (item.instrumentType === "debit_card") tags.push("debit-card")

    const txn = await Transaction.create({
      userId: userOid,
      accountId,
      amountPaise: item.amountPaise,
      currency: "INR",
      type: item.type,
      occurredAt: item.occurredAt,
      description: item.description,
      merchant: item.merchant,
      category: item.category,
      subtype: item.subtype,
      cardLast4: item.cardLast4,
      tags,
      referenceNumber: item.referenceNumber,
      accountNumberMasked: item.accountNumberMasked,
      payeeKey: item.payeeKey,
      payeeType: item.payeeType,
      source,
      needsReview: item.needsReview ?? false,
      rawData: item.rawData,
    })

    const delta = item.type === "credit" ? item.amountPaise : -item.amountPaise
    await Account.findByIdAndUpdate(accountId, { $inc: { currentBalancePaise: delta } })

    inserted.push(txn)
  }

  let batchId: string | undefined
  if (inserted.length > 0) {
    // New sync clears the redo stack (standard undo/redo behavior)
    await AuditLog.updateMany(
      { userId: userOid, entity: "SyncBatch", action: "sync_batch_undone" },
      { $set: { action: "sync_batch_cleared" } }
    )

    const log = await AuditLog.create({
      userId: userOid,
      entity: "SyncBatch",
      entityId: userOid,
      action: "sync_batch",
      before: {
        source,
        hasPreviousLastSyncedAt: previousLastSyncedAt !== undefined,
        previousLastSyncedAt: previousLastSyncedAt ? previousLastSyncedAt.toISOString() : null,
      },
      after: {
        source,
        syncedCount: inserted.length,
        newLastSyncedAt: newLastSyncedAt ? newLastSyncedAt.toISOString() : null,
        transactions: inserted.map((txn) => serializeSnapshot(txn)),
      },
    })
    batchId = (log as unknown as { _id: { toString(): string } })._id.toString()
  }

  return { inserted, batchId }
}

export async function getSyncHistoryState(userId: string): Promise<SyncHistoryState> {
  const userOid = new mongoose.Types.ObjectId(userId)

  const [undoLogs, redoLogs] = await Promise.all([
    AuditLog.find({ userId: userOid, entity: "SyncBatch", action: "sync_batch" })
      .sort({ at: -1, _id: -1 })
      .lean(),
    AuditLog.find({ userId: userOid, entity: "SyncBatch", action: "sync_batch_undone" })
      .sort({ "after.undoneAt": -1, at: -1, _id: -1 })
      .lean(),
  ])

  const toSummary = (log: (typeof undoLogs)[number]): SyncBatchSummary => {
    const after = (log.after || {}) as {
      source?: "email_sync" | "sms_sync"
      syncedCount?: number
      transactions?: unknown[]
      undoneAt?: string
    }
    return {
      batchId: log._id.toString(),
      source: after.source === "sms_sync" ? "sms_sync" : "email_sync",
      syncedCount: after.syncedCount ?? after.transactions?.length ?? 0,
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

export async function undoSyncBatch(userId: string, batchId?: string) {
  const userOid = new mongoose.Types.ObjectId(userId)

  const query: Record<string, unknown> = {
    userId: userOid,
    entity: "SyncBatch",
    action: "sync_batch",
  }
  if (batchId) {
    if (!mongoose.Types.ObjectId.isValid(batchId)) {
      return { error: "Invalid batchId", status: 400 as const }
    }
    query._id = new mongoose.Types.ObjectId(batchId)
  }

  const log = await AuditLog.findOne(query).sort({ at: -1, _id: -1 })
  if (!log) {
    return { error: "Nothing to undo", status: 404 as const }
  }

  const afterData = (log.after || {}) as {
    source?: "email_sync" | "sms_sync"
    transactions?: SyncedTransactionSnapshot[]
  }
  const beforeData = (log.before || {}) as {
    hasPreviousLastSyncedAt?: boolean
    previousLastSyncedAt?: string | null
  }

  const snapshots = afterData.transactions || []
  const validIds = snapshots
    .map((t) => t._id)
    .filter((id) => mongoose.Types.ObjectId.isValid(id))
    .map((id) => new mongoose.Types.ObjectId(id))

  let undoneCount = 0
  if (validIds.length > 0) {
    const existingTxns = await Transaction.find({
      _id: { $in: validIds },
      userId: userOid,
    }).lean()

    for (const txn of existingTxns) {
      const reverseDelta = txn.type === "credit" ? -txn.amountPaise : txn.amountPaise
      await Account.findByIdAndUpdate(txn.accountId, {
        $inc: { currentBalancePaise: reverseDelta },
      })
      await Transaction.deleteOne({ _id: txn._id, userId: userOid })
      undoneCount++
    }
  }

  if (afterData.source === "email_sync" && beforeData.hasPreviousLastSyncedAt) {
    await SyncConnection.updateOne(
      { userId: userOid, provider: "gmail" },
      beforeData.previousLastSyncedAt
        ? { $set: { lastSyncedAt: new Date(beforeData.previousLastSyncedAt) } }
        : { $unset: { lastSyncedAt: 1 } }
    )
  }

  await AuditLog.updateOne(
    { _id: log._id },
    {
      $set: {
        action: "sync_batch_undone",
        "after.undoneAt": new Date().toISOString(),
      },
    }
  )

  const history = await getSyncHistoryState(userId)
  return {
    success: true,
    undoneCount,
    batchId: log._id.toString(),
    source: afterData.source || "email_sync",
    history,
  }
}

export async function redoSyncBatch(userId: string, batchId?: string) {
  const userOid = new mongoose.Types.ObjectId(userId)

  const query: Record<string, unknown> = {
    userId: userOid,
    entity: "SyncBatch",
    action: "sync_batch_undone",
  }
  if (batchId) {
    if (!mongoose.Types.ObjectId.isValid(batchId)) {
      return { error: "Invalid batchId", status: 400 as const }
    }
    query._id = new mongoose.Types.ObjectId(batchId)
  }

  const log = await AuditLog.findOne(query).sort({ "after.undoneAt": -1, at: -1, _id: -1 })
  if (!log) {
    return { error: "Nothing to redo", status: 404 as const }
  }

  const afterData = (log.after || {}) as {
    source?: "email_sync" | "sms_sync"
    newLastSyncedAt?: string | null
    transactions?: SyncedTransactionSnapshot[]
  }

  const snapshots = afterData.transactions || []
  const userAccounts = await Account.find({ userId: userOid, isActive: true }).lean()
  const activeAccountIds = new Set(userAccounts.map((a) => a._id.toString()))
  const fallbackAccountId = userAccounts[0]?._id as mongoose.Types.ObjectId | undefined

  const restored = []
  for (const snap of snapshots) {
    const targetId = mongoose.Types.ObjectId.isValid(snap._id)
      ? new mongoose.Types.ObjectId(snap._id)
      : new mongoose.Types.ObjectId()

    const alreadyExists = await Transaction.exists({ _id: targetId, userId: userOid })
    if (alreadyExists) continue

    let accountOid: mongoose.Types.ObjectId
    if (mongoose.Types.ObjectId.isValid(snap.accountId) && activeAccountIds.has(snap.accountId)) {
      accountOid = new mongoose.Types.ObjectId(snap.accountId)
    } else if (fallbackAccountId) {
      accountOid = fallbackAccountId
    } else {
      const recreated = await Account.create({
        userId: userOid,
        name: snap.tags?.includes("credit-card") ? "Credit Card" : "Bank Account",
        type: snap.tags?.includes("credit-card") ? "credit_card" : "savings",
        institution: "Bank",
        accountNumberMasked: snap.accountNumberMasked,
        currentBalancePaise: 0,
        currency: "INR",
        linkedVia: "manual",
      })
      accountOid = recreated._id as mongoose.Types.ObjectId
      activeAccountIds.add(accountOid.toString())
    }

    const txn = await Transaction.create({
      _id: targetId,
      userId: userOid,
      accountId: accountOid,
      amountPaise: snap.amountPaise,
      currency: snap.currency || "INR",
      type: snap.type,
      occurredAt: new Date(snap.occurredAt),
      description: snap.description,
      merchant: snap.merchant,
      category: snap.category,
      subtype: snap.subtype,
      cardLast4: snap.cardLast4,
      tags: snap.tags || [],
      referenceNumber: snap.referenceNumber,
      accountNumberMasked: snap.accountNumberMasked,
      payeeKey: snap.payeeKey,
      payeeType: snap.payeeType,
      source: snap.source || "email_sync",
      needsReview: Boolean(snap.needsReview),
      rawData: snap.rawData,
    })

    const delta = snap.type === "credit" ? snap.amountPaise : -snap.amountPaise
    await Account.findByIdAndUpdate(accountOid, { $inc: { currentBalancePaise: delta } })

    restored.push(txn)
  }

  if (afterData.source === "email_sync" && afterData.newLastSyncedAt) {
    await SyncConnection.updateOne(
      { userId: userOid, provider: "gmail" },
      { $set: { lastSyncedAt: new Date(afterData.newLastSyncedAt) } }
    )
  }

  await AuditLog.updateOne(
    { _id: log._id },
    {
      $set: {
        action: "sync_batch",
        at: new Date(),
      },
      $unset: { "after.undoneAt": 1 },
    }
  )

  const history = await getSyncHistoryState(userId)
  return {
    success: true,
    redoneCount: restored.length,
    batchId: log._id.toString(),
    source: afterData.source || "email_sync",
    transactions: restored,
    history,
  }
}
