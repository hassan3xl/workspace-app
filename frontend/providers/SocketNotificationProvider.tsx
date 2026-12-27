"use client";

import React, { useEffect, useRef } from "react";
import { io, Socket } from "socket.io-client";
import { useAuth } from "@/contexts/AuthContext";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Bell } from "lucide-react";

const NOTIFICATION_SERVER_URL =
  process.env.NEXT_PUBLIC_NOTIFICATION_SERVER_URL ||
  "https://notification.mercanest.com.ng";

export const SocketNotificationProvider: React.FC<{
  children: React.ReactNode;
}> = ({ children }) => {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const socketRef = useRef<Socket | null>(null);

  useEffect(() => {
    if (!user) return;

    const socket = io(NOTIFICATION_SERVER_URL, {
      transports: ["websocket", "polling"],
    });
    socketRef.current = socket;

    const userEmail = (user.user?.email || "").trim().toLowerCase();
    const userName = (user.username || "").trim().toLowerCase();
    const userTgKey = user.user?.telegram_id
      ? `tg:${user.user.telegram_id}`
      : "";

    socket.on("connect", () => {
      socket.emit("subscribe", { channel: "default" });
    });

    socket.on(
      "notification",
      (data: {
        title?: string;
        body?: string;
        message?: string;
        payload?: { recipient?: string };
      }) => {
      const payload = data?.payload || {};
      const payloadRecipient = String(payload.recipient || "")
        .trim()
        .toLowerCase();

      const matchesUser =
        !payloadRecipient ||
        payloadRecipient === "all" ||
        (userEmail && payloadRecipient === userEmail) ||
        (userName && payloadRecipient === userName) ||
        (userTgKey && payloadRecipient === userTgKey);

      if (!matchesUser) {
        return;
      }

      toast(data.title || "New Notification", {
        description: data.body || data.message || "",
        duration: 6000,
        icon: <Bell className="w-4 h-4 text-primary" />,
      });

      queryClient.invalidateQueries({ queryKey: ["notifications"] });

      const customEvent = new CustomEvent("qstack:notification", {
        detail: data,
        bubbles: true,
      });
      document.dispatchEvent(customEvent);
    });

    socket.on("disconnect", () => {
      socketRef.current = null;
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [user, queryClient]);

  return <>{children}</>;
};

export default SocketNotificationProvider;
