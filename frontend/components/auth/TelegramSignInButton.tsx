"use client";

import React, { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2, Send, ChevronDown, ChevronUp, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { authApi } from "@/lib/api/auth.api";
import { accountApi } from "@/lib/api/account.api";
import {
  TelegramProfilePreview,
  TelegramWidgetUser,
} from "@/lib/types/user.types";
import { extractApiError } from "@/lib/utils/api-error";
import { persistAuthSession, SessionUserPayload } from "@/lib/utils/session";

export type { TelegramWidgetUser };

export interface TelegramExistingAccountPreview {
  id?: string;
  email?: string | null;
  username?: string | null;
  telegram_id?: number | null;
  telegram_username?: string | null;
}

export interface TelegramAuthApiResponse {
  access?: string;
  refresh?: string;
  user?: SessionUserPayload;
  requires_linking_choice?: boolean;
  telegram_token?: string;
  telegram_profile?: TelegramProfilePreview;
  linked?: boolean;
  merged?: boolean;
}

interface TelegramSignInButtonProps {
  mode?: "auth" | "link";
  text?: string;
  onAuthSuccess?: (response: TelegramAuthApiResponse) => void;
  onLinkingChoice?: (payload: {
    telegram_token: string;
    telegram_profile: TelegramProfilePreview;
  }) => void;
  onLinked?: (response: TelegramAuthApiResponse) => void;
  onMergeConflict?: (conflict: {
    error: string;
    existing_account: TelegramExistingAccountPreview;
    retryPayload: TelegramWidgetUser | { telegram_id: number; otp: string };
    kind: "widget" | "otp";
  }) => void;
  disabled?: boolean;
}

export default function TelegramSignInButton({
  mode = "auth",
  text,
  onAuthSuccess,
  onLinkingChoice,
  onLinked,
  onMergeConflict,
  disabled = false,
}: TelegramSignInButtonProps) {
  const rawId = useId();

  const [botId, setBotId] = useState<string>(
    (process.env.NEXT_PUBLIC_TELEGRAM_BOT_ID || "").trim()
  );
  const [botUsername, setBotUsername] = useState<string>(
    (process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME || "").replace(/^@/, "")
  );
  const [scriptLoaded, setScriptLoaded] = useState(false);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [loading, setLoading] = useState(false);

  // Manual Telegram ID + Bot OTP fallback (works even on localhost without BotFather domain)
  const [showManual, setShowManual] = useState(false);
  const [telegramIdInput, setTelegramIdInput] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [otpLoading, setOtpLoading] = useState(false);

  const buttonLabel =
    text || (mode === "link" ? "Connect Telegram" : "Continue with Telegram");

  // Load Telegram widget script (exposes window.Telegram.Login.auth for OAuth-style popup)
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.Telegram?.Login?.auth) {
      setScriptLoaded(true);
      return;
    }

    const existing = document.getElementById("telegram-login-widget-sdk");
    if (existing) {
      existing.addEventListener("load", () => setScriptLoaded(true));
      return;
    }

    const script = document.createElement("script");
    script.id = "telegram-login-widget-sdk";
    script.src = "https://telegram.org/js/telegram-widget.js?22";
    script.async = true;
    script.onload = () => setScriptLoaded(true);
    document.head.appendChild(script);
  }, []);

  useEffect(() => {
    let active = true;
    authApi
      .getTelegramConfig()
      .then((res) => {
        if (!active) return;
        if (res?.bot_id) {
          setBotId(String(res.bot_id).trim());
        }
        if (res?.bot_username) {
          setBotUsername(String(res.bot_username).replace(/^@/, ""));
        }
      })
      .catch(() => {
        // Ignore if backend config endpoint unreachable; fallback to env/manual mode
      })
      .finally(() => {
        if (active) setConfigLoaded(true);
      });

    return () => {
      active = false;
    };
  }, []);

  const handleBackendAuthResult = React.useCallback(
    async (res: TelegramAuthApiResponse) => {
      if (
        res?.requires_linking_choice &&
        res?.telegram_token &&
        res?.telegram_profile
      ) {
        if (onLinkingChoice) {
          onLinkingChoice({
            telegram_token: res.telegram_token,
            telegram_profile: res.telegram_profile,
          });
        }
        return;
      }

      if (res?.access && res?.user) {
        await persistAuthSession(res.user, res.access, res.refresh ?? null);
        if (onAuthSuccess) {
          onAuthSuccess(res);
        } else {
          toast.success("Signed in with Telegram!");
          setTimeout(() => {
            window.location.href = "/profile";
          }, 400);
        }
      }
    },
    [onAuthSuccess, onLinkingChoice]
  );

  const handleTelegramPopupLogin = () => {
    if (disabled || loading) return;

    if (typeof window !== "undefined" && !navigator.onLine) {
      toast.error("Offline", {
        description: "Telegram login requires an active internet connection.",
      });
      return;
    }

    if (!scriptLoaded || !window.Telegram?.Login?.auth) {
      toast.error(
        "Telegram Sign-In is still loading. Please try again in a moment."
      );
      return;
    }

    if (!botId) {
      toast.error(
        "Telegram bot ID could not be loaded. Restart/update the backend or set NEXT_PUBLIC_TELEGRAM_BOT_ID.",
      );
      setShowManual(true);
      return;
    }

    setLoading(true);

    try {
      window.Telegram.Login.auth(
        { bot_id: botId, request_access: true },
        async (tgUser) => {
          if (!tgUser) {
            setLoading(false);
            return;
          }

          try {
            if (mode === "link") {
              const res = await accountApi.linkTelegram(tgUser);
              toast.success("Telegram account linked!");
              onLinked?.(res);
            } else {
              const res = await authApi.telegramLogin(tgUser);
              await handleBackendAuthResult(res);
            }
          } catch (err: unknown) {
            const apiErr = err as {
              status?: number;
              data?: {
                can_merge?: boolean;
                error?: string;
                existing_account?: TelegramExistingAccountPreview;
              };
            };
            if (
              mode === "link" &&
              apiErr?.status === 409 &&
              apiErr?.data?.can_merge &&
              onMergeConflict
            ) {
              onMergeConflict({
                error:
                  apiErr.data.error ||
                  "This Telegram account is already linked.",
                existing_account: apiErr.data.existing_account || {},
                retryPayload: tgUser,
                kind: "widget",
              });
            } else {
              toast.error("Telegram authentication failed", {
                description: extractApiError(err),
              });
            }
          } finally {
            setLoading(false);
          }
        }
      );
    } catch {
      toast.error("Failed to open Telegram login popup.");
      setLoading(false);
    }
  };

  const handleRequestBotOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedId = Number(telegramIdInput.trim());
    if (!Number.isInteger(parsedId) || parsedId <= 0) {
      toast.error("Please enter a valid numeric Telegram ID.");
      return;
    }

    setOtpLoading(true);
    try {
      await authApi.telegramOtpRequest(parsedId);
      setOtpSent(true);
      toast.success("Verification code sent to your Telegram!");
    } catch (err: unknown) {
      toast.error("Could not send Telegram code", {
        description: extractApiError(err),
      });
    } finally {
      setOtpLoading(false);
    }
  };

  const handleVerifyBotOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedId = Number(telegramIdInput.trim());
    if (!Number.isInteger(parsedId) || parsedId <= 0 || !otpCode.trim()) {
      toast.error("Enter both your Telegram ID and the 6-digit code.");
      return;
    }

    setOtpLoading(true);
    try {
      if (mode === "link") {
        const res = await accountApi.linkTelegramOtpVerify({
          telegram_id: parsedId,
          otp: otpCode.trim(),
        });
        toast.success("Telegram account linked!");
        setOtpSent(false);
        setOtpCode("");
        onLinked?.(res);
      } else {
        const res = await authApi.telegramOtpVerify({
          telegram_id: parsedId,
          otp: otpCode.trim(),
        });
        await handleBackendAuthResult(res);
      }
    } catch (err: unknown) {
      const apiErr = err as {
        status?: number;
        data?: {
          can_merge?: boolean;
          error?: string;
          existing_account?: TelegramExistingAccountPreview;
        };
      };
      if (
        mode === "link" &&
        apiErr?.status === 409 &&
        apiErr?.data?.can_merge &&
        onMergeConflict
      ) {
        onMergeConflict({
          error:
            apiErr.data.error || "This Telegram account is already linked.",
          existing_account: apiErr.data.existing_account || {},
          retryPayload: {
            telegram_id: parsedId,
            otp: otpCode.trim(),
          },
          kind: "otp",
        });
      } else {
        toast.error("Verification failed", {
          description: extractApiError(err),
        });
      }
    } finally {
      setOtpLoading(false);
    }
  };

  return (
    <div className="space-y-2.5 w-full">
      {/* Custom OAuth-style Telegram Button (matching GoogleSignInButton) */}
      <Button
        type="button"
        variant="outline"
        onClick={handleTelegramPopupLogin}
        disabled={loading || !configLoaded || !scriptLoaded || disabled}
        className="w-full flex items-center justify-center gap-2 h-11 border border-border bg-background hover:bg-accent hover:text-accent-foreground text-sm font-medium transition-all duration-200"
      >
        {loading ? (
          <Loader2 className="w-5 h-5 animate-spin text-[#229ED9]" />
        ) : (
          <TelegramIcon />
        )}
        {loading ? "Connecting to Telegram..." : buttonLabel}
      </Button>

      {/* Manual Telegram ID + Bot Code Option */}
      <div className="rounded-lg border border-border/70 bg-muted/20">
        <button
          type="button"
          onClick={() => setShowManual(!showManual)}
          className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
        >
          <span className="flex items-center gap-2">
            <Send className="w-3.5 h-3.5 text-[#229ED9]" />
            {mode === "link"
              ? "Or link manually with Telegram ID & Bot Code"
              : "Or sign in manually with Telegram ID & Bot Code"}
          </span>
          {showManual ? (
            <ChevronUp className="w-3.5 h-3.5" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5" />
          )}
        </button>

        {showManual && (
          <div className="px-3 pb-3 pt-1 space-y-3 border-t border-border/50">
            <p className="text-[11px] text-muted-foreground leading-relaxed">
              {botUsername ? (
                <>
                  Start{" "}
                  <a
                    href={`https://t.me/${botUsername}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-sky-600 dark:text-sky-400 underline inline-flex items-center gap-0.5 font-medium"
                  >
                    @{botUsername} <ExternalLink className="w-2.5 h-2.5" />
                  </a>{" "}
                  on Telegram first (send <code>/id</code> to get your ID), then enter your numeric Telegram ID to receive a 6-digit code.
                </>
              ) : (
                "Start the app's Telegram bot first (send /id to get your ID), then enter your numeric Telegram ID to receive a 6-digit verification code."
              )}
            </p>

            {!otpSent ? (
              <form onSubmit={handleRequestBotOtp} className="flex gap-2">
                <div className="flex-1">
                  <Label htmlFor={`tg-id-${rawId}`} className="sr-only">
                    Telegram ID
                  </Label>
                  <Input
                    id={`tg-id-${rawId}`}
                    type="text"
                    inputMode="numeric"
                    placeholder="Numeric Telegram ID (e.g. 123456789)"
                    value={telegramIdInput}
                    onChange={(e) => setTelegramIdInput(e.target.value)}
                    disabled={otpLoading || disabled}
                    className="h-9 text-xs bg-background"
                  />
                </div>
                <Button
                  type="submit"
                  size="sm"
                  variant="secondary"
                  disabled={otpLoading || disabled}
                  className="h-9 text-xs shrink-0"
                >
                  {otpLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    "Send Code"
                  )}
                </Button>
              </form>
            ) : (
              <form onSubmit={handleVerifyBotOtp} className="space-y-2">
                <div className="flex gap-2">
                  <Input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="6-digit code"
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value)}
                    disabled={otpLoading || disabled}
                    className="h-9 text-xs bg-background tracking-widest flex-1"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    disabled={otpLoading || disabled}
                    className="h-9 text-xs shrink-0"
                  >
                    {otpLoading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : mode === "link" ? (
                      "Verify & Link"
                    ) : (
                      "Verify & Sign In"
                    )}
                  </Button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setOtpSent(false);
                    setOtpCode("");
                  }}
                  className="text-[11px] text-muted-foreground hover:text-foreground underline"
                >
                  Change Telegram ID or resend
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

const TelegramIcon = () => (
  <svg
    className="w-5 h-5 min-w-[20px]"
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="11" fill="#229ED9" />
    <path
      d="M17.36 7.42L15.16 17.78C14.99 18.51 14.56 18.69 13.94 18.35L10.57 15.87L8.94 17.44C8.76 17.62 8.61 17.77 8.27 17.77L8.51 14.34L14.75 8.71C15.02 8.47 14.69 8.33 14.33 8.57L6.62 13.42L3.3 12.39C2.58 12.16 2.56 11.67 3.45 11.32L16.43 6.32C17.03 6.1 17.55 6.46 17.36 7.42Z"
      fill="white"
    />
  </svg>
);
