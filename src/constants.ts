export const PLUGIN_ID = "paperclip-plugin-telegram";
export const PLUGIN_VERSION = "0.8.1-chat.6";
export const MAX_AGENTS_PER_THREAD = 5;

export const DEFAULT_CONFIG = {
  telegramBotTokenRef: "",
  defaultChatId: "",
  approvalsChatId: "",
  approvalsTopicId: "",
  errorsChatId: "",
  errorsTopicId: "",
  digestChatId: "",
  digestTopicId: "",
  paperclipBaseUrl: "http://localhost:3100",
  paperclipBoardApiTokenRef: "",
  paperclipPublicUrl: "",
  notifyOnIssueCreated: true,
  notifyOnIssueDone: true,
  notifyOnIssueAssigned: false,
  onlyNotifyIfAssignedTo: "",
  notifyOnApprovalCreated: true,
  onlyNotifyBoardApprovals: false,
  notifyOnAgentError: true,
  notifyOnAgentRunStarted: false,
  notifyOnAgentRunFinished: false,
  enableCommands: true,
  enableInbound: true,
  allowedTelegramUserIds: [] as string[],
  allowedTelegramChatIds: [] as string[],
  digestMode: "off" as "off" | "daily" | "bidaily" | "tridaily",
  dailyDigestTime: "09:00",
  bidailySecondTime: "17:00",
  tridailyTimes: "07:00,13:00,19:00",
  topicRouting: false,
  maxAgentsPerThread: MAX_AGENTS_PER_THREAD,
  escalationChatId: "",
  escalationTimeoutMs: 900000,
  escalationDefaultAction: "defer",
  escalationHoldMessage: "Let me check on that - I'll get back to you shortly.",
  // Phase 3: Media Pipeline
  briefAgentId: "",
  briefAgentChatIds: [] as string[],
  transcriptionApiKeyRef: "",
  transcriptionBaseUrl: "https://api.openai.com/v1",
  transcriptionModel: "whisper-1",
  transcriptionLanguage: "",
  // Chat: plain private messages are answered by an agent
  enableChat: false,
  chatAgent: "",
  chatUserId: "",
  chatMentionAgents: [] as string[],
  // Notifications: 0 sends the whole completion comment (split as needed)
  notificationMaxLength: 300,
  // Issue created/done notifications only for tasks of these agents (empty: all)
  notifyOnlyAgents: [] as string[],
  // Optional features, off unless switched on
  enableAcp: false,
  enableCustomCommands: false,
  // Phase 5: Proactive Suggestions
  maxSuggestionsPerHourPerCompany: 10,
  watchDeduplicationWindowMs: 86400000, // 24h
} as const;

export const AGENT_ERROR_DEDUPLICATION_WINDOW_MS = 30 * 60 * 1000;

// Cutoff for the error text shown inline in an agent-error notification.
// formatAgentError truncates at this length and, when it does, swaps
// "View Run" for a "Full error" button in the same keyboard slot — both
// link to the run page, so only one is ever shown.
export const AGENT_ERROR_TRUNCATE_LENGTH = 500;

export const MAX_CONVERSATION_TURNS = 50;
export const DEFAULT_CONVERSATION_TURNS = 10;

export const METRIC_NAMES = {
  sent: "telegram_notifications_sent",
  failed: "telegram_notification_failures",
  commandsHandled: "telegram_commands_handled",
  inboundRouted: "telegram_inbound_routed",
  escalationsCreated: "telegram_escalations_created",
  escalationsResolved: "telegram_escalations_resolved",
  escalationsTimedOut: "telegram_escalations_timed_out",
  mediaProcessed: "telegram_media_processed",
  commandsExecuted: "telegram_custom_commands_executed",
  suggestionsEmitted: "telegram_suggestions_emitted",
} as const;

// Cross-plugin ACP event names
export const ACP_SPAWN_EVENT = "acp-spawn";
export const ACP_OUTPUT_EVENT = "plugin.paperclip-plugin-acp.output";
