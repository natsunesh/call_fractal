import { AdminApp } from "./admin/AdminApp";
import { SenderPage } from "./sender/SenderPage";

function isAdminPath(): boolean {
  const path = window.location.pathname;
  return path === "/admin" || path.startsWith("/admin/");
}

export default function App() {
  return isAdminPath() ? <AdminApp /> : <SenderPage />;
}
