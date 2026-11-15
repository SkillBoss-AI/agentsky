import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { configFromEnv } from "./config";
import "./styles.css";

const { config, problems } = configFromEnv(import.meta.env as Record<string, string | undefined>);
document.title = config.brand.name;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App
      config={config}
      problems={problems}
      store={window.sessionStorage}
      fetch={window.fetch.bind(window)}
      location={window.location}
      navigate={(url) => window.location.assign(url)}
      replaceUrl={(url) => window.history.replaceState(null, "", url)}
    />
  </StrictMode>,
);
