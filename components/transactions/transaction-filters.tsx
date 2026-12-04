"use client"

import { useState } from "react"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import {
  Calendar,
  Clock,
  ArrowUpDown,
  X,
  Search,
  Sunrise,
  Sun,
  Sunset,
  Moon,
  SlidersHorizontal,
} from "lucide-react"
import type { AccountDTO } from "@/hooks/use-accounts"
import type { TransactionFiltersInput } from "@/hooks/use-transactions"

const CATEGORIES = [
  "Food & Dining",
  "Rent / Housing",
  "Transport",
  "Utilities",
  "Healthcare",
  "Entertainment",
  "Shopping",
  "Education",
  "Insurance",
  "Investments",
  "EMI / Loans",
  "Personal Care",
  "Salary",
  "Freelance Income",
  "Business Income",
  "Transfer",
  "Other",
]

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000

function getISTNow(): Date {
  const now = new Date()
  return new Date(now.getTime() + IST_OFFSET_MS)
}

function istDateToUTCISO(
  year: number,
  monthIndex: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  ms = 0
): string {
  const utcMs = Date.UTC(year, monthIndex, day, hour, minute, second, ms) - IST_OFFSET_MS
  return new Date(utcMs).toISOString()
}

export function getPresetDateRange(preset: string): { from?: string; to?: string } {
  const istNow = getISTNow()
  const year = istNow.getUTCFullYear()
  const month = istNow.getUTCMonth()
  const date = istNow.getUTCDate()

  switch (preset) {
    case "today":
      return {
        from: istDateToUTCISO(year, month, date, 0, 0, 0),
        to: istDateToUTCISO(year, month, date, 23, 59, 59, 999),
      }
    case "yesterday":
      return {
        from: istDateToUTCISO(year, month, date - 1, 0, 0, 0),
        to: istDateToUTCISO(year, month, date - 1, 23, 59, 59, 999),
      }
    case "this_week": {
      const dayOfWeek = istNow.getUTCDay()
      const diffToMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1
      return {
        from: istDateToUTCISO(year, month, date - diffToMonday, 0, 0, 0),
        to: istDateToUTCISO(year, month, date, 23, 59, 59, 999),
      }
    }
    case "this_month":
      return {
        from: istDateToUTCISO(year, month, 1, 0, 0, 0),
        to: istDateToUTCISO(year, month + 1, 0, 23, 59, 59, 999),
      }
    case "last_month":
      return {
        from: istDateToUTCISO(year, month - 1, 1, 0, 0, 0),
        to: istDateToUTCISO(year, month, 0, 23, 59, 59, 999),
      }
    case "last_30_days":
      return {
        from: istDateToUTCISO(year, month, date - 30, 0, 0, 0),
        to: istDateToUTCISO(year, month, date, 23, 59, 59, 999),
      }
    case "all_time":
    default:
      return { from: undefined, to: undefined }
  }
}

function toDatetimeLocalString(isoString?: string): string {
  if (!isoString) return ""
  const d = new Date(isoString)
  if (isNaN(d.getTime())) return ""
  const pad = (n: number) => String(n).padStart(2, "0")
  const year = d.getFullYear()
  const month = pad(d.getMonth() + 1)
  const day = pad(d.getDate())
  const hours = pad(d.getHours())
  const mins = pad(d.getMinutes())
  return `${year}-${month}-${day}T${hours}:${mins}`
}

interface Props {
  filters: TransactionFiltersInput
  accounts: AccountDTO[]
  onChange: (f: TransactionFiltersInput) => void
  onReset: () => void
}

export function TransactionFilters({ filters, accounts, onChange, onReset }: Props) {
  const [showCustomRange, setShowCustomRange] = useState(
    filters.period === "custom" || (Boolean(filters.from || filters.to) && !filters.period)
  )

  const activeFilterCount = [
    Boolean(filters.search),
    Boolean(filters.category),
    Boolean(filters.accountId),
    Boolean(filters.from || filters.to || (filters.period && filters.period !== "all_time")),
    Boolean(filters.timeOfDay && filters.timeOfDay !== "all"),
    Boolean(filters.sort && filters.sort === "asc"),
  ].filter(Boolean).length

  function handlePeriodChange(p: string) {
    if (p === "custom") {
      setShowCustomRange(true)
      onChange({ ...filters, period: "custom", page: 1 })
      return
    }

    if (p === "all_time") {
      setShowCustomRange(false)
      onChange({
        ...filters,
        period: "all_time",
        from: undefined,
        to: undefined,
        page: 1,
      })
      return
    }

    setShowCustomRange(false)
    const range = getPresetDateRange(p)
    onChange({
      ...filters,
      period: p as TransactionFiltersInput["period"],
      from: range.from,
      to: range.to,
      page: 1,
    })
  }

  function handleCustomDatetimeChange(key: "from" | "to", val: string) {
    if (!val) {
      onChange({
        ...filters,
        period: "custom",
        [key]: undefined,
        page: 1,
      })
      return
    }
    const dateObj = new Date(val)
    if (isNaN(dateObj.getTime())) return

    onChange({
      ...filters,
      period: "custom",
      [key]: dateObj.toISOString(),
      page: 1,
    })
  }

  return (
    <div className="space-y-2.5 rounded-xl border bg-card/60 p-3 shadow-xs">
      {/* Primary Filter Row */}
      <div className="flex flex-wrap items-center gap-2">
        {/* Search */}
        <div className="relative min-w-[160px] flex-1 sm:max-w-xs">
          <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            placeholder="Search description..."
            className="h-9 pl-8 text-xs sm:text-sm"
            value={filters.search ?? ""}
            onChange={(e) => onChange({ ...filters, search: e.target.value || undefined, page: 1 })}
          />
        </div>

        {/* Category */}
        <Select
          value={filters.category ?? "all"}
          onValueChange={(v) => onChange({ ...filters, category: v === "all" ? undefined : v, page: 1 })}
        >
          <SelectTrigger className="h-9 w-36 sm:w-40 text-xs sm:text-sm">
            <SelectValue placeholder="All categories" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All categories</SelectItem>
            {CATEGORIES.map((c) => (
              <SelectItem key={c} value={c}>
                {c}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {/* Account */}
        <Select
          value={filters.accountId ?? "all"}
          onValueChange={(v) => onChange({ ...filters, accountId: v === "all" ? undefined : v, page: 1 })}
        >
          <SelectTrigger className="h-9 w-32 sm:w-36 text-xs sm:text-sm">
            <SelectValue placeholder="All accounts" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All accounts</SelectItem>
            {accounts.map((a) => (
              <SelectItem key={a._id} value={a._id}>
                {a.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {/* Time Period Filter (Today, This Week, Month, etc.) */}
        <Select
          value={filters.period ?? (filters.from || filters.to ? "custom" : "all_time")}
          onValueChange={handlePeriodChange}
        >
          <SelectTrigger className="h-9 w-36 sm:w-40 text-xs sm:text-sm">
            <Calendar className="mr-1.5 h-3.5 w-3.5 text-muted-foreground shrink-0" />
            <SelectValue placeholder="Time period" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all_time">All Time</SelectItem>
            <SelectItem value="today">Today</SelectItem>
            <SelectItem value="yesterday">Yesterday</SelectItem>
            <SelectItem value="this_week">This Week</SelectItem>
            <SelectItem value="this_month">This Month</SelectItem>
            <SelectItem value="last_month">Last Month</SelectItem>
            <SelectItem value="last_30_days">Last 30 Days</SelectItem>
            <SelectItem value="custom">Custom Date & Time...</SelectItem>
          </SelectContent>
        </Select>

        {/* Time of Day Filter (Morning, Afternoon, Evening, Night) */}
        <Select
          value={filters.timeOfDay ?? "all"}
          onValueChange={(v) =>
            onChange({
              ...filters,
              timeOfDay: v as TransactionFiltersInput["timeOfDay"],
              page: 1,
            })
          }
        >
          <SelectTrigger className="h-9 w-36 sm:w-44 text-xs sm:text-sm">
            <Clock className="mr-1.5 h-3.5 w-3.5 text-muted-foreground shrink-0" />
            <SelectValue placeholder="Time of day" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Hours</SelectItem>
            <SelectItem value="morning">
              <span className="flex items-center gap-1.5">
                <Sunrise className="h-3.5 w-3.5 text-amber-500" /> Morning (6 AM – 12 PM)
              </span>
            </SelectItem>
            <SelectItem value="afternoon">
              <span className="flex items-center gap-1.5">
                <Sun className="h-3.5 w-3.5 text-yellow-500" /> Afternoon (12 PM – 5 PM)
              </span>
            </SelectItem>
            <SelectItem value="evening">
              <span className="flex items-center gap-1.5">
                <Sunset className="h-3.5 w-3.5 text-orange-500" /> Evening (5 PM – 9 PM)
              </span>
            </SelectItem>
            <SelectItem value="night">
              <span className="flex items-center gap-1.5">
                <Moon className="h-3.5 w-3.5 text-indigo-400" /> Night (9 PM – 6 AM)
              </span>
            </SelectItem>
          </SelectContent>
        </Select>

        {/* Sort Order (Newest First vs Oldest First) */}
        <Select
          value={filters.sort ?? "desc"}
          onValueChange={(v) => onChange({ ...filters, sort: v as "asc" | "desc", page: 1 })}
        >
          <SelectTrigger className="h-9 w-32 sm:w-36 text-xs sm:text-sm">
            <ArrowUpDown className="mr-1.5 h-3.5 w-3.5 text-muted-foreground shrink-0" />
            <SelectValue placeholder="Sort" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="desc">Newest First</SelectItem>
            <SelectItem value="asc">Oldest First</SelectItem>
          </SelectContent>
        </Select>

        {/* Clear Filters Button */}
        {activeFilterCount > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setShowCustomRange(false)
              onReset()
            }}
            className="h-9 gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
            Clear
            <Badge variant="secondary" className="ml-1 px-1.5 py-0 text-[10px] font-mono">
              {activeFilterCount}
            </Badge>
          </Button>
        )}
      </div>

      {/* Custom Exact Date & Time Range Bar */}
      {(showCustomRange || filters.period === "custom") && (
        <div className="flex flex-wrap items-center gap-2.5 rounded-lg bg-muted/40 p-2.5 text-xs border border-border/50">
          <span className="flex items-center gap-1.5 font-medium text-foreground">
            <SlidersHorizontal className="h-3.5 w-3.5 text-primary" />
            Exact Date & Time:
          </span>

          <div className="flex items-center gap-1.5">
            <span className="text-muted-foreground">From</span>
            <Input
              type="datetime-local"
              className="h-8 w-44 sm:w-48 text-xs bg-background"
              value={toDatetimeLocalString(filters.from)}
              onChange={(e) => handleCustomDatetimeChange("from", e.target.value)}
            />
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-muted-foreground">To</span>
            <Input
              type="datetime-local"
              className="h-8 w-44 sm:w-48 text-xs bg-background"
              value={toDatetimeLocalString(filters.to)}
              onChange={(e) => handleCustomDatetimeChange("to", e.target.value)}
            />
          </div>

          <Button
            variant="ghost"
            size="sm"
            className="h-7 text-[11px] text-muted-foreground hover:text-foreground ml-auto"
            onClick={() => {
              setShowCustomRange(false)
              onChange({
                ...filters,
                period: "all_time",
                from: undefined,
                to: undefined,
                page: 1,
              })
            }}
          >
            Reset Range
          </Button>
        </div>
      )}
    </div>
  )
}
