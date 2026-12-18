import React from "react";
import { FASTING_SCIENCE_CONTENT } from "../content/fastingScience";

interface TextOnlyViewProps {
  onBackToGame?: () => void;
  standaloneControlMode?: boolean;
}

/**
 * Pure-Text Popular Science Reading View:
 * Renders the exact same `fasting_science_content.json` used in the game,
 * ensuring 100% word-for-word content equivalence for future RCT control vs. game groups.
 */
export const TextOnlyView: React.FC<TextOnlyViewProps> = ({
  onBackToGame,
  standaloneControlMode = false
}) => {
  const doc = FASTING_SCIENCE_CONTENT;

  return (
    <div className="plain-article-shell">
      <article className="plain-article-container">
        <header className="plain-article-header">
          <div className="plain-article-kicker">术前健康科普阅读</div>
          <h1 className="plain-article-title">{doc.title}</h1>
          <p className="plain-article-subtitle">{doc.subtitle}</p>
        </header>

        <section className="plain-article-section is-intro">
          <h2>{doc.intro.heading}</h2>
          {doc.intro.paragraphs.map((p, idx) => (
            <p key={idx}>{p}</p>
          ))}
        </section>

        {doc.sections.map((sec) => (
          <section key={sec.id} className="plain-article-section">
            <h2>
              <span className="plain-sec-num">{sec.order}.</span> {sec.heading}
            </h2>
            {sec.paragraphs.map((p, idx) => (
              <p key={idx}>{p}</p>
            ))}
          </section>
        ))}

        <footer className="plain-article-footer">
          <p className="plain-boundary-note">{doc.boundaryNote}</p>
          {!standaloneControlMode && onBackToGame && (
            <button type="button" className="quiet-link-btn" onClick={onBackToGame}>
              ← 返回互动体验画面
            </button>
          )}
        </footer>
      </article>
    </div>
  );
};
