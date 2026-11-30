import { useEffect, useMemo, useState } from "react"
import { toast } from "sonner"
import { apiFetch } from "@/lib/api-client"
import { DataTable } from "@/components/data-table"
import { columns } from "@/components/patients/columns"
import { useNavigate } from "react-router-dom"



export function DashboardPage() {
  const [data, setData] = useState<any[]>([])

  const getPatients = async () => {
    try {
      const response = await apiFetch('/telemetry/patients')
      setData(response.data)
      console.log(data);
      
    } catch (error) {
      console.error('Error fetching patients:', error)
    }
  }
  
  useEffect(() => {
    const fetchData = async () => {
      getPatients()
      console.log(data);
    }
    fetchData()
  }, [])

  const navigate = useNavigate()

  return (
    <div className="min-h-0 w-full space-y-4 pr-4 pb-6">
      <header className="flex flex-col gap-4 py-2">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Dashboard
          </h1>
          <p className="text-sm text-muted-foreground">Clinical management interface - Click on the patient to view their details</p>
        </div>
      </header>
      <main className="min-h-0 w-full pr-4">
        <DataTable
          columns={columns()}
          clickable
          onRowClick={(row) => navigate(`/patient/${row.id}`)}
          data={data}
          filterPlaceholder="search by patient"
          filterColumn={["code", "activeAlert", "bed"]}
        />
      </main>

      
    </div>
  )
}
