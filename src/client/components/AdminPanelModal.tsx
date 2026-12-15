import React, { useState, useEffect } from 'react';
import {
  X,
  Shield,
  ScrollText,
  Users,
  Bot,
  ExternalLink,
  RefreshCw,
  KeyRound,
  Trash2,
  UserPlus,
  Check,
  Crown,
  Send,
  Search
} from 'lucide-react';
import {
  AdminProfile,
  AdminPermission,
  StaffAdmin,
  AuditLogItem,
  BotSettingsResponse
} from '../types.js';
import {
  fetchAuditLogs,
  fetchStaff,
  addStaffAdmin,
  updateStaffPermissions,
  removeStaffAdmin,
  fetchBotSettings,
  updateBotSettings,
  triggerCatalogSync,
  resetCatalogue
} from '../api.js';
import { DialogModal, DialogConfig } from './DialogModal.js';

interface AdminPanelModalProps {
  isOpen: boolean;
  admin: AdminProfile | undefined;
  onClose: () => void;
  onCatalogReset?: () => void;
}

const PERMISSION_LABELS: Record<
  AdminPermission,
  { label: string; desc: string; category: 'Cosmetics' | 'Discord & Bot' | 'Studio' }
> = {
  upload_cosmetics: {
    label: 'Upload Cosmetics',
    desc: 'Upload assets and create new cosmetic drafts',
    category: 'Cosmetics'
  },
  edit_cosmetics: {
    label: 'Edit Cosmetics',
    desc: 'Edit cosmetic details, transforms, and replace thumbnails',
    category: 'Cosmetics'
  },
  publish_cosmetics: {
    label: 'Publish / Unpublish',
    desc: 'Make cosmetics live or hide them from players',
    category: 'Cosmetics'
  },
  delete_cosmetics: {
    label: 'Delete Cosmetics',
    desc: 'Permanently delete cosmetic packages',
    category: 'Cosmetics'
  },
  catalog_sync: {
    label: 'Catalog Sync',
    desc: 'Run /catalog sync in Discord or Web Panel',
    category: 'Discord & Bot'
  },
  manage_bot_settings: {
    label: 'Bot & Channels',
    desc: 'Configure Discord log, catalog, and commands channels',
    category: 'Discord & Bot'
  },
  view_logs: {
    label: 'View Activity Logs',
    desc: 'Inspect audit logs in the Admin Panel',
    category: 'Studio'
  }
};

const PERMISSION_CATEGORIES: Array<'Cosmetics' | 'Discord & Bot' | 'Studio'> = [
  'Cosmetics',
  'Discord & Bot',
  'Studio'
];

type TabKey = 'logs' | 'staff' | 'bot' | 'api';

export const AdminPanelModal: React.FC<AdminPanelModalProps> = ({
  isOpen,
  admin,
  onClose,
  onCatalogReset
}) => {
  const [activeTab, setActiveTab] = useState<TabKey>('logs');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Logs
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  // Staff
  const [staff, setStaff] = useState<StaffAdmin[]>([]);
  const [availablePerms, setAvailablePerms] = useState<AdminPermission[]>([]);
  const [loadingStaff, setLoadingStaff] = useState(false);
  const [newDiscordId, setNewDiscordId] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [editingAdmin, setEditingAdmin] = useState<StaffAdmin | null>(null);
  const [editingPerms, setEditingPerms] = useState<AdminPermission[]>([]);
  const [permSearch, setPermSearch] = useState('');

  // Bot & Channels
  const [botData, setBotData] = useState<BotSettingsResponse | null>(null);
  const [logChannelId, setLogChannelId] = useState('');
  const [catalogChannelId, setCatalogChannelId] = useState('');
  const [commandsChannelId, setCommandsChannelId] = useState('');
  const [guildId, setGuildId] = useState('');
  const [stickyEnabled, setStickyEnabled] = useState(true);
  const [stickyTitle, setStickyTitle] = useState('Browse the Cozmetics Catalogue');
  const [stickyDesc, setStickyDesc] = useState(
    'Want to search, filter, and check out all cosmetics in one place? Visit our live catalogue website!'
  );
  const [stickyButtonLabel, setStickyButtonLabel] = useState('Open Catalogue Website');
  const [autoReactEnabled, setAutoReactEnabled] = useState(false);
  const [autoReactEmojis, setAutoReactEmojis] = useState('❤️,🔥');
  const [savingBot, setSavingBot] = useState(false);
  const [syncingCatalog, setSyncingCatalog] = useState(false);
  const [resettingCatalog, setResettingCatalog] = useState(false);
  const [dialog, setDialog] = useState<DialogConfig | null>(null);

  const isOwner = admin?.role === 'owner';
  const hasPerm = (p: AdminPermission) => isOwner || Boolean(admin?.permissions.includes(p));

  const loadLogs = async () => {
    if (!hasPerm('view_logs')) return;
    setLoadingLogs(true);
    try {
      const data = await fetchAuditLogs(100);
      setLogs(data);
    } catch (e: any) {
      setErrorMsg(e.message);
    } finally {
      setLoadingLogs(false);
    }
  };

  const loadStaff = async () => {
    setLoadingStaff(true);
    try {
      const data = await fetchStaff();
      setStaff(data.admins);
      setAvailablePerms(data.availablePermissions);
    } catch (e: any) {
      setErrorMsg(e.message);
    } finally {
      setLoadingStaff(false);
    }
  };

  const loadBotSettings = async () => {
    try {
      const data = await fetchBotSettings();
      setBotData(data);
      setLogChannelId(data.settings.log_channel_id || '');
      setCatalogChannelId(data.settings.catalog_channel_id || '');
      setCommandsChannelId(data.settings.commands_channel_id || '');
      setGuildId(data.settings.discord_guild_id || '');
      setStickyEnabled(data.settings.sticky_enabled === undefined ? true : data.settings.sticky_enabled === 'true');
      setStickyTitle(data.settings.sticky_title || 'Browse the Cozmetics Catalogue');
      setStickyDesc(
        data.settings.sticky_description ||
          'Want to search, filter, and check out all cosmetics in one place? Visit our live catalogue website!'
      );
      setStickyButtonLabel(data.settings.sticky_button_label || 'Open Catalogue Website');
      setAutoReactEnabled(data.settings.auto_react_enabled === 'true');
      setAutoReactEmojis(data.settings.auto_react_emojis || '❤️,🔥');
    } catch (e: any) {
      setErrorMsg(e.message);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    if (activeTab === 'logs') loadLogs();
    if (activeTab === 'staff') loadStaff();
    if (activeTab === 'bot') loadBotSettings();
  }, [isOpen, activeTab]);

  if (!isOpen || !admin) return null;

  const handleAddAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await addStaffAdmin({ discordId: newDiscordId.trim(), username: newUsername.trim() || undefined });
      setNewDiscordId('');
      setNewUsername('');
      setSuccessMsg('Admin added! You can customize their permissions below.');
      await loadStaff();
    } catch (e: any) {
      setErrorMsg(e.message);
    }
  };

  const openPermPopup = (target: StaffAdmin) => {
    setEditingAdmin(target);
    setEditingPerms([...target.permissions]);
    setPermSearch('');
  };

  const togglePerm = (perm: AdminPermission) => {
    setEditingPerms((prev) => (prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]));
  };

  const handleSavePermissions = async () => {
    if (!editingAdmin) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await updateStaffPermissions(editingAdmin.id, editingPerms);
      setSuccessMsg(`Updated permissions for ${editingAdmin.username}.`);
      setEditingAdmin(null);
      await loadStaff();
    } catch (e: any) {
      setErrorMsg(e.message);
    }
  };

  const handleRemoveAdmin = (target: StaffAdmin) => {
    setDialog({
      mode: 'confirm',
      variant: 'danger',
      title: 'Remove Admin',
      message: `Remove ${target.username} from Cozmetics Studio admins?`,
      confirmLabel: 'Remove Admin',
      onConfirm: async () => {
        setErrorMsg(null);
        setSuccessMsg(null);
        try {
          await removeStaffAdmin(target.id);
          setSuccessMsg(`Removed ${target.username}.`);
          await loadStaff();
        } catch (e: any) {
          setErrorMsg(e.message);
        }
      }
    });
  };

  const handleSaveBotSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBot(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await updateBotSettings({
        log_channel_id: logChannelId,
        catalog_channel_id: catalogChannelId,
        commands_channel_id: commandsChannelId,
        discord_guild_id: guildId,
        sticky_enabled: String(stickyEnabled),
        sticky_title: stickyTitle,
        sticky_description: stickyDesc,
        sticky_button_label: stickyButtonLabel,
        auto_react_enabled: String(autoReactEnabled),
        auto_react_emojis: autoReactEmojis
      });
      setSuccessMsg('Discord bot settings saved.');
      await loadBotSettings();
    } catch (e: any) {
      setErrorMsg(e.message);
    } finally {
      setSavingBot(false);
    }
  };

  const handleCatalogSync = async () => {
    setSyncingCatalog(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await triggerCatalogSync();
      setSuccessMsg(`Synced ${res.syncedCount} published cosmetic(s) to the Discord catalog channel.`);
    } catch (e: any) {
      setErrorMsg(e.message);
    } finally {
      setSyncingCatalog(false);
    }
  };

  const handleCatalogReset = () => {
    setDialog({
      mode: 'prompt',
      variant: 'danger',
      title: 'Clear Entire Catalogue & Reset (#100)',
      message:
        'WARNING: This will permanently delete ALL cosmetics, their ZIP/thumbnail files, and all Discord catalog posts, and reset numbering back to #100. Type RESET below to confirm.',
      requiredText: 'RESET',
      inputPlaceholder: 'Type RESET',
      confirmLabel: 'Clear Everything',
      onConfirm: async () => {
        setResettingCatalog(true);
        setErrorMsg(null);
        setSuccessMsg(null);
        try {
          const res = await resetCatalogue();
          setSuccessMsg(
            `Cleared ${res.clearedCount} cosmetic(s), deleted Discord catalog posts, and reset numbering to #100.`
          );
          onCatalogReset?.();
        } catch (e: any) {
          setErrorMsg(e.message);
        } finally {
          setResettingCatalog(false);
        }
      }
    });
  };

  const origin = window.location.origin;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card admin-panel-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
            <Shield size={20} color="#6366f1" />
            <h2>Admin Panel</h2>
            <span className={`role-pill ${isOwner ? 'role-owner' : 'role-admin'}`}>
              {isOwner ? 'Owner' : 'Admin'}
            </span>
          </div>
          <button className="modal-close-btn" onClick={onClose}>
            <X size={20} />
          </button>
        </div>

        <div className="admin-tabs">
          <button
            className={`admin-tab-btn ${activeTab === 'logs' ? 'active' : ''}`}
            onClick={() => setActiveTab('logs')}
          >
            <ScrollText size={15} />
            <span>Activity Logs</span>
          </button>
          <button
            className={`admin-tab-btn ${activeTab === 'staff' ? 'active' : ''}`}
            onClick={() => setActiveTab('staff')}
          >
            <Users size={15} />
            <span>Staff & Access</span>
          </button>
          <button
            className={`admin-tab-btn ${activeTab === 'bot' ? 'active' : ''}`}
            onClick={() => setActiveTab('bot')}
          >
            <Bot size={15} />
            <span>Discord Bot</span>
          </button>
          <button
            className={`admin-tab-btn ${activeTab === 'api' ? 'active' : ''}`}
            onClick={() => setActiveTab('api')}
          >
            <ExternalLink size={15} />
            <span>Live API</span>
          </button>
        </div>

        <div className="modal-content" style={{ minHeight: '500px' }}>
          {errorMsg && <div className="alert-box alert-error">{errorMsg}</div>}
          {successMsg && <div className="alert-box alert-success">{successMsg}</div>}

          {/* TAB 1: LOGS */}
          {activeTab === 'logs' && (
            <div>
              <div className="section-toolbar">
                <span className="muted-caption">Recent studio, Discord, and authentication events</span>
                {hasPerm('view_logs') && (
                  <button className="btn-secondary action-btn-sm" onClick={loadLogs} disabled={loadingLogs}>
                    <RefreshCw size={14} className={loadingLogs ? 'spinning' : ''} />
                    <span>Refresh</span>
                  </button>
                )}
              </div>

              {!hasPerm('view_logs') ? (
                <div className="empty-state-box">You do not have the `view_logs` permission.</div>
              ) : logs.length === 0 ? (
                <div className="empty-state-box">No activity logs recorded yet.</div>
              ) : (
                <div className="logs-list">
                  {logs.map((log) => (
                    <div key={log.id} className="log-row">
                      <div className="log-row-top">
                        <span className="log-action-badge">{log.action}</span>
                        <span className="log-actor">{log.actor_name}</span>
                        {log.target && <span className="log-target">{log.target}</span>}
                        <span className="log-time">{new Date(log.created_at).toLocaleString()}</span>
                      </div>
                      {log.details && <div className="log-details">{log.details}</div>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: STAFF & ACCESS */}
          {activeTab === 'staff' && (
            <div>
              {isOwner && (
                <form onSubmit={handleAddAdmin} className="add-staff-form">
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Discord User ID (e.g. 123456789012345678)"
                    value={newDiscordId}
                    onChange={(e) => setNewDiscordId(e.target.value)}
                    required
                  />
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Display Name (optional)"
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                  />
                  <button type="submit" className="btn-primary">
                    <UserPlus size={15} />
                    <span>Add Admin</span>
                  </button>
                </form>
              )}

              {loadingStaff ? (
                <div className="empty-state-box">Loading staff...</div>
              ) : (
                <div className="staff-grid">
                  {staff.map((member) => (
                    <div key={member.id} className="staff-card">
                      <div className="staff-card-header">
                        <div className="staff-identity">
                          {member.avatarUrl ? (
                            <img src={member.avatarUrl} alt={member.username} className="staff-avatar" />
                          ) : (
                            <div className="staff-avatar-fallback">
                              {member.username.charAt(0).toUpperCase()}
                            </div>
                          )}
                          <div>
                            <div className="staff-name-row">
                              <strong>{member.username}</strong>
                              <span className={`role-pill ${member.role === 'owner' ? 'role-owner' : 'role-admin'}`}>
                                {member.role === 'owner' ? (
                                  <>
                                    <Crown size={11} /> Owner
                                  </>
                                ) : (
                                  'Admin'
                                )}
                              </span>
                            </div>
                            <div className="staff-meta">
                              {member.discordId ? `Discord ID: ${member.discordId}` : 'Legacy local account'}
                            </div>
                          </div>
                        </div>

                        {isOwner && member.role !== 'owner' && (
                          <div className="staff-actions">
                            <button
                              className="btn-secondary action-btn-sm"
                              onClick={() => openPermPopup(member)}
                            >
                              <KeyRound size={13} />
                              <span>Give Access</span>
                            </button>
                            <button
                              className="btn-danger-outline action-btn-sm"
                              onClick={() => handleRemoveAdmin(member)}
                              title="Remove admin"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="staff-perms-list">
                        {member.role === 'owner' ? (
                          <span className="perm-chip perm-chip-owner">All Permissions (Owner)</span>
                        ) : member.permissions.length === 0 ? (
                          <span className="perm-chip perm-chip-none">No permissions assigned</span>
                        ) : (
                          member.permissions.map((p) => (
                            <span key={p} className="perm-chip">
                              {PERMISSION_LABELS[p]?.label || p}
                            </span>
                          ))
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: BOT & CHANNELS */}
          {activeTab === 'bot' && (
            <div>
              <div className="bot-status-card">
                <div>
                  <strong>Discord Bot Status:</strong>{' '}
                  {botData?.botStatus.ready ? (
                    <span style={{ color: '#10b981', fontWeight: 600 }}>
                      Online ({botData.botStatus.tag} • {botData.botStatus.guilds} server(s))
                    </span>
                  ) : botData?.botStatus.enabled ? (
                    <span style={{ color: '#f59e0b', fontWeight: 600 }}>Connecting / Offline</span>
                  ) : (
                    <span style={{ color: '#9ba3be' }}>Not configured (set DISCORD_BOT_TOKEN in .env)</span>
                  )}
                </div>
                {hasPerm('catalog_sync') && (
                  <button
                    className="btn-primary action-btn-sm"
                    onClick={handleCatalogSync}
                    disabled={syncingCatalog || !botData?.botStatus.ready}
                    title="Post/update all published cosmetics in the Discord catalog channel"
                  >
                    <Send size={14} />
                    <span>{syncingCatalog ? 'Syncing...' : 'Sync Catalog to Discord'}</span>
                  </button>
                )}
              </div>

              <form onSubmit={handleSaveBotSettings} className="form-grid" style={{ marginTop: '1rem' }}>
                <div className="form-group">
                  <label className="form-label">Log Channel ID</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g. 123456789012345678"
                    value={logChannelId}
                    onChange={(e) => setLogChannelId(e.target.value)}
                    disabled={!hasPerm('manage_bot_settings')}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Catalog Showcase Channel ID</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g. 123456789012345678"
                    value={catalogChannelId}
                    onChange={(e) => setCatalogChannelId(e.target.value)}
                    disabled={!hasPerm('manage_bot_settings')}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Commands Channel ID</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g. 123456789012345678"
                    value={commandsChannelId}
                    onChange={(e) => setCommandsChannelId(e.target.value)}
                    disabled={!hasPerm('manage_bot_settings')}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Discord Server (Guild) ID</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Auto-filled on /setup"
                    value={guildId}
                    onChange={(e) => setGuildId(e.target.value)}
                    disabled={!hasPerm('manage_bot_settings')}
                  />
                </div>

                <div className="form-group full-width" style={{ marginTop: '0.25rem' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={stickyEnabled}
                      onChange={(e) => setStickyEnabled(e.target.checked)}
                      disabled={!hasPerm('manage_bot_settings')}
                      style={{ width: '17px', height: '17px', accentColor: '#6366f1' }}
                    />
                    <span style={{ fontWeight: 600, fontSize: '0.88rem' }}>
                      Sticky Footer Message in Catalog Channel (always stays at bottom)
                    </span>
                  </label>
                </div>

                {stickyEnabled && (
                  <>
                    <div className="form-group">
                      <label className="form-label">Sticky Title</label>
                      <input
                        type="text"
                        className="form-control"
                        value={stickyTitle}
                        onChange={(e) => setStickyTitle(e.target.value)}
                        disabled={!hasPerm('manage_bot_settings')}
                      />
                    </div>
                    <div className="form-group">
                      <label className="form-label">Website Button Label</label>
                      <input
                        type="text"
                        className="form-control"
                        value={stickyButtonLabel}
                        onChange={(e) => setStickyButtonLabel(e.target.value)}
                        disabled={!hasPerm('manage_bot_settings')}
                      />
                    </div>
                    <div className="form-group full-width">
                      <label className="form-label">Sticky Message Text</label>
                      <textarea
                        className="form-control"
                        rows={2}
                        value={stickyDesc}
                        onChange={(e) => setStickyDesc(e.target.value)}
                        disabled={!hasPerm('manage_bot_settings')}
                      />
                    </div>
                  </>
                )}

                <div className="form-group">
                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', cursor: 'pointer', marginTop: '0.25rem' }}>
                    <input
                      type="checkbox"
                      checked={autoReactEnabled}
                      onChange={(e) => setAutoReactEnabled(e.target.checked)}
                      disabled={!hasPerm('manage_bot_settings')}
                      style={{ width: '17px', height: '17px', accentColor: '#6366f1' }}
                    />
                    <span style={{ fontWeight: 600, fontSize: '0.88rem' }}>
                      Auto-React on New Catalog Posts
                    </span>
                  </label>
                </div>

                {autoReactEnabled && (
                  <div className="form-group">
                    <label className="form-label">Auto-React Emojis (comma-separated)</label>
                    <input
                      type="text"
                      className="form-control"
                      placeholder="❤️,🔥"
                      value={autoReactEmojis}
                      onChange={(e) => setAutoReactEmojis(e.target.value)}
                      disabled={!hasPerm('manage_bot_settings')}
                    />
                  </div>
                )}

                {hasPerm('manage_bot_settings') && (
                  <div className="form-group full-width" style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <button type="submit" className="btn-primary" disabled={savingBot}>
                      {savingBot ? 'Saving...' : 'Save Bot Settings'}
                    </button>
                  </div>
                )}
              </form>

              {isOwner && (
                <div
                  style={{
                    marginTop: '1.5rem',
                    padding: '1rem',
                    borderRadius: '10px',
                    border: '1px solid rgba(239, 68, 68, 0.35)',
                    backgroundColor: 'rgba(239, 68, 68, 0.08)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '1rem',
                    flexWrap: 'wrap'
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 700, color: '#fca5a5', fontSize: '0.9rem' }}>
                      Danger Zone — Complete Catalogue Clear &amp; Reset
                    </div>
                    <div style={{ fontSize: '0.78rem', color: '#9ba3be', marginTop: '0.2rem' }}>
                      Deletes all cosmetics, ZIP/thumbnail files, and Discord catalog posts, and resets numbering to #100.
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn-danger-outline"
                    onClick={handleCatalogReset}
                    disabled={resettingCatalog}
                  >
                    <Trash2 size={14} />
                    <span>{resettingCatalog ? 'Clearing...' : 'Clear All & Reset (#100)'}</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* TAB 4: LIVE API */}
          {activeTab === 'api' && (
            <div className="api-endpoints-list">
              <p className="muted-caption" style={{ marginBottom: '1rem' }}>
                Public endpoints consumed by the Cozmetics Minecraft mod:
              </p>
              {[
                { label: 'Public Catalogue JSON', path: '/api/catalog' },
                { label: 'Mod Catalogue Alias', path: '/mod/catalogue' },
                { label: 'Service Health & Revision', path: '/api/health' }
              ].map((ep) => (
                <div key={ep.path} className="api-endpoint-row">
                  <div>
                    <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>{ep.label}</div>
                    <code style={{ fontSize: '0.8rem', color: '#a5b4fc' }}>
                      {origin}
                      {ep.path}
                    </code>
                  </div>
                  <a
                    href={ep.path}
                    target="_blank"
                    rel="noreferrer"
                    className="btn-secondary action-btn-sm"
                  >
                    <ExternalLink size={14} />
                    <span>Open</span>
                  </a>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* PERMISSIONS POPUP OVERLAY */}
        {editingAdmin && (
          <div className="perm-popup-backdrop" onClick={() => setEditingAdmin(null)}>
            <div className="perm-popup-card" onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <h3>Manage Access — {editingAdmin.username}</h3>
                <button className="modal-close-btn" onClick={() => setEditingAdmin(null)}>
                  <X size={18} />
                </button>
              </div>
              <div className="modal-content" style={{ padding: '1rem 1.25rem' }}>
                <div style={{ position: 'relative', marginBottom: '0.9rem' }}>
                  <Search
                    size={15}
                    color="#9ba3be"
                    style={{ position: 'absolute', left: '0.75rem', top: '50%', transform: 'translateY(-50%)' }}
                  />
                  <input
                    type="text"
                    className="form-control"
                    style={{ paddingLeft: '2.2rem' }}
                    placeholder="Search permissions or category..."
                    value={permSearch}
                    onChange={(e) => setPermSearch(e.target.value)}
                    autoFocus
                  />
                </div>

                <div className="perm-categories-scroll">
                  {PERMISSION_CATEGORIES.map((cat) => {
                    const q = permSearch.trim().toLowerCase();
                    const permsInCat = availablePerms.filter((perm) => {
                      const info = PERMISSION_LABELS[perm];
                      if (!info || info.category !== cat) return false;
                      if (!q) return true;
                      return (
                        info.label.toLowerCase().includes(q) ||
                        info.desc.toLowerCase().includes(q) ||
                        cat.toLowerCase().includes(q) ||
                        perm.toLowerCase().includes(q)
                      );
                    });

                    if (permsInCat.length === 0) return null;

                    return (
                      <div key={cat} className="perm-category-group">
                        <div className="perm-category-title">{cat}</div>
                        <div className="perm-checkbox-list">
                          {permsInCat.map((perm) => {
                            const checked = editingPerms.includes(perm);
                            const info = PERMISSION_LABELS[perm];
                            return (
                              <label key={perm} className={`perm-checkbox-row ${checked ? 'checked' : ''}`}>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => togglePerm(perm)}
                                />
                                <div>
                                  <div style={{ fontWeight: 600, fontSize: '0.88rem' }}>{info?.label || perm}</div>
                                  <div style={{ fontSize: '0.76rem', color: '#9ba3be' }}>{info?.desc}</div>
                                </div>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
              <div className="modal-footer">
                <button className="btn-secondary" onClick={() => setEditingAdmin(null)}>
                  Cancel
                </button>
                <button className="btn-primary" onClick={handleSavePermissions}>
                  <Check size={15} />
                  <span>Save Permissions</span>
                </button>
              </div>
            </div>
          </div>
        )}
        <DialogModal dialog={dialog} onClose={() => setDialog(null)} />
      </div>
    </div>
  );
};
