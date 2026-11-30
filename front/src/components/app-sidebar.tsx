import * as React from "react"
import { Link } from "react-router-dom"

import { NavMain } from "@/components/nav-main"
import { HOME_LABEL, navItems } from "@/components/navigation/nav-config"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar"

export function AppSidebar(props: React.ComponentProps<typeof Sidebar>) {

  return (
    <Sidebar variant="inset" collapsible="icon" {...props}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild size="lg" tooltip={HOME_LABEL}>
                <span className="grid min-w-0 flex-1 text-left leading-tight">
                  <span className="truncate text-base font-bold text-sidebar-primary">
                    AI-Assisted
                  </span>
                  <span className="truncate text-xs font-semibold text-sidebar-foreground/70">
                    Remote Patient
                  </span>
                  <span className="truncate text-xs font-semibold text-sidebar-foreground/70">
                    Monitoring Device
                  </span>
                </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <nav aria-label="Navegação principal">
          <NavMain items={navItems} />
        </nav>
      </SidebarContent>
      <SidebarRail />
    </Sidebar>
  )
}
