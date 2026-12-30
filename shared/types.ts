export type TeamId =
  | 'CSK'
  | 'MI'
  | 'RCB'
  | 'KKR'
  | 'SRH'
  | 'RR'
  | 'DC'
  | 'PBKS'
  | 'GT'
  | 'LSG';

export type PlayerRole = 'BAT' | 'BOWL' | 'AR' | 'WK';

export type AuctionSet =
  | 'MARQUEE'
  | 'BATTERS'
  | 'WICKETKEEPERS'
  | 'ALL_ROUNDERS'
  | 'FAST_BOWLERS'
  | 'SPINNERS'
  | 'UNCAPPED';

export type RoomMode = 'solo' | 'friends';
export type RoomPreset = 'mega' | 'quick';
export type RoomPhase = 'lobby' | 'retention' | 'auction' | 'summary';
export type AuctionSubPhase =
  | 'bidding'
  | 'rtm_decision'
  | 'rtm_counter'
  | 'rtm_match'
  | 'sold_ceremony'
  | 'unsold_ceremony';

export type HomePitch = 'balanced' | 'pace' | 'spin' | 'batting';

export interface IPLStats {
  matches: number;
  runs: number;
  avg: number;
  strikeRate: number;
  wickets: number;
  economy: number;
}

export interface Player {
  id: string;
  name: string;
  nationality: string;
  isOverseas: boolean;
  isCapped: boolean;
  role: PlayerRole;
  battingStyle: string;
  bowlingStyle: string;
  set: AuctionSet;
  officialSetCode?: string;
  auctionOrder?: number;
  basePriceCr: number;
  previousTeamId: TeamId | null;
  iplStats: IPLStats;
  rating: number;
  iplId?: string;
  photoUrl: string;
  age?: number;
}

export interface TeamConfig {
  id: TeamId;
  name: string;
  shortName: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  city: string;
  stadium: string;
  homePitch: HomePitch;
  titles: number;
  captainHint: string;
  logoUrl: string;
}

export interface AcquiredPlayer extends Player {
  boughtPriceCr: number;
  isRetained: boolean;
  isRtm: boolean;
  soldInSet: AuctionSet | 'RETENTION';
}

export interface TeamState {
  teamId: TeamId;
  ownerName: string;
  isBot: boolean;
  connected: boolean;
  socketId?: string;
  sessionId?: string;
  isHost?: boolean;
  purseCr: number;
  startingPurseCr: number;
  rtmCardsLeft: number;
  retentionsSubmitted: boolean;
  squad: AcquiredPlayer[];
  overseasCount: number;
  passedCurrent: boolean;
}

export interface RoomConfig {
  mode: RoomMode;
  preset: RoomPreset;
  purseCr: number;
  bidTimerSec: number;
  enableRetentions: boolean;
  fillWithBots: boolean;
  minSquadSize: number;
  maxSquadSize: number;
  maxOverseas: number;
}

export interface BidEntry {
  id: string;
  teamId: TeamId;
  ownerName: string;
  amountCr: number;
  timestamp: number;
  type: 'bid' | 'rtm_invoke' | 'rtm_counter' | 'rtm_match' | 'rtm_decline' | 'pass' | 'sold' | 'unsold';
  message?: string;
}

export interface RtmState {
  eligibleTeamId: TeamId;
  highestBidderTeamId: TeamId;
  originalBidCr: number;
  counterBidCr?: number;
  stage: 'decision' | 'counter' | 'match';
}

export interface AuctionState {
  currentPlayer: Player | null;
  currentSet: AuctionSet | null;
  setIndex: number;
  playerIndexInSet: number;
  totalPlayersInSet: number;
  currentBidCr: number;
  highestBidderTeamId: TeamId | null;
  hasBid: boolean;
  nextBidCr: number;
  subPhase: AuctionSubPhase;
  timerEndsAt: number;
  timerDurationSec: number;
  paused: boolean;
  remainingPauseMs?: number;
  bidLog: BidEntry[];
  passedTeamIds: TeamId[];
  rtm?: RtmState;
  soldCount: number;
  unsoldCount: number;
  isAccelerated: boolean;
  queueRemaining: number;
  upcomingPlayerIds: string[];
  unsoldPoolCount: number;
  hammerText?: string;
}

export interface PlayingXIResult {
  xi: AcquiredPlayer[];
  bench: AcquiredPlayer[];
  overseasCount: number;
  battingScore: number;
  bowlingScore: number;
  balanceScore: number;
  overallRating: number;
  roleCounts: Record<PlayerRole, number>;
  warnings: string[];
}

export interface RoomLogEntry {
  id: string;
  timestamp: number;
  type: 'system' | 'join' | 'retention' | 'sold' | 'unsold' | 'rtm' | 'phase' | 'chat';
  text: string;
  teamId?: TeamId;
}

export interface RoomState {
  roomCode: string;
  createdAt: number;
  hostSessionId: string;
  config: RoomConfig;
  phase: RoomPhase;
  teams: Record<TeamId, TeamState>;
  auction: AuctionState | null;
  unsoldPlayers: Player[];
  recentSales: AcquiredPlayer[];
  log: RoomLogEntry[];
  retentionDeadlineAt?: number;
}

export interface ApiAck<T = undefined> {
  ok: boolean;
  error?: string;
  data?: T;
}

export interface CreateRoomPayload {
  ownerName: string;
  teamId: TeamId;
  sessionId: string;
  config: Partial<RoomConfig>;
}

export interface JoinRoomPayload {
  roomCode: string;
  ownerName: string;
  teamId: TeamId;
  sessionId: string;
}

export interface RejoinRoomPayload {
  roomCode: string;
  sessionId: string;
}

export interface UpdateConfigPayload {
  config: Partial<RoomConfig>;
}

export interface SubmitRetentionsPayload {
  playerIds: string[];
}

export interface PlaceBidPayload {
  expectedPlayerId?: string;
  expectedAmountCr?: number;
}

export interface RtmDecisionPayload {
  useRtm: boolean;
}

export interface RtmCounterPayload {
  counterBidCr: number;
}

export interface RtmMatchPayload {
  match: boolean;
}

export interface RoomJoinResult {
  roomCode: string;
  teamId: TeamId;
  sessionId: string;
  room: RoomState;
}

export interface ReactionEvent {
  teamId: TeamId;
  ownerName: string;
  emoji: string;
  timestamp: number;
}

export interface ClientToServerEvents {
  'room:create': (payload: CreateRoomPayload, cb: (ack: ApiAck<RoomJoinResult>) => void) => void;
  'room:join': (payload: JoinRoomPayload, cb: (ack: ApiAck<RoomJoinResult>) => void) => void;
  'room:rejoin': (payload: RejoinRoomPayload, cb: (ack: ApiAck<RoomJoinResult>) => void) => void;
  'room:leave': (cb?: (ack: ApiAck) => void) => void;
  'room:switch_team': (payload: { teamId: TeamId }, cb: (ack: ApiAck<{ teamId: TeamId }>) => void) => void;
  'room:update_config': (payload: UpdateConfigPayload, cb: (ack: ApiAck) => void) => void;
  'room:start': (cb: (ack: ApiAck) => void) => void;
  'retention:submit': (payload: SubmitRetentionsPayload, cb: (ack: ApiAck) => void) => void;
  'retention:lock_all': (cb: (ack: ApiAck) => void) => void;
  'auction:bid': (payload: PlaceBidPayload | undefined, cb: (ack: ApiAck) => void) => void;
  'auction:pass': (cb: (ack: ApiAck) => void) => void;
  'auction:rtm_decision': (payload: RtmDecisionPayload, cb: (ack: ApiAck) => void) => void;
  'auction:rtm_counter': (payload: RtmCounterPayload, cb: (ack: ApiAck) => void) => void;
  'auction:rtm_match': (payload: RtmMatchPayload, cb: (ack: ApiAck) => void) => void;
  'auction:pause': (cb: (ack: ApiAck) => void) => void;
  'auction:resume': (cb: (ack: ApiAck) => void) => void;
  'auction:skip': (cb: (ack: ApiAck) => void) => void;
  'auction:accelerate': (cb: (ack: ApiAck) => void) => void;
  'auction:end': (cb: (ack: ApiAck) => void) => void;
  'room:chat': (payload: { text: string }, cb?: (ack: ApiAck) => void) => void;
  'room:reaction': (payload: { emoji: string }) => void;
}

export interface ServerToClientEvents {
  'room:state': (state: RoomState) => void;
  'room:error': (payload: { message: string }) => void;
  'room:reaction': (payload: ReactionEvent) => void;
  'auction:hammer': (payload: {
    type: 'sold' | 'unsold' | 'rtm';
    player: Player;
    teamId: TeamId | null;
    priceCr: number;
    isRtm?: boolean;
  }) => void;
  'auction:bid_placed': (payload: {
    entry: BidEntry;
    currentBidCr: number;
    nextBidCr: number;
    highestBidderTeamId: TeamId;
  }) => void;
}
