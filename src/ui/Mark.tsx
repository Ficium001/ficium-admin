/** The Ficium mark: two blades, in the brand gradient or plain white. */
export function Mark({ plain = false }: { plain?: boolean }) {
  return (
    <svg viewBox="80 15 192 131" width="30" height="21" aria-hidden="true">
      <defs>
        <linearGradient id="mk1" x1="85" y1="79" x2="266" y2="20" gradientUnits="userSpaceOnUse"><stop stopColor="#3536DC" /><stop offset="1" stopColor="#4C90F6" /></linearGradient>
        <linearGradient id="mk2" x1="85" y1="141" x2="238" y2="91" gradientUnits="userSpaceOnUse"><stop stopColor="#3A148F" /><stop offset="1" stopColor="#8231EC" /></linearGradient>
      </defs>
      <path fill={plain ? "#fff" : "url(#mk1)"} d="M121.78 31.83Q131 20 146 20L251 20Q266 20 257.28 32.21L244.72 49.79Q236 62 221.09 63.68L99.91 77.32Q85 79 94.22 67.17Z" />
      <path fill={plain ? "#fff" : "url(#mk2)"} d="M108.1 103.75Q116 91 131 91L223 91Q238 91 230.12 103.77L216.88 125.23Q209 138 194 138.36L100 140.64Q85 141 92.9 128.25Z" />
    </svg>
  );
}
