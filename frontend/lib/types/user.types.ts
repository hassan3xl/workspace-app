export interface ProfileUserType {
  id: string;
  email: string | null;
  telegram_id?: number | null;
  telegram_username?: string | null;
  has_password?: boolean;
  google_connected?: boolean;
}

export interface ProfilePType {
  id: string;
  avatar: string;
  first_name: string;
  last_name: string;
  full_name: string;
  username: string;
  bio: string;
  phone_number: string;
  user: ProfileUserType;
}

export interface UserType {
  id: string;
  email: string | null;
  telegram_id?: number | null;
  telegram_username?: string | null;
  has_password?: boolean;
  google_connected?: boolean;
  full_name?: string;
  username: string;
  avatar?: string;
}

export interface AuthConnectionsType {
  email: string | null;
  has_password: boolean;
  google_connected: boolean;
  google_email: string | null;
  telegram_connected: boolean;
  telegram_id: number | null;
  telegram_username: string | null;
}

export interface TelegramProfilePreview {
  telegram_id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
}

export interface TelegramWidgetUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  auth_date: number;
  hash: string;
}

export interface TelegramWebApp {
  initData?: string;
  platform?: string;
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

export interface TelegramLoginOptions {
  bot_id: string;
  request_access?: boolean | string;
  lang?: string;
}

declare global {
  interface Window {
    Telegram?: {
      WebApp?: TelegramWebApp;
      Login?: {
        auth: (
          options: TelegramLoginOptions,
          callback: (user: TelegramWidgetUser | false | null) => void
        ) => void;
      };
    };
  }
}

export interface AuthUserType {
  id: string;
  user: ProfileUserType;
  first_name?: string;
  last_name?: string;
  full_name?: string;
  username: string;
  avatar?: string;
  permissions?: Record<string, any>;
  available_tenants?: any[];
  role?: string;
}
