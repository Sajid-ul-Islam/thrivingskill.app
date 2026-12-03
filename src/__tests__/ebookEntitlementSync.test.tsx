import React from 'react';
import { render, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  EbookModal,
  STORAGE_KEY_PURCHASED_EBOOKS,
  getEbookEntitlementStorageKey,
  resolveVerifiedEbookEntitlements,
} from '../components/modals/EbookModal';
import { CompanionService } from '../services/api/companionService';
import { EbookItem } from '../services/site/siteNavigationService';

const mockUseAuth = jest.fn();
const mockUseLearning = jest.fn();

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('@expo/vector-icons/Ionicons', () => () => null);
jest.mock('../utils/haptics', () => ({ triggerHaptic: jest.fn() }));
jest.mock('../context/ThemeContext', () => ({
  useTheme: () => ({
    isDark: false,
    colors: {
      background: '#FFFFFF',
      surface: '#FFFFFF',
      surfaceCard: '#FFFFFF',
      surfaceSubtle: '#F8FAFC',
      border: '#E2E8F0',
      text: '#102F53',
      textMuted: '#64748B',
      primary: '#102F53',
      primaryLight: '#E8EEF5',
      onPrimary: '#FFFFFF',
      accent: '#E34234',
      onAccent: '#FFFFFF',
      cardShadow: '#102F53',
    },
  }),
}));

jest.mock('../context/LanguageContext', () => ({
  useLanguage: () => ({ isBangla: false, language: 'en' }),
}));

jest.mock('../context/FeedbackContext', () => ({
  useFeedback: () => ({ showToast: jest.fn() }),
}));

jest.mock('../context/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

jest.mock('../context/LearningContext', () => ({
  useLearning: () => mockUseLearning(),
}));

jest.mock('../components/common/SpringPressable', () => {
  const ReactActual = require('react');
  const { Pressable } = require('react-native');
  return {
    SpringPressable: ({ children, onPress, ...rest }: any) =>
      ReactActual.createElement(Pressable, { onPress, ...rest }, children),
  };
});

describe('EbookModal server entitlement sync & payment edge cases', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('ignores legacy shared AsyncStorage when unauthenticated', async () => {
    await AsyncStorage.setItem(STORAGE_KEY_PURCHASED_EBOOKS, JSON.stringify(['ebook-sales-pp']));
    mockUseAuth.mockReturnValue({ isAuthenticated: false, user: null });
    mockUseLearning.mockReturnValue({ courses: [], userProgress: {} });
    const spy = jest.spyOn(CompanionService, 'checkServerEnrollment').mockResolvedValue(null);

    const screen = await render(<EbookModal visible={true} onClose={jest.fn()} />);

    await waitFor(() => {
      expect(screen.queryByText('Read & Download')).toBeNull();
    });
    expect(spy).not.toHaveBeenCalled();
    await screen.unmount();
  });

  it('unlocks a paid ebook purchased on another device via server-verified paidCourseIds and caches per learner', async () => {
    mockUseAuth.mockReturnValue({
      isAuthenticated: true,
      user: { id: '24933', username: 'ts_qa_subscriber' },
    });
    mockUseLearning.mockReturnValue({
      courses: [{ id: '9910', slug: 'sales-ebook', title: 'Sales eBook', priceBdt: 199 }],
      userProgress: {},
    });

    jest.spyOn(CompanionService, 'checkServerEnrollment').mockResolvedValue({
      enrolled: true,
      enrolledCourseIds: ['9910'],
      paidCourseIds: ['9910'],
      orderStatus: 'completed',
      paymentConfirmed: true,
    });

    const screen = await render(<EbookModal visible={true} onClose={jest.fn()} />);

    await waitFor(() => {
      expect(screen.getAllByText('Read & Download').length).toBe(1);
    });

    const scopedRaw = await AsyncStorage.getItem(getEbookEntitlementStorageKey('24933'));
    expect(scopedRaw).toBe(JSON.stringify(['ebook-sales-pp']));
    expect(await AsyncStorage.getItem(getEbookEntitlementStorageKey('99999'))).toBeNull();

    await screen.unmount();
  });

  it('never treats pending LearningContext.userProgress enrollments as proof of ebook purchase', async () => {
    mockUseAuth.mockReturnValue({
      isAuthenticated: true,
      user: { id: '24933', username: 'ts_qa_pending' },
    });
    // Local LearningContext has a pending offline enrollment for 9910 (sales-ebook),
    // while server has NOT verified any paid purchase.
    mockUseLearning.mockReturnValue({
      courses: [{ id: '9910', slug: 'sales-ebook', title: 'Sales eBook', priceBdt: 199 }],
      userProgress: {
        '9910': {
          courseId: '9910',
          completedLessonIds: [],
          isCompleted: false,
          enrolledDate: '2026-12-01T00:00:00.000Z',
        },
      },
    });

    let resolveServer!: (val: any) => void;
    const pendingServerPromise = new Promise<any>((resolve) => {
      resolveServer = resolve;
    });
    jest.spyOn(CompanionService, 'checkServerEnrollment').mockReturnValueOnce(pendingServerPromise);

    const screen = await render(<EbookModal visible={true} onClose={jest.fn()} />);

    // Even BEFORE server responds, pending userProgress must NEVER unlock the paid ebook.
    expect(screen.queryByText('Read & Download')).toBeNull();

    resolveServer({
      enrolled: false,
      enrolledCourseIds: [],
      paidCourseIds: [],
      orderStatus: 'pending',
      paymentConfirmed: false,
    });

    await waitFor(() => {
      expect(screen.queryByText('Read & Download')).toBeNull();
    });
    await screen.unmount();
  });

  it('prevents a free course enrollment from unlocking a paid ebook', async () => {
    mockUseAuth.mockReturnValue({
      isAuthenticated: true,
      user: { id: '24933', username: 'free_enrollee' },
    });
    mockUseLearning.mockReturnValue({
      courses: [
        { id: '9910', slug: 'sales-ebook', title: 'Sales eBook', priceBdt: 0, isFree: true },
      ],
      userProgress: { '9910': { courseId: '9910', completedLessonIds: [], isCompleted: false } },
    });

    // Case 1: Server returns enrolledCourseIds without paidCourseIds match (paidCourseIds: [])
    jest.spyOn(CompanionService, 'checkServerEnrollment').mockResolvedValueOnce({
      enrolled: true,
      enrolledCourseIds: ['9910'],
      paidCourseIds: [],
      orderStatus: null,
      paymentConfirmed: false,
    });

    const screen = await render(<EbookModal visible={true} onClose={jest.fn()} />);

    await waitFor(() => {
      expect(CompanionService.checkServerEnrollment).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByText('Read & Download')).toBeNull();
    expect(await AsyncStorage.getItem(getEbookEntitlementStorageKey('24933'))).toBe(
      JSON.stringify([])
    );
    await screen.unmount();

    // Case 2: Legacy server response without paidCourseIds & paymentConfirmed=false must also lock paid ebook
    const legacyResult = resolveVerifiedEbookEntitlements(
      [
        {
          id: 'ebook-sales-pp',
          title: 'Sales',
          banglaTitle: 'Sales',
          author: 'TS',
          category: 'Sales',
          description: '',
          banglaDescription: '',
          readUrl: 'https://thrivingskill.com/courses/sales-ebook/',
          price: 199,
          courseId: 'sales-ebook',
        },
      ],
      {
        enrolled: true,
        enrolledCourseIds: ['9910'],
        paymentConfirmed: false,
      },
      [{ id: '9910', slug: 'sales-ebook', priceBdt: 199 }]
    );
    expect(legacyResult).toEqual([]);
  });

  it('revokes access and clears account-scoped offline cache when an ebook purchase is refunded', async () => {
    // Previously verified purchase exists in User 24933 offline cache
    const key = getEbookEntitlementStorageKey('24933');
    await AsyncStorage.setItem(key, JSON.stringify(['ebook-sales-pp']));

    mockUseAuth.mockReturnValue({
      isAuthenticated: true,
      user: { id: '24933', username: 'refunded_buyer' },
    });
    mockUseLearning.mockReturnValue({
      courses: [{ id: '9910', slug: 'sales-ebook', title: 'Sales eBook', priceBdt: 199 }],
      userProgress: {},
    });

    // Server now reports refunded order / empty paidCourseIds
    jest.spyOn(CompanionService, 'checkServerEnrollment').mockResolvedValue({
      enrolled: false,
      enrolledCourseIds: ['9910'],
      paidCourseIds: [],
      orderStatus: 'refunded',
      paymentConfirmed: false,
    });

    const screen = await render(<EbookModal visible={true} onClose={jest.fn()} />);

    await waitFor(async () => {
      expect(screen.queryByText('Read & Download')).toBeNull();
      expect(await AsyncStorage.getItem(key)).toBe(JSON.stringify([]));
    });
    await screen.unmount();
  });

  it('isolates entitlements across logout and login as another learner', async () => {
    const userAKey = getEbookEntitlementStorageKey('1001');
    await AsyncStorage.setItem(userAKey, JSON.stringify(['ebook-sales-pp']));

    mockUseLearning.mockReturnValue({
      courses: [{ id: '9910', slug: 'sales-ebook', title: 'Sales eBook', priceBdt: 199 }],
      userProgress: {},
    });

    // 1. User A is logged in and has server-verified purchase
    mockUseAuth.mockReturnValue({
      isAuthenticated: true,
      user: { id: '1001', username: 'buyer_a' },
    });
    const checkSpy = jest.spyOn(CompanionService, 'checkServerEnrollment').mockResolvedValueOnce({
      enrolled: true,
      enrolledCourseIds: ['9910'],
      paidCourseIds: ['9910'],
      orderStatus: 'completed',
      paymentConfirmed: true,
    });

    const screen = await render(<EbookModal visible={true} onClose={jest.fn()} />);
    await waitFor(() => {
      expect(screen.getAllByText('Read & Download').length).toBe(1);
    });

    // 2. User A logs out -> entitlement disappears immediately
    mockUseAuth.mockReturnValue({ isAuthenticated: false, user: null });
    await screen.rerender(<EbookModal visible={true} onClose={jest.fn()} />);
    await waitFor(() => {
      expect(screen.queryByText('Read & Download')).toBeNull();
    });

    // 3. User B logs in (no purchases) -> User A's entitlement never leaks
    mockUseAuth.mockReturnValue({
      isAuthenticated: true,
      user: { id: '2002', username: 'learner_b' },
    });
    checkSpy.mockResolvedValueOnce({
      enrolled: false,
      enrolledCourseIds: [],
      paidCourseIds: [],
      orderStatus: null,
      paymentConfirmed: false,
    });

    await screen.rerender(<EbookModal visible={true} onClose={jest.fn()} />);
    await waitFor(() => {
      expect(checkSpy).toHaveBeenCalledTimes(2);
      expect(screen.queryByText('Read & Download')).toBeNull();
    });
    expect(await AsyncStorage.getItem(getEbookEntitlementStorageKey('2002'))).toBe(
      JSON.stringify([])
    );
    await screen.unmount();
  });

  it('allows offline opening ONLY for previously server-verified account-scoped purchases', async () => {
    const key = getEbookEntitlementStorageKey('5501');
    await AsyncStorage.setItem(key, JSON.stringify(['ebook-sales-pp']));

    mockUseAuth.mockReturnValue({
      isAuthenticated: true,
      user: { id: '5501', username: 'offline_buyer' },
    });
    mockUseLearning.mockReturnValue({
      courses: [{ id: '9910', slug: 'sales-ebook', title: 'Sales eBook', priceBdt: 199 }],
      userProgress: {},
    });

    // Offline / unreachable server returns null
    jest.spyOn(CompanionService, 'checkServerEnrollment').mockResolvedValue(null);

    const screen = await render(<EbookModal visible={true} onClose={jest.fn()} />);

    await waitFor(() => {
      expect(screen.getAllByText('Read & Download').length).toBe(1);
    });
    await screen.unmount();
  });

  it('keeps paid ebooks locked when server entitlement check fails and no verified offline cache exists', async () => {
    mockUseAuth.mockReturnValue({
      isAuthenticated: true,
      user: { id: '7701', username: 'unverified_offline_user' },
    });
    mockUseLearning.mockReturnValue({
      courses: [{ id: '9910', slug: 'sales-ebook', title: 'Sales eBook', priceBdt: 199 }],
      // Pending enrollment present locally — must NOT unlock on failed server check!
      userProgress: { '9910': { courseId: '9910', completedLessonIds: [], isCompleted: false } },
    });

    jest
      .spyOn(CompanionService, 'checkServerEnrollment')
      .mockRejectedValue(new Error('Network timeout'));

    const screen = await render(<EbookModal visible={true} onClose={jest.fn()} />);

    await waitFor(() => {
      expect(CompanionService.checkServerEnrollment).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByText('Read & Download')).toBeNull();
    await screen.unmount();
  });

  it('resolveVerifiedEbookEntitlements supports free ebooks (price 0) via verified enrollment while blocking revoked orders on paid ebooks', () => {
    const catalog: EbookItem[] = [
      {
        id: 'ebook-paid',
        title: 'Paid Guide',
        banglaTitle: 'Paid Guide',
        author: 'TS',
        category: 'Sales',
        description: '',
        banglaDescription: '',
        readUrl: 'https://thrivingskill.com/courses/paid-guide/',
        price: 199,
        courseId: 'paid-guide',
      },
      {
        id: 'ebook-free',
        title: 'Free Guide',
        banglaTitle: 'Free Guide',
        author: 'TS',
        category: 'Career',
        description: '',
        banglaDescription: '',
        readUrl: 'https://thrivingskill.com/courses/free-guide/',
        price: 0,
        courseId: 'free-guide',
      },
    ];
    const courses = [
      { id: '101', slug: 'paid-guide', priceBdt: 199 },
      { id: '102', slug: 'free-guide', priceBdt: 0, isFree: true },
    ];

    expect(
      resolveVerifiedEbookEntitlements(
        catalog,
        {
          enrolled: true,
          enrolledCourseIds: ['101', '102'],
          paidCourseIds: ['101'],
          orderStatus: 'refunded',
          paymentConfirmed: false,
        },
        courses
      )
    ).toEqual(['ebook-free']);
  });
});
