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
