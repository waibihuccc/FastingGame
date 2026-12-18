import React from "react";

export type MapLocationId =
  | "plate"
  | "mouth"
  | "pharynx"
  | "esophagus"
  | "stomach"
  | "trachea"
  | "bronchus_right";

export type RevisitTarget = "mouth" | "stomach" | "pharynx_awake" | "pharynx_anesth" | "trachea";

interface AnatomyMiniMapProps {
  dotPos: [number, number]; // Continuous [svgX, svgY] mapped directly from 3D world position!
  isAnesthesia: boolean;
  isRiskEvent: boolean;
  canTeleport: boolean;
  onTeleport?: (target: RevisitTarget) => void;
}

/**
 * Maps 3D unified supine world coordinates (X, Y, Z) smoothly onto the Horizontal Lying-Down Mini-Map SVG (188 x 114):
 *  - Mouth (Y > 4.2): curves from (36, 26) down into the top of the Pharynx Circle Room (64, 44)
 *  - Pharynx Circle Room (Z in [-0.3 .. +3.9], Y > -1.2): inside circle centered at (64, 53), r = 9.5
 *  - Horizontal Esophagus (Z in [+3.9 .. +12.6]): glides horizontally from (74, 53) to (124, 53)
 *  - Horizontal J-Stomach (Z > +12.6): glides inside horizontal stomach (125..158, 53..58)
 *  - Trachea & Right Bronchus (Z < -0.3, Y < -0.8): glides from (71, 60) down-right along trachea to (124, 83)
 */
export function worldToMiniMapSvg(x: number, y: number, z: number, isPlate: boolean): [number, number] {
  if (isPlate) return [22, 22];

  // 1. Oral Cavity & Oropharyngeal Chute above Pharynx Ceiling Hole (Y > 3.6)
  if (y > 3.6) {
    // Mouth tongue Z spans ~10.0 (lips) down to ~1.2 (throat drop hole)
    const t = Math.max(0, Math.min(1, (9.8 - z) / 8.4));
    const sx = 35 + t * 29;
    const sy = 25 + Math.pow(t, 1.3) * 19;
    return [sx, sy];
  }

  // 2. Subglottic Trachea & Main Bronchi (below vocal cords Y < -1.0 and Z < -0.4)
  if (y < -1.0 && z < -0.4) {
    const t = Math.max(0, Math.min(1, (-z - 0.5) / 20.2));
    const branchOffset = x > 0.6 ? 4 : x < -0.6 ? -4 : 0;
    const sx = 70 + t * 56;
    const sy = 60 + t * 24 + branchOffset * 0.5;
    return [sx, sy];
  }

  // 3. Horizontal J-Shaped Stomach (Z > 12.5)
  if (z > 12.5) {
    const t = Math.max(0, Math.min(1, (z - 12.5) / 10.5));
    const sx = 125 + t * 28;
    const sy = 53 + Math.sin(t * Math.PI * 0.8) * 5 - Math.max(0, x) * 1.1;
    return [sx, sy];
  }

  // 4. Horizontal Esophagus Corridor (Z in 3.85 .. 12.5)
  if (z > 3.85) {
    const t = Math.max(0, Math.min(1, (z - 3.85) / 8.65));
    const sx = 74 + t * 51;
    return [sx, 53];
  }

  // 5. Inside the Central Pharynx Hall Circle Room (cx=64, cy=53)!
  const normZ = Math.max(-1, Math.min(1, (z - 1.7) / 2.1));
  const sx = 64 + normZ * 5.0;
  const sy = 53 - Math.max(-0.5, Math.min(0.8, y * 0.25)) * 3.0;
  return [sx, sy];
}

/**
 * Horizontal Lying-Down (卧躺侧剖) Translucent Body Map:
 *  - Person shown lying horizontally (head on left, torso & stomach horizontal to the right)
 *  - Pharynx drawn explicitly as a circular central hub room ("小房间") connecting:
 *      Top-left: 口 (Oral Cavity)
 *      Right (Horizontal!): 食管 -> 胃 (Horizontal Esophagus & Stomach)
 *      Lower-right (Anterior chest airway): 气管 -> 肺 (Trachea & Bronchi)
 */
export const AnatomyMiniMap: React.FC<AnatomyMiniMapProps> = ({
  dotPos,
  isAnesthesia,
  isRiskEvent,
  canTeleport,
  onTeleport
}) => {
  const [dx, dy] = dotPos;

  return (
    <div className={`mini-map-float is-horizontal ${isAnesthesia ? "is-anesth" : "is-awake"}`}>
      <svg
        viewBox="0 0 188 112"
        className="mini-map-svg"
        role="img"
        aria-label="卧躺人体内部连通位置图"
      >
        {/* Horizontal Lying-Down Head, Neck & Torso Silhouette */}
        <path
          d="M 18 46 C 14 28, 28 14, 46 16 L 52 21 L 49 26 L 56 30 C 64 33, 72 36, 86 36 L 174 36 M 18 46 C 20 62, 36 68, 56 70 C 68 72, 76 92, 98 96 L 174 96"
          className="mm-body-silhouette"
        />

        {/* Soft Lung Fields Silhouette in Horizontal Chest */}
        <path
          d="M 102 68 C 118 65, 146 69, 150 82 C 152 91, 134 94, 112 90 C 102 88, 98 76, 102 68 Z"
          className={`mm-organ-fill mm-lung ${isRiskEvent ? "is-risk" : ""}`}
        />

        {/* 1. Oral Passage curving down from Mouth into top of Pharynx Circle Room */}
        <path
          d="M 35 25 C 49 26, 60 33, 63 43.5"
          className="mm-tract mm-digestive"
        />

        {/* 2. Horizontal Esophagus running straight right from Pharynx Circle Room into Stomach */}
        <path
          d="M 73.5 53 L 125 53"
          className="mm-tract mm-digestive"
        />

        {/* 3. Horizontal Lying-Down J-Shaped Stomach */}
        <path
          d="M 125 48 C 138 42, 162 44, 165 56 C 167 66, 149 71, 134 65 C 127 62, 125 57, 125 53 Z"
          className="mm-organ-fill mm-stomach"
        />

        {/* 4. Airway Branch: Pharynx Circle Room -> Trachea -> Main Bronchi */}
        <path
          d="M 71 59.5 C 82 67, 96 73, 114 78 M 114 78 L 134 85 M 114 78 L 131 74"
          className={`mm-tract mm-airway ${isRiskEvent ? "is-risk" : ""}`}
        />

        {/* 5. CENTRAL PHARYNX HALL SMALL ROOM CIRCLE ("咽喉小房间") */}
        <circle cx="64" cy="53" r="9.5" className="mm-pharynx-room" />

        {/* Clean Plain-Chinese Labels */}
        <text x="22" y="24" className="mm-label">口</text>
        <text x="41" y="56" className="mm-label mm-label-room">咽喉</text>
        <text x="92" y="47" className="mm-label">食管</text>
        <text x="142" y="59" className="mm-label">胃</text>
        <text x="80" y="79" className="mm-label">气管</text>
        <text x="137" y="84" className="mm-label">肺</text>

        {/* Optional Click Teleport Targets once story is completed */}
        {canTeleport && onTeleport && (
          <g className="mm-teleport-targets">
            <circle cx="38" cy="26" r="10" onClick={() => onTeleport("mouth")}>
              <title>回到口腔</title>
            </circle>
            <circle
              cx="64"
              cy="53"
              r="11"
              onClick={() => onTeleport(isAnesthesia ? "pharynx_anesth" : "pharynx_awake")}
            >
              <title>回到咽喉大厅</title>
            </circle>
            <circle cx="145" cy="56" r="14" onClick={() => onTeleport("stomach")}>
              <title>回到胃部</title>
            </circle>
            <circle cx="106" cy="76" r="11" onClick={() => onTeleport("trachea")}>
              <title>回到气管</title>
            </circle>
          </g>
        )}

        {/* Continuous Real-Time Little Toast Position Marker */}
        <g
          className={`mm-toast-marker ${isRiskEvent ? "is-risk" : ""}`}
          transform={`translate(${dx.toFixed(1)}, ${dy.toFixed(1)})`}
        >
          <circle r="7.8" className="mm-toast-halo" />
          <rect x="-3.1" y="-3.1" width="6.2" height="6.2" rx="1.8" className="mm-toast-core" />
        </g>
      </svg>

      <div className="mm-status-line">
        <span className="mm-status-dot" />
        <span>{isAnesthesia ? "卧姿 · 全身麻醉中" : "卧姿 · 清醒状态"}</span>
      </div>
    </div>
  );
};
