import { memo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { RemotePeerState } from '../../storage/collabTypes';
import { useAppStore } from '../../store/useAppStore';

const EMPTY_PEERS: RemotePeerState[] = [];

interface RemotePeersOverlayProps {
  pageId: string;
  pageWidth: number;
  pageHeight: number;
  zoom: number;
  peers?: RemotePeerState[];
}

export const RemotePeersOverlay = memo(function RemotePeersOverlay({
  pageId,
  pageWidth,
  pageHeight,
  zoom,
  peers,
}: RemotePeersOverlayProps) {
  const storePeers = useAppStore(
    useShallow((s) => (peers ? EMPTY_PEERS : s.remotePeers.filter((p) => p.pageId === pageId)))
  );
  const onPage = peers ? peers.filter((p) => p.pageId === pageId) : storePeers;
  if (onPage.length === 0) return null;

  return (
    <svg
      viewBox={`0 0 ${pageWidth} ${pageHeight}`}
      className="pointer-events-none absolute inset-0 z-[15] h-full w-full overflow-visible"
      data-testid="remote-peers-overlay"
    >
      {onPage.map((peer) => {
        const strokePts =
          peer.activePoints && peer.activePoints.length >= 2
            ? peer.activePoints.map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ')
            : '';
        const inv = 1 / Math.max(0.25, zoom);
        const label = peer.name || 'Peer';
        const pillW = Math.max(36, label.length * 7.2 + 12) * inv;
        const pillH = 18 * inv;
        return (
          <g key={peer.clientId}>
            {strokePts && (
              <polyline
                points={strokePts}
                fill="none"
                stroke={peer.color}
                strokeWidth={2.5}
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={0.7}
              />
            )}
            <g transform={`translate(${peer.x}, ${peer.y})`}>
              <path
                d={`M 0 0 L ${12 * inv} ${8 * inv} L ${5 * inv} ${9.5 * inv} L ${2 * inv} ${15 * inv} Z`}
                fill={peer.color}
                stroke="#ffffff"
                strokeWidth={1.2 * inv}
              />
              <rect
                x={10 * inv}
                y={10 * inv}
                width={pillW}
                height={pillH}
                rx={4 * inv}
                fill={peer.color}
              />
              <text
                x={16 * inv}
                y={22.5 * inv}
                fill="#ffffff"
                fontSize={11 * inv}
                fontWeight="600"
                fontFamily="system-ui, sans-serif"
              >
                {label}
              </text>
            </g>
          </g>
        );
      })}
    </svg>
  );
});
