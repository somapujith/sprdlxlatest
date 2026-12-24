import { SoundControls } from "@/components/holiday/SoundControls";
import { Icon } from "@/components/Icon";
import { site } from "@/data/site";

export const metadata = {
  title: "Page not found",
  robots: { index: false, follow: true },
};

export default function NotFound() {
  return (
    <main className="not-found">
      <a className="wordmark" href="/">
        super
        <br />
        deluxe.
      </a>
      {site.holiday && (
        <>
          <SoundControls />
          <span className="lost-number" aria-hidden="true">
            404
          </span>
          <svg className="lost-drift" viewBox="0 0 1440 250" preserveAspectRatio="none" aria-hidden="true">
            <path d="M0 92C190 40 330 118 560 96S930 8 1130 44s210 60 310 38v168H0Z" fill="#1b3a5c" />
            <path d="M0 132c240-46 420 34 690 12s420-74 750-14v120H0Z" fill="#122a46" />
          </svg>
        </>
      )}
      <p className="eyebrow">{site.holiday ? "404 / SNOWED UNDER" : "404 / SIGNAL LOST"}</p>
      <h1>{site.holiday ? "This page got snowed in." : "This page drifted off."}</h1>
      <a className="button" href="/#projects">
        Back to the ventures <Icon />
      </a>
      <div className="footer-legal">
        <a href="/privacy/">Privacy policy</a>
        <span className="footer-social">
          {site.socials.map((social) => (
            <a key={social.href} href={social.href} target="_blank" rel="noopener noreferrer">
              {social.label}
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          ))}
        </span>
      </div>
    </main>
  );
}
