import { Layout } from "./layout"
import { BrowserRouter, Routes, Route } from "react-router-dom"
import { ThemeProvider } from "./components/theme-provider.tsx"

// Paginas principais

import { DashboardPage } from "./pages/Dashboard.tsx"
import { SimulatorPage } from "./pages/Simulador.tsx"
import { PatientDetail } from "./components/patients/patientDetail.tsx"


export function App() {
  return (
    <BrowserRouter>
      <ThemeProvider defaultTheme="system" storageKey="vite-ui-theme">
            <Routes>
              <Route element={<Layout />}>
                <Route path="/" element={<DashboardPage />} />
                <Route path="/patient/:id" element={<PatientDetail />} />
                <Route path="/simulador" element={<SimulatorPage />} />
              </Route>
            </Routes>
      </ThemeProvider>
    </BrowserRouter>
  )
}

export default App
