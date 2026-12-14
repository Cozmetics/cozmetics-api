import React, { useState, useEffect } from 'react';
import { X, Lock, Shield, LogIn } from 'lucide-react';
import { login, fetchAuthConfig } from '../api.js';

interface LoginModalProps {
  isOpen: boolean;
  initialError?: string | null;
  onClose: () => void;
  onSuccess: () => void;
}

export const LoginModal: React.FC<LoginModalProps> = ({ isOpen, initialError, onClose, onSuccess }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(initialError || null);
  const [loading, setLoading] = useState(false);
  const [discordEnabled, setDiscordEnabled] = useState(true);
  const [showLegacy, setShowLegacy] = useState(false);

  useEffect(() => {
    setErrorMsg(initialError || null);
  }, [initialError]);

  useEffect(() => {
    if (isOpen) {
      fetchAuthConfig().then((cfg) => {
        setDiscordEnabled(cfg.discordOAuthEnabled);
        if (!cfg.discordOAuthEnabled) setShowLegacy(true);
      });
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username || !password) {
      setErrorMsg('Username and password are required');
      return;
    }

    setLoading(true);
    setErrorMsg(null);

    const res = await login(username, password);
    setLoading(false);

    if (res.success) {
      onSuccess();
      onClose();
    } else {
      setErrorMsg(res.error || 'Authentication failed');
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ maxWidth: '420px' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <Shield size={18} color="#6366f1" />
            <h2>Admin Sign In</h2>
          </div>
          <button className="modal-close-btn" onClick={onClose}>
            <X size={20} />
          </button>
        </div>

        <div className="modal-content">
          {errorMsg && <div className="alert-box alert-error">{errorMsg}</div>}

          {discordEnabled && (
            <div style={{ marginBottom: showLegacy ? '1.25rem' : '0.25rem' }}>
              <p style={{ fontSize: '0.88rem', color: '#9ba3be', marginBottom: '1rem', lineHeight: 1.5 }}>
                Sign in with your Discord account. Only authorized Cozmetics Studio staff can access admin tools.
              </p>
              <a
                href="/api/auth/discord/login"
                className="btn-discord"
                style={{ width: '100%', justifyContent: 'center', padding: '0.7rem 1rem', fontSize: '0.95rem' }}
              >
                <LogIn size={17} />
                <span>Sign in with Discord</span>
              </a>
            </div>
          )}

          {!discordEnabled && (
            <div style={{ marginBottom: '1rem', fontSize: '0.8rem', color: '#f59e0b' }}>
              Discord OAuth2 is not configured yet (set <code>DISCORD_CLIENT_ID</code> &amp; <code>DISCORD_CLIENT_SECRET</code> in <code>.env</code>).
            </div>
          )}

          {discordEnabled && (
            <div style={{ textAlign: 'center', marginTop: '0.9rem' }}>
              <button
                type="button"
                className="btn-text-action"
                onClick={() => setShowLegacy(!showLegacy)}
              >
                {showLegacy ? 'Hide password login' : 'Use legacy password login'}
              </button>
            </div>
          )}

          {showLegacy && (
            <form onSubmit={handleSubmit} style={{ marginTop: '0.75rem' }}>
              <div className="form-group" style={{ marginBottom: '0.85rem' }}>
                <label className="form-label">Username</label>
                <input
                  type="text"
                  className="form-control"
                  placeholder="admin"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </div>

              <div className="form-group" style={{ marginBottom: '1rem' }}>
                <label className="form-label">Password</label>
                <input
                  type="password"
                  className="form-control"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>

              <button type="submit" className="btn-primary" style={{ width: '100%', justifyContent: 'center' }} disabled={loading}>
                <Lock size={16} />
                <span>{loading ? 'Authenticating...' : 'Sign In'}</span>
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};

