import React, { useState, useEffect } from 'react';
import { AlertTriangle, ShieldAlert, Info, X } from 'lucide-react';

export interface DialogConfig {
  mode: 'alert' | 'confirm' | 'prompt';
  title: string;
  message: string;
  variant?: 'danger' | 'warning' | 'info';
  confirmLabel?: string;
  cancelLabel?: string;
  requiredText?: string;
  inputPlaceholder?: string;
  onConfirm?: (inputValue?: string) => void | Promise<void>;
}

interface DialogModalProps {
  dialog: DialogConfig | null;
  onClose: () => void;
}

export const DialogModal: React.FC<DialogModalProps> = ({ dialog, onClose }) => {
  const [inputVal, setInputVal] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setInputVal('');
    setBusy(false);
  }, [dialog]);

  if (!dialog) return null;

  const variant = dialog.variant || 'info';
  const icon =
    variant === 'danger' ? (
      <AlertTriangle size={20} color="#ef4444" />
    ) : variant === 'warning' ? (
      <ShieldAlert size={20} color="#f59e0b" />
    ) : (
      <Info size={20} color="#6366f1" />
    );

  const canConfirm =
    dialog.mode !== 'prompt' ||
    !dialog.requiredText ||
    inputVal.trim() === dialog.requiredText;

  const handleConfirm = async () => {
    if (!canConfirm || busy) return;
    setBusy(true);
    try {
      await dialog.onConfirm?.(inputVal);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="perm-popup-backdrop" style={{ zIndex: 1400 }} onClick={onClose}>
      <div
        className="perm-popup-card"
        style={{ maxWidth: '430px' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
            {icon}
            <h3 style={{ margin: 0, fontSize: '1rem' }}>{dialog.title}</h3>
          </div>
          <button className="modal-close-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-content" style={{ padding: '1.1rem 1.25rem' }}>
          <p style={{ margin: 0, fontSize: '0.9rem', color: '#cbd5e1', lineHeight: 1.55 }}>
            {dialog.message}
          </p>

          {dialog.mode === 'prompt' && (
            <div className="form-group" style={{ marginTop: '0.95rem', marginBottom: 0 }}>
              <input
                type="text"
                className="form-control"
                placeholder={dialog.inputPlaceholder || `Type ${dialog.requiredText || ''} to confirm`}
                value={inputVal}
                onChange={(e) => setInputVal(e.target.value)}
                autoFocus
              />
            </div>
          )}
        </div>

        <div className="modal-footer">
          {dialog.mode !== 'alert' && (
            <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
              {dialog.cancelLabel || 'Cancel'}
            </button>
          )}
          <button
            type="button"
            className={variant === 'danger' ? 'btn-danger-outline' : 'btn-primary'}
            style={
              variant === 'danger'
                ? { backgroundColor: 'rgba(239, 68, 68, 0.16)', color: '#fca5a5', borderColor: 'rgba(239, 68, 68, 0.5)' }
                : undefined
            }
            onClick={dialog.mode === 'alert' ? onClose : handleConfirm}
            disabled={!canConfirm || busy}
          >
            {busy ? 'Working...' : dialog.confirmLabel || (dialog.mode === 'alert' ? 'OK' : 'Confirm')}
          </button>
        </div>
      </div>
    </div>
  );
};
