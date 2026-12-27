"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2, Send, ChevronDown, ChevronUp, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { authApi } from "@/lib/api/auth.api";
import { accountApi } from "@/lib/api/account.api";
import { TelegramProfilePreview } from "@/lib/types/user.types";
import { extractApiError } from "@/lib/utils/api-error";
import { persistAuthSession, SessionUserPayload } from "@/lib/utils/session";

export interface TelegramWidgetUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  auth_date: number;
  hash: string;
}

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
  onAuthSuccess,
  onLinkingChoice,
  onLinked,
  onMergeConflict,
  disabled = false,
}: TelegramSignInButtonProps) {
  const widgetContainerRef = useRef<HTMLDivElement>(null);
  const rawId = useId();
  const callbackName = `onTelegramAuth_${rawId.replace(/[^a-zA-Z0-9]/g, "")}`;

  const [botUsername, setBotUsername] = useState<string>(
    (process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME || "").replace(/^@/, "")
  );
  const [configLoaded, setConfigLoaded] = useState(false);
  const [loading, setLoading] = useState(false);

  // Manual Telegram ID + Bot OTP fallback (works even on localhost without BotFather domain)
  const [showManual, setShowManual] = useState(false);
  const [telegramIdInput, setTelegramIdInput] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [otpLoading, setOtpLoading] = useState(false);

  useEffect(() => {
    let active = true;
    authApi
      .getTelegramConfig()
      .then((res) => {
        if (!active) return;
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
      if (res?.requires_linking_choice && res?.telegram_token && res?.telegram_profile) {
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

  useEffect(() => {
    if (!configLoaded || !botUsername || !widgetContainerRef.current || disabled) {
      return;
    }

    const win = window as unknown as Record<string, unknown>;
    win[callbackName] = async (tgUser: TelegramWidgetUser) => {
      setLoading(true);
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
            error: apiErr.data.error || "This Telegram account is already linked.",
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
    };

    const container = widgetContainerRef.current;
    container.innerHTML = "";

    const script = document.createElement("script");
    script.src = "https://telegram.org/js/telegram-widget.js?22";
    script.async = true;
    script.setAttribute("data-telegram-login", botUsername);
    script.setAttribute("data-size", "large");
    script.setAttribute("data-radius", "8");
    script.setAttribute("data-request-access", "write");
    script.setAttribute("data-onauth", `${callbackName}(user)`);

    container.appendChild(script);

    return () => {
      delete win[callbackName];
      if (container) {
        container.innerHTML = "";
      }
    };
  }, [configLoaded, botUsername, callbackName, mode, disabled, handleBackendAuthResult, onLinked, onMergeConflict]);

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
          error: apiErr.data.error || "This Telegram account is already linked.",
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
      {/* Official Telegram Login Widget */}
      {botUsername && (
        <div className="flex flex-col items-center justify-center rounded-lg border border-border bg-background/80 p-2.5 min-h-[54px]">
          {loading ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground py-1.5">
              <Loader2 className="w-4 h-4 animate-spin text-sky-500" />
              Verifying Telegram session...
            </div>
          ) : (
            <div
              ref={widgetContainerRef}
              className="flex items-center justify-center min-h-[38px]"
            />
          )}
        </div>
      )}

      {/* Manual Telegram ID + Bot Code Option */}
      <div className="rounded-lg border border-border/70 bg-muted/20">
        <button
          type="button"
          onClick={() => setShowManual(!showManual)}
          className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
        >
          <span className="flex items-center gap-2">
            <Send className="w-3.5 h-3.5 text-sky-500" />
            {botUsername
              ? mode === "link"
                ? "Or link manually with Telegram ID & Bot Code"
                : "Or sign in manually with Telegram ID & Bot Code"
              : mode === "link"
              ? "Link with Telegram ID & Bot Code"
              : "Continue with Telegram ID & Bot Code"}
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
                  on Telegram first, then enter your numeric Telegram ID (e.g. from @userinfobot) to receive a 6-digit code.
                </>
              ) : (
                "Start the app's Telegram bot first, then enter your numeric Telegram ID to receive a 6-digit verification code."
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
