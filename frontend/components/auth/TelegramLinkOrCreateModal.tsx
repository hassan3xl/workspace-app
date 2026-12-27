"use client";

import React, { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Loader2, Link2, UserPlus, Mail, KeyRound, AlertCircle } from "lucide-react";
import { toast } from "sonner";
import { authApi } from "@/lib/api/auth.api";
import { TelegramProfilePreview } from "@/lib/types/user.types";
import { extractApiError } from "@/lib/utils/api-error";
import GoogleSignInButton from "./GoogleSignInButton";

import { SessionUserPayload } from "@/lib/utils/session";

export interface AuthResponse {
  access?: string;
  refresh?: string;
  user?: SessionUserPayload;
  linked?: boolean;
  merged?: boolean;
  created?: boolean;
  requires_linking_choice?: boolean;
  telegram_token?: string;
  telegram_profile?: TelegramProfilePreview;
}

interface TelegramLinkOrCreateModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  telegramToken: string | null;
  telegramProfile: TelegramProfilePreview | null;
  onAuthenticated: (response: AuthResponse) => Promise<void> | void;
}

export default function TelegramLinkOrCreateModal({
  open,
  onOpenChange,
  telegramToken,
  telegramProfile,
  onAuthenticated,
}: TelegramLinkOrCreateModalProps) {
  const [loadingAction, setLoadingAction] = useState<string | null>(null);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Password link state
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  // OTP link state (great for Google-only users without a password)
  const [otpEmail, setOtpEmail] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState("");

  if (!telegramToken || !telegramProfile) return null;

  const displayName =
    [telegramProfile.first_name, telegramProfile.last_name]
      .filter(Boolean)
      .join(" ") ||
    (telegramProfile.username ? `@${telegramProfile.username}` : `TG #${telegramProfile.telegram_id}`);

  const handleCreateOnly = async () => {
    setErrorMsg(null);
    setLoadingAction("create");
    try {
      const res = await authApi.telegramComplete({
        telegram_token: telegramToken,
        action: "create",
      });
      await onAuthenticated(res);
    } catch (err: unknown) {
      setErrorMsg(extractApiError(err));
    } finally {
      setLoadingAction(null);
    }
  };

  const handleLinkPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setLoadingAction("password");
    try {
      const res = await authApi.telegramComplete({
        telegram_token: telegramToken,
        action: "link_password",
        email,
        password,
      });
      toast.success("Telegram linked to your existing account!");
      await onAuthenticated(res);
    } catch (err: unknown) {
      setErrorMsg(extractApiError(err));
    } finally {
      setLoadingAction(null);
    }
  };

  const handleLinkGoogleToken = async (accessToken: string) => {
    setErrorMsg(null);
    setLoadingAction("google");
    try {
      const res = await authApi.telegramComplete({
        telegram_token: telegramToken,
        action: "link_google",
        access_token: accessToken,
      });
      toast.success("Telegram linked with your Google account!");
      await onAuthenticated(res);
    } catch (err: unknown) {
      setErrorMsg(extractApiError(err));
    } finally {
      setLoadingAction(null);
    }
  };

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setLoadingAction("otp_req");
    try {
      await authApi.telegramComplete({
        telegram_token: telegramToken,
        action: "link_otp_request",
        email: otpEmail,
      });
      setOtpSent(true);
      toast.success("Verification code sent to your email!");
    } catch (err: unknown) {
      setErrorMsg(extractApiError(err));
    } finally {
      setLoadingAction(null);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setLoadingAction("otp_verify");
    try {
      const res = await authApi.telegramComplete({
        telegram_token: telegramToken,
        action: "link_otp_verify",
        email: otpEmail,
        otp: otpCode,
      });
      toast.success("Telegram linked to your existing account!");
      await onAuthenticated(res);
    } catch (err: unknown) {
      setErrorMsg(extractApiError(err));
    } finally {
      setLoadingAction(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[calc(100vw-2rem)] sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg">
            Complete Telegram Sign-In
          </DialogTitle>
          <DialogDescription className="text-xs sm:text-sm">
            Avoid duplicate accounts by linking to an existing account, or create a new Telegram-only account.
          </DialogDescription>
        </DialogHeader>

        {/* Telegram Identity Preview */}
        <div className="flex items-center justify-between gap-3 p-3 rounded-lg border border-sky-500/30 bg-sky-500/5">
          <div className="min-w-0">
            <p className="text-sm font-semibold truncate">{displayName}</p>
            <p className="text-xs text-muted-foreground truncate">
              {telegramProfile.username ? `@${telegramProfile.username} • ` : ""}
              TG ID: {telegramProfile.telegram_id}
            </p>
          </div>
          <Badge variant="outline" className="text-[10px] border-sky-500/30 text-sky-600 dark:text-sky-400 shrink-0">
            Verified
          </Badge>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-lg bg-destructive/10 border border-destructive/30 text-destructive text-xs flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Option 1: New Account with Telegram Only */}
        <div className="space-y-2">
          <Button
            type="button"
            className="w-full gap-2"
            onClick={handleCreateOnly}
            disabled={loadingAction !== null || googleLoading}
          >
            {loadingAction === "create" ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <UserPlus className="w-4 h-4" />
            )}
            I&apos;m new — Continue with Telegram only
          </Button>
        </div>

        <div className="relative py-1">
          <div className="absolute inset-0 flex items-center">
            <Separator />
          </div>
          <div className="relative flex justify-center text-[11px] uppercase">
            <span className="bg-background px-2 text-muted-foreground flex items-center gap-1">
              <Link2 className="w-3 h-3" /> Or link to existing account
            </span>
          </div>
        </div>

        {/* Option 2: Link to Existing Account */}
        <Tabs defaultValue="google" className="w-full">
          <TabsList className="grid w-full grid-cols-3 h-9">
            <TabsTrigger value="google" className="text-xs">
              Google
            </TabsTrigger>
            <TabsTrigger value="password" className="text-xs">
              Email &amp; Password
            </TabsTrigger>
            <TabsTrigger value="otp" className="text-xs">
              Email Code
            </TabsTrigger>
          </TabsList>

          <TabsContent value="google" className="space-y-3 pt-3">
            <p className="text-xs text-muted-foreground">
              Sign in with Google to automatically connect your Telegram ID to your existing Google account.
            </p>
            <GoogleSignInButton
              isLoading={googleLoading || loadingAction === "google"}
              setIsLoading={setGoogleLoading}
              text="Link with Google"
              onAccessToken={handleLinkGoogleToken}
              disabled={loadingAction !== null}
            />
          </TabsContent>

          <TabsContent value="password" className="pt-3">
            <form onSubmit={handleLinkPassword} className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="link-email" className="text-xs">
                  Existing Account Email
                </Label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-muted-foreground absolute left-3 top-2.5" />
                  <Input
                    id="link-email"
                    type="email"
                    required
                    placeholder="name@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="pl-9 h-9 text-sm"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <Label htmlFor="link-password" className="text-xs">
                  Password
                </Label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-muted-foreground absolute left-3 top-2.5" />
                  <Input
                    id="link-password"
                    type="password"
                    required
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="pl-9 h-9 text-sm"
                  />
                </div>
              </div>
              <Button
                type="submit"
                variant="secondary"
                className="w-full text-xs h-9"
                disabled={loadingAction !== null}
              >
                {loadingAction === "password" && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />
                )}
                Verify &amp; Link Account
              </Button>
            </form>
          </TabsContent>

          <TabsContent value="otp" className="pt-3">
            {!otpSent ? (
              <form onSubmit={handleRequestOtp} className="space-y-3">
                <p className="text-xs text-muted-foreground">
                  No password set? Enter your account email and we&apos;ll send a 6-digit verification code.
                </p>
                <div className="space-y-1">
                  <Label htmlFor="otp-link-email" className="text-xs">
                    Account Email
                  </Label>
                  <Input
                    id="otp-link-email"
                    type="email"
                    required
                    placeholder="name@example.com"
                    value={otpEmail}
                    onChange={(e) => setOtpEmail(e.target.value)}
                    className="h-9 text-sm"
                  />
                </div>
                <Button
                  type="submit"
                  variant="secondary"
                  className="w-full text-xs h-9"
                  disabled={loadingAction !== null}
                >
                  {loadingAction === "otp_req" && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />
                  )}
                  Send Verification Code
                </Button>
              </form>
            ) : (
              <form onSubmit={handleVerifyOtp} className="space-y-3">
                <p className="text-xs text-muted-foreground">
                  Enter the 6-digit code sent to <span className="font-medium text-foreground">{otpEmail}</span>.
                </p>
                <div className="space-y-1">
                  <Label htmlFor="otp-link-code" className="text-xs">
                    6-Digit Code
                  </Label>
                  <Input
                    id="otp-link-code"
                    type="text"
                    required
                    maxLength={6}
                    placeholder="123456"
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value)}
                    className="h-9 text-sm tracking-widest"
                  />
                </div>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="text-xs h-9"
                    onClick={() => setOtpSent(false)}
                  >
                    Back
                  </Button>
                  <Button
                    type="submit"
                    variant="secondary"
                    className="flex-1 text-xs h-9"
                    disabled={loadingAction !== null}
                  >
                    {loadingAction === "otp_verify" && (
                      <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />
                    )}
                    Verify &amp; Link Telegram
                  </Button>
                </div>
              </form>
            )}
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
