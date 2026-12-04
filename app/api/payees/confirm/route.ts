import { NextRequest, NextResponse } from "next/server"
import mongoose from "mongoose"
import { withAuth } from "@/lib/with-auth"
import { connectDB } from "@/lib/db"
import Transaction from "@/models/transaction"
import Budget from "@/models/budget"
import AuditLog from "@/models/audit-log"
import PayeeProfile from "@/models/payee-profile"
import { isValidCategoryForType } from "@/lib/categorization/categories"
import { clearPayeeConfirmRedoStack } from "@/lib/categorization/confirm-history"

export const POST = withAuth(async (req: NextRequest, { userId }) => {
  const body = (await req.json()) as {
    payeeKey?: string
    direction?: "credit" | "debit"
    category?: string
    applyToPast?: boolean
    transactionId?: string
  }

  const { payeeKey, direction = "debit", category, applyToPast = true, transactionId } = body

  if (!payeeKey || !category) {
    return NextResponse.json({ error: "payeeKey and category are required" }, { status: 400 })
  }

  if (!isValidCategoryForType(category, direction)) {
    return NextResponse.json(
      { error: `Category "${category}" is not valid for ${direction} transactions.` },
      { status: 400 }
    )
  }

  await connectDB()
  const userObjectId = new mongoose.Types.ObjectId(userId)

  const existingProfile = await PayeeProfile.findOne({
    userId: userObjectId,
    payeeKey,
    direction,
  }).lean()

  // 1. Update PayeeProfile
  await PayeeProfile.findOneAndUpdate(
    { userId: userObjectId, payeeKey, direction },
    {
      userConfirmedCategory: category,
      locked: true,
      lastCategory: category,
      lastSeen: new Date(),
      $inc: { txnCount: 1 },
      $set: { [`categoryCounts.${category}`]: 1 },
    },
    { upsert: true, returnDocument: "after" }
  )

  let updatedCount = 0
  let undoLogId: string | null = null

  // 2. Re-categorise all past transactions from this payee (or fallback to transactionId)
  if (applyToPast) {
    const matchFilter: Record<string, unknown> =
      transactionId && mongoose.Types.ObjectId.isValid(transactionId)
        ? {
            userId: userObjectId,
            $or: [
              { payeeKey, type: direction },
              { _id: new mongoose.Types.ObjectId(transactionId) },
            ],
          }
        : {
            userId: userObjectId,
            payeeKey,
            type: direction,
          }

    const pastTxns = await Transaction.find(matchFilter).lean()

    if (pastTxns.length > 0) {
      const snapshot = pastTxns.map((t) => ({
        transactionId: t._id.toString(),
        previousCategory: t.category,
        previousBudgetId: t.budgetId ? t.budgetId.toString() : null,
        previousCategoryConfirmedByUser: Boolean(t.categoryConfirmedByUser),
        previousNeedsReview: Boolean(t.needsReview),
      }))

      const matchingBudget = await Budget.findOne({ userId: userObjectId, category })

      await Transaction.updateMany(
        { _id: { $in: pastTxns.map((t) => t._id) } },
        {
          $set: {
            category,
            categoryConfirmedByUser: true,
            needsReview: false,
            payeeKey,
            ...(matchingBudget ? { budgetId: matchingBudget._id } : {}),
          },
        }
      )

      updatedCount = pastTxns.length

      await clearPayeeConfirmRedoStack(userId)

      const afterSnapshot = pastTxns.map((t) => ({
        transactionId: t._id.toString(),
        category,
        budgetId: matchingBudget
          ? matchingBudget._id.toString()
          : t.budgetId
          ? t.budgetId.toString()
          : null,
      }))

      const log = await AuditLog.create({
        userId,
        entity: "PayeeProfile",
        entityId: payeeKey,
        action: "bulk_recategorize",
        before: {
          snapshot,
          payeeKey,
          direction,
          previousCategory: existingProfile?.userConfirmedCategory ?? null,
          payeeProfiles: [
            {
              payeeKey,
              direction,
              previousUserConfirmedCategory: existingProfile?.userConfirmedCategory ?? null,
              previousLocked: Boolean(existingProfile?.locked),
            },
          ],
        },
        after: {
          newCategory: category,
          updatedCount,
          confirmedCount: updatedCount,
          snapshot: afterSnapshot,
          payeeUpdates: [{ payeeKey, direction, category }],
        },
      })

      undoLogId = (log as unknown as { _id: { toString(): string } })._id.toString()
    }
  }

  return NextResponse.json({
    success: true,
    payeeKey,
    category,
    updatedCount,
    undoId: undoLogId,
  })
})
