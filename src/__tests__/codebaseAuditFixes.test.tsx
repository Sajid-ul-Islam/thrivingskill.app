import React from 'react';
import { Text, TouchableOpacity } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Course } from '../types';
import { transformWpCourse } from '../services/api/transformers';
import {
  AnalyticsService,
  getAnalyticsStateStorageKey,
} from '../services/analytics/analyticsService';
import { SyncQueueManager, OfflineMutation } from '../services/offline/syncQueue';
import { HttpClient, ApiError } from '../services/api/httpClient';
import { AuthProvider, useAuth } from '../context/AuthContext';
import { FeedbackProvider, useFeedbackActions } from '../context/FeedbackContext';
import { LearningProvider, useLearning } from '../context/LearningContext';
import { CoursesService } from '../services/api/coursesService';
import * as wordpressApi from '../services/wordpressApi';
import { ProfileLearningAnalytics } from '../components/analytics/ProfileLearningAnalytics';
import { lightColors } from '../theme/colors';

jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    isAvailableAsync: jest.fn(async () => true),
    getItemAsync: jest.fn(async (key: string) => (store.has(key) ? store.get(key)! : null)),
    setItemAsync: jest.fn(async (key: string, val: string) => {
      store.set(key, String(val));
    }),
    deleteItemAsync: jest.fn(async (key: string) => {
      store.delete(key);
    }),
  };
});

jest.mock('@expo/vector-icons/Ionicons', () => () => null);
jest.mock('../utils/haptics', () => ({ triggerHaptic: jest.fn() }));
jest.mock('react-native-svg', () => {
  const ReactActual = require('react');
  const { View, Text: RNText } = require('react-native');
  const Stub = (props: any) => ReactActual.createElement(View, props, props.children);
  const TextStub = (props: any) => ReactActual.createElement(RNText, props, props.children);
  return {
    __esModule: true,
    default: Stub,
    Circle: Stub,
    G: Stub,
    Text: TextStub,
    Defs: Stub,
    LinearGradient: Stub,
    Stop: Stub,
    Path: Stub,
    Line: Stub,
  };
});

describe('Full Codebase Audit Regression Fixes', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
    HttpClient.setAuthToken(null);
    SyncQueueManager.setUserScope('guest');
    await SyncQueueManager.clearQueue('guest');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('transformWpCourse preserves genuine free courses as 0 instead of fabricating $15 / ৳1200', () => {
    const freeCourse = transformWpCourse({
      id: 9991,
      name: 'Free Introductory Masterclass',
      price: 0,
      origin_price: 0,
      price_rendered: 'Free',
      status: 'publish',
    });

    expect(freeCourse.price).toBe(0);
    expect(freeCourse.priceBdt).toBe(0);
    expect(freeCourse.originalPrice).toBe(0);
    expect(freeCourse.originalPriceBdt).toBe(0);
  });

  it('SyncQueueManager preserves offline mutations without burning attempts or dropping after >5 offline retries', async () => {
    await SyncQueueManager.enqueue('COMPLETE_LESSON', '/learnpress/v1/lessons/finish', {
      id: 202,
      courseId: 101,
    });

    const postSpy = jest
      .spyOn(HttpClient, 'post')
      .mockRejectedValue(new ApiError('Network offline', 0));

    for (let i = 0; i < 7; i++) {
      await SyncQueueManager.processQueue();
    }

    const remaining = await SyncQueueManager.getPendingMutations();
    expect(remaining).toHaveLength(1);
    expect(remaining[0].action).toBe('COMPLETE_LESSON');
    expect(remaining[0].attempts).toBe(0);
    expect(postSpy).toHaveBeenCalled();

    await SyncQueueManager.clearQueue();
  });

  it('AnalyticsService preserves persisted totals across pre-hydration events and does not double-count on hydrate(true)', async () => {
    const learnerId = 'test-user-audit';
    const stateKey = getAnalyticsStateStorageKey(learnerId);
    await AsyncStorage.setItem(
      stateKey,
      JSON.stringify({
        totals: {
          impressions: 4,
          clicks: 2,
          conversions: 1,
          unattributedConversions: 0,
          duplicateConversions: 0,
        },
        sourceMetrics: {
          home: { impressions: 4, clicks: 2, conversions: 1 },
        },
        positionMetrics: {},
        impressedCardKeys: [],
        recentCardImpressions: [],
        pendingClicks: [],
        attributions: [],
        convertedCourseKeys: [],
      })
    );

    AnalyticsService.setUser({ id: learnerId });
    // Pre-hydration event must merge with disk rather than wiping seeded values
    AnalyticsService.trackRecommendationImpression(['202'], {
      surface: 'home',
      source: 'home',
      recommendationId: 'rec-prehydrate',
    });

    await waitFor(async () => {
      const raw = await AsyncStorage.getItem(stateKey);
      let parsed: any = null;
      try {
        parsed = raw ? JSON.parse(raw) : null;
      } catch {
        parsed = null;
      }
      expect(parsed?.totals?.impressions).toBe(5);
      expect(parsed?.totals?.clicks).toBe(2);
    });

    // Force-hydrating must NOT double-count already-hydrated totals
    await AnalyticsService.hydrate(true);
    const metrics = AnalyticsService.getRecommendationMetrics();
    expect(metrics.impressions).toBe(5);
    expect(metrics.clicks).toBe(2);
    expect(metrics.conversions).toBe(1);
  });

  it('AuthProvider does not re-run startup hydration or reset guest mode when FeedbackProvider shows a toast', async () => {
    const getItemSpy = jest.spyOn(AsyncStorage, 'getItem');

    const Probe: React.FC = () => {
      const { isGuest, continueAsGuest } = useAuth();
      const { showToast } = useFeedbackActions();
      return (
        <>
          <Text testID="guest-state">{isGuest ? 'guest' : 'none'}</Text>
          <TouchableOpacity testID="enter-guest" onPress={continueAsGuest} />
          <TouchableOpacity
            testID="fire-toast"
            onPress={() => showToast({ message: 'Hello toast', type: 'info' })}
          />
        </>
      );
    };

    const view = await render(
      <FeedbackProvider>
        <AuthProvider>
          <Probe />
        </AuthProvider>
      </FeedbackProvider>
    );

    await waitFor(() => {
      expect(view.getByTestId('guest-state').props.children).toBe('none');
    });

    const readsAfterBoot = getItemSpy.mock.calls.length;

    await act(async () => {
      fireEvent.press(view.getByTestId('enter-guest'));
    });
    expect(view.getByTestId('guest-state').props.children).toBe('guest');

    await act(async () => {
      fireEvent.press(view.getByTestId('fire-toast'));
    });

    // Guest mode must remain active and startup hydration must not re-run
    expect(view.getByTestId('guest-state').props.children).toBe('guest');
    expect(getItemSpy.mock.calls.length).toBe(readsAfterBoot);

    await view.unmount();
  });

  it('ProfileLearningAnalytics safely renders when weeklyActivity is passed as an empty array', async () => {
    const view = await render(
      <ProfileLearningAnalytics
        enrolledCount={2}
        inProgressCount={1}
        completedCount={1}
        totalHours="4.0"
        certificatesCount={1}
        completionRate={50}
        weeklyActivity={[]}
        colors={lightColors}
        isBangla={false}
      />
    );

    expect(view.getByText('Learning Analytics & Progress')).toBeTruthy();
    await view.unmount();
  });

  it('LearningContext.markLessonCompleted updates progress and enqueues COMPLETE_LESSON + COMPLETE_COURSE cleanly', async () => {
    const stubMutation: OfflineMutation = {
      id: 'mut-1',
      idempotencyKey: 'sync_test',
      action: 'COMPLETE_LESSON',
      endpoint: '/learnpress/v1/lessons/finish',
      method: 'POST',
      payload: { id: '901', course_id: '501' },
      createdAt: Date.now(),
      attempts: 0,
      maxAttempts: 5,
    };
    const stubCourse: Course = {
      id: '501',
      title: 'Free Single-Lesson Course',
      slug: 'free-single-lesson-course',
      subtitle: 'Demo subtitle',
      category: 'excel-data',
      level: 'Beginner',
      rating: 5,
      reviewsCount: 1,
      enrolledCount: 10,
      price: 0,
      priceBdt: 0,
      originalPrice: 0,
      originalPriceBdt: 0,
      thumbnail: '',
      durationHours: 1,
      lecturesCount: 1,
      certificateIncluded: true,
      language: 'English',
      lastUpdated: '2026-12-05',
      instructor: {
        id: 'inst-1',
        name: 'Instructor',
        title: 'Lead Trainer',
        company: 'Thriving Skills',
        avatar: '',
        bio: 'Instructor bio',
        rating: 5,
        studentsCount: 100,
        coursesCount: 3,
      },
      highlights: ['Lesson 1'],
      description: 'Demo',
      prerequisites: [],
      modules: [
        {
          id: 'mod-1',
          title: 'Module 1',
          lessons: [{ id: '901', title: 'Lesson 1', duration: '10m', type: 'lesson' }],
        },
      ],
      reviews: [],
    };
    jest.spyOn(CoursesService, 'getCachedCoursesSync').mockReturnValue([stubCourse]);
    jest.spyOn(wordpressApi, 'fetchWpCourses').mockResolvedValue([stubCourse]);
    const enqueueSpy = jest.spyOn(SyncQueueManager, 'enqueue').mockResolvedValue(stubMutation);
    jest.spyOn(SyncQueueManager, 'processQueue').mockResolvedValue({
      processed: 0,
      succeeded: 0,
      failed: 0,
    });

    let ctxRef: ReturnType<typeof useLearning> | null = null;
    const Capture: React.FC = () => {
      ctxRef = useLearning();
      return null;
    };

    const view = await render(
      <FeedbackProvider>
        <AuthProvider>
          <LearningProvider>
            <Capture />
          </LearningProvider>
        </AuthProvider>
      </FeedbackProvider>
    );

    await waitFor(() => {
      expect(ctxRef?.courses.some((c) => c.id === '501')).toBe(true);
    });

    await act(async () => {
      ctxRef!.markLessonCompleted('501', '901');
    });

    expect(ctxRef!.userProgress['501']?.completedLessonIds).toContain('901');
    expect(ctxRef!.userProgress['501']?.isCompleted).toBe(true);
    await waitFor(() => {
      expect(enqueueSpy).toHaveBeenCalledWith(
        'COMPLETE_LESSON',
        '/learnpress/v1/lessons/finish',
        expect.objectContaining({ id: '901', course_id: '501' }),
        'POST',
        5,
        expect.any(String)
      );
      expect(enqueueSpy).toHaveBeenCalledWith(
        'COMPLETE_COURSE',
        '/learnpress/v1/courses/finish',
        expect.objectContaining({ id: '501' }),
        'POST',
        5,
        expect.any(String)
      );
    });

    await view.unmount();
  });
});
