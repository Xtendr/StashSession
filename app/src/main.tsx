import { createRoot } from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import "./index.css";
import { Main } from "./main-window";
import { Overlay } from "./overlay";

const overlay = getCurrentWindow().label === "overlay";
if (!overlay) document.body.classList.add("bg-background");
createRoot(document.getElementById("root")!).render(overlay ? <Overlay /> : <Main />);
