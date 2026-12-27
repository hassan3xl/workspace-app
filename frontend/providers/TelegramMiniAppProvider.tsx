"use client";

import React, { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { authApi } from "@/lib/api/auth.api";
import { TelegramProfilePreview } from "@/lib/types/user.types";
import { persistAuthSession } from "@/lib/utils/session";
import TelegramLinkOrCreateModal, {
  AuthResponse,
} from "@/components/auth/TelegramLinkOrCreateModal";

interface TelegramWebApp {
  initData?: string;
  initDataUnsafe?: {
    user?: {
      id: number;
      first_name?: string;
      last_name?: string;
      username?: string;
    };
  };
  viewportStableHeight?: number;
  colorScheme?: "light" | "dark";
  BackButton?: {
    show: () => void;
    hide: () => void;
    onClick: (cb: () => void) => void;
    offClick: (cb: () => void) => void;
  };
  ready: () => void;
  expand: () => void;
  onEvent?: (eventType: string, callback: () => void) => void;
  offEvent?: (eventType: string, callback: () => void) => void;
}

declare global {
  interface Window {
    Telegram?: {
      WebApp?: TelegramWebApp;
    };
  }
}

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

  const [linkingChoice, setLinkingChoice] = useState<{
    telegram_token: string;
    telegram_profile: TelegramProfilePreview;
  } | null>(null);

  // Initialize Telegram WebApp viewport & native BackButton
  useEffect(() => {
    if (typeof window === "undefined") return;
    const tg = window.Telegram?.WebApp;
    if (!tg || !tg.initData) return;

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
    if (!tg || !tg.initData || !tg.BackButton) return;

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

  // Auto-authenticate Mini App user via verified Telegram WebApp initData
  useEffect(() => {
    if (typeof window === "undefined" || loading || user) return;
    if (attemptedInitAuthRef.current) return;

    const tg = window.Telegram?.WebApp;
    const initData = tg?.initData;
    if (!initData) return;

    attemptedInitAuthRef.current = true;

    authApi
      .telegramLogin({ init_data: initData })
      .then(async (res: AuthResponse) => {
        if (res?.requires_linking_choice && res?.telegram_token && res?.telegram_profile) {
          setLinkingChoice({
            telegram_token: res.telegram_token,
            telegram_profile: res.telegram_profile,
          });
          return;
        }
        if (res?.access && res?.user) {
          await persistAuthSession(res.user, res.access, res.refresh ?? null);
          await queryClient.invalidateQueries({ queryKey: ["profile"] });
          await queryClient.invalidateQueries({ queryKey: ["account"] });
          await queryClient.invalidateQueries({ queryKey: ["workspaces"] });
          refreshUser();
          router.refresh();
          toast.success("Signed in via Telegram!");
        }
      })
      .catch(() => {
        // Allow manual sign-in fallback if initData verification fails
      });
  }, [loading, user, queryClient, refreshUser, router]);

  return (
    <>
      {children}
      <TelegramLinkOrCreateModal
        open={!!linkingChoice}
        onOpenChange={(open) => {
          if (!open) setLinkingChoice(null);
        }}
        telegramToken={linkingChoice?.telegram_token ?? null}
        telegramProfile={linkingChoice?.telegram_profile ?? null}
        onAuthenticated={async (res) => {
          if (res?.access && res?.user) {
            await persistAuthSession(res.user, res.access, res.refresh ?? null);
            setLinkingChoice(null);
            await queryClient.invalidateQueries({ queryKey: ["profile"] });
            await queryClient.invalidateQueries({ queryKey: ["account"] });
            await queryClient.invalidateQueries({ queryKey: ["workspaces"] });
            refreshUser();
            router.refresh();
            toast.success("Signed in with Telegram!");
          }
        }}
      />
    </>
  );
}

export default TelegramMiniAppProvider;
