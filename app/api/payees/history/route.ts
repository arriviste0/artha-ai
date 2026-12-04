import { NextRequest, NextResponse } from "next/server"
import { withAuth } from "@/lib/with-auth"
import { connectDB } from "@/lib/db"
import { getPayeeConfirmHistoryState } from "@/lib/categorization/confirm-history"

export const GET = withAuth(async (_req: NextRequest, { userId }) => {
  await connectDB()
  const history = await getPayeeConfirmHistoryState(userId)
  return NextResponse.json(history)
})
