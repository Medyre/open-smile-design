import { Star } from "@phosphor-icons/react";

/** What the page is for: the first thing the foot says, whole, from the moment the page opens. */
const PURPOSE = "For learning and research in smile aesthetics, not for diagnosis or treatment";

/** Pages of medyre.com, and where the source is (the licence asks that whoever uses the page can get it). */
const SITE = "https://medyre.com";
const SOURCE_URL = "https://github.com/Medyre/open-smile-design";
/** The repository as GitHub names it: owner and name, read from the address. */
const SOURCE_NAME = SOURCE_URL.replace(/^https:\/\/github\.com\//, "");
/** How many stars the repository had when the page was built: `VITE_SOURCE_STARS`, given by whoever builds the page
 *  for a site. The page itself asks GitHub for nothing; with no number, or none yet, it shows none. */
const SOURCE_STARS = Math.max(0, Math.floor(Number(import.meta.env.VITE_SOURCE_STARS) || 0));

/** A count of stars as GitHub writes it: whole up to a thousand, then in thousands to one decimal ("1.2k"). */
export function starCount(n: number): string {
  return n < 1000 ? String(n) : `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
}

/** GitHub's own mark, so that the way to the source is known at a glance. */
function GithubMark() {
  return <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z" /></svg>;
}
/** The credits the licences of the crown forms, the face model and the type ask for: the page's own (`licences.html`). */
const LICENCES = `${import.meta.env.BASE_URL}licences.html`;

export function HomeFooter({ hosted = false }: { hosted?: boolean }) {
  const site = hosted ? "" : SITE;
  return <footer className="sd-home-footer">
    <div className="sd-home-about" role="group" aria-label="About this tool">
      <p className="sd-home-purpose">{PURPOSE}</p>
    </div>
    <nav className="sd-home-legal" aria-label="Legal">
      <span>
        <a href={`${site}/privacy/`}>Privacy Policy</a>
        <a href={`${site}/terms/`}>Terms of Service</a>
        <a href={LICENCES}>Licences</a>
      </span>
      {SOURCE_URL
        ? <a className="sd-home-repo" href={SOURCE_URL} rel="noopener" title="Source on GitHub">
          <span><GithubMark />{SOURCE_NAME}</span>
          <span><Star aria-hidden="true" />Star{SOURCE_STARS > 0 && <b>{starCount(SOURCE_STARS)}</b>}</span>
        </a>
        : <span className="sd-home-source"><GithubMark />Open source soon</span>}
    </nav>
  </footer>;
}
