import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import {
  detectImageFormat,
  SUPPORTED_IMAGE_EXTENSIONS,
  DetectedImageFormat
} from './imageDetector.js';

export interface InspectedAssetFile {
  relativePath: string;
  size: number;
  extension: string;
  type: 'model' | 'texture' | 'animation' | 'meta' | 'manifest' | 'unknown';
  imageFormat?: DetectedImageFormat;
  isAnimatedImage?: boolean;
}

export interface InspectionResult {
  files: InspectedAssetFile[];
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

export function inspectDirectoryOrZip(targetPath: string): InspectionResult {
  const result: InspectionResult = {
    files: [],
    discoveredAnimations: [],
    isAnimated: false,
    errors: [],
    warnings: []
  };

  const stat = fs.statSync(targetPath);
  const tempFilesMap = new Map<string, Buffer>();

  if (stat.isFile() && targetPath.toLowerCase().endsWith('.zip')) {
    try {
      const zip = new AdmZip(targetPath);
      const entries = zip.getEntries();
      for (const entry of entries) {
        if (entry.isDirectory) continue;
        const entryName = entry.entryName.replace(/\\/g, '/');

        // Security check
        if (entryName.includes('..') || entryName.startsWith('/') || entryName.includes(':')) {
          result.errors.push(`Malicious path in ZIP entry: ${entryName}`);
          continue;
        }

        const buffer = entry.getData();
        tempFilesMap.set(entryName, buffer);
      }
    } catch (e: any) {
      result.errors.push(`Failed to read ZIP archive: ${e.message}`);
      return result;
    }
  } else if (stat.isDirectory()) {
    function walkDir(dir: string, baseDir: string) {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        const relPath = path.relative(baseDir, fullPath).replace(/\\/g, '/');
        if (entry.isDirectory()) {
          walkDir(fullPath, baseDir);
        } else if (entry.isFile()) {
          tempFilesMap.set(relPath, fs.readFileSync(fullPath));
        }
      }
    }
    walkDir(targetPath, targetPath);
  } else {
    result.errors.push(`Target is neither a directory nor a zip file: ${targetPath}`);
    return result;
  }

  // Analyze files
  const candidateModels: string[] = [];
  const candidateTextures: string[] = [];
  const candidateThumbnails: string[] = [];
  const candidateAnimations: string[] = [];

  for (const [relPath, buffer] of tempFilesMap.entries()) {
    const ext = path.extname(relPath).toLowerCase().replace('.', '');
    const filename = path.basename(relPath).toLowerCase();
    let type: InspectedAssetFile['type'] = 'unknown';
    let imageFormat: DetectedImageFormat | undefined;
    let isAnimatedImage = false;

    if (filename === 'manifest.json') {
      type = 'manifest';
    } else if (SUPPORTED_IMAGE_EXTENSIONS.has(ext)) {
      type = 'texture';
      const imgInfo = detectImageFormat(buffer);
      imageFormat = imgInfo.format;
      isAnimatedImage = imgInfo.isAnimated;

      if (imgInfo.isAnimated) {
        result.hasAnimatedTexture = true;
        result.animatedTextureFormat = imgInfo.format;
      }

      const isLikelyThumbnail =
        filename.includes('thumb') ||
        filename.includes('card') ||
        filename.includes('icon') ||
        filename.includes('preview');

      if (isLikelyThumbnail) {
        candidateThumbnails.push(relPath);
      } else {
        candidateTextures.push(relPath);
      }
    } else if (ext === 'json') {
      // Differentiate between geo, animation, meta
      try {
        const parsed = JSON.parse(buffer.toString('utf8'));
        if (parsed['minecraft:geometry'] || filename.includes('geo')) {
          type = 'model';
          candidateModels.push(relPath);
        } else if (parsed['animations'] || filename.includes('animation') || filename.includes('anim')) {
          type = 'animation';
          candidateAnimations.push(relPath);

          // Extract animation identifiers
          if (parsed['animations'] && typeof parsed['animations'] === 'object') {
            for (const animName of Object.keys(parsed['animations'])) {
              result.discoveredAnimations.push(animName);
            }
          }
        } else {
          type = 'meta';
        }
      } catch {
        type = 'unknown';
      }
    } else if (ext === 'mcmeta') {
      type = 'meta';
    }

    result.files.push({
      relativePath: relPath,
      size: buffer.length,
      extension: ext,
      type,
      imageFormat,
      isAnimatedImage
    });
  }

  // Model suggestions
  if (candidateModels.length === 1) {
    result.suggestedModel = candidateModels[0];
  } else if (candidateModels.length > 1) {
    result.warnings.push(`Multiple model files found (${candidateModels.join(', ')}). Admin selection required.`);
    result.suggestedModel = candidateModels[0];
  }

  // Texture and thumbnail suggestions
  if (candidateTextures.length === 0 && candidateThumbnails.length > 0) {
    // If only thumbnail candidates exist, fall back to them for model texture
    candidateTextures.push(...candidateThumbnails);
  }

  if (candidateTextures.length === 1) {
    result.suggestedTexture = candidateTextures[0];
  } else if (candidateTextures.length > 1) {
    result.warnings.push(`Multiple texture files found (${candidateTextures.join(', ')}). Admin selection required.`);
    result.suggestedTexture = candidateTextures[0];
  }

  if (candidateThumbnails.length > 0) {
    result.suggestedThumbnail = candidateThumbnails[0];
  } else if (candidateTextures.length > 0) {
    result.suggestedThumbnail = candidateTextures[0];
  }

  // Animation suggestions
  if (candidateAnimations.length > 0) {
    result.isAnimated = true;
    result.suggestedAnimation = candidateAnimations[0];

    // Suggest idle animation
    if (result.discoveredAnimations.length > 0) {
      const idleCandidate = result.discoveredAnimations.find(
        (a) => a.toLowerCase().includes('idle') || a.toLowerCase().includes('fly') || a.toLowerCase().includes('float')
      );
      result.suggestedIdleAnimation = idleCandidate || result.discoveredAnimations[0];
    }
  }

  // Category and slot suggestions (only if not already determined by model-specific inspection)
  if (!result.suggestedCategory || !result.suggestedSlot) {
    const allNames = Array.from(tempFilesMap.keys()).map((k) => k.toLowerCase()).join(' ');
    if (allNames.includes('wing')) {
      result.suggestedCategory = result.suggestedCategory || 'WINGS';
      result.suggestedSlot = result.suggestedSlot || 'BODY';
    } else if (allNames.includes('pet') || allNames.includes('dragon')) {
      result.suggestedCategory = result.suggestedCategory || 'PET';
      result.suggestedSlot = result.suggestedSlot || 'BODY';
    } else if (allNames.includes('aura')) {
      result.suggestedCategory = result.suggestedCategory || 'AURA';
      result.suggestedSlot = result.suggestedSlot || 'BODY';
    } else if (allNames.includes('boot') || allNames.includes('shoe') || allNames.includes('sneaker')) {
      result.suggestedCategory = result.suggestedCategory || 'BOOTS';
      result.suggestedSlot = result.suggestedSlot || 'LEGS';
    } else if (allNames.includes('fist') || allNames.includes('claw') || allNames.includes('glove')) {
      result.suggestedCategory = result.suggestedCategory || 'FISTS';
      result.suggestedSlot = result.suggestedSlot || 'ARMS';
    } else if (allNames.includes('mask') || allNames.includes('goggle') || allNames.includes('face')) {
      result.suggestedCategory = result.suggestedCategory || 'FACE';
      result.suggestedSlot = result.suggestedSlot || 'HEAD';
    } else if (allNames.includes('hat') || allNames.includes('helmet') || allNames.includes('crown')) {
      result.suggestedCategory = result.suggestedCategory || 'HEADWEAR';
      result.suggestedSlot = result.suggestedSlot || 'HEAD';
    } else if (allNames.includes('backpack') || allNames.includes('back') || allNames.includes('tail')) {
      result.suggestedCategory = result.suggestedCategory || 'BACK';
      result.suggestedSlot = result.suggestedSlot || 'BODY';
    }
  }

  return result;
}
