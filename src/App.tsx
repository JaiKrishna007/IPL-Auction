import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { AuctionArena } from './components/AuctionArena';
import { LandingScreen } from './components/LandingScreen';
import { LobbyScreen } from './components/LobbyScreen';
import { RetentionScreen } from './components/RetentionScreen';
import { SummaryScreen } from './components/SummaryScreen';
import { useAuctionSocket } from './hooks/useAuctionSocket';
import { getTeamConfigMap } from './utils/auction';
import { sound } from './utils/sound';
import { applyTheme, getInitialTheme, persistTheme, type ThemeMode } from './utils/theme';

export function App() {
  const auctionSocket = useAuctionSocket();
  const [muted, setMuted] = useState(() => sound.isMuted());
  const [theme, setTheme] = useState<ThemeMode>(() => getInitialTheme());

  const teamConfigMap = useMemo(
    () => getTeamConfigMap(auctionSocket.teams),
    [auctionSocket.teams],
  );

  const toggleMute = () => {
    const next = sound.toggleMute();
    setMuted(next);
    if (!next) {
      sound.unlock();
      sound.playConfirm();
    }
  };

  const toggleTheme = () => {
    setTheme((prev) => {
      const next: ThemeMode = prev === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      persistTheme(next);
      return next;
    });
  };

  const { room } = auctionSocket;

  return (
    <>
      {!room && (
        <LandingScreen
          teams={auctionSocket.teams}
          rules={auctionSocket.rules}
          serverHealth={auctionSocket.serverHealth}
          savedName={auctionSocket.savedName}
          initialEntryMode={auctionSocket.initialEntryMode}
          inviteRoomCode={auctionSocket.inviteRoomCode}
          connected={auctionSocket.connected}
          muted={muted}
          theme={theme}
          onToggleMute={toggleMute}
          onToggleTheme={toggleTheme}
          onCreateRoom={auctionSocket.createRoom}
          onJoinRoom={auctionSocket.joinRoom}
        />
      )}

      {room && room.phase === 'lobby' && (
        <LobbyScreen
          room={room}
          teamConfigMap={teamConfigMap}
          myTeamId={auctionSocket.myTeamId}
          isHost={auctionSocket.isHost}
          muted={muted}
          theme={theme}
          onToggleMute={toggleMute}
          onToggleTheme={toggleTheme}
          onSwitchTeam={auctionSocket.switchTeam}
          onUpdateConfig={auctionSocket.updateConfig}
          onStartRoom={auctionSocket.startRoom}
          onLeaveRoom={auctionSocket.leaveRoom}
          onToast={auctionSocket.pushToast}
        />
      )}

      {room && room.phase === 'retention' && (
        <RetentionScreen
          room={room}
          players={auctionSocket.players}
          teamConfigMap={teamConfigMap}
          myTeamId={auctionSocket.myTeamId}
          isHost={auctionSocket.isHost}
          muted={muted}
          theme={theme}
          onToggleMute={toggleMute}
          onToggleTheme={toggleTheme}
          onSubmitRetentions={auctionSocket.submitRetentions}
          onLockAll={auctionSocket.lockAllRetentions}
          onLeaveRoom={auctionSocket.leaveRoom}
        />
      )}

      {room && room.phase === 'auction' && (
        <AuctionArena
          room={room}
          players={auctionSocket.players}
          teamConfigMap={teamConfigMap}
          myTeamId={auctionSocket.myTeamId}
          isHost={auctionSocket.isHost}
          muted={muted}
          theme={theme}
          reactions={auctionSocket.reactions}
          onToggleMute={toggleMute}
          onToggleTheme={toggleTheme}
          onPlaceBid={auctionSocket.placeBid}
          onPass={auctionSocket.passPlayer}
          onRtmDecision={auctionSocket.rtmDecision}
          onRtmCounter={auctionSocket.rtmCounter}
          onRtmMatch={auctionSocket.rtmMatch}
          onPause={auctionSocket.pauseAuction}
          onResume={auctionSocket.resumeAuction}
          onSkip={auctionSocket.skipPlayer}
          onAccelerate={auctionSocket.accelerateAuction}
          onEndAuction={auctionSocket.endAuction}
          onSendReaction={auctionSocket.sendReaction}
          onToast={auctionSocket.pushToast}
        />
      )}

      {room && room.phase === 'summary' && (
        <SummaryScreen
          room={room}
          teamConfigMap={teamConfigMap}
          myTeamId={auctionSocket.myTeamId}
          theme={theme}
          onToggleTheme={toggleTheme}
          onNewAuction={() => {
            void auctionSocket.leaveRoom();
          }}
        />
      )}

      {auctionSocket.toasts.length > 0 && (
        <div className="toast-container" aria-live="polite">
          {auctionSocket.toasts.map((toast) => (
            <div
              key={toast.id}
              className={`toast ${toast.tone === 'error' ? 'toast-error' : toast.tone === 'success' ? 'toast-success' : ''}`}
            >
              <span>{toast.text}</span>
              <button
                type="button"
                onClick={() => auctionSocket.dismissToast(toast.id)}
                aria-label="Dismiss notification"
                style={{ color: 'inherit', opacity: 0.75 }}
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
