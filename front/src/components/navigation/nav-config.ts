import {
  Building2,
  Clock,
  DollarSign,
  FileText,
  Home,
  ListChecks,
  Rocket,
  Calendar,
  Users,
  type LucideIcon,
} from "lucide-react"

export interface NavItem {
  label: string
  href: string
  icon: LucideIcon
}

export const navItems: NavItem[] = [
  { label: "Dashboard", href: "/", icon: Home },
  { label: "IOT Simulator", href: "/simulador", icon: Users },
]

export const HOME_LABEL = "Home"

// Rotas fora do menu, mas exibidas no breadcrumb.
const extraRouteLabels: Record<string, string> = {
  profile: "Perfil",
}

export const routeLabels: Record<string, string> = {
  ...Object.fromEntries(
    navItems
      .filter((item) => item.href !== "/")
      .map((item) => [item.href.slice(1), item.label])
  ),
  ...extraRouteLabels,
}

export function isNavItemActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/"
  return pathname === href || pathname.startsWith(`${href}/`)
}
