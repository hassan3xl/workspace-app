import { apiService } from "../services/apiService";
import { AuthConnectionsType, ProfilePType } from "../types/user.types";

export const accountApi = {
  getAccount: async () => {
    const res: any = await apiService.get("/user/account/");
    return res;
  },
  getProfile: async () => {
    const res: ProfilePType = await apiService.get("/user/profile/");
    return res;
  },
  updateProfile: async (data: any) => {
    const res = await apiService.patch("/user/profile/", data);
    return res;
  },
  uploadAvatar: async (formData: FormData) => {
    const res = await apiService.patch("/user/profile/avatar/", formData);
    return res;
  },
  changePassword: async (data: any) => {
    const res = await apiService.post("/auth/password/change/", data);
    return res;
  },
  setPassword: async (data: {
    new_password1: string;
    new_password2: string;
  }) => {
    const res = await apiService.post("/auth/password/set/", data);
    return res;
  },
  deleteAccount: async () => {
    const res = await apiService.delete("/user/account/delete/");
    return res;
  },
  getConnections: async (): Promise<AuthConnectionsType> => {
    const res = await apiService.get("/auth/connections/");
    return res;
  },
  linkTelegram: async (payload: any) => {
    const res = await apiService.post("/auth/telegram/link/", payload);
    return res;
  },
  linkTelegramOtpVerify: async (payload: {
    telegram_id: number;
    otp: string;
    confirm_merge?: boolean;
  }) => {
    const res = await apiService.post("/auth/telegram/otp/verify/", payload);
    return res;
  },
  unlinkTelegram: async () => {
    const res = await apiService.post("/auth/telegram/unlink/", {});
    return res;
  },
  linkGoogle: async (payload: {
    access_token: string;
    confirm_merge?: boolean;
  }) => {
    const res = await apiService.post("/auth/google/link/", payload);
    return res;
  },
  requestEmailLink: async (email: string) => {
    const res = await apiService.post("/auth/email/link/request/", { email });
    return res;
  },
  confirmEmailLink: async (payload: {
    email: string;
    otp: string;
    password?: string;
    confirm_merge?: boolean;
  }) => {
    const res = await apiService.post("/auth/email/link/confirm/", payload);
    return res;
  },
};
