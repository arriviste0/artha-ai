import { NextRequest, NextResponse } from "next/server"
import { withAuth } from "@/lib/with-auth"
import { connectDB } from "@/lib/db"
import { undoPayeeConfirm } from "@/lib/categorization/confirm-history"

export const POST = withAuth(async (req: NextRequest, { userId }) => {
  let undoId: string | undefined
  try {
    const body = (await req.json()) as { undoId?: string }
    undoId = body?.undoId
  } catch {
    // optional body — undoes latest confirm batch when omitted
  }

  await connectDB()
  const result = await undoPayeeConfirm(userId, undoId)
  if ("error" in result) {
    return NextResponse.json({ error: result.error }, { status: result.status })
  }

  return NextResponse.json(result)
})
