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

export function App() {
  const auctionSocket = useAuctionSocket();
  const [muted, setMuted] = useState(() => sound.isMuted());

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
          onToggleMute={toggleMute}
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
          onToggleMute={toggleMute}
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
          onToggleMute={toggleMute}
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
          reactions={auctionSocket.reactions}
          onToggleMute={toggleMute}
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
          onNewAuction={auctionSocket.leaveRoom}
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
