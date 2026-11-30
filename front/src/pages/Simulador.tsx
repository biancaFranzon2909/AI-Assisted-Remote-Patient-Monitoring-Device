import { useEffect, useRef, useState } from "react"
import { apiFetch } from "@/lib/api-client"
import scenariosData from "@/clinical_scenarios.json"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Activity,
  Cpu,
  FastForward,
  HeartPulse,
  Pause,
  Play,
  RotateCcw,
  Thermometer,
  Wind,
} from "lucide-react"
import { toast } from "sonner"

// Linear interpolation + Gaussian noise based on Everson's clinical_scenarios.json
function computeVitalsAtMinute(scenario: any, minute: number) {
  // 1. Check signal loss gaps (returns null, never 0)
  const isGap = (vitalKey: string) =>
    (scenario.gaps ?? []).some(
      (g: any) => minute >= g.from_t && minute <= g.to_t && g.vitals.includes(vitalKey)
    )

  // 2. Check motion artifact spikes
  const spike = (scenario.spikes ?? []).find((s: any) => s.t === minute)

  // 3. Find surrounding keyframes for linear interpolation
  const kfs = scenario.keyframes
  let k1 = kfs[0]
  let k2 = kfs[kfs.length - 1]

  for (let i = 0; i < kfs.length - 1; i++) {
    if (minute >= kfs[i].t && minute <= kfs[i + 1].t) {
      k1 = kfs[i]
      k2 = kfs[i + 1]
      break
    }
  }

  const ratio = k2.t === k1.t ? 0 : Math.min(1, Math.max(0, (minute - k1.t) / (k2.t - k1.t)))
  const vitalsMeta = scenariosData.vitals as any

  const calc = (key: string) => {
    if (isGap(key)) return null
    if (spike && spike[key] !== undefined) return spike[key]

    const base = k1[key] + (k2[key] - k1[key]) * ratio
    let sd = vitalsMeta[key].noise_sd
    if (scenario.noise_override && minute >= scenario.noise_override.from_t && scenario.noise_override[key]) {
      sd = scenario.noise_override[key]
    }
    // Box-Muller Gaussian noise
    const u1 = Math.random() || 0.0001
    const u2 = Math.random()
    const z = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2)
    const noisy = base + z * sd

    const decimals = vitalsMeta[key].decimals
    const factor = Math.pow(10, decimals)
    const rounded = Math.round(noisy * factor) / factor
    return Math.min(vitalsMeta[key].max, Math.max(vitalsMeta[key].min, rounded))
  }

  return {
    heartRate: calc("heart_rate"),
    spo2: calc("spo2"),
    respiratoryRate: calc("respiratory_rate"),
    temperature: calc("temperature"),
  }
}

export function SimulatorPage() {
  const [patients, setPatients] = useState<any[]>([])
  const [selectedPatientId, setSelectedPatientId] = useState<string>("")
  const [selectedScenarioId, setSelectedScenarioId] = useState<string>("sepsis")
  const [minute, setMinute] = useState<number>(0)
  const [isPlaying, setIsPlaying] = useState<boolean>(false)
  const [sending, setSending] = useState<boolean>(false)
  const [lastReading, setLastReading] = useState<any | null>(null)
  const [lastAiResult, setLastAiResult] = useState<any | null>(null)

  // Base timestamp for simulated clock
  const baseTimeRef = useRef<Date>(new Date("2026-11-30T08:00:00.000Z"))

  const scenarios = scenariosData.scenarios
  const currentScenario = scenarios.find((s) => s.id === selectedScenarioId) || scenarios[0]
  // Extend opioid scenario to 210 min so 15-min hysteresis reaches 'high'
  const effectiveDuration =
    currentScenario.id === "opioid_respiratory_depression" ? 210 : currentScenario.duration_min

  useEffect(() => {
    apiFetch("/telemetry/patients").then((res) => {
      if (!res.error && Array.isArray(res.data)) {
        setPatients(res.data)
        if (res.data.length > 0) setSelectedPatientId(res.data[0].id)
      }
    })
  }, [])

  const sendTick = async (targetMinute: number) => {
    if (!selectedPatientId) {
      toast.error("Select a patient first.")
      return
    }

    setSending(true)
    const vitals = computeVitalsAtMinute(currentScenario, targetMinute)
    const simulatedTime = new Date(baseTimeRef.current.getTime() + targetMinute * 60_000).toISOString()

    try {
      const res = await apiFetch("/telemetry/reading", {
        method: "POST",
        body: JSON.stringify({
          patientId: selectedPatientId,
          simulatedTime,
          ...vitals,
        }),
      })

      if (res.error) {
        toast.error(res.message || "Failed to send telemetry.")
        setIsPlaying(false)
      } else {
        setLastReading({ minute: targetMinute, simulatedTime, ...vitals })
        setLastAiResult(res.data?.prediction)
        setMinute(targetMinute + 5)
      }
    } catch {
      toast.error("Network error reaching backend.")
      setIsPlaying(false)
    } finally {
      setSending(false)
    }
  }

  useEffect(() => {
    if (!isPlaying) return
    if (minute > effectiveDuration) {
      setIsPlaying(false)
      toast.info("Scenario completed.")
      return
    }

    const timer = setTimeout(() => {
      sendTick(minute)
    }, 1200) // 1.2s real time = 5 min simulated time

    return () => clearTimeout(timer)
  }, [isPlaying, minute, selectedPatientId, selectedScenarioId])

  const handleReset = async () => {
    setIsPlaying(false)
    setMinute(0)
    setLastReading(null)
    setLastAiResult(null)
    if (selectedPatientId) {
      await apiFetch(`/telemetry/reset/${selectedPatientId}`, { method: "POST" })
      toast.success("Simulator and patient database history reset.")
    }
  }

  return (
    <div className="min-h-0 w-full space-y-6 pr-4 pb-6">
      <header className="flex flex-col gap-1 py-2">
        <h1 className="text-2xl font-semibold tracking-tight">Wearable IoT Simulator</h1>
        <p className="text-sm text-muted-foreground">
          Streams 5-minute synthetic vital signs (HL7 FHIR / LOINC) to the clinical backend and AI engine
        </p>
      </header>

      {/* Configuration & Playback Controls */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Cpu className="size-4 text-primary" />
            Simulation Parameters
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold uppercase text-muted-foreground">
                Target Patient
              </label>
              <Select
                value={selectedPatientId}
                onValueChange={(val) => {
                  setIsPlaying(false)
                  setSelectedPatientId(val)
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select patient..." />
                </SelectTrigger>
                <SelectContent>
                  {patients.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.code} — {p.bed}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold uppercase text-muted-foreground">
                Clinical Scenario
              </label>
              <Select
                value={selectedScenarioId}
                onValueChange={(val) => {
                  setIsPlaying(false)
                  setMinute(0)
                  setSelectedScenarioId(val)
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {scenarios.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name} ({s.duration_min} min)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="rounded-lg bg-muted/60 p-3 text-xs text-muted-foreground">
            <strong>Expected clinical behavior:</strong> {currentScenario.expected}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <div className="flex items-center gap-2">
              <Button
                onClick={() => setIsPlaying(!isPlaying)}
                disabled={!selectedPatientId || minute > effectiveDuration}
              >
                {isPlaying ? (
                  <>
                    <Pause className="mr-1.5 size-4" /> Pause Stream
                  </>
                ) : (
                  <>
                    <Play className="mr-1.5 size-4" /> Start Auto-Stream
                  </>
                )}
              </Button>

              <Button
                variant="outline"
                disabled={isPlaying || sending || !selectedPatientId || minute > effectiveDuration}
                onClick={() => sendTick(minute)}
              >
                <FastForward className="mr-1.5 size-4" /> Step +5 min
              </Button>

              <Button variant="ghost" onClick={handleReset}>
                <RotateCcw className="mr-1.5 size-4" /> Reset
              </Button>
            </div>

            <div className="font-mono text-sm font-semibold">
              Simulated Clock: {minute} / {effectiveDuration} min
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Live Output Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-xs uppercase text-muted-foreground">
              <HeartPulse className="size-4 text-primary" /> Heart Rate
            </CardTitle>
          </CardHeader>
          <CardContent className="text-2xl font-bold tabular-nums">
            {lastReading ? (lastReading.heartRate ?? "null (No Signal)") : "—"}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-xs uppercase text-muted-foreground">
              <Activity className="size-4 text-primary" /> SpO₂
            </CardTitle>
          </CardHeader>
          <CardContent className="text-2xl font-bold tabular-nums">
            {lastReading ? (lastReading.spo2 != null ? `${lastReading.spo2}%` : "null (No Signal)") : "—"}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-xs uppercase text-muted-foreground">
              <Wind className="size-4 text-primary" /> Resp. Rate
            </CardTitle>
          </CardHeader>
          <CardContent className="text-2xl font-bold tabular-nums">
            {lastReading ? (lastReading.respiratoryRate ?? "null (No Signal)") : "—"}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-xs uppercase text-muted-foreground">
              <Thermometer className="size-4 text-primary" /> Temperature
            </CardTitle>
          </CardHeader>
          <CardContent className="text-2xl font-bold tabular-nums">
            {lastReading ? (lastReading.temperature != null ? `${lastReading.temperature} °C` : "null (No Signal)") : "—"}
          </CardContent>
        </Card>
      </div>

      {lastAiResult && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Latest AI Engine Response</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-6 text-sm">
            <div>
              <span className="text-muted-foreground">Risk Level: </span>
              <Badge variant="outline" className="font-bold uppercase">
                {lastAiResult.level}
              </Badge>
            </div>
            <div>
              <span className="text-muted-foreground">Partial NEWS2: </span>
              <strong>{lastAiResult.news2 ?? "—"}</strong>
            </div>
            <div>
              <span className="text-muted-foreground">LightGBM Score: </span>
              <strong>{lastAiResult.risk_score != null ? lastAiResult.risk_score.toFixed(3) : "—"}</strong>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}