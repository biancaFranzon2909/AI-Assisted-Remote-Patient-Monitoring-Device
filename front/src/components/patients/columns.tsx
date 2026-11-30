import type { ColumnDef } from "@tanstack/react-table"
import type { DataTableFeatures } from "../data-table"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  ArrowUpDown /* MoreHorizontal, Trash2, Eye, Edit*/,
  ChevronRight,
  Share2,
} from "lucide-react"

export const columns = ()
: ColumnDef<DataTableFeatures, any>[] => {
  const columns: ColumnDef<DataTableFeatures, any>[] = [
    {
      accessorKey: "id",
      header: "id"
    },
    {
      accessorKey: "code",
      header: ({ column }) => (
        <Button
          variant="ghost"
          className="cursor-pointer"
          onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
        >
          Patient Code <ArrowUpDown className="h-4 w-4" />
        </Button>
      ),
      cell: ({ row }) => {
        return (
        <div className="w-full flex items-center justify-between gap-2">
          <span>{row.original.code}</span>
        </div>
      )
      }
    },
    {
      header: "Ward - Bed",
      accessorKey: "bed",
      cell: ({ row }) => <span className="">{row.original.bed}</span>,
    },
    {
      accessorKey: "activeAlert",
      header: "Risk Assesment",
      cell: ({ row }) => {
        const status = row.original.activeAlert
        return (
          <Badge
            className={
              {
                low: "bg-green-600 hover:bg-green-700",
                medium: "bg-yellow-300 text-black hover:bg-yellow-400",
                high: "bg-red-600 text-white hover:bg-red-700",
              }[status as string] ?? "bg-slate-500 text-white"
            }
          >
            {{ low: "Low", medium: "Medium", high: "High" }[status as string] ?? "No signal"}
          </Badge>
        )
      },
    },
  ]
  return columns
}
