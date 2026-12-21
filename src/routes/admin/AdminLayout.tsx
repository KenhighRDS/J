import { NavLink, Outlet, useLocation } from "react-router-dom";
import { PageTitle } from "../../components/ui";

const tabs = [
  { to: "/admin", label: "Users", end: true },
  { to: "/admin/guests", label: "Guests" },
  { to: "/admin/clips", label: "Clips" },
  { to: "/admin/signals", label: "Signals" },
  { to: "/admin/send", label: "Send" },
  { to: "/admin/sources", label: "EA sources" },
  { to: "/admin/stocks", label: "Stocks" },
  { to: "/admin/crypto", label: "Crypto" },
  { to: "/admin/tjr", label: "TJR" },
  { to: "/admin/push", label: "Push test" },
  { to: "/admin/settings", label: "Settings" },
  { to: "/admin/reports", label: "Reports" },
  { to: "/admin/backtest", label: "Backtest" },
  { to: "/admin/wann", label: "Wann report" },
];

export function AdminLayout() {
  const path = useLocation().pathname;
  const wide = path.startsWith("/admin/tjr");      // charts and tables: use the room a tablet or desktop has
  const studio = path.startsWith("/admin/clips");  // video editing: made for a computer screen
  return (
    <div className={`mx-auto w-full max-w-md pb-6 lg:max-w-4xl ${wide ? "md:max-w-3xl lg:max-w-5xl" : ""} ${studio ? "md:max-w-3xl lg:max-w-6xl" : ""}`}>
      <PageTitle>Admin</PageTitle>
      <nav className="flex gap-1 overflow-x-auto px-4 pb-3 [scrollbar-width:none] lg:flex-wrap lg:gap-1.5 lg:overflow-visible lg:pb-5" aria-label="Admin sections">
        {tabs.map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => `focus-ring shrink-0 rounded-full px-3.5 h-9 inline-flex items-center text-[14px] ${isActive ? "bg-text text-black" : "bg-surface-2 text-muted"}`}>{t.label}</NavLink>
        ))}
      </nav>
      <div className="px-4"><Outlet /></div>
    </div>
  );
}
