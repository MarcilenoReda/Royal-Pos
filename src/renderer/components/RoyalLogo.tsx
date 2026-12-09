import React from 'react';

interface RoyalLogoProps {
  size?: number;
  customLogoUrl?: string;
}

export const RoyalLogo: React.FC<RoyalLogoProps> = ({ size = 64, customLogoUrl }) => {
  if (customLogoUrl) {
    return (
      <img
        src={customLogoUrl}
        alt="شعار المحل"
        style={{ width: size, height: size }}
        className="rounded-full object-cover border border-[#C9A66B]/60 shadow-lg"
      />
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="shrink-0"
    >
      <circle cx="50" cy="50" r="46" fill="#0E0D0C" stroke="url(#goldGrad)" strokeWidth="2.5" />
      <circle
        cx="50"
        cy="50"
        r="39"
        stroke="#C9A66B"
        strokeOpacity="0.55"
        strokeWidth="1.5"
        strokeDasharray="2 4"
      />
      <path
        d="M27 64L23 38L39 49L50 31L61 49L77 38L73 64H27Z"
        fill="url(#goldGrad)"
      />
      <rect x="27" y="68" width="46" height="5" rx="2.5" fill="url(#goldGrad)" />
      <defs>
        <linearGradient id="goldGrad" x1="23" y1="31" x2="77" y2="73" gradientUnits="userSpaceOnUse">
          <stop stopColor="#E8CA93" />
          <stop offset="0.55" stopColor="#C9A66B" />
          <stop offset="1" stopColor="#8E6B38" />
        </linearGradient>
      </defs>
    </svg>
  );
};
