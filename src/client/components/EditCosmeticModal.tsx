import React, { useState, useEffect } from 'react';
import { X, Save, Pencil, Image as ImageIcon } from 'lucide-react';
import { CosmeticItem } from '../types.js';
import { updateCosmetic, uploadCosmeticThumbnail } from '../api.js';

interface EditCosmeticModalProps {
  item: CosmeticItem | null;
  onClose: () => void;
  onSuccess: () => void;
}

const CATEGORIES = ['WINGS', 'PET', 'AURA', 'HEADWEAR', 'FACE', 'BACK', 'FISTS', 'BOOTS'] as const;
const SLOTS = ['BODY', 'PET', 'HEAD', 'ARMS', 'LEGS'] as const;

export const EditCosmeticModal: React.FC<EditCosmeticModalProps> = ({ item, onClose, onSuccess }) => {
  const [name, setName] = useState('');
  const [category, setCategory] = useState('WINGS');
  const [slot, setSlot] = useState('BODY');
  const [author, setAuthor] = useState('Cozmetics Official');
  const [description, setDescription] = useState('');
  const [scale, setScale] = useState(1.0);
  const [translateY, setTranslateY] = useState(0.0);
  const [staticLighting, setStaticLighting] = useState(false);
  const [newThumbFile, setNewThumbFile] = useState<File | null>(null);
  const [newThumbPreview, setNewThumbPreview] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (item) {
      setName(item.name || '');
      setCategory(item.category || 'WINGS');
      setSlot(item.slot || 'BODY');
      setAuthor(item.author || 'Cozmetics Official');
      setDescription(item.description || '');
      setScale(typeof item.scale === 'number' ? item.scale : 1.0);
      setTranslateY(typeof item.translate_y === 'number' ? item.translate_y : 0.0);
      setStaticLighting(Boolean(item.static_lighting));
      setNewThumbFile(null);
      setNewThumbPreview(null);
      setErrorMsg(null);
    }
  }, [item]);

  if (!item) return null;

  const handleThumbPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setNewThumbFile(f);
    setNewThumbPreview(URL.createObjectURL(f));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setErrorMsg('Display name is required.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      if (newThumbFile) {
        await uploadCosmeticThumbnail(item.id, newThumbFile);
      }
      await updateCosmetic(item.id, {
        name: name.trim(),
        category,
        slot,
        author: author.trim(),
        description: description.trim(),
        transform: {
          scale,
          translate_y: translateY,
          static_lighting: staticLighting
        }
      });
      onSuccess();
      onClose();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to save changes');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ maxWidth: '580px' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
            <Pencil size={18} color="#6366f1" />
            <h2>
              Edit {item.cosmetic_number !== undefined ? `#${item.cosmetic_number} ` : ''}
              {item.name}
            </h2>
          </div>
          <button className="modal-close-btn" onClick={onClose}>
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="modal-content">
            {errorMsg && <div className="alert-box alert-error">{errorMsg}</div>}

            <div className="form-grid">
              <div className="form-group">
                <label className="form-label">Display Name</label>
                <input
                  type="text"
                  className="form-control"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </div>

              <div className="form-group">
                <label className="form-label">Author</label>
                <input
                  type="text"
                  className="form-control"
                  value={author}
                  onChange={(e) => setAuthor(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label className="form-label">Category</label>
                <select
                  className="form-control"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-group">
                <label className="form-label">Attachment Slot</label>
                <select className="form-control" value={slot} onChange={(e) => setSlot(e.target.value)}>
                  {SLOTS.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-group">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <label className="form-label">Scale Factor</label>
                  <span style={{ fontSize: '0.8rem', color: '#a5b4fc', fontFamily: 'var(--font-mono)' }}>
                    {Number(scale).toFixed(2)}x
                  </span>
                </div>
                <input
                  type="range"
                  min="0.1"
                  max="2.5"
                  step="0.05"
                  value={scale}
                  onChange={(e) => setScale(parseFloat(e.target.value))}
                  style={{ accentColor: '#6366f1' }}
                />
              </div>

              <div className="form-group">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <label className="form-label">Translate Y Offset</label>
                  <span style={{ fontSize: '0.8rem', color: '#a5b4fc', fontFamily: 'var(--font-mono)' }}>
                    {Number(translateY).toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min="-1.5"
                  max="1.5"
                  step="0.05"
                  value={translateY}
                  onChange={(e) => setTranslateY(parseFloat(e.target.value))}
                  style={{ accentColor: '#6366f1' }}
                />
              </div>

              <div className="form-group full-width">
                <label style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={staticLighting}
                    onChange={(e) => setStaticLighting(e.target.checked)}
                    style={{ width: '17px', height: '17px', accentColor: '#6366f1' }}
                  />
                  <span style={{ fontSize: '0.85rem' }}>Enable static fullbright lighting</span>
                </label>
              </div>

              <div className="form-group full-width">
                <label className="form-label">Card Thumbnail</label>
                <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                  <img
                    src={
                      newThumbPreview ||
                      `/api/thumbnails/${encodeURIComponent(item.thumbnail_filename)}?t=${item.updated_at}`
                    }
                    alt={item.name}
                    style={{
                      width: 64,
                      height: 64,
                      objectFit: 'contain',
                      imageRendering: 'pixelated',
                      backgroundColor: 'rgba(15, 23, 42, 0.6)',
                      border: '1px solid var(--border)',
                      borderRadius: '8px',
                      padding: '4px'
                    }}
                  />
                  <label className="btn-secondary action-btn-sm" style={{ cursor: 'pointer' }}>
                    <ImageIcon size={14} />
                    <span>{newThumbFile ? newThumbFile.name : 'Replace Thumbnail Image'}</span>
                    <input
                      type="file"
                      accept=".png,.apng,.webp,.gif,.jpg,.jpeg,.bmp,.tif,.tiff,image/*"
                      onChange={handleThumbPick}
                      style={{ display: 'none' }}
                    />
                  </label>
                </div>
              </div>

              <div className="form-group full-width">
                <label className="form-label">Description</label>
                <textarea
                  className="form-control"
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Optional cosmetic description..."
                />
              </div>
            </div>
          </div>

          <div className="modal-footer">
            <button type="button" className="btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={saving}>
              <Save size={15} />
              <span>{saving ? 'Saving...' : 'Save Changes'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
