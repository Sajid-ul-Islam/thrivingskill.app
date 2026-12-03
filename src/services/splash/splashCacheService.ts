import { Image, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getSafeImageUri } from '../../utils/imageUtils';

export interface SplashCampaignConfig {
  active: boolean;
  version?: string | null;
  image_url?: string | null;
  background_color?: string | null;
  cta_text?: string | null;
  cta_text_bn?: string | null;
  start_timestamp?: number | null;
  end_timestamp?: number | null;
}

export interface CachedSplashCampaign {
  version: string;
  imageUrl: string;
  backgroundColor: string;
  ctaText: string | null;
  ctaTextBn: string | null;
  startTimestamp: number | null;
  endTimestamp: number | null;
  prefetched: boolean;
  updatedAt: number;
}

export const SPLASH_CACHE_STORAGE_KEY = '@thrivingskill_cached_splash_v1';
export const DEFAULT_SPLASH_BG_COLOR = '#012B55';
const HEX_COLOR_REGEX = /^#[0-9A-Fa-f]{6}$/;

let cachedSplashMemory: CachedSplashCampaign | null = null;
let hasHydratedSplashCache = false;
let inFlightHydratePromise: Promise<CachedSplashCampaign | null> | null = null;
const splashListeners = new Set<(splash: CachedSplashCampaign | null) => void>();

export function isSplashCacheHydrated(): boolean {
  return hasHydratedSplashCache;
}

export function resetSplashCacheState(): void {
  cachedSplashMemory = null;
  hasHydratedSplashCache = false;
  inFlightHydratePromise = null;
  notifySplashListeners(null);
}

function notifySplashListeners(next: CachedSplashCampaign | null): void {
  splashListeners.forEach((fn) => {
    try {
      fn(next);
    } catch {}
  });
}

export function subscribeSplashCache(
  listener: (splash: CachedSplashCampaign | null) => void
): () => void {
  splashListeners.add(listener);
  return () => {
    splashListeners.delete(listener);
  };
}

/**
 * Normalizes a 6-digit hex background color or returns the default brand navy.
 */
export function sanitizeSplashBgColor(raw?: string | null): string {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (HEX_COLOR_REGEX.test(trimmed)) {
      return trimmed.toUpperCase();
    }
  }
  return DEFAULT_SPLASH_BG_COLOR;
}

/**
 * Checks whether a remote or cached splash campaign is active for the given wall-clock timestamp.
 */
export function isSplashCampaignActive(
  campaign?:
    | Pick<SplashCampaignConfig, 'active' | 'image_url' | 'start_timestamp' | 'end_timestamp'>
    | Pick<CachedSplashCampaign, 'prefetched' | 'imageUrl' | 'startTimestamp' | 'endTimestamp'>
    | null,
  nowMs: number = Date.now()
): boolean {
  if (!campaign) return false;

  const isCached = 'prefetched' in campaign;
  if (isCached) {
    if (!campaign.prefetched || !campaign.imageUrl || !campaign.imageUrl.startsWith('https://')) {
      return false;
    }
    const startTs = campaign.startTimestamp;
    const endTs = campaign.endTimestamp;
    if (typeof startTs === 'number' && Number.isFinite(startTs) && startTs * 1000 > nowMs) {
      return false;
    }
    if (typeof endTs === 'number' && Number.isFinite(endTs) && endTs * 1000 <= nowMs) {
      return false;
    }
    return true;
  }

  if (!campaign.active) return false;
  const safeUrl = getSafeImageUri(campaign.image_url);
  if (!safeUrl.startsWith('https://')) return false;

  if (
    typeof campaign.start_timestamp === 'number' &&
    Number.isFinite(campaign.start_timestamp) &&
    campaign.start_timestamp * 1000 > nowMs
  ) {
    return false;
  }
  if (
    typeof campaign.end_timestamp === 'number' &&
    Number.isFinite(campaign.end_timestamp) &&
    campaign.end_timestamp * 1000 <= nowMs
  ) {
    return false;
  }

  return true;
}

/**
 * Synchronous read for instant 0ms splash display on cold start after hydrateSplashCache().
 */
export function getCachedSplashSync(nowMs: number = Date.now()): CachedSplashCampaign | null {
  if (!cachedSplashMemory) return null;
  return isSplashCampaignActive(cachedSplashMemory, nowMs) ? cachedSplashMemory : null;
}

/**
 * Hydrates cached splash metadata from AsyncStorage during app startup (no network I/O).
 * App.tsx is the single startup owner; concurrent calls are deduplicated and subscribers are notified.
 */
export async function hydrateSplashCache(nowMs?: number): Promise<CachedSplashCampaign | null> {
  const effectiveNow = nowMs ?? Date.now();

  if (nowMs === undefined && inFlightHydratePromise) {
    return inFlightHydratePromise;
  }

  const runHydrate = async (): Promise<CachedSplashCampaign | null> => {
    try {
      const raw = await AsyncStorage.getItem(SPLASH_CACHE_STORAGE_KEY);
      if (!raw) {
        cachedSplashMemory = null;
        hasHydratedSplashCache = true;
        notifySplashListeners(null);
        return null;
      }
      const parsed = JSON.parse(raw) as CachedSplashCampaign;
      if (!isSplashCampaignActive(parsed, effectiveNow)) {
        cachedSplashMemory = null;
        hasHydratedSplashCache = true;
        await AsyncStorage.removeItem(SPLASH_CACHE_STORAGE_KEY).catch(() => {});
        notifySplashListeners(null);
        return null;
      }
      cachedSplashMemory = parsed;
      hasHydratedSplashCache = true;
      notifySplashListeners(parsed);
      return parsed;
    } catch {
      cachedSplashMemory = null;
      hasHydratedSplashCache = true;
      notifySplashListeners(null);
      return null;
    } finally {
      if (nowMs === undefined) {
        inFlightHydratePromise = null;
      }
    }
  };

  const promise = runHydrate();
  if (nowMs === undefined) {
    inFlightHydratePromise = promise;
  }
  return promise;
}

/**
 * Downloads & caches an active remote splash poster in the background so the NEXT cold launch
 * renders it with 0ms delay and automatic fallback to the bundled poster if prefetch fails.
 */
export async function syncRemoteSplashCampaign(
  campaign?: SplashCampaignConfig | null,
  nowMs: number = Date.now()
): Promise<CachedSplashCampaign | null> {
  if (!campaign || !isSplashCampaignActive(campaign, nowMs)) {
    cachedSplashMemory = null;
    hasHydratedSplashCache = true;
    await AsyncStorage.removeItem(SPLASH_CACHE_STORAGE_KEY).catch(() => {});
    notifySplashListeners(null);
    return null;
  }

  const safeUrl = getSafeImageUri(campaign.image_url);
  if (!safeUrl.startsWith('https://')) {
    return null;
  }

  const version = String(campaign.version || safeUrl).trim();
  const backgroundColor = sanitizeSplashBgColor(campaign.background_color);
  const ctaText =
    typeof campaign.cta_text === 'string' && campaign.cta_text.trim().length > 0
      ? campaign.cta_text.trim()
      : null;
  const ctaTextBn =
    typeof campaign.cta_text_bn === 'string' && campaign.cta_text_bn.trim().length > 0
      ? campaign.cta_text_bn.trim()
      : null;
  const startTimestamp =
    typeof campaign.start_timestamp === 'number' && Number.isFinite(campaign.start_timestamp)
      ? campaign.start_timestamp
      : null;
  const endTimestamp =
    typeof campaign.end_timestamp === 'number' && Number.isFinite(campaign.end_timestamp)
      ? campaign.end_timestamp
      : null;

  let alreadyPrefetched = false;
  try {
    const existingRaw = await AsyncStorage.getItem(SPLASH_CACHE_STORAGE_KEY);
    if (existingRaw) {
      const existing = JSON.parse(existingRaw) as CachedSplashCampaign;
      if (existing.prefetched && existing.version === version && existing.imageUrl === safeUrl) {
        alreadyPrefetched = true;
      }
    }
  } catch {}

  if (!alreadyPrefetched) {
    let ok = false;
    try {
      if (Platform.OS === 'web') {
        ok = true;
      } else if (typeof Image.prefetch === 'function') {
        ok = Boolean(await Image.prefetch(safeUrl));
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      return null;
    }
  }

  const record: CachedSplashCampaign = {
    version,
    imageUrl: safeUrl,
    backgroundColor,
    ctaText,
    ctaTextBn,
    startTimestamp,
    endTimestamp,
    prefetched: true,
    updatedAt: nowMs,
  };

  cachedSplashMemory = record;
  hasHydratedSplashCache = true;
  await AsyncStorage.setItem(SPLASH_CACHE_STORAGE_KEY, JSON.stringify(record)).catch(() => {});
  notifySplashListeners(record);
  return record;
}
