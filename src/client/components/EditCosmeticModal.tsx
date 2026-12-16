import React, { useState, useEffect } from 'react';
import { X, Save, Pencil, Image as ImageIcon, Trash2, Upload, FileCode } from 'lucide-react';
import { CosmeticItem } from '../types.js';
import { updateCosmetic, uploadCosmeticThumbnail, updateCosmeticAssets } from '../api.js';
import { PLACEMENT_PRESETS } from '../lib/presets.js';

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
  const [translateZ, setTranslateZ] = useState(0.0);
  const [staticLighting, setStaticLighting] = useState(false);
  const [floating, setFloating] = useState(false);
  const [newThumbFile, setNewThumbFile] = useState<File | null>(null);
  const [newThumbPreview, setNewThumbPreview] = useState<string | null>(null);
  const [newModelFile, setNewModelFile] = useState<File | null>(null);
  const [newTextureFile, setNewTextureFile] = useState<File | null>(null);
  const [newAnimFile, setNewAnimFile] = useState<File | null>(null);
  const [removeAnimation, setRemoveAnimation] = useState(false);
  const [idleAnimation, setIdleAnimation] = useState('');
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
      setTranslateZ(typeof item.translate_z === 'number' ? item.translate_z : 0.0);
      setStaticLighting(Boolean(item.static_lighting));
      setFloating(Boolean(item.floating));
      setNewThumbFile(null);
      setNewThumbPreview(null);
      setNewModelFile(null);
      setNewTextureFile(null);
      setNewAnimFile(null);
      setRemoveAnimation(false);
      setIdleAnimation(item.idle_animation || '');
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

  const applyPreset = (presetKey: string) => {
    const preset = PLACEMENT_PRESETS.find((p) => p.key === presetKey);
    if (!preset) return;
    setCategory(preset.category);
    setSlot(preset.slot);
    setScale(preset.scale);
    setTranslateY(preset.translateY);
    setTranslateZ(preset.translateZ);
    setFloating(preset.floating);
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

      const assetsChanged =
        Boolean(newModelFile) ||
        Boolean(newTextureFile) ||
        Boolean(newAnimFile) ||
        removeAnimation ||
        idleAnimation.trim() !== (item.idle_animation || '');

      if (assetsChanged) {
        const fd = new FormData();
        if (newModelFile) fd.append('model', newModelFile);
        if (newTextureFile) fd.append('texture', newTextureFile);
        if (newAnimFile) fd.append('animation', newAnimFile);
        if (removeAnimation) fd.append('removeAnimation', 'true');
        fd.append('idleAnimation', idleAnimation.trim());
        await updateCosmeticAssets(item.id, fd);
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
          translate_z: translateZ,
          static_lighting: staticLighting,
          floating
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

              <div className="form-group full-width" style={{ padding: '0.75rem', borderRadius: '8px', background: 'rgba(15, 23, 42, 0.45)', border: '1px solid var(--border)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                  <label className="form-label" style={{ margin: 0 }}>Position & Floating Presets</label>
                  <button
                    type="button"
                    onClick={() => {
                      setScale(1.0);
                      setTranslateY(0.0);
                      setTranslateZ(0.0);
                      setFloating(false);
                    }}
                    style={{ fontSize: '0.75rem', color: '#94a3b8', background: 'none', border: 'none', cursor: 'pointer', textDecoration: 'underline' }}
                  >
                    Reset Offsets
                  </button>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', marginBottom: '0.75rem' }}>
                  {PLACEMENT_PRESETS.map((p) => (
                    <button
                      key={p.key}
                      type="button"
                      className="btn-secondary action-btn-sm"
                      onClick={() => applyPreset(p.key)}
                      style={{ fontSize: '0.73rem', padding: '0.22rem 0.5rem' }}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '0.75rem', marginBottom: '0.6rem' }}>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.75rem' }}>
                      <span>Scale</span>
                      <span style={{ color: '#a5b4fc', fontFamily: 'var(--font-mono)' }}>{Number(scale).toFixed(2)}x</span>
                    </div>
                    <input type="range" min="0.1" max="2.5" step="0.05" value={scale} onChange={(e) => setScale(parseFloat(e.target.value))} style={{ width: '100%', accentColor: '#6366f1' }} />
                  </div>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.75rem' }}>
                      <span>Height (Y)</span>
                      <span style={{ color: '#a5b4fc', fontFamily: 'var(--font-mono)' }}>{Number(translateY).toFixed(2)}</span>
                    </div>
                    <input type="range" min="-1.5" max="1.5" step="0.05" value={translateY} onChange={(e) => setTranslateY(parseFloat(e.target.value))} style={{ width: '100%', accentColor: '#6366f1' }} />
                  </div>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.75rem' }}>
                      <span>Depth (Z)</span>
                      <span style={{ color: '#a5b4fc', fontFamily: 'var(--font-mono)' }}>{Number(translateZ).toFixed(2)}</span>
                    </div>
                    <input type="range" min="-1.0" max="1.0" step="0.05" value={translateZ} onChange={(e) => setTranslateZ(parseFloat(e.target.value))} style={{ width: '100%', accentColor: '#6366f1' }} />
                  </div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={floating}
                      onChange={(e) => setFloating(e.target.checked)}
                      style={{ width: '17px', height: '17px', accentColor: '#6366f1' }}
                    />
                    <span style={{ fontSize: '0.84rem' }}>Floating mode (stay upright & hover — halos & floating pets)</span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={staticLighting}
                      onChange={(e) => setStaticLighting(e.target.checked)}
                      style={{ width: '17px', height: '17px', accentColor: '#6366f1' }}
                    />
                    <span style={{ fontSize: '0.84rem' }}>Enable static fullbright lighting</span>
                  </label>
                </div>
              </div>

              <div className="form-group full-width" style={{ padding: '0.75rem', borderRadius: '8px', background: 'rgba(15, 23, 42, 0.45)', border: '1px solid var(--border)' }}>
                <label className="form-label" style={{ marginBottom: '0.5rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <FileCode size={14} color="#818cf8" />
                  <span>Package Files (Add, Replace, or Remove)</span>
                </label>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem', fontSize: '0.82rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                    <span style={{ color: '#cbd5e1', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      Model: <strong style={{ color: newModelFile ? '#a5b4fc' : '#f8fafc' }}>{newModelFile ? newModelFile.name : item.model_filename}</strong>
                    </span>
                    <label className="btn-secondary action-btn-sm" style={{ cursor: 'pointer', flexShrink: 0 }}>
                      <Upload size={13} />
                      <span>{newModelFile ? 'Picked' : 'Replace Model'}</span>
                      <input type="file" accept=".json,.geo.json" onChange={(e) => setNewModelFile(e.target.files?.[0] || null)} style={{ display: 'none' }} />
                    </label>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                    <span style={{ color: '#cbd5e1', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      Texture: <strong style={{ color: newTextureFile ? '#a5b4fc' : '#f8fafc' }}>{newTextureFile ? newTextureFile.name : item.texture_filename}</strong>
                    </span>
                    <label className="btn-secondary action-btn-sm" style={{ cursor: 'pointer', flexShrink: 0 }}>
                      <Upload size={13} />
                      <span>{newTextureFile ? 'Picked' : 'Replace Texture'}</span>
                      <input type="file" accept=".png,.apng,.webp,.gif,.jpg,.jpeg,image/*" onChange={(e) => setNewTextureFile(e.target.files?.[0] || null)} style={{ display: 'none' }} />
                    </label>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                    <span style={{ color: '#cbd5e1', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      Animation:{' '}
                      <strong style={{ color: removeAnimation ? '#fca5a5' : newAnimFile ? '#a5b4fc' : '#f8fafc' }}>
                        {removeAnimation ? 'Will be removed' : newAnimFile ? newAnimFile.name : (item.animation_filename || 'None')}
                      </strong>
                    </span>
                    <div style={{ display: 'flex', gap: '0.35rem', flexShrink: 0 }}>
                      <label className="btn-secondary action-btn-sm" style={{ cursor: 'pointer' }}>
                        <Upload size={13} />
                        <span>{newAnimFile ? 'Picked' : (item.animation_filename ? 'Replace' : 'Add Animation')}</span>
                        <input
                          type="file"
                          accept=".json,.animation.json"
                          onChange={(e) => {
                            const f = e.target.files?.[0] || null;
                            if (f) {
                              setNewAnimFile(f);
                              setRemoveAnimation(false);
                            }
                          }}
                          style={{ display: 'none' }}
                        />
                      </label>
                      {(item.animation_filename || newAnimFile) && !removeAnimation && (
                        <button
                          type="button"
                          className="btn-danger action-btn-sm"
                          onClick={() => {
                            setNewAnimFile(null);
                            setRemoveAnimation(true);
                          }}
                          title="Remove animation from package"
                        >
                          <Trash2 size={13} />
                          <span>Remove</span>
                        </button>
                      )}
                      {removeAnimation && (
                        <button
                          type="button"
                          className="btn-secondary action-btn-sm"
                          onClick={() => setRemoveAnimation(false)}
                        >
                          Undo
                        </button>
                      )}
                    </div>
                  </div>

                  {!removeAnimation && (item.animation_filename || newAnimFile) && (
                    <div style={{ marginTop: '0.2rem' }}>
                      <label className="form-label" style={{ fontSize: '0.76rem' }}>Idle Animation Name (optional)</label>
                      <input
                        type="text"
                        className="form-control"
                        value={idleAnimation}
                        onChange={(e) => setIdleAnimation(e.target.value)}
                        placeholder="e.g. animation.wings.idle (leave blank to auto-pick)"
                      />
                    </div>
                  )}
                </div>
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
