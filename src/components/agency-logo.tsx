/** The agency's own logo, for its quotations and invoices. The app itself uses the 7DOT Teams logo. Redrawn from a small picture so that it prints sharply. */
export function AgencyLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="28 26 1190 424" role="img" aria-label="7Dot" className={className}>
      <g fill="#8e1519"><circle cx="194.500" cy="194" r="162" /><circle cx="436" cy="191.500" r="34" /><circle cx="382.500" cy="391" r="54.500" /></g>
      <g fill="#14110f">
        <path d="M531 163H661L560 399H552L647 187H546C531 187 526 193 519 203L516 201Z" />
        <path fillRule="evenodd" d="M703 163H782C858 163 904 212 904 280S858 399 782 399H703V395L712 391V171L703 167ZM738 168V394H776C836 394 875 348 875 281S836 168 776 168Z" />
        <path fillRule="evenodd" d="M1012 229A84.500 86 0 1 1 1012 401A84.500 86 0 1 1 1012 229ZM1012 233.500A64 81.500 0 1 0 1012 396.500A64 81.500 0 1 0 1012 233.500Z" />
        <path d="M1153 165V234H1184V239H1153V352C1153 380 1163 394 1182 394C1195 394 1204 388 1211 378L1213 380C1206 392 1193 401 1176 401C1149 401 1132 387 1132 355V239H1120V234H1132V186C1140 183 1147 175 1153 165Z" />
      </g>
    </svg>
  );
}
