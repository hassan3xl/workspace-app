import { apiService } from "../services/apiService";

export const authApi = {
  signIn: async (signinData: any) => {
    const res = await apiService.postWithoutToken("/auth/login/", signinData);
    return res;
  },
  signUp: async (signupData: any) => {
    const res = await apiService.postWithoutToken(
      "/auth/registration/",
      signupData
    );
    return res;
  },
  getTelegramConfig: async () => {
    const res = await apiService.getWithoutToken("/auth/telegram/config/");
    return res;
  },
  telegramLogin: async (payload: any) => {
    const res = await apiService.postWithoutToken("/auth/telegram/", payload);
    return res;
  },
  telegramComplete: async (payload: any) => {
    const res = await apiService.postWithoutToken(
      "/auth/telegram/complete/",
      payload
    );
    return res;
  },
  telegramOtpRequest: async (telegramId: number) => {
    const res = await apiService.postWithoutToken(
      "/auth/telegram/otp/request/",
      { telegram_id: telegramId }
    );
    return res;
  },
  telegramOtpVerify: async (payload: {
    telegram_id: number;
    otp: string;
    create_if_missing?: boolean;
  }) => {
    const res = await apiService.postWithoutToken(
      "/auth/telegram/otp/verify/",
      payload
    );
    return res;
  },
};
