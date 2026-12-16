export type AdminPermission =
  | 'upload_cosmetics'
  | 'edit_cosmetics'
  | 'publish_cosmetics'
  | 'delete_cosmetics'
  | 'catalog_sync'
  | 'manage_bot_settings'
  | 'view_logs';

export interface AdminProfile {
  id: string;
  username: string;
  discordId: string | null;
  avatarUrl: string | null;
  role: 'owner' | 'admin';
  permissions: AdminPermission[];
}

export interface StaffAdmin {
  id: string;
  username: string;
  discordId: string | null;
  avatarUrl: string | null;
  role: 'owner' | 'admin';
  permissions: AdminPermission[];
  addedBy: string | null;
  createdAt: number;
}

export interface AuditLogItem {
  id: number;
  action: string;
  actor_id: string;
  actor_name: string;
  target: string | null;
  details: string | null;
  created_at: number;
}

export interface BotSettingsResponse {
  settings: Record<string, string>;
  botStatus: {
    enabled: boolean;
    ready: boolean;
    tag: string | null;
    guilds: number;
  };
}

export interface CosmeticItem {
  id: string;
  cosmetic_number?: number;
  name: string;
  category: 'PET' | 'WINGS' | 'AURA' | 'HEADWEAR' | 'FACE' | 'BACK' | 'FISTS' | 'BOOTS';
  slot: 'PET' | 'BODY' | 'HEAD' | 'ARMS' | 'LEGS';
  version: string;
  hash: string;
  package_filename: string;
  thumbnail_filename: string;
  description: string;
  author: string;
  is_animated: number;
  model_filename: string;
  texture_filename: string;
  animation_filename: string | null;
  idle_animation: string | null;
  translate_y: number;
  translate_z?: number;
  scale: number;
  static_lighting: number;
  floating?: number;
  status: 'published' | 'draft' | 'unpublished';
  created_at: number;
  updated_at: number;
}

export interface InspectionData {
  uploadId: string;
  files: Array<{
    relativePath: string;
    size: number;
    extension: string;
    type: string;
    imageFormat?: string;
    isAnimatedImage?: boolean;
  }>;
  suggestedModel?: string;
  suggestedTexture?: string;
  suggestedAnimation?: string;
  suggestedThumbnail?: string;
  discoveredAnimations: string[];
  suggestedIdleAnimation?: string;
  isAnimated: boolean;
  hasAnimatedTexture?: boolean;
  animatedTextureFormat?: string;
  suggestedCategory?: string;
  suggestedSlot?: string;
  suggestedScale?: number;
  suggestedTranslateY?: number;
  errors: string[];
  warnings: string[];
}

