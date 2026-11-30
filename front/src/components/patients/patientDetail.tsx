import { useEffect, useState } from "react"
import { useNavigate, useParams } from "react-router-dom"
import { apiFetch } from "@/lib/utils"
import { PageHeader } from "@/components/page-header"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent } from "@/components/ui/tabs"
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  FileCode2,
  HeartPulse,
  Loader2,
  RotateCcw,
  Thermometer,
  Wind,
} from "lucide-react"
import { toast } from "sonner"
import { EmptyStyled } from "../empty-comp"

const riskBadgeStyle: Record<string, string> = {
  low: "bg-emerald-500/15 text-emerald-700 border-emerald-500/30",
  medium: "bg-amber-500/15 text-amber-700 border-amber-500/30",
  high: "bg-red-500/15 text-red-700 border-red-500/30",
  no_signal: "bg-slate-500/15 text-slate-700 border-slate-500/30",
}

export function PatientDetail() {
  const { id } = useParams()
  const navigate = useNavigate()

  const [activeTab, setActiveTab] = useState("monitoring")
  const [patient, setPatient] = useState<any | null>(null)
  const [loading, setLoading] = useState(true)
  const [resetting, setResetting] = useState(false)

  const fetchPatient = async (silent = false) => {
    if (!id) return
    if (!silent) setLoading(true)
    try {
      const res = await apiFetch(`/telemetry/dashboard/${id}`)
      if (res.error) {
        if (!silent) setPatient(null)
      } else {
        setPatient(res.data)
      }
    } catch {
      if (!silent) setPatient(null)
    } finally {
      if (!silent) setLoading(false)
    }
  }

  useEffect(() => {
    fetchPatient(false)
    // Automatically refreshes the screen every 3s while the simulator runs
    const interval = setInterval(() => fetchPatient(true), 3000)
    return () => clearInterval(interval)
  }, [id])

  const handleReset = async () => {
    if (!id) return
    setResetting(true)
    try {
      const res = await apiFetch(`/telemetry/reset/${id}`, { method: "POST" })
      if (!res.error) {
        toast.success("Simulation and patient history cleared.")
        fetchPatient(true)
      }
    } finally {
      setResetting(false)
    }
  }

  const handleAcknowledge = async (alertId: string) => {
    const res = await apiFetch(`/telemetry/alerts/${alertId}/acknowledge`, {
      method: "PATCH",
    })
    if (!res.error) {
      toast.success("Alert acknowledged by clinical team.")
      fetchPatient(true)
    }
  }

  if (loading && !patient) {
    return (
      <div className="flex h-full w-full items-center justify-center p-10">
        <Loader2 className="animate-spin" />
      </div>
    )
  }

  if (!loading && !patient) {
    return <EmptyStyled />
  }

  const observations = patient.observations ?? []
  const alerts = patient.alerts ?? []
  const latest = observations[observations.length - 1] ?? null

  const tabsConfig = [
    { name: "monitoring", label: "Clinical Monitoring", icon: Activity },
    { name: "fhir", label: "HL7 FHIR Interoperability", icon: FileCode2 },
  ]

  const vitalsSummary = [
    {
      icon: HeartPulse,
      label: "Heart Rate (LOINC 8867-4)",
      value: latest?.heartRate != null ? `${latest.heartRate} bpm` : "No signal",
    },
    {
      icon: Activity,
      label: "SpO₂ Saturation (LOINC 59408-5)",
      value: latest?.spo2 != null ? `${latest.spo2}%` : "No signal",
    },
    {
      icon: Wind,
      label: "Respiratory Rate (LOINC 9279-1)",
      value: latest?.respiratoryRate != null ? `${latest.respiratoryRate} brpm` : "No signal",
    },
    {
      icon: Thermometer,
      label: "Body Temperature (LOINC 8310-5)",
      value: latest?.temperature != null ? `${latest.temperature} °C` : "No signal",
    },
  ]

  return (
    <>
      <PageHeader
        title={`Patient: ${patient.code}`}
        subtitle={`${patient.bed} • AI Risk Level: ${patient.activeAlert?.toUpperCase()}`}
        tabs={tabsConfig}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        buttons={
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => navigate("/")}>
              <ArrowLeft className="mr-1.5 size-4" />
              Back
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={resetting}
              onClick={handleReset}
            >
              <RotateCcw className="mr-1.5 size-4" />
              {resetting ? "Resetting..." : "Reset Simulation"}
            </Button>
          </div>
        }
      />

      <main className="min-h-0 w-full pr-4 pl-1">
        <Tabs value={activeTab}>
          <TabsContent value="monitoring" className="mt-4">
            <div className="grid gap-4 lg:grid-cols-3">
              {/* Left Column (2/3): Telemetry Timeline & Scores */}
              <div className="flex min-w-0 flex-col gap-4 lg:col-span-2">
                <Card>
                  <CardHeader className="flex flex-row items-center justify-between">
                    <CardTitle className="flex items-center gap-2 font-semibold">
                      <Activity className="size-4 text-primary" />
                      Telemetry Timeline (Latest Readings)
                    </CardTitle>
                    <Badge className={riskBadgeStyle[patient.activeAlert] || ""}>
                      Status: {patient.activeAlert?.toUpperCase()}
                    </Badge>
                  </CardHeader>
                  <CardContent>
                    {observations.length === 0 ? (
                      <p className="py-8 text-center text-sm text-muted-foreground">
                        No readings received yet. Start the simulation in the IoT Simulator tab.
                      </p>
                    ) : (
                      <div className="max-h-[420px] overflow-auto rounded-md border">
                        <table className="w-full text-left text-sm">
                          <thead className="sticky top-0 bg-muted text-xs uppercase">
                            <tr>
                              <th className="p-2.5">Simulated Time</th>
                              <th className="p-2.5">HR</th>
                              <th className="p-2.5">SpO₂</th>
                              <th className="p-2.5">RR</th>
                              <th className="p-2.5">Temp</th>
                              <th className="p-2.5">NEWS2</th>
                              <th className="p-2.5">AI Score</th>
                              <th className="p-2.5">Level</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y">
                            {[...observations].reverse().map((obs: any) => (
                              <tr key={obs.id}>
                                <td className="p-2.5 font-mono text-xs">
                                  {new Date(obs.simulatedTime).toLocaleTimeString("en-US", {
                                    hour: "2-digit",
                                    minute: "2-digit",
                                    hour12: false,
                                  })}
                                </td>
                                <td className="p-2.5">{obs.heartRate ?? "null"}</td>
                                <td className="p-2.5">{obs.spo2 ?? "null"}</td>
                                <td className="p-2.5">{obs.respiratoryRate ?? "null"}</td>
                                <td className="p-2.5">{obs.temperature ?? "null"}</td>
                                <td className="p-2.5 font-semibold">{obs.news2Score ?? "—"}</td>
                                <td className="p-2.5">
                                  {obs.aiRiskScore != null ? obs.aiRiskScore.toFixed(2) : "—"}
                                </td>
                                <td className="p-2.5">
                                  <Badge variant="outline" className={riskBadgeStyle[obs.riskLevel] || ""}>
                                    {obs.riskLevel}
                                  </Badge>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>

              {/* Right Column (1/3): Current Vitals & Clinical Alerts */}
              <div className="flex min-w-0 flex-col gap-4">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 font-semibold">
                      <AlertTriangle className="size-4 text-primary" />
                      Clinical Alerts ({alerts.length})
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-3">
                    {alerts.length === 0 ? (
                      <p className="text-sm text-muted-foreground">
                        No deterioration alerts triggered.
                      </p>
                    ) : (
                      alerts.map((al: any) => (
                        <div
                          key={al.id}
                          className="flex flex-col gap-2 rounded-lg border p-3 text-sm"
                        >
                          <div className="flex items-center justify-between">
                            <Badge className={riskBadgeStyle[al.level] || ""}>
                              {al.level.toUpperCase()}
                            </Badge>
                            {al.acknowledged ? (
                              <span className="flex items-center gap-1 text-xs text-emerald-600">
                                <CheckCircle2 className="size-3.5" /> Acknowledged
                              </span>
                            ) : (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 text-xs"
                                onClick={() => handleAcknowledge(al.id)}
                              >
                                Acknowledge
                              </Button>
                            )}
                          </div>
                          <p className="text-xs text-foreground">{al.message}</p>
                        </div>
                      ))
                    )}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 font-semibold">
                      <HeartPulse className="size-4 text-primary" />
                      Latest Wearable Reading
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <dl className="flex flex-col gap-3 rounded-lg bg-primary/10 p-4">
                      {vitalsSummary.map(({ icon: Icon, label, value }) => (
                        <div key={label} className="flex items-start gap-3">
                          <Icon className="mt-0.5 size-4 shrink-0 text-primary" />
                          <div className="flex flex-col">
                            <dt className="text-[11px] font-semibold uppercase text-muted-foreground">
                              {label}
                            </dt>
                            <dd className="text-lg font-bold tabular-nums">{value}</dd>
                          </div>
                        </div>
                      ))}
                    </dl>
                  </CardContent>
                </Card>
              </div>
            </div>
          </TabsContent>

          {/* Tab 2: HL7 FHIR Interoperability Proof */}
          <TabsContent value="fhir" className="mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 font-semibold">
                  <FileCode2 className="size-4 text-primary" />
                  Latest HL7 FHIR R4 Bundle Resource (LOINC Coding)
                </CardTitle>
              </CardHeader>
              <CardContent>
                {latest?.fhirPayload ? (
                  <pre className="max-h-[500px] overflow-auto rounded-lg bg-slate-950 p-4 text-xs text-emerald-400">
                    {JSON.stringify(latest.fhirPayload, null, 2)}
                  </pre>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Send a reading via the simulator to inspect the generated FHIR payload.
                  </p>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </main>
    </>
  )
}