import { createRoot } from "react-dom/client";
import "@fontsource-variable/dm-sans";
import "maplibre-gl/dist/maplibre-gl.css";
import "./styles.css";
import "./pwa";
import App from "./App";
createRoot(document.getElementById("root")!).render(<App />);
