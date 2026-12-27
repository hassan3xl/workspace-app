"use client";

import React, { useState } from "react";
import {
  Lock,
  Shield,
  Smartphone,
  Laptop,
  Loader2,
  Eye,
  EyeOff,
  Download,
  ShieldAlert,
  Trash2,
  AlertTriangle,
  Link2,
  Send,
  Mail,
  Unlink,
  CheckCircle2,
  GitMerge,
} from "lucide-react";
import { useForm } from "react-hook-form";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";
import {
  useChangePassword,
  useGetConnections,
  useSetPassword,
} from "@/lib/hooks/account.hook";
import { accountApi } from "@/lib/api/account.api";
import { extractApiError } from "@/lib/utils/api-error";
import { clearAuthSession, persistAuthSession } from "@/lib/utils/session";
import { ProfilePType } from "@/lib/types/user.types";
import GoogleSignInButton from "@/components/auth/GoogleSignInButton";
import TelegramSignInButton from "@/components/auth/TelegramSignInButton";

interface ProfileSecurityTabProps {
  profile: ProfilePType | undefined | null;
}

type MergePromptState = {
  providerLabel: string;
  error: string;
  existingAccount: {
    id?: string;
    email?: string | null;
    username?: string | null;
    telegram_id?: number | null;
    telegram_username?: string | null;
  };
  onConfirm: () => Promise<void>;
} | null;

export const ProfileSecurityTab: React.FC<ProfileSecurityTabProps> = ({
  profile,
}) => {
  const queryClient = useQueryClient();
  const changePasswordMutation = useChangePassword();
  const setPasswordMutation = useSetPassword();
  const { data: connections, refetch: refetchConnections } = useGetConnections();

  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [twoFactorEnabled, setTwoFactorEnabled] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [confirmUsername, setConfirmUsername] = useState("");
  const [deleting, setDeleting] = useState(false);

  // Connected accounts states
  const [googleLinking, setGoogleLinking] = useState(false);
  const [unlinkingTg, setUnlinkingTg] = useState(false);
  const [mergePrompt, setMergePrompt] = useState<MergePromptState>(null);
  const [merging, setMerging] = useState(false);

  // Email link modal states
  const [emailLinkOpen, setEmailLinkOpen] = useState(false);
  const [linkEmail, setLinkEmail] = useState("");
  const [linkEmailOtpSent, setLinkEmailOtpSent] = useState(false);
  const [linkEmailExistsElsewhere, setLinkEmailExistsElsewhere] = useState(false);
  const [linkEmailOtp, setLinkEmailOtp] = useState("");
  const [linkEmailPassword, setLinkEmailPassword] = useState("");
  const [linkEmailLoading, setLinkEmailLoading] = useState(false);

  // Set password form (for Telegram/Google-only users with email but no password)
  const [setPwd1, setSetPwd1] = useState("");
  const [setPwd2, setSetPwd2] = useState("");

  const {
    register,
    handleSubmit,
    watch,
    reset,
    formState: { errors },
  } = useForm({
    defaultValues: {
      current_password: "",
      new_password1: "",
      new_password2: "",
    },
  });

  const newPasswordVal = watch("new_password1");

  const effectiveEmail = connections?.email ?? profile?.user?.email ?? null;
  const effectiveTgId = connections?.telegram_id ?? profile?.user?.telegram_id ?? null;
  const effectiveTgUsername =
    connections?.telegram_username ?? profile?.user?.telegram_username ?? null;
  const hasPassword =
    connections?.has_password ?? profile?.user?.has_password ?? true;
  const googleConnected =
    connections?.google_connected ?? profile?.user?.google_connected ?? false;
  const canUnlinkTelegram =
    googleConnected || (Boolean(effectiveEmail) && hasPassword);

  const refreshAllAuthData = async (res?: any) => {
    if (res?.access && res?.user) {
      await persistAuthSession(res.user, res.access, res.refresh ?? null);
    }
    await Promise.all([
      refetchConnections(),
      queryClient.invalidateQueries({ queryKey: ["profile"] }),
      queryClient.invalidateQueries({ queryKey: ["account"] }),
      queryClient.invalidateQueries({ queryKey: ["workspaces"] }),
    ]);
  };

  const handleLinkGoogleToken = async (accessToken: string) => {
    try {
      const res = await accountApi.linkGoogle({ access_token: accessToken });
      toast.success("Google account linked!");
      await refreshAllAuthData(res);
    } catch (err: any) {
      if (err?.status === 409 && err?.data?.can_merge) {
        setMergePrompt({
          providerLabel: "Google account",
          error: err.data.error,
          existingAccount: err.data.existing_account || {},
          onConfirm: async () => {
            const mergeRes = await accountApi.linkGoogle({
              access_token: accessToken,
              confirm_merge: true,
            });
            toast.success("Accounts merged and Google linked!");
            await refreshAllAuthData(mergeRes);
          },
        });
      } else {
        toast.error("Could not link Google account", {
          description: extractApiError(err),
        });
      }
    }
  };

  const handleUnlinkTelegram = async () => {
    setUnlinkingTg(true);
    try {
      await accountApi.unlinkTelegram();
      toast.success("Telegram account unlinked.");
      await refreshAllAuthData();
    } catch (err: any) {
      toast.error(extractApiError(err));
    } finally {
      setUnlinkingTg(false);
    }
  };

  const handleTelegramMergeConflict = (conflict: {
    error: string;
    existing_account: any;
    retryPayload: any;
    kind: "widget" | "otp";
  }) => {
    setMergePrompt({
      providerLabel: "Telegram account",
      error: conflict.error,
      existingAccount: conflict.existing_account || {},
      onConfirm: async () => {
        const res =
          conflict.kind === "otp"
            ? await accountApi.linkTelegramOtpVerify({
                ...conflict.retryPayload,
                confirm_merge: true,
              })
            : await accountApi.linkTelegram({
                ...conflict.retryPayload,
                confirm_merge: true,
              });
        toast.success("Accounts merged and Telegram linked!");
        await refreshAllAuthData(res);
      },
    });
  };

  const handleRequestEmailLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setLinkEmailLoading(true);
    try {
      const res = await accountApi.requestEmailLink(linkEmail.trim());
      setLinkEmailExistsElsewhere(Boolean(res?.email_exists_on_other_account));
      setLinkEmailOtpSent(true);
      toast.success("Verification code sent to your email!");
    } catch (err: any) {
      toast.error(extractApiError(err));
    } finally {
      setLinkEmailLoading(false);
    }
  };

  const handleConfirmEmailLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setLinkEmailLoading(true);
    try {
      const res = await accountApi.confirmEmailLink({
        email: linkEmail.trim(),
        otp: linkEmailOtp.trim(),
        password: linkEmailPassword || undefined,
        confirm_merge: linkEmailExistsElsewhere,
      });
      toast.success(
        res?.merged
          ? "Accounts merged! Email and Telegram are now linked."
          : "Email & password linked to your account!"
      );
      setEmailLinkOpen(false);
      setLinkEmail("");
      setLinkEmailOtp("");
      setLinkEmailPassword("");
      setLinkEmailOtpSent(false);
      await refreshAllAuthData(res);
    } catch (err: any) {
      if (err?.status === 409 && err?.data?.can_merge) {
        setEmailLinkOpen(false);
        setMergePrompt({
          providerLabel: "Email account",
          error: err.data.error,
          existingAccount: err.data.existing_account || {},
          onConfirm: async () => {
            const mergeRes = await accountApi.confirmEmailLink({
              email: linkEmail.trim(),
              otp: linkEmailOtp.trim(),
              confirm_merge: true,
            });
            toast.success("Accounts merged successfully!");
            await refreshAllAuthData(mergeRes);
          },
        });
      } else {
        toast.error(extractApiError(err));
      }
    } finally {
      setLinkEmailLoading(false);
    }
  };

  const handleConfirmMerge = async () => {
    if (!mergePrompt) return;
    setMerging(true);
    try {
      await mergePrompt.onConfirm();
      setMergePrompt(null);
    } catch (err: any) {
      toast.error("Account merge failed", {
        description: extractApiError(err),
      });
    } finally {
      setMerging(false);
    }
  };

  const onSubmitPassword = async (data: any) => {
    try {
      await changePasswordMutation.mutateAsync({
        old_password: data.current_password,
        new_password1: data.new_password1,
        new_password2: data.new_password2,
      });
      reset();
    } catch (error: any) {
      toast.error(extractApiError(error));
    }
  };

  const onSubmitSetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!setPwd1 || setPwd1 !== setPwd2) {
      toast.error("Passwords must match.");
      return;
    }
    try {
      await setPasswordMutation.mutateAsync({
        new_password1: setPwd1,
        new_password2: setPwd2,
      });
      setSetPwd1("");
      setSetPwd2("");
      await refreshAllAuthData();
    } catch (err: any) {
      toast.error(extractApiError(err));
    }
  };

  const handleExportData = () => {
    const dataStr =
      "data:text/json;charset=utf-8," +
      encodeURIComponent(JSON.stringify(profile, null, 2));
    const downloadAnchor = document.createElement("a");
    downloadAnchor.setAttribute("href", dataStr);
    downloadAnchor.setAttribute(
      "download",
      `profile-data-${profile?.username || "user"}.json`
    );
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
    toast.success("Profile data exported!");
  };

  const handleDeleteAccount = async () => {
    if (
      confirmUsername !== profile?.username &&
      confirmUsername !== "delete"
    ) {
      toast.error("Confirmation text does not match");
      return;
    }
    setDeleting(true);
    try {
      await accountApi.deleteAccount();
      await clearAuthSession();
      toast.success("Your account has been permanently deleted.");
      setDeleteOpen(false);
      window.location.href = "/auth/signin";
    } catch (err: any) {
      toast.error(extractApiError(err));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6 animate-in fade-in duration-300 w-full min-w-0">
      {/* Connected Accounts & Sign-In Methods */}
      <Card className="border-border w-full min-w-0">
        <CardHeader className="pb-2 sm:pb-4">
          <CardTitle className="text-base sm:text-lg font-semibold flex items-center gap-2">
            <Link2 className="w-4 h-4 sm:w-5 sm:h-5 text-primary shrink-0" />
            Connected Accounts &amp; Sign-In Methods
          </CardTitle>
          <CardDescription className="text-xs sm:text-sm">
            Link Telegram, Google, and Email to the same account so you can sign in with any method without creating duplicate accounts.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Telegram Connection */}
          <div className="p-3.5 rounded-lg border border-border bg-accent/20 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="p-2 rounded-md bg-sky-500/15 text-sky-600 dark:text-sky-400 shrink-0">
                  <Send className="w-4 h-4" />
                </div>
                <div className="space-y-0.5 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="text-xs sm:text-sm font-semibold">Telegram</h4>
                    <Badge
                      variant={effectiveTgId ? "default" : "outline"}
                      className={`text-[10px] ${
                        effectiveTgId
                          ? "bg-sky-600 text-white"
                          : "text-muted-foreground"
                      }`}
                    >
                      {effectiveTgId ? "Connected" : "Not Linked"}
                    </Badge>
                  </div>
                  <p className="text-[11px] sm:text-xs text-muted-foreground truncate">
                    {effectiveTgId
                      ? effectiveTgUsername
                        ? `Linked as @${effectiveTgUsername} (ID: ${effectiveTgId})`
                        : `Linked Telegram ID: ${effectiveTgId}`
                      : "Sign in instantly with Telegram or link it to your current account."}
                  </p>
                </div>
              </div>

              {effectiveTgId && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={unlinkingTg || !canUnlinkTelegram}
                  onClick={handleUnlinkTelegram}
                  title={
                    canUnlinkTelegram
                      ? "Unlink Telegram"
                      : "Link an email & password or Google account before unlinking Telegram"
                  }
                  className="text-xs gap-1.5 h-8 self-end sm:self-auto shrink-0"
                >
                  {unlinkingTg ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Unlink className="w-3.5 h-3.5" />
                  )}
                  Unlink
                </Button>
              )}
            </div>

            {!effectiveTgId && (
              <TelegramSignInButton
                mode="link"
                onLinked={(res) => refreshAllAuthData(res)}
                onMergeConflict={handleTelegramMergeConflict}
              />
            )}
          </div>

          {/* Google Connection */}
          <div className="p-3.5 rounded-lg border border-border bg-accent/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="p-2 rounded-md bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 shrink-0">
                <CheckCircle2 className="w-4 h-4" />
              </div>
              <div className="space-y-0.5 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h4 className="text-xs sm:text-sm font-semibold">Google</h4>
                  <Badge
                    variant={googleConnected ? "default" : "outline"}
                    className={`text-[10px] ${
                      googleConnected
                        ? "bg-emerald-600 text-white"
                        : "text-muted-foreground"
                    }`}
                  >
                    {googleConnected ? "Connected" : "Not Linked"}
                  </Badge>
                </div>
                <p className="text-[11px] sm:text-xs text-muted-foreground truncate">
                  {googleConnected
                    ? connections?.google_email || effectiveEmail || "Google OAuth active"
                    : "Connect Google for one-click sign-in or merge an existing Google account."}
                </p>
              </div>
            </div>

            {!googleConnected && (
              <div className="w-full sm:w-52 shrink-0">
                <GoogleSignInButton
                  isLoading={googleLinking}
                  setIsLoading={setGoogleLinking}
                  text="Link Google"
                  onAccessToken={handleLinkGoogleToken}
                />
              </div>
            )}
          </div>

          {/* Email Connection */}
          <div className="p-3.5 rounded-lg border border-border bg-accent/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="p-2 rounded-md bg-primary/10 text-primary shrink-0">
                <Mail className="w-4 h-4" />
              </div>
              <div className="space-y-0.5 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h4 className="text-xs sm:text-sm font-semibold">
                    Email &amp; Password
                  </h4>
                  <Badge
                    variant={effectiveEmail ? "default" : "outline"}
                    className={`text-[10px] ${
                      effectiveEmail
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground"
                    }`}
                  >
                    {effectiveEmail ? "Connected" : "Not Linked"}
                  </Badge>
                </div>
                <p className="text-[11px] sm:text-xs text-muted-foreground truncate">
                  {effectiveEmail
                    ? `${effectiveEmail}${hasPassword ? " • Password enabled" : " • No password set"}`
                    : "Add an email & password, or merge with an existing email account."}
                </p>
              </div>
            </div>

            {!effectiveEmail && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setEmailLinkOpen(true)}
                className="text-xs h-8 shrink-0 self-end sm:self-auto"
              >
                Link Email
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Password Card */}
      <Card className="border-border w-full min-w-0">
        <CardHeader className="pb-2 sm:pb-4">
          <CardTitle className="text-base sm:text-lg font-semibold flex items-center gap-2">
            <Lock className="w-4 h-4 sm:w-5 sm:h-5 text-primary shrink-0" />{" "}
            {hasPassword ? "Password" : "Set Account Password"}
          </CardTitle>
          <CardDescription className="text-xs sm:text-sm">
            {hasPassword
              ? "Use a strong password to protect your account."
              : effectiveEmail
              ? "You signed in with a social provider. Optionally set a password for email login."
              : "Link an email address above to enable email & password sign-in."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!effectiveEmail ? (
            <p className="text-xs text-muted-foreground">
              No email is linked to this Telegram-only account yet. Use &ldquo;Link Email&rdquo; above to add an email and password.
            </p>
          ) : !hasPassword ? (
            <form onSubmit={onSubmitSetPassword} className="space-y-3 sm:space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="set_password1" className="text-xs">
                    New Password
                  </Label>
                  <Input
                    id="set_password1"
                    type="password"
                    required
                    minLength={8}
                    placeholder="••••••••"
                    value={setPwd1}
                    onChange={(e) => setSetPwd1(e.target.value)}
                    className="bg-background h-9 text-sm"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="set_password2" className="text-xs">
                    Confirm Password
                  </Label>
                  <Input
                    id="set_password2"
                    type="password"
                    required
                    minLength={8}
                    placeholder="••••••••"
                    value={setPwd2}
                    onChange={(e) => setSetPwd2(e.target.value)}
                    className="bg-background h-9 text-sm"
                  />
                </div>
              </div>
              <div className="flex justify-end pt-2">
                <Button
                  type="submit"
                  disabled={setPasswordMutation.isPending}
                  className="bg-primary hover:bg-primary/90 text-primary-foreground gap-2 text-xs h-8 sm:h-9"
                >
                  {setPasswordMutation.isPending && (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  )}
                  Set Password
                </Button>
              </div>
            </form>
          ) : (
            <form
              onSubmit={handleSubmit(onSubmitPassword)}
              className="space-y-3 sm:space-y-4"
            >
              <div className="space-y-1.5">
                <Label htmlFor="current_password" className="text-xs">
                  Current Password
                </Label>
                <div className="relative">
                  <Input
                    id="current_password"
                    type={showCurrent ? "text" : "password"}
                    placeholder="••••••••"
                    className="pr-10 bg-background h-9 text-sm"
                    {...register("current_password", {
                      required: "Required",
                    })}
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrent(!showCurrent)}
                    className="absolute right-3 top-2.5 text-muted-foreground hover:text-foreground"
                  >
                    {showCurrent ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
                {errors.current_password && (
                  <p className="text-[10px] sm:text-xs text-destructive">
                    {String(errors.current_password.message)}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="new_password1" className="text-xs">
                    New Password
                  </Label>
                  <div className="relative">
                    <Input
                      id="new_password1"
                      type={showNew ? "text" : "password"}
                      placeholder="••••••••"
                      className="pr-10 bg-background h-9 text-sm"
                      {...register("new_password1", {
                        required: "Required",
                        minLength: { value: 8, message: "Min 8 characters" },
                      })}
                    />
                    <button
                      type="button"
                      onClick={() => setShowNew(!showNew)}
                      className="absolute right-3 top-2.5 text-muted-foreground hover:text-foreground"
                    >
                      {showNew ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                  {errors.new_password1 && (
                    <p className="text-[10px] sm:text-xs text-destructive">
                      {String(errors.new_password1.message)}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="new_password2" className="text-xs">
                    Confirm Password
                  </Label>
                  <Input
                    id="new_password2"
                    type="password"
                    placeholder="••••••••"
                    className="bg-background h-9 text-sm"
                    {...register("new_password2", {
                      required: "Required",
                      validate: (val) =>
                        val === newPasswordVal || "Passwords don't match",
                    })}
                  />
                  {errors.new_password2 && (
                    <p className="text-[10px] sm:text-xs text-destructive">
                      {String(errors.new_password2.message)}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <Button
                  type="submit"
                  disabled={changePasswordMutation.isPending}
                  className="bg-primary hover:bg-primary/90 text-primary-foreground gap-2 text-xs h-8 sm:h-9"
                >
                  {changePasswordMutation.isPending && (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  )}
                  Update Password
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>

      {/* 2FA Card */}
      <Card className="border-border w-full min-w-0">
        <CardHeader className="pb-2 sm:pb-4">
          <div className="flex items-start sm:items-center justify-between gap-2 flex-col sm:flex-row">
            <div>
              <CardTitle className="text-base sm:text-lg font-semibold flex items-center gap-2">
                <Shield className="w-4 h-4 sm:w-5 sm:h-5 text-indigo-500 shrink-0" />{" "}
                Two-Factor Auth
              </CardTitle>
              <CardDescription className="text-xs sm:text-sm">
                Add an extra security layer.
              </CardDescription>
            </div>
            <Badge
              variant={twoFactorEnabled ? "default" : "outline"}
              className={`shrink-0 text-[10px] sm:text-xs ${
                twoFactorEnabled
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground"
              }`}
            >
              {twoFactorEnabled ? "Enabled" : "Disabled"}
            </Badge>
          </div>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between p-3 sm:p-4 rounded-lg border border-border bg-accent/20 gap-3">
            <div className="flex items-start gap-2 sm:gap-3 min-w-0">
              <div className="p-2 rounded-md bg-indigo-500/10 text-indigo-500 shrink-0">
                <Smartphone className="w-4 h-4" />
              </div>
              <div className="space-y-0.5 min-w-0">
                <h4 className="text-xs sm:text-sm font-semibold">
                  Authenticator App
                </h4>
                <p className="text-[10px] sm:text-xs text-muted-foreground">
                  Use Google Authenticator or 1Password.
                </p>
              </div>
            </div>
            <Button
              variant={twoFactorEnabled ? "destructive" : "outline"}
              size="sm"
              className="text-[10px] sm:text-xs self-end sm:self-auto h-7 sm:h-8 shrink-0"
              onClick={() => {
                setTwoFactorEnabled(!twoFactorEnabled);
                toast.info(
                  twoFactorEnabled ? "2FA disabled." : "2FA enabled!"
                );
              }}
            >
              {twoFactorEnabled ? "Disable" : "Set Up 2FA"}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Active Sessions */}
      <Card className="border-border w-full min-w-0">
        <CardHeader className="pb-2 sm:pb-4">
          <CardTitle className="text-base sm:text-lg font-semibold flex items-center gap-2">
            <Laptop className="w-4 h-4 sm:w-5 sm:h-5 text-primary shrink-0" />{" "}
            Active Sessions
          </CardTitle>
          <CardDescription className="text-xs sm:text-sm">
            Devices logged into your account.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex items-center justify-between p-3 rounded-lg border border-primary/30 bg-primary/5">
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              <div className="p-1.5 sm:p-2 rounded-md bg-primary/20 text-primary shrink-0">
                <Laptop className="w-4 h-4" />
              </div>
              <div className="space-y-0.5 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs sm:text-sm font-semibold">
                    Web Browser
                  </span>
                  <Badge
                    variant="outline"
                    className="text-[10px] bg-primary/15 border-primary/25 text-primary"
                  >
                    Current
                  </Badge>
                </div>
                <p className="text-[10px] sm:text-xs text-muted-foreground">
                  Active now
                </p>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Separator before danger section */}
      <Separator />

      {/* Export Data */}
      <Card className="border-border w-full min-w-0">
        <CardHeader className="pb-2 sm:pb-4">
          <CardTitle className="text-base sm:text-lg font-semibold flex items-center gap-2">
            <Download className="w-4 h-4 sm:w-5 sm:h-5 text-indigo-500 shrink-0" />{" "}
            Export Data
          </CardTitle>
          <CardDescription className="text-xs sm:text-sm">
            Download your profile info as JSON.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-3 rounded-lg border border-border bg-card">
            <div className="space-y-0.5 min-w-0">
              <p className="text-xs sm:text-sm font-medium">Download Archive</p>
              <p className="text-[10px] sm:text-xs text-muted-foreground">
                Export profile, workspace list, and settings.
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={handleExportData}
              className="gap-1.5 text-[10px] sm:text-xs h-7 sm:h-8 shrink-0"
            >
              <Download className="w-3 h-3" /> Export JSON
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Danger Zone */}
      <Card className="border-destructive/30 bg-destructive/5 overflow-hidden w-full min-w-0">
        <CardHeader className="pb-2 sm:pb-4">
          <div className="flex items-center gap-2 text-destructive">
            <ShieldAlert className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
            <CardTitle className="text-base sm:text-lg font-semibold">
              Danger Zone
            </CardTitle>
          </div>
          <CardDescription className="text-destructive/80 text-xs sm:text-sm">
            Irreversible account actions.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between rounded-lg border border-destructive/30 bg-background p-3 gap-3">
            <div className="space-y-0.5 min-w-0">
              <p className="text-xs sm:text-sm font-semibold">Delete Account</p>
              <p className="text-[10px] sm:text-xs text-muted-foreground">
                Permanently delete your account and all data.
              </p>
            </div>
            <Button
              variant="destructive"
              size="sm"
              className="text-[10px] sm:text-xs gap-1.5 h-7 sm:h-8 shrink-0"
              onClick={() => setDeleteOpen(true)}
            >
              <Trash2 className="w-3 h-3" /> Delete Account
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Link Email & Password Dialog */}
      <Dialog open={emailLinkOpen} onOpenChange={setEmailLinkOpen}>
        <DialogContent className="max-w-[calc(100vw-2rem)] sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base">
              Link Email &amp; Password
            </DialogTitle>
            <DialogDescription className="text-xs">
              Verify your email with a 6-digit code. If an account with this email already exists, we&apos;ll merge your accounts to prevent duplicates.
            </DialogDescription>
          </DialogHeader>

          {!linkEmailOtpSent ? (
            <form onSubmit={handleRequestEmailLink} className="space-y-3 py-1">
              <div className="space-y-1">
                <Label htmlFor="link_email_input" className="text-xs">
                  Email Address
                </Label>
                <Input
                  id="link_email_input"
                  type="email"
                  required
                  placeholder="name@example.com"
                  value={linkEmail}
                  onChange={(e) => setLinkEmail(e.target.value)}
                  className="h-9 text-sm"
                />
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setEmailLinkOpen(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={linkEmailLoading}>
                  {linkEmailLoading && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />
                  )}
                  Send Verification Code
                </Button>
              </DialogFooter>
            </form>
          ) : (
            <form onSubmit={handleConfirmEmailLink} className="space-y-3 py-1">
              {linkEmailExistsElsewhere && (
                <div className="p-2.5 rounded-md bg-amber-500/10 border border-amber-500/30 text-xs text-amber-700 dark:text-amber-300">
                  An account with <strong>{linkEmail}</strong> already exists. Verifying this code will merge your current Telegram account into it so there are no duplicate accounts.
                </div>
              )}
              <div className="space-y-1">
                <Label htmlFor="link_email_otp" className="text-xs">
                  6-Digit Code sent to {linkEmail}
                </Label>
                <Input
                  id="link_email_otp"
                  type="text"
                  required
                  maxLength={6}
                  placeholder="123456"
                  value={linkEmailOtp}
                  onChange={(e) => setLinkEmailOtp(e.target.value)}
                  className="h-9 text-sm tracking-widest"
                />
              </div>
              {!linkEmailExistsElsewhere && (
                <div className="space-y-1">
                  <Label htmlFor="link_email_pwd" className="text-xs">
                    Password for Email Login
                  </Label>
                  <Input
                    id="link_email_pwd"
                    type="password"
                    required
                    minLength={8}
                    placeholder="Min 8 characters"
                    value={linkEmailPassword}
                    onChange={(e) => setLinkEmailPassword(e.target.value)}
                    className="h-9 text-sm"
                  />
                </div>
              )}
              <DialogFooter className="gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setLinkEmailOtpSent(false)}
                >
                  Back
                </Button>
                <Button type="submit" size="sm" disabled={linkEmailLoading}>
                  {linkEmailLoading && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />
                  )}
                  {linkEmailExistsElsewhere ? "Verify & Merge" : "Verify & Link"}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Duplicate Account Merge Confirmation Dialog */}
      <Dialog
        open={!!mergePrompt}
        onOpenChange={(open) => {
          if (!open) setMergePrompt(null);
        }}
      >
        <DialogContent className="max-w-[calc(100vw-2rem)] sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <GitMerge className="w-4 h-4 text-primary" /> Merge Duplicate Account?
            </DialogTitle>
            <DialogDescription className="text-xs">
              {mergePrompt?.error}
            </DialogDescription>
          </DialogHeader>
          {mergePrompt?.existingAccount && (
            <div className="p-3 rounded-lg border border-border bg-muted/30 text-xs space-y-1">
              <p className="font-semibold text-foreground">Existing Account Found:</p>
              {mergePrompt.existingAccount.email && (
                <p>Email: {mergePrompt.existingAccount.email}</p>
              )}
              {mergePrompt.existingAccount.username && (
                <p>Username: @{mergePrompt.existingAccount.username}</p>
              )}
              {mergePrompt.existingAccount.telegram_id && (
                <p>
                  Telegram:{" "}
                  {mergePrompt.existingAccount.telegram_username
                    ? `@${mergePrompt.existingAccount.telegram_username}`
                    : `ID ${mergePrompt.existingAccount.telegram_id}`}
                </p>
              )}
              <p className="text-muted-foreground pt-1">
                All workspaces, memberships, tasks, and auth providers will be combined into one account.
              </p>
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setMergePrompt(null)}
              disabled={merging}
            >
              Cancel
            </Button>
            <Button size="sm" onClick={handleConfirmMerge} disabled={merging}>
              {merging && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />}
              Merge Accounts
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent className="max-w-[calc(100vw-2rem)] sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive text-sm sm:text-base">
              <AlertTriangle className="w-4 h-4 sm:w-5 sm:h-5" /> Are you
              sure?
            </DialogTitle>
            <DialogDescription className="text-[10px] sm:text-xs">
              This cannot be undone. Type{" "}
              <span className="font-bold text-foreground">
                {profile?.username || "delete"}
              </span>{" "}
              to confirm:
            </DialogDescription>
          </DialogHeader>
          <div className="py-2">
            <Input
              value={confirmUsername}
              onChange={(e) => setConfirmUsername(e.target.value)}
              placeholder={`Type "${profile?.username || "delete"}"`}
              className="text-sm h-9"
            />
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setDeleteOpen(false)}
              className="h-8 text-xs"
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={
                deleting ||
                (confirmUsername !== profile?.username &&
                  confirmUsername !== "delete")
              }
              onClick={handleDeleteAccount}
              className="gap-1.5 h-8 text-xs"
            >
              {deleting && <Loader2 className="w-3 h-3 animate-spin" />}
              Confirm Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
