import React from 'react';
import { Plus, LogIn, LogOut, ShieldCheck, Settings, MessageSquare } from 'lucide-react';
import { AdminProfile } from '../types.js';

interface NavbarProps {
  isAdmin: boolean;
  admin?: AdminProfile;
  onOpenUpload: () => void;
  onOpenAdminPanel: () => void;
  onOpenLogin: () => void;
  onLogout: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  isAdmin,
  admin,
  onOpenUpload,
  onOpenAdminPanel,
  onOpenLogin,
  onLogout
}) => {
  const canUpload = !admin?.permissions || admin?.role === 'owner' || admin?.permissions?.includes('upload_cosmetics');

  return (
    <nav className="navbar">
      <div className="brand">
        <img src="/logo.png" alt="Cozmetics" className="brand-logo" />
        <span className="brand-tag">Studio</span>
      </div>

      <div className="nav-actions">
        <a
          href="https://discord.gg/7JUVCNbFfS"
          target="_blank"
          rel="noreferrer"
          className="btn-discord"
          title="Join the Cozmetics Discord Server"
        >
          <MessageSquare size={15} />
          <span>Join Discord</span>
        </a>

        {isAdmin ? (
          <>
            {canUpload && (
              <button className="btn-primary" onClick={onOpenUpload}>
                <Plus size={16} />
                <span>Publish Cosmetic</span>
              </button>
            )}

            <button className="btn-secondary" onClick={onOpenAdminPanel} title="Open Admin Panel">
              <Settings size={15} />
              <span>Admin Panel</span>
            </button>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginLeft: '0.35rem' }}>
              <span style={{ fontSize: '0.85rem', color: '#9ba3be', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                {admin?.avatarUrl ? (
                  <img
                    src={admin.avatarUrl}
                    alt={admin.username}
                    style={{ width: 22, height: 22, borderRadius: '50%' }}
                  />
                ) : (
                  <ShieldCheck size={16} color="#10b981" />
                )}
                <strong>{admin?.username}</strong>
              </span>
              <button
                className="btn-secondary"
                onClick={onLogout}
                style={{ padding: '0.45rem 0.75rem', fontSize: '0.8rem' }}
                title="Log Out"
              >
                <LogOut size={14} />
              </button>
            </div>
          </>
        ) : (
          <button className="btn-primary" onClick={onOpenLogin}>
            <LogIn size={16} />
            <span>Admin Sign In</span>
          </button>
        )}
      </div>
    </nav>
  );
};
