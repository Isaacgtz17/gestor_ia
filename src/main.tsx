import { getCurrentWindow } from "@tauri-apps/api/window";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import QuickCapture from "./components/QuickCapture";
import "./index.css";

// La misma página sirve a las dos ventanas: la principal y la de captura rápida.
const isCaptureWindow = getCurrentWindow().label === "capture";

createRoot(document.getElementById("root")!).render(
  <StrictMode>{isCaptureWindow ? <QuickCapture /> : <App />}</StrictMode>,
);
