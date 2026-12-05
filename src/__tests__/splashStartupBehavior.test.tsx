import React from 'react';
import { Image } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { BrandSplashScreen } from '../components/splash/BrandSplashScreen';
import {
  DEFAULT_SPLASH_BG_COLOR,
  SPLASH_CACHE_STORAGE_KEY,
  CachedSplashCampaign,
  getCachedSplashSync,
  hydrateSplashCache,
  resetSplashCacheState,
  syncRemoteSplashCampaign,
} from '../services/splash/splashCacheService';

const fs = require('fs');
const path = require('path');

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('expo-status-bar', () => ({
  StatusBar: () => null,
}));

jest.mock('@expo/vector-icons/Ionicons', () => () => null);
jest.mock('../utils/haptics', () => ({ triggerHaptic: jest.fn() }));
jest.mock('../context/LanguageContext', () => ({
  useLanguage: () => ({ isBangla: false, language: 'en' }),
}));
jest.mock('../components/modals/DeveloperOptionsModal', () => ({
  DeveloperOptionsModal: () => null,
}));

describe('Splash-screen startup behavior & single hydration owner (P1)', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
    resetSplashCacheState();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('eliminates redundant AsyncStorage reads: App startup owns hydration while BrandSplashScreen only subscribes', async () => {
    const getItemSpy = jest.spyOn(AsyncStorage, 'getItem');

    // Mounting BrandSplashScreen does NOT trigger any AsyncStorage.getItem read
    const screen = await render(<BrandSplashScreen isLoading={true} />);
    expect(getItemSpy).not.toHaveBeenCalled();

    // Concurrent calls to hydrateSplashCache() deduplicate to a single AsyncStorage read
    await act(async () => {
      await Promise.all([hydrateSplashCache(), hydrateSplashCache()]);
    });
    expect(getItemSpy).toHaveBeenCalledTimes(1);
    expect(getItemSpy).toHaveBeenCalledWith(SPLASH_CACHE_STORAGE_KEY);

    await screen.unmount();
  });

  it('first launch with no cached poster renders bundled fallback poster, default navy backdrop, and default CTA', async () => {
    await hydrateSplashCache();
    const screen = await render(<BrandSplashScreen />);

    const poster = screen.getByTestId('brand-splash-poster');
    expect(poster.props.source).not.toEqual(expect.objectContaining({ uri: expect.any(String) }));
    expect(screen.getByTestId('brand-splash-frame').props.style).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ backgroundColor: DEFAULT_SPLASH_BG_COLOR }),
      ])
    );
    expect(screen.getByText('Get Started')).toBeTruthy();

    await screen.unmount();
  });

  it('launch with an active remote poster updates mounted BrandSplashScreen once App hydrates', async () => {
    const nowMs = Date.now();
    const posterUrl = 'https://thrivingskill.com/wp-content/uploads/2026/active-splash.jpg';
    const stored: CachedSplashCampaign = {
      version: 'active-v1',
      imageUrl: posterUrl,
      backgroundColor: '#162538',
      ctaText: 'Join Live Cohort',
      ctaTextBn: 'লাইভ ব্যাচে যুক্ত হোন',
      startTimestamp: Math.floor((nowMs - 60_000) / 1000),
      endTimestamp: Math.floor((nowMs + 3_600_000) / 1000),
      prefetched: true,
      updatedAt: nowMs - 10_000,
    };
    await AsyncStorage.setItem(SPLASH_CACHE_STORAGE_KEY, JSON.stringify(stored));

    // Mount splash before App's startup hydration finishes (mirrors App.tsx cold launch)
    const screen = await render(<BrandSplashScreen isLoading={true} />);

    await act(async () => {
      await hydrateSplashCache(nowMs);
    });

    await waitFor(() => {
      expect(screen.getByTestId('brand-splash-poster').props.source).toEqual(
        expect.objectContaining({ uri: posterUrl })
      );
    });
    expect(screen.getByTestId('brand-splash-frame').props.style).toEqual(
      expect.arrayContaining([expect.objectContaining({ backgroundColor: '#162538' })])
    );
    expect(screen.getByText('Join Live Cohort')).toBeTruthy();

    await screen.unmount();
  });

  it('expired campaign is purged on startup hydration and falls back to bundled poster', async () => {
    const nowMs = Date.now();
    const expired: CachedSplashCampaign = {
      version: 'expired-v1',
      imageUrl: 'https://thrivingskill.com/wp-content/uploads/2026/expired-splash.jpg',
      backgroundColor: '#24364B',
      ctaText: 'Expired Offer',
      ctaTextBn: null,
      startTimestamp: Math.floor((nowMs - 7_200_000) / 1000),
      endTimestamp: Math.floor((nowMs - 60_000) / 1000),
      prefetched: true,
      updatedAt: nowMs - 7_200_000,
    };
    await AsyncStorage.setItem(SPLASH_CACHE_STORAGE_KEY, JSON.stringify(expired));

    const hydrated = await hydrateSplashCache(nowMs);
    expect(hydrated).toBeNull();
    expect(getCachedSplashSync(nowMs)).toBeNull();
    expect(await AsyncStorage.getItem(SPLASH_CACHE_STORAGE_KEY)).toBeNull();

    const screen = await render(<BrandSplashScreen />);
    expect(screen.getByTestId('brand-splash-poster').props.source).not.toEqual(
      expect.objectContaining({ uri: expect.any(String) })
    );
    expect(screen.getByText('Get Started')).toBeTruthy();

    await screen.unmount();
  });

  it('offline launch performs zero network calls and displays previously prefetched remote poster', async () => {
    const fetchSpy = jest.fn();
    const originalFetch = globalThis.fetch;
    (globalThis as any).fetch = fetchSpy;

    try {
      const nowMs = Date.now();
      const posterUrl = 'https://thrivingskill.com/wp-content/uploads/2026/offline-splash.jpg';
      const stored: CachedSplashCampaign = {
        version: 'offline-v1',
        imageUrl: posterUrl,
        backgroundColor: '#102F53',
        ctaText: 'Continue Offline',
        ctaTextBn: null,
        startTimestamp: null,
        endTimestamp: null,
        prefetched: true,
        updatedAt: nowMs,
      };
      await AsyncStorage.setItem(SPLASH_CACHE_STORAGE_KEY, JSON.stringify(stored));

      const hydrated = await hydrateSplashCache(nowMs);
      expect(hydrated?.imageUrl).toBe(posterUrl);
      expect(fetchSpy).not.toHaveBeenCalled();

      const screen = await render(<BrandSplashScreen />);
      expect(screen.getByTestId('brand-splash-poster').props.source).toEqual(
        expect.objectContaining({ uri: posterUrl })
      );
      expect(screen.getByText('Continue Offline')).toBeTruthy();
      await screen.unmount();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('failed image prefetch does not persist unprefetched URL and runtime load error reverts to bundled poster', async () => {
    const badUrl = 'https://thrivingskill.com/wp-content/uploads/2026/broken-splash.jpg';
    jest.spyOn(Image, 'prefetch').mockRejectedValueOnce(new Error('CDN 503'));

    const synced = await syncRemoteSplashCampaign({
      active: true,
      version: 'broken-v1',
      image_url: badUrl,
      background_color: '#162538',
      cta_text: 'Should Not Render',
    });
    expect(synced).toBeNull();
    expect(await AsyncStorage.getItem(SPLASH_CACHE_STORAGE_KEY)).toBeNull();

    // Even if a previously prefetched image errors at runtime, BrandSplashScreen falls back cleanly.
    const goodUrl = 'https://thrivingskill.com/wp-content/uploads/2026/flaky-splash.jpg';
    jest.spyOn(Image, 'prefetch').mockResolvedValueOnce(true);
    await syncRemoteSplashCampaign({
      active: true,
      version: 'flaky-v1',
      image_url: goodUrl,
      background_color: '#162538',
      cta_text: 'Remote CTA',
    });

    const screen = await render(<BrandSplashScreen />);
    expect(screen.getByText('Remote CTA')).toBeTruthy();

    await fireEvent(screen.getByTestId('brand-splash-poster'), 'error');
    await waitFor(() => {
      expect(screen.getByText('Get Started')).toBeTruthy();
      expect(screen.getByTestId('brand-splash-poster').props.source).not.toEqual(
        expect.objectContaining({ uri: goodUrl })
      );
    });
    await screen.unmount();
  });

  it('remote campaign reset clears cached poster from AsyncStorage and immediately reverts mounted splash', async () => {
    const posterUrl = 'https://thrivingskill.com/wp-content/uploads/2026/reset-splash.jpg';
    jest.spyOn(Image, 'prefetch').mockResolvedValueOnce(true);

    await syncRemoteSplashCampaign({
      active: true,
      version: 'reset-v1',
      image_url: posterUrl,
      background_color: '#162538',
      cta_text: 'Campaign CTA',
    });

    const screen = await render(<BrandSplashScreen />);
    expect(screen.getByText('Campaign CTA')).toBeTruthy();

    // Admin clicks Reset in WordPress -> config returns active: false / null
    await act(async () => {
      await syncRemoteSplashCampaign({ active: false });
    });

    await waitFor(() => {
      expect(screen.getByText('Get Started')).toBeTruthy();
      expect(screen.getByTestId('brand-splash-poster').props.source).not.toEqual(
        expect.objectContaining({ uri: posterUrl })
      );
    });
    expect(await AsyncStorage.getItem(SPLASH_CACHE_STORAGE_KEY)).toBeNull();
    await screen.unmount();
  });
});

describe('Automated plugin deployment workflow SSH security & rollback (P1)', () => {
  it('enforces pinned SSH host verification without ssh-keyscan and includes activation/parity rollback', () => {
    const workflowPath = path.resolve('.github', 'workflows', 'deploy-plugin.yml');
    const yml = fs.readFileSync(workflowPath, 'utf8');

    expect(yml).not.toContain('ssh-keyscan');
    expect(yml).toContain('WP_SSH_KNOWN_HOSTS');
    expect(yml).toContain('WP_SSH_HOST_FINGERPRINT');
    expect(yml).toContain('StrictHostKeyChecking=yes');
    expect(yml).toContain('UserKnownHostsFile=~/.ssh/known_hosts');
    expect(yml).toContain('environment: ${{ inputs.environment }}');
    expect(yml).toContain('concurrency:');
    expect(yml).toContain('ts-mobile-bridge-backup-');
    expect(yml).toContain('rollback');
    expect(yml).toContain('wp plugin is-active ts-mobile-bridge');
    // Post-deploy parity check must be read-only (never invoke --journey or require login credentials)
    const executableYml = yml
      .split(/\r?\n/)
      .filter((line: string) => !line.trim().startsWith('#'))
      .join('\n');
    expect(executableYml).toContain('--allow-unauthenticated-skip');
    expect(executableYml).not.toContain('--journey');
  });
});
