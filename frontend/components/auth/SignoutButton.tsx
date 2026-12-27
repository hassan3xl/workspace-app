"use client";

import React from "react";
import { LogOut } from "lucide-react";
import { clearAuthSession } from "@/lib/utils/session";
import { cn } from "@/lib/utils";

type SignoutButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement>;

const SignoutButton: React.FC<SignoutButtonProps> = ({ className, ...props }) => {
  const handleSignOut = async (e: React.MouseEvent<HTMLButtonElement>) => {
    if (props.onClick) {
      props.onClick(e);
    }
    await clearAuthSession();
    window.location.href = "/auth/signin";
  };

  return (
    <button
      {...props}
      onClick={handleSignOut}
      className={cn("flex items-center gap-2", className)}
    >
      <LogOut className="h-4 w-4" />
      Sign Out
    </button>
  );
};

export default SignoutButton;
