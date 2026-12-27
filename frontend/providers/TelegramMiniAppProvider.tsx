"use client";

import React, { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { authApi } from "@/lib/api/auth.api";
import { persistAuthSession } from "@/lib/utils/session";
import { getTelegramWebAppInitData } from "@/lib/utils/telegram";
import { TelegramAuthApiResponse } from "@/components/auth/TelegramSignInButton";

export function TelegramMiniAppProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const { user, loading, refreshUser } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const attemptedInitAuthRef = useRef(false);

  // Initialize Telegram WebApp viewport & expansion
  useEffect(() => {
    if (typeof window === "undefined") return;
    const tg = window.Telegram?.WebApp;
    const initData = getTelegramWebAppInitData();
    if (!tg || !initData) return;

    try {
      tg.ready();
      tg.expand();
    } catch {
      // Ignore WebApp bridge errors outside Telegram
    }

    const syncViewport = () => {
      if (tg.viewportStableHeight) {
        document.documentElement.style.setProperty(
          "--tg-viewport-stable-height",
          `${tg.viewportStableHeight}px`
        );
      }
    };
    syncViewport();
    tg.onEvent?.("viewportChanged", syncViewport);

    return () => {
      tg.offEvent?.("viewportChanged", syncViewport);
    };
  }, []);

  // Wire Telegram native BackButton when navigating deeper than root
  useEffect(() => {
    if (typeof window === "undefined") return;
    const tg = window.Telegram?.WebApp;
    if (!tg || !getTelegramWebAppInitData() || !tg.BackButton) return;

    const onBack = () => {
      router.back();
    };

    if (pathname && pathname !== "/" && pathname !== "/auth/signin") {
      tg.BackButton.show();
      tg.BackButton.onClick(onBack);
    } else {
      tg.BackButton.hide();
    }

    return () => {
      tg.BackButton?.offClick(onBack);
    };
  }, [pathname, router]);

  // Auto-authenticate Mini App user directly with their Telegram info (initData)
  useEffect(() => {
    if (typeof window === "undefined" || loading || user) return;
    if (attemptedInitAuthRef.current) return;

    const initData = getTelegramWebAppInitData();
    if (!initData) return;

    attemptedInitAuthRef.current = true;

    authApi
      .telegramLogin({ init_data: initData, create_if_missing: true })
      .then(async (res: TelegramAuthApiResponse) => {
        if (res?.access && res?.user) {
          await persistAuthSession(res.user, res.access, res.refresh ?? null);
          await queryClient.invalidateQueries({ queryKey: ["profile"] });
          await queryClient.invalidateQueries({ queryKey: ["account"] });
          await queryClient.invalidateQueries({ queryKey: ["workspaces"] });
          refreshUser();
          toast.success("Signed in via Telegram!");

          if (pathname?.startsWith("/auth/")) {
            window.location.href = "/profile";
          } else {
            router.refresh();
          }
        }
      })
      .catch((err) => {
        console.error("[TelegramMiniApp] Auto-auth failed:", err);
      });
  }, [loading, user, pathname, queryClient, refreshUser, router]);

  return <>{children}</>;
}

export default TelegramMiniAppProvider;
