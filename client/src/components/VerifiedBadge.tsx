import type { SVGProps } from "react";

/** Blue identity-review badge used for accounts approved by Trending Now admins. */
export default function VerifiedBadge({ size = 17, className, title = "Verified by Trending Now", ...props }: SVGProps<SVGSVGElement> & { size?: number; title?: string }) {
  return (
    <svg
      aria-label={title}
      role="img"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      className={className}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      {...props}
    >
      <circle cx="12" cy="12" r="11" fill="#1877F2" />
      <path d="m6.9 12.15 3.25 3.2 6.95-7.05" stroke="#fff" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
