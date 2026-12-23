import PropTypes from "prop-types";
import { BrandMark, Card } from "@/shared/components/ui";
import { APP_CONFIG, GITHUB_CONFIG } from "@/shared/constants/config";

const CREDITS = [
  { name: "9Router", author: "decolua and contributors", note: "The project 420router is based on", href: "https://github.com/decolua/9router" },
  { name: "9router_wyx0", author: "Wisyam", note: "Parts of the code", href: "https://github.com/Wisyam/9router_wyx0" },
];

function LinkRow({ href, title, note }) {
  return (
    <li>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="flex items-center gap-3 px-4 py-3 transition-ui hover:bg-w-2 focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium text-foreground">{title}</span>
          <span className="block text-[12px] text-w-70">{note}</span>
        </span>
        <span className="material-symbols-outlined shrink-0 text-[16px] text-icon" aria-hidden="true">arrow_outward</span>
      </a>
    </li>
  );
}

LinkRow.propTypes = {
  href: PropTypes.string.isRequired,
  title: PropTypes.string.isRequired,
  note: PropTypes.string.isRequired,
};

export default function AboutSection({ version }) {
  return (
    <>
      <Card padding="none">
        <div className="flex items-center gap-3 px-4 py-4">
          <BrandMark className="size-6 text-foreground" />
          <span className="ui-display flex-1 text-[18px] leading-6 tracking-[-0.025em] text-foreground">{APP_CONFIG.name}</span>
          <span className="font-mono text-[12px] text-w-70">v{version}</span>
        </div>
        <ul className="divide-y divide-w-5 border-t border-w-10">
          <LinkRow href={GITHUB_CONFIG.repoUrl} title="Source code" note={GITHUB_CONFIG.repoUrl.replace("https://", "")} />
          <LinkRow href={GITHUB_CONFIG.licenseUrl} title="License" note="MIT" />
        </ul>
      </Card>
      <Card title="Credits" padding="none">
        <ul className="divide-y divide-w-5">
          {CREDITS.map((credit) => (
            <LinkRow key={credit.name} href={credit.href} title={credit.name} note={`${credit.note}, by ${credit.author}`} />
          ))}
        </ul>
      </Card>
    </>
  );
}

AboutSection.propTypes = { version: PropTypes.string.isRequired };
