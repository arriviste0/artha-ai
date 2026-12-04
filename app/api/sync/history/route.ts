import { NextResponse, type NextRequest } from "next/server"
import { withAuth } from "@/lib/with-auth"
import { connectDB } from "@/lib/db"
import { getSyncHistoryState } from "@/lib/sync/persist"

export const GET = withAuth(async (_req: NextRequest, { userId }) => {
  await connectDB()
  const history = await getSyncHistoryState(userId)
  return NextResponse.json(history)
})
