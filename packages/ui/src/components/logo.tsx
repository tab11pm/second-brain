// The "Б" mark. At 24 px and below the four-bar cut turns to noise, so it uses the three-bar cut.
export function Logo({ size, className }: { size: number; className?: string }) {
  const small = size <= 24;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      width={size}
      height={size}
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {small ? (
        <>
          <path d="M28 5C20 2 12 7 12 14C4 17 1 26 6 32C1 38 4 47 12 50C12 57 20 62 28 59Z" fill="#8275FF" />
          <g fill="#C4D6FF">
            <rect x="36" y="4" width="16" height="12" rx="5" />
            <rect x="36" y="24" width="28" height="12" rx="5" fill="#57E5D2" />
            <rect x="36" y="44" width="16" height="12" rx="5" />
          </g>
        </>
      ) : (
        <>
          <path d="M29 7C21 4 14 9 14 16C7 18 4 25 8 31C3 37 6 46 13 48C14 55 21 60 29 57Z" fill="#8275FF" />
          <g fill="#C4D6FF">
            <rect x="35" y="7" width="15" height="9.5" rx="4.75" />
            <rect x="35" y="20.7" width="24" height="9.5" rx="4.75" fill="#57E5D2" />
            <rect x="35" y="34.3" width="24" height="9.5" rx="4.75" />
            <rect x="35" y="48" width="15" height="9.5" rx="4.75" />
          </g>
        </>
      )}
    </svg>
  );
}
