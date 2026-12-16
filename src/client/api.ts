import {
  CosmeticItem,
  InspectionData,
  AdminProfile,
  StaffAdmin,
  AuditLogItem,
  BotSettingsResponse,
  AdminPermission
} from './types.js';

export async function fetchAuthConfig(): Promise<{ discordOAuthEnabled: boolean }> {
  try {
    const res = await fetch('/api/auth/config');
    if (res.ok) return await res.json();
  } catch {}
  return { discordOAuthEnabled: false };
}

export async function checkAuth(): Promise<{ authenticated: boolean; admin?: AdminProfile }> {
  try {
    const res = await fetch('/api/admin/me');
    if (res.ok) {
      return await res.json();
    }
  } catch {}
  return { authenticated: false };
}

export async function login(username: string, password: string):Promise<{ success: boolean; error?: string }> {
  try {
    const res = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const data = await res.json();
    if (!res.ok) {
      return { success: false, error: data.message || 'Login failed' };
    }
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

export async function logout(): Promise<void> {
  await fetch('/api/admin/logout', { method: 'POST' });
}

export async function fetchAdminItems(): Promise<CosmeticItem[]> {
  const res = await fetch('/api/admin/items');
  if (!res.ok) {
    throw new Error('Failed to load cosmetics items');
  }
  const data = await res.json();
  return data.items || [];
}

export async function uploadTempFiles(files: File[], uploadId?: string | null): Promise<{ uploadId: string; files: any[] }> {
  const formData = new FormData();
  for (const file of files) {
    formData.append('files', file);
  }

  const url = uploadId ? `/api/admin/upload-temp?uploadId=${encodeURIComponent(uploadId)}` : '/api/admin/upload-temp';
  const res = await fetch(url, {
    method: 'POST',
    body: formData
  });

  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Upload failed');
  }

  return await res.json();
}

export async function deleteTempFile(uploadId: string, filename: string): Promise<{ uploadId: string; files: any[] }> {
  const res = await fetch(`/api/admin/upload-temp/${encodeURIComponent(uploadId)}/${encodeURIComponent(filename)}`, {
    method: 'DELETE'
  });

  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to remove file');
  }

  return await res.json();
}

export async function deleteTempSession(uploadId: string): Promise<void> {
  try {
    await fetch(`/api/admin/upload-temp/${encodeURIComponent(uploadId)}`, {
      method: 'DELETE'
    });
  } catch {}
}

export async function inspectUploadedFiles(uploadId: string): Promise<InspectionData> {
  const res = await fetch('/api/admin/inspect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ uploadId })
  });

  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Inspection failed');
  }

  return await res.json();
}

export async function validateDraft(payload: any): Promise<{ valid: boolean; errors: string[]; manifestPreview: any }> {
  const res = await fetch('/api/admin/validate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

  const data = await res.json();
  if (!res.ok) {
    return {
      valid: false,
      errors: data.errors || [data.message || 'Validation failed'],
      manifestPreview: data.manifestPreview
    };
  }
  return data;
}

export async function buildAndSavePackage(payload: any): Promise<any> {
  const res = await fetch('/api/admin/packages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.message || 'Failed to build package');
  }
  return data;
}

export async function publishPackage(id: string): Promise<void> {
  const res = await fetch(`/api/admin/packages/${encodeURIComponent(id)}/publish`, {
    method: 'POST'
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to publish');
  }
}

export async function unpublishPackage(id: string): Promise<void> {
  const res = await fetch(`/api/admin/packages/${encodeURIComponent(id)}/unpublish`, {
    method: 'POST'
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to unpublish');
  }
}

export async function updateCosmetic(
  id: string,
  payload: {
    name?: string;
    category?: string;
    slot?: string;
    description?: string;
    author?: string;
    transform?: {
      translate_y?: number;
      translate_z?: number;
      scale?: number;
      static_lighting?: boolean;
      floating?: boolean;
    };
  }
): Promise<CosmeticItem> {
  const res = await fetch(`/api/admin/packages/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || 'Failed to update cosmetic');
  }
  return data.item;
}

export async function uploadCosmeticThumbnail(id: string, file: File): Promise<CosmeticItem> {
  const formData = new FormData();
  formData.append('file', file);
  const res = await fetch(`/api/admin/packages/${encodeURIComponent(id)}/thumbnail`, {
    method: 'POST',
    body: formData
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || 'Failed to upload thumbnail');
  }
  return data.item;
}

export async function updateCosmeticAssets(id: string, formData: FormData): Promise<CosmeticItem> {
  const res = await fetch(`/api/admin/packages/${encodeURIComponent(id)}/assets`, {
    method: 'POST',
    body: formData
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || 'Failed to update package assets');
  }
  return data.item;
}

export async function deletePackage(id: string): Promise<void> {
  const res = await fetch(`/api/admin/packages/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to delete');
  }
}

export async function fetchAuditLogs(limit = 100): Promise<AuditLogItem[]> {
  const res = await fetch(`/api/admin/logs?limit=${limit}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || 'Failed to load logs');
  }
  const data = await res.json();
  return data.logs || [];
}

export async function fetchStaff(): Promise<{ admins: StaffAdmin[]; availablePermissions: AdminPermission[] }> {
  const res = await fetch('/api/admin/staff');
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || 'Failed to load staff');
  }
  return await res.json();
}

export async function addStaffAdmin(payload: {
  discordId: string;
  username?: string;
  permissions?: AdminPermission[];
}): Promise<void> {
  const res = await fetch('/api/admin/staff', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || 'Failed to add admin');
  }
}

export async function updateStaffPermissions(adminId: string, permissions: AdminPermission[]): Promise<void> {
  const res = await fetch(`/api/admin/staff/${encodeURIComponent(adminId)}/permissions`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ permissions })
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || 'Failed to update permissions');
  }
}

export async function removeStaffAdmin(adminId: string): Promise<void> {
  const res = await fetch(`/api/admin/staff/${encodeURIComponent(adminId)}`, {
    method: 'DELETE'
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || 'Failed to remove admin');
  }
}

export async function fetchBotSettings(): Promise<BotSettingsResponse> {
  const res = await fetch('/api/admin/settings');
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || 'Failed to load bot settings');
  }
  return await res.json();
}

export async function updateBotSettings(payload: Record<string, string>): Promise<void> {
  const res = await fetch('/api/admin/settings', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || 'Failed to save bot settings');
  }
}

export async function triggerCatalogSync(): Promise<{ syncedCount: number }> {
  const res = await fetch('/api/admin/catalog-sync', {
    method: 'POST'
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || 'Failed to sync catalog');
  }
  return data;
}

export async function resetCatalogue(): Promise<{ clearedCount: number }> {
  const res = await fetch('/api/admin/catalog-reset', {
    method: 'POST'
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || 'Failed to reset catalogue');
  }
  return data;
}

