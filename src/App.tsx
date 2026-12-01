import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { ThemeProvider } from "next-themes";
import Studio from "./pages/Studio";
import MotionTransfer from "./pages/Index";
import SoundStudio from "./pages/SoundStudio";
import Credits from "./pages/Credits";
import NotFound from "./pages/NotFound";
import { AuthProvider } from "./auth/AuthProvider";
import { RequireAuth } from "./auth/RequireAuth";

const queryClient = new QueryClient();

const App = () => (
  <QueryClientProvider client={queryClient}>
    {/*
      The product is blue-and-white only, so the theme is locked to light.
      next-themes stays because the sonner toaster reads from it.
    */}
    <ThemeProvider
      attribute="class"
      defaultTheme="light"
      enableSystem={false}
      forcedTheme="light"
    >
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <AuthProvider>
          <BrowserRouter>
            <Routes>
              <Route
                path="/"
                element={
                  <RequireAuth>
                    <Studio />
                  </RequireAuth>
                }
              />
              {/* Legacy motion-transfer page, kept working as /motion. */}
              <Route
                path="/motion"
                element={
                  <RequireAuth>
                    <MotionTransfer />
                  </RequireAuth>
                }
              />
              {/* Sound Studio — silent-video narration, captions and timeline. */}
              <Route
                path="/sound"
                element={
                  <RequireAuth>
                    <SoundStudio />
                  </RequireAuth>
                }
              />
              {/* Admin-only rand credit allocation and account access. */}
              <Route
                path="/credits"
                element={
                  <RequireAuth>
                    <Credits />
                  </RequireAuth>
                }
              />
              {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
              <Route path="*" element={<NotFound />} />
            </Routes>
          </BrowserRouter>
        </AuthProvider>
      </TooltipProvider>
    </ThemeProvider>
  </QueryClientProvider>
);

export default App;
