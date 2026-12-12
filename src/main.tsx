import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { App } from "./App";
import { queryClient } from "./query/queryClient";
import "tdesign-react/es/style/index.css";
import "./styles.css";

async function bootstrap(): Promise<void> {
  // 只有开发环境且未显式关闭时才挂 mock，接入真实后端时删掉这一段即可。
  if (import.meta.env.DEV && import.meta.env.VITE_ENABLE_MOCKS !== "false") {
    const { startMocks } = await import("./mocks/startMocks");
    await startMocks();
  }

  const container = document.getElementById("root");
  if (!container) throw new Error("找不到 #root 挂载点");

  createRoot(container).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </StrictMode>,
  );
}

void bootstrap();
