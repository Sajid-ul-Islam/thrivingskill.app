import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
} from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  SubscriptionTier,
  BillingInterval,
  Workspace,
  TeamMember,
  SaaSNotification,
  CopilotMessage,
  SkillAssessmentResult,
  PlanFeature,
} from '../types';
import { PushNotificationService } from '../services/notifications/pushNotificationService';
import {
  SiteSyncNotificationService,
  SiteSyncResult,
} from '../services/notifications/siteSyncNotificationService';
import { HabitNotificationQueue } from '../services/notifications/habitNotificationQueue';

const SAAS_STORAGE_KEY = '@thriving_skill_saas_state_v1';

export const SAAS_PLAN_FEATURES: PlanFeature[] = [
  {
    id: '1',
    title: 'Full Course Library Access',
    starter: '3 Previews',
    pro: 'Unlimited 24+ Courses',
    enterprise: 'Unlimited + Custom Tracks',
  },
  {
    id: '2',
    title: 'Executive AI Skill Copilot',
    starter: false,
    pro: 'Unlimited Queries',
    enterprise: 'Team Shared + Org Context',
  },
  {
    id: '3',
    title: 'Verifiable Digital Credentials',
    starter: 'Basic Badge',
    pro: 'LinkedIn Verified + QR',
    enterprise: 'Corporate Branded + API',
  },
  {
    id: '4',
    title: 'Live Cohort Masterclasses',
    starter: 'Pay per seat',
    pro: 'Included (Free RSVP)',
    enterprise: 'Dedicated Private Sessions',
  },
  {
    id: '5',
    title: 'Team Admin & Skill Gap Radar',
    starter: false,
    pro: false,
    enterprise: 'Full Analytics Dashboard',
  },
  {
    id: '6',
    title: 'Course Assignment & Deadlines',
    starter: false,
    pro: false,
    enterprise: 'Automated Reminders & Reports',
  },
  { id: '7', title: 'Offline Mobile Downloads', starter: false, pro: true, enterprise: true },
  {
    id: '8',
    title: 'Enterprise SSO & Dedicated SLA',
    starter: false,
    pro: false,
    enterprise: '24/7 Dedicated Support',
  },
];

const INITIAL_WORKSPACES: Workspace[] = [
  {
    id: 'ws-personal',
    name: 'Learner Account',
    type: 'personal',
    role: 'learner',
    companyName: 'Personal Account',
  },
];

const INITIAL_TEAM_MEMBERS: TeamMember[] = [];

const INITIAL_NOTIFICATIONS: SaaSNotification[] = [
  {
    id: 'notif-welcome',
    title: 'Welcome to Thriving Skills 🎓',
    message:
      'Explore executive masterclasses, live training sessions, and verifiable certifications.',
    type: 'ai',
    timestamp: 'Just now',
    isRead: false,
    actionRoute: { tab: 'Courses' },
  },
];

const INITIAL_COPILOT_MESSAGES: CopilotMessage[] = [
  {
    id: 'copilot-init',
    sender: 'assistant',
    text: 'Hello! I am your Executive AI Skill Copilot. I can help you analyze financial models, craft enterprise AI prompts, diagnose organizational skill gaps, or practice high-stakes boardroom negotiations. How can I assist your workflow today?',
    timestamp: 'Just now',
    suggestedActions: [
      'Audit my DCF model assumptions',
      'Generate an RTCC enterprise AI prompt',
      'Explain WACC calculation with case study',
      'Recommend an executive upskilling roadmap',
    ],
  },
];

interface SaaSContextType {
  subscriptionTier: SubscriptionTier;
  billingInterval: BillingInterval;
  activeWorkspace: Workspace;
  workspaces: Workspace[];
  teamMembers: TeamMember[];
  notifications: SaaSNotification[];
  copilotMessages: CopilotMessage[];
  assessmentResult: SkillAssessmentResult | null;
  unreadNotificationsCount: number;
  isSyncingSite: boolean;
  // Actions
  setSubscriptionTier: (tier: SubscriptionTier) => void;
  setBillingInterval: (interval: BillingInterval) => void;
  switchWorkspace: (workspaceId: string) => void;
  inviteTeamMember: (name: string, email: string, department: string, role: string) => void;
  assignCourseToMember: (memberId: string, courseId: string) => void;
  markNotificationRead: (notifId: string) => void;
  markAllNotificationsRead: () => void;
  removeNotification: (notifId: string) => void;
  clearAllNotifications: () => void;
  addNotification: (notification: SaaSNotification) => void;
  syncSiteNotifications: (force?: boolean) => Promise<SiteSyncResult>;
  sendCopilotMessage: (text: string) => Promise<void>;
  clearCopilotHistory: () => void;
  saveAssessmentResult: (result: SkillAssessmentResult) => void;
}

const SaaSContext = createContext<SaaSContextType>({} as SaaSContextType);

export const SaaSProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [subscriptionTier, setSubscriptionTierState] = useState<SubscriptionTier>('pro');
  const [billingInterval, setBillingInterval] = useState<BillingInterval>('annual');
  const [workspaces, setWorkspaces] = useState<Workspace[]>(INITIAL_WORKSPACES);
  const [activeWorkspace, setActiveWorkspace] = useState<Workspace>(INITIAL_WORKSPACES[0]);
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>(INITIAL_TEAM_MEMBERS);
  const [notifications, setNotifications] = useState<SaaSNotification[]>(INITIAL_NOTIFICATIONS);
  const [copilotMessages, setCopilotMessages] =
    useState<CopilotMessage[]>(INITIAL_COPILOT_MESSAGES);
  const [assessmentResult, setAssessmentResult] = useState<SkillAssessmentResult | null>(null);

  const copilotTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copilotTimerRef.current) {
        clearTimeout(copilotTimerRef.current);
      }
    };
  }, []);

  // Load from AsyncStorage
  useEffect(() => {
    (async () => {
      try {
        const stored = await AsyncStorage.getItem(SAAS_STORAGE_KEY);
        if (stored) {
          const parsed = JSON.parse(stored);
          if (parsed.subscriptionTier) setSubscriptionTierState(parsed.subscriptionTier);
          if (parsed.billingInterval) setBillingInterval(parsed.billingInterval);
          if (parsed.teamMembers) setTeamMembers(parsed.teamMembers);
          if (parsed.notifications) setNotifications(parsed.notifications);
          if (parsed.assessmentResult) setAssessmentResult(parsed.assessmentResult);
          if (parsed.activeWorkspaceId) {
            const found = INITIAL_WORKSPACES.find((w) => w.id === parsed.activeWorkspaceId);
            if (found) setActiveWorkspace(found);
          }
        }
      } catch {}
    })();
  }, []);

  const saveToStorage = async (updates: any) => {
    try {
      const current = await AsyncStorage.getItem(SAAS_STORAGE_KEY);
      const parsed = current ? JSON.parse(current) : {};
      await AsyncStorage.setItem(SAAS_STORAGE_KEY, JSON.stringify({ ...parsed, ...updates }));
    } catch {}
  };

  const setSubscriptionTier = (tier: SubscriptionTier) => {
    setSubscriptionTierState(tier);
    saveToStorage({ subscriptionTier: tier });
  };

  const switchWorkspace = (workspaceId: string) => {
    const target = workspaces.find((w) => w.id === workspaceId);
    if (target) {
      setActiveWorkspace(target);
      saveToStorage({ activeWorkspaceId: workspaceId });
    }
  };

  const inviteTeamMember = (name: string, email: string, department: string, role: string) => {
    const newMember: TeamMember = {
      id: `tm-${Date.now()}`,
      name,
      email,
      department: department || 'Operations',
      role: role || 'Member',
      avatar: '',
      assignedCourseIds: ['course-1'],
      completedCoursesCount: 0,
      progressPercent: 0,
      lastActive: 'Just invited',
      skillsMastered: [],
    };
    setTeamMembers((prev) => {
      const updated = [newMember, ...prev];
      saveToStorage({ teamMembers: updated });
      return updated;
    });

    // Update workspace active seats count
    setWorkspaces((prev) =>
      prev.map((w) =>
        w.id === 'ws-apex'
          ? { ...w, activeSeats: Math.min((w.activeSeats || 18) + 1, w.totalSeats || 25) }
          : w
      )
    );
  };

  const assignCourseToMember = (memberId: string, courseId: string) => {
    setTeamMembers((prev) => {
      const updated = prev.map((tm) => {
        if (tm.id === memberId && !tm.assignedCourseIds.includes(courseId)) {
          return {
            ...tm,
            assignedCourseIds: [...tm.assignedCourseIds, courseId],
          };
        }
        return tm;
      });
      saveToStorage({ teamMembers: updated });
      return updated;
    });
  };

  const markNotificationRead = (notifId: string) => {
    setNotifications((prev) => {
      const updated = prev.map((n) => (n.id === notifId ? { ...n, isRead: true } : n));
      saveToStorage({ notifications: updated });
      return updated;
    });
  };

  const markAllNotificationsRead = () => {
    setNotifications((prev) => {
      const updated = prev.map((n) => ({ ...n, isRead: true }));
      saveToStorage({ notifications: updated });
      return updated;
    });
  };

  const removeNotification = (notifId: string) => {
    setNotifications((prev) => {
      const updated = prev.filter((n) => n.id !== notifId);
      saveToStorage({ notifications: updated });
      return updated;
    });
    PushNotificationService.removeNotification(notifId).catch(() => {});
  };

  const clearAllNotifications = () => {
    setNotifications([]);
    saveToStorage({ notifications: [] });
    PushNotificationService.clearAllNotifications().catch(() => {});
  };

  const [isSyncingSite, setIsSyncingSite] = useState(false);

  const addNotification = (notif: SaaSNotification) => {
    setNotifications((prev) => {
      if (prev.some((n) => n.id === notif.id)) return prev;
      const updated = [notif, ...prev];
      saveToStorage({ notifications: updated.slice(0, 50) });
      return updated.slice(0, 50);
    });
  };

  const syncSiteNotifications = async (force: boolean = false): Promise<SiteSyncResult> => {
    setIsSyncingSite(true);
    try {
      const res = await SiteSyncNotificationService.syncWithLiveSite({ forceRefresh: force });
      return res;
    } finally {
      setIsSyncingSite(false);
    }
  };

  // Connect live PushNotificationService events into SaaS notifications state
  useEffect(() => {
    const unsub = PushNotificationService.subscribe((inApp) => {
      const saasNotif: SaaSNotification = {
        id: inApp.id,
        title: inApp.title,
        message: inApp.body,
        type: inApp.type as any,
        timestamp: 'Just now',
        isRead: false,
        actionRoute: inApp.data?.courseId
          ? { tab: 'Courses', courseId: inApp.data.courseId }
          : undefined,
        data: inApp.data,
      };
      addNotification(saasNotif);
    });
    return unsub;
  }, []);

  // Background sync on app initialization (delayed to 12s to ensure a peaceful, gentle app startup)
  useEffect(() => {
    const timer = setTimeout(() => {
      syncSiteNotifications(false).catch(() => {});
    }, 12000);
    return () => clearTimeout(timer);
  }, []);

  // Record user habit activity upon mounting
  useEffect(() => {
    HabitNotificationQueue.recordUserActivity().catch(() => {});
  }, []);

  // Periodic habit-timed queue processor (evaluates every 3 minutes for receptive habit windows)
  useEffect(() => {
    const queueInterval = setInterval(() => {
      HabitNotificationQueue.processQueue().catch(() => {});
    }, 180000);
    return () => {
      clearInterval(queueInterval);
      HabitNotificationQueue.cleanup();
    };
  }, []);

  const saveAssessmentResult = (result: SkillAssessmentResult) => {
    setAssessmentResult(result);
    saveToStorage({ assessmentResult: result });
  };

  const sendCopilotMessage = async (userText: string) => {
    const userMsg: CopilotMessage = {
      id: `msg-${Date.now()}`,
      sender: 'user',
      text: userText,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    setCopilotMessages((prev) => [...prev, userMsg]);

    if (copilotTimerRef.current) {
      clearTimeout(copilotTimerRef.current);
    }

    // Generate intelligent contextual response
    copilotTimerRef.current = setTimeout(() => {
      let reply = '';
      let actions: string[] = [];
      const lower = userText.toLowerCase();

      if (lower.includes('dcf') || lower.includes('valuation') || lower.includes('financial')) {
        reply = `### 📊 DCF Model Audit & Key Drivers
When auditing an enterprise Discounted Cash Flow model, evaluate three non-negotiable vectors:

1. **Free Cash Flow to Firm (FCFF)**:
   $$\\text{FCFF} = \\text{EBIT}(1 - t) + \\text{D\\&A} - \\Delta\\text{NWC} - \\text{CapEx}$$
2. **Terminal Value Sensitivity**: Ensure terminal growth does NOT exceed long-term GDP growth (maintain 2.0% - 2.5%).
3. **WACC Unlevering**: Re-lever Beta using $\\beta_L = \\beta_U \\times [1 + (1-t) \\times (D/E)]$.

*Recommended Next Step:* Review Lecture 3.1 in **Financial Modeling & Valuation Masterclass**.`;
        actions = [
          'Explore Sensitivity Table templates',
          'Download DCF Excel Sheet',
          'Ask about WACC',
        ];
      } else if (
        lower.includes('prompt') ||
        lower.includes('rtcc') ||
        lower.includes('ai') ||
        lower.includes('llm')
      ) {
        reply = `### 🤖 Executive RTCC Prompt Blueprint
To instruct enterprise AI models for strategic deliverables with zero hallucination, apply the **RTCC Framework**:

\`\`\`markdown
[ROLE]: You are a Senior Strategy Director advising a Fortune 500 Board.
[TASK]: Synthesize Q2 earnings into a 3-bullet executive summary focusing on EBITDA margin expansion.
[CONTEXT]: Our revenue grew 14% YoY while OPEX contracted by 3.2% due to automation.
[CONSTRAINTS]: Strict bullet format, executive tone, cite percentage variance, under 150 words.
\`\`\`

This standard eliminates ambiguous responses and ensures board-ready formatting.`;
        actions = [
          'Generate board presentation prompt',
          'Create HR analytics prompt',
          'Test with your data',
        ];
      } else if (
        lower.includes('roadmap') ||
        lower.includes('team') ||
        lower.includes('upskill') ||
        lower.includes('analytics')
      ) {
        reply = `### 🗺️ 30-Day Executive Upskilling Plan
For your department to reach operational excellence:

- **Week 1-2: Generative AI Foundations**: Master RTCC prompt framework and workflow automation agents (Course 1).
- **Week 3: Financial & Data Modeling**: Build automated KPI tracking and 3-statement forecast models (Course 2 & 3).
- **Week 4: Executive Storytelling & Change Leadership**: Present top-down recommendations with Pyramid Principle structure (Course 5).

Your team completion is currently tracking at **78%** across Apex Corp.`;
        actions = [
          'Assign roadmap to team',
          'Schedule Live Clinic RSVP',
          'View Skill Gap Benchmark',
        ];
      } else {
        reply = `I have analyzed your query based on the Thriving Skills Executive curriculum. 

For maximum impact in your organization, align this objective with our core modules in **Generative AI Strategy**, **Financial Modeling**, and **Evidence-Based People Analytics**.

Would you like a step-by-step framework, a downloadable template, or a targeted masterclass recommendation?`;
        actions = [
          'Recommend specific course',
          'Generate executive template',
          'Assess my skill gaps',
        ];
      }

      const assistantMsg: CopilotMessage = {
        id: `msg-ai-${Date.now()}`,
        sender: 'assistant',
        text: reply,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        suggestedActions: actions,
      };

      setCopilotMessages((prev) => [...prev, assistantMsg]);
    }, 600);
  };

  const clearCopilotHistory = () => {
    setCopilotMessages(INITIAL_COPILOT_MESSAGES);
  };

  const unreadNotificationsCount = useMemo(
    () => notifications.filter((n) => !n.isRead).length,
    [notifications]
  );

  const actionsRef = useRef({
    setSubscriptionTier,
    setBillingInterval,
    switchWorkspace,
    inviteTeamMember,
    assignCourseToMember,
    markNotificationRead,
    markAllNotificationsRead,
    removeNotification,
    clearAllNotifications,
    addNotification,
    syncSiteNotifications,
    sendCopilotMessage,
    clearCopilotHistory,
    saveAssessmentResult,
  });
  actionsRef.current = {
    setSubscriptionTier,
    setBillingInterval,
    switchWorkspace,
    inviteTeamMember,
    assignCourseToMember,
    markNotificationRead,
    markAllNotificationsRead,
    removeNotification,
    clearAllNotifications,
    addNotification,
    syncSiteNotifications,
    sendCopilotMessage,
    clearCopilotHistory,
    saveAssessmentResult,
  };

  const stableSetSubscriptionTier = useCallback<SaaSContextType['setSubscriptionTier']>(
    (...args) => actionsRef.current.setSubscriptionTier(...args),
    []
  );
  const stableSetBillingInterval = useCallback<SaaSContextType['setBillingInterval']>(
    (...args) => actionsRef.current.setBillingInterval(...args),
    []
  );
  const stableSwitchWorkspace = useCallback<SaaSContextType['switchWorkspace']>(
    (...args) => actionsRef.current.switchWorkspace(...args),
    []
  );
  const stableInviteTeamMember = useCallback<SaaSContextType['inviteTeamMember']>(
    (...args) => actionsRef.current.inviteTeamMember(...args),
    []
  );
  const stableAssignCourseToMember = useCallback<SaaSContextType['assignCourseToMember']>(
    (...args) => actionsRef.current.assignCourseToMember(...args),
    []
  );
  const stableMarkNotificationRead = useCallback<SaaSContextType['markNotificationRead']>(
    (...args) => actionsRef.current.markNotificationRead(...args),
    []
  );
  const stableMarkAllNotificationsRead = useCallback<SaaSContextType['markAllNotificationsRead']>(
    () => actionsRef.current.markAllNotificationsRead(),
    []
  );
  const stableRemoveNotification = useCallback<SaaSContextType['removeNotification']>(
    (...args) => actionsRef.current.removeNotification(...args),
    []
  );
  const stableClearAllNotifications = useCallback<SaaSContextType['clearAllNotifications']>(
    () => actionsRef.current.clearAllNotifications(),
    []
  );
  const stableAddNotification = useCallback<SaaSContextType['addNotification']>(
    (...args) => actionsRef.current.addNotification(...args),
    []
  );
  const stableSyncSiteNotifications = useCallback<SaaSContextType['syncSiteNotifications']>(
    (...args) => actionsRef.current.syncSiteNotifications(...args),
    []
  );
  const stableSendCopilotMessage = useCallback<SaaSContextType['sendCopilotMessage']>(
    (...args) => actionsRef.current.sendCopilotMessage(...args),
    []
  );
  const stableClearCopilotHistory = useCallback<SaaSContextType['clearCopilotHistory']>(
    () => actionsRef.current.clearCopilotHistory(),
    []
  );
  const stableSaveAssessmentResult = useCallback<SaaSContextType['saveAssessmentResult']>(
    (...args) => actionsRef.current.saveAssessmentResult(...args),
    []
  );

  const value = useMemo<SaaSContextType>(
    () => ({
      subscriptionTier,
      billingInterval,
      activeWorkspace,
      workspaces,
      teamMembers,
      notifications,
      copilotMessages,
      assessmentResult,
      unreadNotificationsCount,
      isSyncingSite,
      setSubscriptionTier: stableSetSubscriptionTier,
      setBillingInterval: stableSetBillingInterval,
      switchWorkspace: stableSwitchWorkspace,
      inviteTeamMember: stableInviteTeamMember,
      assignCourseToMember: stableAssignCourseToMember,
      markNotificationRead: stableMarkNotificationRead,
      markAllNotificationsRead: stableMarkAllNotificationsRead,
      removeNotification: stableRemoveNotification,
      clearAllNotifications: stableClearAllNotifications,
      addNotification: stableAddNotification,
      syncSiteNotifications: stableSyncSiteNotifications,
      sendCopilotMessage: stableSendCopilotMessage,
      clearCopilotHistory: stableClearCopilotHistory,
      saveAssessmentResult: stableSaveAssessmentResult,
    }),
    [
      subscriptionTier,
      billingInterval,
      activeWorkspace,
      workspaces,
      teamMembers,
      notifications,
      copilotMessages,
      assessmentResult,
      unreadNotificationsCount,
      isSyncingSite,
      stableSetSubscriptionTier,
      stableSetBillingInterval,
      stableSwitchWorkspace,
      stableInviteTeamMember,
      stableAssignCourseToMember,
      stableMarkNotificationRead,
      stableMarkAllNotificationsRead,
      stableRemoveNotification,
      stableClearAllNotifications,
      stableAddNotification,
      stableSyncSiteNotifications,
      stableSendCopilotMessage,
      stableClearCopilotHistory,
      stableSaveAssessmentResult,
    ]
  );

  return <SaaSContext.Provider value={value}>{children}</SaaSContext.Provider>;
};

export const useSaaS = () => useContext(SaaSContext);
