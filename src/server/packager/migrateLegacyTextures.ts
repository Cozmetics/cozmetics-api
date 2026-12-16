import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { Repository } from '../db/repository.js';
import { AppConfig } from '../config.js';
import { buildCosmeticPackage } from './builder.js';

const LEGACY_TEXTURE_EXTS = new Set(['.webp', '.gif', '.apng']);

/**
 * Converts any existing cosmetic ZIP packages whose texture is still a legacy
 * WebP / GIF / APNG file into a lossless PNG or vertical PNG spritesheet.
 * Safe and idempotent: once converted, texture_filename ends in .png so it is skipped.
 */
export async function migrateLegacyWebpPackages(repo: Repository, config: AppConfig): Promise<number> {
  const items = repo.getAllCosmetics();
  let migratedCount = 0;

  for (const item of items) {
    const texExt = path.extname(item.texture_filename || '').toLowerCase();
    if (!LEGACY_TEXTURE_EXTS.has(texExt)) continue;

    const pkgPath = path.join(config.packagesDir, item.package_filename);
    if (!fs.existsSync(pkgPath)) continue;

    try {
      const zip = new AdmZip(pkgPath);
      const manifestEntry = zip.getEntry('manifest.json');
      const existingManifest = manifestEntry ? JSON.parse(manifestEntry.getData().toString('utf8')) : {};

      const readEntry = (name?: string | null): { filename: string; buffer: Buffer } | undefined => {
        if (!name) return undefined;
        const e = zip.getEntry(name) || zip.getEntry(path.basename(name));
        return e ? { filename: path.basename(name), buffer: e.getData() } : undefined;
      };

      const modelAsset = readEntry(existingManifest.model || item.model_filename);
      const textureAsset = readEntry(existingManifest.texture || item.texture_filename);
      const animAsset = readEntry(existingManifest.animation || item.animation_filename);
      if (!modelAsset || !textureAsset) continue;

      const buildResult = await buildCosmeticPackage({
        id: item.id,
        version: item.version,
        slot: item.slot,
        transform: {
          translate_y: item.translate_y,
          translate_z: item.translate_z ?? 0.0,
          scale: item.scale,
          static_lighting: Boolean(item.static_lighting),
          floating: Boolean(item.floating)
        },
        model: modelAsset,
        texture: textureAsset,
        animation: animAsset
          ? { ...animAsset, idleAnimation: existingManifest.idle_animation ?? item.idle_animation ?? undefined }
          : undefined
      });

      if (buildResult.manifestObj.texture === item.texture_filename && buildResult.hash === item.hash) {
        continue;
      }

      fs.writeFileSync(pkgPath, buildResult.zipBuffer);
      const hasAnimatedTexture = Boolean(
        buildResult.manifestObj.texture_frames && buildResult.manifestObj.texture_frames > 1
      );

      repo.updateCosmeticAssets(item.id, {
        model_filename: buildResult.manifestObj.model,
        texture_filename: buildResult.manifestObj.texture,
        animation_filename: buildResult.manifestObj.animation || null,
        idle_animation: buildResult.manifestObj.animation
          ? (existingManifest.idle_animation ?? item.idle_animation ?? null)
          : null,
        is_animated: buildResult.manifestObj.animation || hasAnimatedTexture ? 1 : 0,
        hash: buildResult.hash
      });

      migratedCount++;
    } catch (err) {
      console.warn(`[Migration] Failed to convert legacy texture for ${item.id}:`, err);
    }
  }

  return migratedCount;
}
