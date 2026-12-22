export const BRAND_MARK_PATH =
  "M56 172 C44 166 37 153 32 139 L17 108 C13 98 18 90 26 88 C34 86 41 92 45 102 L57 127 L57 75 C57 66 64 61 72 61 C80 61 85 67 85 76 L85 24 C85 13 92 7 101 7 C110 7 117 13 117 24 L117 105 L117 76 C117 67 123 61 132 61 C141 61 147 67 147 76 L147 108 L147 88 C147 80 153 75 161 75 C170 75 175 82 175 91 L175 135 C175 157 160 174 137 177 L75 181 C68 181 61 178 56 172Z";

export default function BrandMark({ className = "size-4", title }) {
  return (
    <svg
      viewBox="0 0 200 200"
      className={`shrink-0 ${className}`}
      fill="currentColor"
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <path d={BRAND_MARK_PATH} stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}
