import rawScienceContent from "./fasting_science_content.json";

export interface ScienceSection {
  id: "k1_reflux" | "k2_protection" | "k3_anesthesia" | "k4_aspiration" | "k5_fasting";
  order: number;
  heading: string;
  paragraphs: string[];
}

export interface ScienceIntro {
  id: "intro";
  heading: string;
  paragraphs: string[];
}

export interface FastingScienceDocument {
  version: string;
  title: string;
  subtitle: string;
  intro: ScienceIntro;
  sections: ScienceSection[];
  boundaryNote: string;
}

export const FASTING_SCIENCE_CONTENT = rawScienceContent as FastingScienceDocument;
