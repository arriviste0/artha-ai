"use client"

import { useMemo, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { ArrowUpRight, ArrowDownLeft, Trash2, AlertCircle, ChevronLeft, ChevronRight, Pencil, MoreHorizontal, Loader2, PiggyBank, CheckCheck, Sparkles, X, Undo2, Redo2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { formatINR } from "@/lib/money"
import { useAccounts } from "@/hooks/use-accounts"
import { useBudgets } from "@/hooks/use-budgets"
import { useDeleteTransaction, useUpdateTransaction, type TransactionDTO } from "@/hooks/use-transactions"
import { TransactionForm } from "./transaction-form"
import { PayeeConfirmChip } from "./payee-confirm-chip"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import type { CreateTransactionInput } from "@/lib/validators/transaction"

interface Props {
  transactions: TransactionDTO[]
  total: number
  page: number
  limit: number
  isLoading: boolean
  onPageChange: (p: number) => void
}

interface PayeeHistoryResponse {
  canUndo: boolean
  canRedo: boolean
  undoCount: number
  redoCount: number
  latestUndo: { undoId: string; confirmedCount: number; at: string } | null
  latestRedo: { undoId: string; confirmedCount: number; at: string } | null
}

type ConfirmActionItem =
  | { kind: "cancel"; transactionIds: string[] }
  | { kind: "confirm"; undoId?: string | null }

export function TransactionTable({ transactions, total, page, limit, isLoading, onPageChange }: Props) {
  const qc = useQueryClient()
  const del = useDeleteTransaction()
  const update = useUpdateTransaction()
  const { data: accounts = [] } = useAccounts()
  const { data: budgets = [] } = useBudgets()
  const budgetMap = useMemo(() => new Map(budgets.map((b) => [b._id, b])), [budgets])
  const budgetCategoryMap = useMemo(() => new Map(budgets.map((b) => [b.category, b])), [budgets])
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [editingTxn, setEditingTxn] = useState<TransactionDTO | null>(null)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [isBulkDeleting, setIsBulkDeleting] = useState(false)
  const [isConfirmingAll, setIsConfirmingAll] = useState(false)
  const [isUndoingConfirm, setIsUndoingConfirm] = useState(false)
  const [isRedoingConfirm, setIsRedoingConfirm] = useState(false)
  const [cancelledConfirmIds, setCancelledConfirmIds] = useState<Set<string>>(new Set())
  const [confirmUndoStack, setConfirmUndoStack] = useState<ConfirmActionItem[]>([])
  const [confirmRedoStack, setConfirmRedoStack] = useState<ConfirmActionItem[]>([])
  const confirmAllAbortRef = useRef<AbortController | null>(null)
  const totalPages = Math.ceil(total / limit)

  const { data: payeeHistory } = useQuery<PayeeHistoryResponse>({
    queryKey: ["payee-history"],
    queryFn: async () => {
      const res = await fetch("/api/payees/history")
      if (!res.ok) throw new Error("Failed to load confirmation history")
      return res.json()
    },
  })

  const unconfirmedTxns = useMemo(() => {
    return transactions.filter(
      (t) =>
        !t.categoryConfirmedByUser &&
        !cancelledConfirmIds.has(t._id) &&
        (t.merchant || t.description)
    )
  }, [transactions, cancelledConfirmIds])

  const selectedUnconfirmedCount = useMemo(() => {
    return transactions.filter(
      (t) =>
        selectedIds.has(t._id) &&
        !t.categoryConfirmedByUser &&
        (t.merchant || t.description)
    ).length
  }, [transactions, selectedIds])

  function invalidateConfirmQueries() {
    qc.invalidateQueries({ queryKey: ["transactions"] })
    qc.invalidateQueries({ queryKey: ["dashboard"] })
    qc.invalidateQueries({ queryKey: ["dashboard-summary"] })
    qc.invalidateQueries({ queryKey: ["budgets"] })
    qc.invalidateQueries({ queryKey: ["payee-history"] })
  }

  async function handleConfirmAll(transactionIds?: string[]) {
    const controller = new AbortController()
    confirmAllAbortRef.current = controller
    setIsConfirmingAll(true)
    try {
      const res = await fetch("/api/payees/confirm-all", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ transactionIds }),
      })
      if (!res.ok) throw new Error("Failed to confirm")
      const data = (await res.json()) as { confirmedCount?: number; undoId?: string }
      if (data.undoId) {
        setConfirmUndoStack((prev) => [...prev, { kind: "confirm", undoId: data.undoId }])
        setConfirmRedoStack([])
      }
      toast.success(
        `Confirmed ${data.confirmedCount ?? "all"} transaction categories!`
      )
      invalidateConfirmQueries()
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === "AbortError") {
        toast.info("Transaction confirmation cancelled")
        return
      }
      toast.error("Failed to confirm transaction categories")
    } finally {
      confirmAllAbortRef.current = null
      setIsConfirmingAll(false)
    }
  }

  function handleCancelConfirmations(ids: string[]) {
    if (isConfirmingAll) {
      confirmAllAbortRef.current?.abort()
      return
    }
    if (ids.length === 0) return
    setCancelledConfirmIds((prev) => {
      const next = new Set(prev)
      for (const id of ids) next.add(id)
      return next
    })
    setConfirmUndoStack((prev) => [...prev, { kind: "cancel", transactionIds: ids }])
    setConfirmRedoStack([])
    toast.info(
      ids.length === 1
        ? "Transaction confirmation cancelled"
        : `Cancelled ${ids.length} pending confirmations`
    )
  }

  async function handleUndoConfirmation() {
    const topAction = confirmUndoStack[confirmUndoStack.length - 1]
    if (topAction?.kind === "cancel") {
      setConfirmUndoStack((prev) => prev.slice(0, -1))
      setCancelledConfirmIds((prev) => {
        const next = new Set(prev)
        for (const id of topAction.transactionIds) next.delete(id)
        return next
      })
      setConfirmRedoStack((prev) => [...prev, topAction])
      toast.info("Restored cancelled confirmation prompt")
      return
    }

    setIsUndoingConfirm(true)
    try {
      const res = await fetch("/api/payees/undo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          topAction?.kind === "confirm" && topAction.undoId
            ? { undoId: topAction.undoId }
            : {}
        ),
      })
      const data = (await res.json()) as {
        error?: string
        restoredCount?: number
        undoId?: string
        history?: PayeeHistoryResponse
      }
      if (!res.ok) {
        throw new Error(data.error || "Failed to undo confirmation")
      }
      if (topAction?.kind === "confirm") {
        setConfirmUndoStack((prev) => prev.slice(0, -1))
      }
      setConfirmRedoStack((prev) => [
        ...prev,
        { kind: "confirm", undoId: data.undoId || (topAction?.kind === "confirm" ? topAction.undoId : null) },
      ])
      if (data.history) {
        qc.setQueryData(["payee-history"], data.history)
      }
      invalidateConfirmQueries()
      const count = data.restoredCount ?? 0
      toast.success(`Undid confirmation (${count} transaction${count === 1 ? "" : "s"} restored)`)
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to undo confirmation")
    } finally {
      setIsUndoingConfirm(false)
    }
  }

  async function handleRedoConfirmation() {
    const topRedo = confirmRedoStack[confirmRedoStack.length - 1]
    if (topRedo?.kind === "cancel") {
      setConfirmRedoStack((prev) => prev.slice(0, -1))
      setCancelledConfirmIds((prev) => {
        const next = new Set(prev)
        for (const id of topRedo.transactionIds) next.add(id)
        return next
      })
      setConfirmUndoStack((prev) => [...prev, topRedo])
      toast.info("Cancelled confirmation prompt again")
      return
    }

    setIsRedoingConfirm(true)
    try {
      const res = await fetch("/api/payees/redo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          topRedo?.kind === "confirm" && topRedo.undoId
            ? { undoId: topRedo.undoId }
            : {}
        ),
      })
      const data = (await res.json()) as {
        error?: string
        redoneCount?: number
        undoId?: string
        history?: PayeeHistoryResponse
      }
      if (!res.ok) {
        throw new Error(data.error || "Failed to redo confirmation")
      }
      if (topRedo?.kind === "confirm") {
        setConfirmRedoStack((prev) => prev.slice(0, -1))
      }
      setConfirmUndoStack((prev) => [
        ...prev,
        { kind: "confirm", undoId: data.undoId || (topRedo?.kind === "confirm" ? topRedo.undoId : null) },
      ])
      if (data.history) {
        qc.setQueryData(["payee-history"], data.history)
      }
      invalidateConfirmQueries()
      const count = data.redoneCount ?? 0
      toast.success(`Redid confirmation (${count} transaction${count === 1 ? "" : "s"} confirmed)`)
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to redo confirmation")
    } finally {
      setIsRedoingConfirm(false)
    }
  }

  const canUndoConfirm = confirmUndoStack.length > 0 || Boolean(payeeHistory?.canUndo)
  const canRedoConfirm = confirmRedoStack.length > 0 || Boolean(payeeHistory?.canRedo)

  const isAllSelected = transactions.length > 0 && selectedIds.size === transactions.length

  function handleSelectAll() {
    if (isAllSelected) {
      setSelectedIds(new Set())
    } else {
      setSelectedIds(new Set(transactions.map(t => t._id)))
    }
  }

  async function handleBulkDelete() {
    if (!selectedIds.size) return
    if (!window.confirm(`Are you sure you want to delete ${selectedIds.size} transactions?`)) return

    setIsBulkDeleting(true)
    try {
      await Promise.all(Array.from(selectedIds).map(id => del.mutateAsync(id)))
      setSelectedIds(new Set())
      toast.success("Transactions deleted successfully")
    } catch {
      toast.error("Failed to delete some transactions")
    } finally {
      setIsBulkDeleting(false)
    }
  }

  async function handleDelete(id: string) {
    setDeletingId(id)
    try {
      await del.mutateAsync(id)
      toast.success("Transaction deleted")
    } catch {
      toast.error("Failed to delete transaction")
    } finally {
      setDeletingId(null)
    }
  }

  async function handleUpdate(data: CreateTransactionInput) {
    if (!editingTxn) return

    try {
      await update.mutateAsync({ id: editingTxn._id, data: { ...data, needsReview: false } })
      setEditingTxn(null)
      toast.success("Transaction updated")
    } catch {
      toast.error("Failed to update transaction")
    }
  }

  if (isLoading) {
    return (
      <div className="space-y-2">
        {Array.from({ length: 8 }).map((_, i) => (
          <Skeleton key={i} className="h-14 w-full rounded-lg" />
        ))}
      </div>
    )
  }

  if (transactions.length === 0) {
    return (
      <div className="text-center py-12 text-muted-foreground">
        No transactions match your filters.
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {/* Banner for pending categorization suggestions + Cancel / Undo / Redo */}
      {(unconfirmedTxns.length > 0 || canUndoConfirm || canRedoConfirm) && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 bg-primary/10 border border-primary/20 rounded-lg text-xs">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary shrink-0" />
            {unconfirmedTxns.length > 0 ? (
              <span>
                <strong>{unconfirmedTxns.length} transaction{unconfirmedTxns.length > 1 ? "s" : ""}</strong> have categorization suggestions ready to be confirmed and learned.
              </span>
            ) : (
              <span className="text-muted-foreground">
                Transaction category confirmation history — undo or redo your last action.
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 flex-wrap shrink-0">
            {unconfirmedTxns.length > 0 && (
              <>
                <Button
                  size="sm"
                  variant="default"
                  className="h-7 px-3 text-xs gap-1.5 font-medium shrink-0 shadow-sm"
                  disabled={isConfirmingAll || isUndoingConfirm || isRedoingConfirm}
                  onClick={() => handleConfirmAll(unconfirmedTxns.map((t) => t._id))}
                >
                  {isConfirmingAll ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <CheckCheck className="h-3.5 w-3.5" />
                  )}
                  Confirm All ({unconfirmedTxns.length})
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2.5 text-xs gap-1 font-medium shrink-0"
                  disabled={isUndoingConfirm || isRedoingConfirm}
                  onClick={() => handleCancelConfirmations(unconfirmedTxns.map((t) => t._id))}
                  title={isConfirmingAll ? "Cancel confirmation" : "Cancel / dismiss pending confirmations"}
                >
                  <X className="h-3.5 w-3.5" />
                  Cancel
                </Button>
              </>
            )}
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2.5 text-xs gap-1 font-medium shrink-0"
              disabled={!canUndoConfirm || isUndoingConfirm || isRedoingConfirm || isConfirmingAll}
              onClick={handleUndoConfirmation}
              title="Undo last confirmation or cancel"
            >
              {isUndoingConfirm ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Undo2 className="h-3.5 w-3.5" />
              )}
              Undo
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2.5 text-xs gap-1 font-medium shrink-0"
              disabled={!canRedoConfirm || isUndoingConfirm || isRedoingConfirm || isConfirmingAll}
              onClick={handleRedoConfirmation}
              title="Redo last undone confirmation or cancel"
            >
              {isRedoingConfirm ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Redo2 className="h-3.5 w-3.5" />
              )}
              Redo
            </Button>
          </div>
        </div>
      )}

      {selectedIds.size > 0 && (
        <div className="flex items-center justify-between p-3 bg-muted/40 rounded-lg border">
          <span className="text-sm font-medium">{selectedIds.size} transaction{selectedIds.size > 1 ? 's' : ''} selected</span>
          <div className="flex items-center gap-2">
            {selectedUnconfirmedCount > 0 && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleConfirmAll(Array.from(selectedIds))}
                disabled={isConfirmingAll}
                className="gap-1.5"
              >
                {isConfirmingAll ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CheckCheck className="h-4 w-4 text-primary" />
                )}
                Confirm Selected ({selectedUnconfirmedCount})
              </Button>
            )}
            <Button
              variant="destructive"
              size="sm"
              onClick={handleBulkDelete}
              disabled={isBulkDeleting}
            >
              {isBulkDeleting ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Trash2 className="h-4 w-4 mr-2" />}
              Delete Selected
            </Button>
          </div>
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border">
        <table className="min-w-[520px] w-full text-sm sm:min-w-0">
          <thead className="bg-muted/50 border-b">
            <tr>
              <th className="w-12 px-4 py-3">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-muted-foreground/30 text-primary focus:ring-primary"
                  checked={isAllSelected}
                  onChange={handleSelectAll}
                />
              </th>
              <th className="text-left px-4 py-3 font-medium text-muted-foreground">Date &amp; Time</th>
              <th className="hidden text-left px-4 py-3 font-medium text-muted-foreground sm:table-cell">Description</th>
              <th className="text-left px-4 py-3 font-medium text-muted-foreground hidden md:table-cell">Category</th>
              <th className="text-right px-4 py-3 font-medium text-muted-foreground">Amount</th>
              <th className="w-12 sm:w-20" />
            </tr>
          </thead>
          <tbody className="divide-y">
            {transactions.map((txn) => {
              const date = new Date(txn.occurredAt)
              const isCredit = txn.type === "credit"
              return (
                <tr
                  key={txn._id}
                  className={cn(
                    "hover:bg-muted/30 transition-colors",
                    txn.needsReview && "bg-yellow-50/50 dark:bg-yellow-900/10"
                  )}
                >
                  <td className="px-4 py-3">
                    <input
                      type="checkbox"
                      className="h-4 w-4 rounded border-muted-foreground/30 text-primary focus:ring-primary"
                      checked={selectedIds.has(txn._id)}
                      onChange={() => {
                        const next = new Set(selectedIds)
                        if (next.has(txn._id)) next.delete(txn._id)
                        else next.add(txn._id)
                        setSelectedIds(next)
                      }}
                    />
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <div className="flex flex-col">
                      <span className="font-medium text-foreground text-xs sm:text-sm">
                        {date.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}
                      </span>
                      <span className="text-[11px] text-muted-foreground tabular-nums">
                        {date.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true })}
                      </span>
                      <span className="text-xs text-muted-foreground truncate max-w-[140px] sm:hidden font-normal pt-0.5">
                        {txn.merchant || txn.description}
                      </span>
                    </div>
                  </td>
                  <td className="hidden px-4 py-3 sm:table-cell">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className={cn(
                        "h-6 w-6 rounded-full flex items-center justify-center flex-shrink-0",
                        isCredit ? "bg-green-100 dark:bg-green-900/30" : "bg-red-100 dark:bg-red-900/30"
                      )}>
                        {isCredit
                          ? <ArrowDownLeft className="h-3 w-3 text-green-600 dark:text-green-400" />
                          : <ArrowUpRight className="h-3 w-3 text-red-500" />
                        }
                      </div>
                      <div className="min-w-0">
                        <p className="truncate font-medium max-w-[200px] md:max-w-xs">
                          {txn.merchant || txn.description}
                        </p>
                        {txn.merchant && (
                          <p className="text-xs text-muted-foreground truncate hidden sm:block">
                            {txn.description}
                          </p>
                        )}
                        <PayeeConfirmChip
                          transaction={txn}
                          isCancelled={cancelledConfirmIds.has(txn._id)}
                          onOpenEdit={() => setEditingTxn(txn)}
                          onConfirmed={(undoId) => {
                            if (undoId) {
                              setConfirmUndoStack((prev) => [...prev, { kind: "confirm", undoId }])
                              setConfirmRedoStack([])
                            }
                            invalidateConfirmQueries()
                          }}
                          onConfirmAll={(undoId) => {
                            if (undoId) {
                              setConfirmUndoStack((prev) => [...prev, { kind: "confirm", undoId }])
                              setConfirmRedoStack([])
                            }
                            invalidateConfirmQueries()
                          }}
                          onCancel={() => handleCancelConfirmations([txn._id])}
                          onUndone={invalidateConfirmQueries}
                        />
                      </div>
                      {txn.needsReview && (
                        <AlertCircle className="h-3.5 w-3.5 text-yellow-500 flex-shrink-0" />
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 hidden md:table-cell">
                    <div className="flex flex-col gap-0.5">
                      <Badge variant="outline" className="text-xs font-normal w-fit">
                        {txn.category}
                      </Badge>
                      {(() => {
                        const matchedBudget = (txn.budgetId ? budgetMap.get(txn.budgetId) : null) ?? budgetCategoryMap.get(txn.category)
                        return matchedBudget ? (
                          <span
                            className="text-[11px] text-muted-foreground flex items-center gap-1 truncate max-w-[150px]"
                            title={`Budget: ${matchedBudget.name}`}
                          >
                            <PiggyBank className="h-3 w-3 text-primary/70 shrink-0" />
                            <span className="truncate">{matchedBudget.name}</span>
                          </span>
                        ) : null
                      })()}
                    </div>
                  </td>
                  <td className={cn(
                    "px-2 py-3 text-right font-medium tabular-nums whitespace-nowrap sm:px-4",
                    isCredit ? "text-green-600 dark:text-green-400" : ""
                  )}>
                    {isCredit ? "+" : "−"}{formatINR(txn.amountPaise)}
                  </td>
                  <td className="px-1 py-3 sm:px-2">
                    <div className="hidden items-center justify-end gap-1 sm:flex">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-muted-foreground hover:text-foreground"
                        onClick={() => setEditingTxn(txn)}
                        title="Edit transaction"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-muted-foreground hover:text-destructive"
                        onClick={() => handleDelete(txn._id)}
                        disabled={deletingId === txn._id}
                        title="Delete transaction"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                    <div className="flex justify-end sm:hidden">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-9 w-9 text-muted-foreground"
                            aria-label="Transaction actions"
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="min-w-36">
                          <DropdownMenuItem onSelect={() => setEditingTxn(txn)}>
                            <Pencil className="h-4 w-4" />
                            Edit
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            variant="destructive"
                            disabled={deletingId === txn._id}
                            onSelect={() => handleDelete(txn._id)}
                          >
                            <Trash2 className="h-4 w-4" />
                            Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>{total} transactions</span>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => onPageChange(page - 1)}
              disabled={page <= 1}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span>Page {page} of {totalPages}</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => onPageChange(page + 1)}
              disabled={page >= totalPages}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}

      <Dialog open={!!editingTxn} onOpenChange={(open) => !open && setEditingTxn(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Edit transaction</DialogTitle>
            <DialogDescription>
              Update the account, date, amount, category, and description for this transaction.
            </DialogDescription>
          </DialogHeader>
          {editingTxn && (
            <TransactionForm
              accounts={accounts}
              budgets={budgets}
              defaultValues={editingTxn}
              onSubmit={handleUpdate}
              onCancel={() => setEditingTxn(null)}
              submitLabel="Save changes"
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
