import { createRoot } from "react-dom/client";
import App from "./App";
import "./theme.css";

const savedTheme = (() => {
  try {
    return localStorage.getItem("fractal.theme") || "fractal";
  } catch {
    return "fractal";
  }
})();
document.documentElement.dataset.theme = savedTheme;

const root = createRoot(document.getElementById("root")!);
root.render(<App />);
