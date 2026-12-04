import { NextResponse, type NextRequest } from "next/server"
import { withAuth } from "@/lib/with-auth"
import { connectDB } from "@/lib/db"
import { undoSyncBatch } from "@/lib/sync/persist"

export const POST = withAuth(async (req: NextRequest, { userId }) => {
  let batchId: string | undefined
  try {
    const body = (await req.json()) as { batchId?: string }
    batchId = body?.batchId
  } catch {
    // optional body
  }

  await connectDB()
  const result = await undoSyncBatch(userId, batchId)
  if ("error" in result) {
    return NextResponse.json({ error: result.error }, { status: result.status })
  }

  return NextResponse.json(result)
})
