import { GithubLogo } from "@phosphor-icons/react";

/** What the page is for: the first thing the foot says, whole, from the moment the page opens. */
const PURPOSE = "For learning and research in smile aesthetics, not for diagnosis or treatment";

/** Pages of medyre.com, and where the source is (the licence asks that whoever uses the page can get it). */
const SITE = "https://medyre.com";
const SOURCE_URL = "https://github.com/blueberryoverdose/open-smile-design";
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
        ? <a href={SOURCE_URL} rel="noopener"><GithubLogo aria-hidden="true" />Source on GitHub</a>
        : <span className="sd-home-source"><GithubLogo aria-hidden="true" />Open source soon</span>}
    </nav>
  </footer>;
}
