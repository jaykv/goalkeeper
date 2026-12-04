/** Keeper: a small round goalkeeper with big gloves. */
export type Mood = 'idle' | 'thinking' | 'waiting';

export function Mascot({ mood = 'idle', size = 52 }: { mood?: Mood; size?: number }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} className={`keeper keeper-${mood}`} aria-hidden="true">
      <style>{`
        .keeper-body{transform-origin:32px 56px;animation:keeper-breathe 3.6s ease-in-out infinite}
        .keeper-eye{transform-origin:center;transform-box:fill-box;animation:keeper-blink 4.8s infinite}
        .keeper-thinking .keeper-look{animation:keeper-look 1.4s ease-in-out infinite}
        .keeper-waiting .keeper-hop{animation:keeper-hop 1.2s ease-in-out infinite}
        .keeper-glove-l{transform-origin:14px 40px}.keeper-glove-r{transform-origin:50px 40px}
        .keeper-waiting .keeper-glove-r{animation:keeper-wave 1.2s ease-in-out infinite}
        @keyframes keeper-breathe{50%{transform:scale(1.03,.97)}}
        @keyframes keeper-blink{0%,92%,100%{transform:scaleY(1)}95%{transform:scaleY(.1)}}
        @keyframes keeper-look{25%{transform:translateX(-2px)}75%{transform:translateX(2px)}}
        @keyframes keeper-hop{40%{transform:translateY(-5px)}}
        @keyframes keeper-wave{50%{transform:rotate(-22deg)}}
        @media (prefers-reduced-motion:reduce){.keeper *{animation:none!important}}
      `}</style>
      <g className="keeper-hop">
        <g className="keeper-body">
          <path d="M32 8c13 0 21 10 21 26s-6 22-21 22S11 50 11 34 19 8 32 8Z" fill="#34c29a" />
          <path d="M32 31c9 0 15 5 15 13s-5 12-15 12-15-4-15-12 6-13 15-13Z" fill="#eafaf4" />
          <path d="M14 21c3-9 10-13 18-13s15 4 18 13c-12-4-24-4-36 0Z" fill="#1f8a6c" />
          <g className="keeper-look">
            <ellipse className="keeper-eye" cx="25" cy="29" rx="3.4" ry="4.4" fill="#10231d" />
            <ellipse className="keeper-eye" cx="39" cy="29" rx="3.4" ry="4.4" fill="#10231d" />
            <circle cx="26.2" cy="27.2" r="1.2" fill="#fff" />
            <circle cx="40.2" cy="27.2" r="1.2" fill="#fff" />
          </g>
          <path d="M28 38q4 4 8 0" stroke="#10231d" strokeWidth="1.8" fill="none" strokeLinecap="round" />
          <circle cx="19.5" cy="36" r="2.6" fill="#ff9d8a" opacity=".8" />
          <circle cx="44.5" cy="36" r="2.6" fill="#ff9d8a" opacity=".8" />
        </g>
        <g className="keeper-glove-l">
          <path d="M3 38c0-5 3-8 7-8s7 3 7 8v3c0 4-3 6-7 6s-7-2-7-6Z" fill="#ffb02e" stroke="#c9801a" strokeWidth="1.5" />
          <path d="M7 31v7M11 30v8" stroke="#c9801a" strokeWidth="1.5" strokeLinecap="round" />
        </g>
        <g className="keeper-glove-r">
          <path d="M47 38c0-5 3-8 7-8s7 3 7 8v3c0 4-3 6-7 6s-7-2-7-6Z" fill="#ffb02e" stroke="#c9801a" strokeWidth="1.5" />
          <path d="M53 30v8M57 31v7" stroke="#c9801a" strokeWidth="1.5" strokeLinecap="round" />
        </g>
      </g>
    </svg>
  );
}
