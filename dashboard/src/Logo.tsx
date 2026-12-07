import { useId } from "react";

/** AzureBoat mark: a small sailboat. Original artwork, no external assets. */
export function Logo({ size = 24 }: { size?: number }) {
  const id = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#7cc4ff" />
          <stop offset="1" stopColor="#2f8bff" />
        </linearGradient>
      </defs>
      <path d="M16.6 5.5v15.2H25z" fill={`url(#${id})`} />
      <path d="M15.2 9.2v11.5H8z" fill="#bfe3ff" />
      <path d="M6 22.4h20l-3 4.2H9z" fill="#2f8bff" />
      <path d="M16 4.6v17" stroke="#dff0ff" strokeWidth="1.1" strokeLinecap="round" />
      <path d="M16 4.6l2.6 1.3L16 7.2z" fill="#7cc4ff" />
    </svg>
  );
}
