import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
} from 'react';
import { YouTubeVideo, YOUTUBE_VIDEOS } from '../data/youtubeVideos';
import {
  syncLatestYouTubeVideos,
  getSavedVideoIds,
  saveVideoIds,
  getLastWatchedVideo,
  saveLastWatchedVideo,
} from '../services/youtubeService';

export type PlayerMode = 'modal' | 'mini' | 'closed';

interface YouTubeContextType {
  videos: YouTubeVideo[];
  activeVideo: YouTubeVideo | null;
  lastWatchedVideo: YouTubeVideo | null;
  playerMode: PlayerMode;
  savedVideoIds: string[];
  savedVideos: YouTubeVideo[];
  isLoading: boolean;
  playVideo: (video: YouTubeVideo, mode?: 'modal' | 'mini') => void;
  minimizePlayer: () => void;
  maximizePlayer: () => void;
  closePlayer: () => void;
  toggleSaveVideo: (videoId: string) => void;
  isSaved: (videoId: string) => boolean;
  refreshVideos: () => Promise<void>;
}

const YouTubeContext = createContext<YouTubeContextType | undefined>(undefined);

export const YouTubeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [videos, setVideos] = useState<YouTubeVideo[]>(YOUTUBE_VIDEOS);
  const [activeVideo, setActiveVideo] = useState<YouTubeVideo | null>(null);
  const [lastWatchedVideo, setLastWatchedVideo] = useState<YouTubeVideo | null>(null);
  const [playerMode, setPlayerMode] = useState<PlayerMode>('closed');
  const [savedVideoIds, setSavedVideoIds] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  // Initialize saved videos, last watched video & background RSS sync
  useEffect(() => {
    let mounted = true;
    getSavedVideoIds()
      .then((ids) => {
        if (mounted) setSavedVideoIds(ids);
      })
      .catch(() => {});

    getLastWatchedVideo()
      .then((last) => {
        if (mounted && last) setLastWatchedVideo(last);
      })
      .catch(() => {});

    // Initial background sync
    syncLatestYouTubeVideos()
      .then((synced) => {
        if (mounted && synced && synced.length > 0) {
          setVideos(synced);
        }
      })
      .catch(() => {});

    return () => {
      mounted = false;
    };
  }, []);

  const refreshVideos = useCallback(async () => {
    setIsLoading(true);
    try {
      const synced = await syncLatestYouTubeVideos();
      if (synced && synced.length > 0) {
        setVideos(synced);
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  const playVideo = useCallback((video: YouTubeVideo, mode: 'modal' | 'mini' = 'modal') => {
    setActiveVideo(video);
    setLastWatchedVideo(video);
    saveLastWatchedVideo(video);
    setPlayerMode(mode);
  }, []);

  const minimizePlayer = useCallback(() => {
    setPlayerMode('mini');
  }, []);

  const activeVideoRef = useRef<YouTubeVideo | null>(activeVideo);
  activeVideoRef.current = activeVideo;

  const maximizePlayer = useCallback(() => {
    if (activeVideoRef.current) {
      setPlayerMode('modal');
    }
  }, []);

  const closePlayer = useCallback(() => {
    setPlayerMode('closed');
    setActiveVideo(null);
  }, []);

  const toggleSaveVideo = useCallback((videoId: string) => {
    setSavedVideoIds((prev) => {
      const next = prev.includes(videoId)
        ? prev.filter((id) => id !== videoId)
        : [...prev, videoId];
      saveVideoIds(next);
      return next;
    });
  }, []);

  const savedVideoIdSet = useMemo(() => new Set(savedVideoIds), [savedVideoIds]);

  const isSaved = useCallback((videoId: string) => savedVideoIdSet.has(videoId), [savedVideoIdSet]);

  // Derive saved videos list
  const savedVideos = useMemo(
    () => videos.filter((v) => savedVideoIdSet.has(v.id)),
    [videos, savedVideoIdSet]
  );

  const value = useMemo<YouTubeContextType>(
    () => ({
      videos,
      activeVideo,
      lastWatchedVideo,
      playerMode,
      savedVideoIds,
      savedVideos,
      isLoading,
      playVideo,
      minimizePlayer,
      maximizePlayer,
      closePlayer,
      toggleSaveVideo,
      isSaved,
      refreshVideos,
    }),
    [
      videos,
      activeVideo,
      lastWatchedVideo,
      playerMode,
      savedVideoIds,
      savedVideos,
      isLoading,
      playVideo,
      minimizePlayer,
      maximizePlayer,
      closePlayer,
      toggleSaveVideo,
      isSaved,
      refreshVideos,
    ]
  );

  return <YouTubeContext.Provider value={value}>{children}</YouTubeContext.Provider>;
};

export const useYouTube = (): YouTubeContextType => {
  const context = useContext(YouTubeContext);
  if (!context) {
    throw new Error('useYouTube must be used within a YouTubeProvider');
  }
  return context;
};
