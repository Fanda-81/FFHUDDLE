export interface QuizPlayerNode {
  label: string;
  x: number; // 0 ~ 320
  y: number; // 0 ~ 200
  highlight?: boolean;
}

export interface QuizZoneNode {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  color: 'orange' | 'blue' | 'red' | 'green' | 'yellow';
  label?: string;
}

export interface QuizRouteNode {
  from: string;
  points: [number, number][];
  color: 'orange' | 'blue' | 'red' | 'green' | 'yellow';
  dashed?: boolean;
  arrow?: boolean;
}

export interface QuizQuestion {
  id: string;
  side: 'offense' | 'defense';
  category: 'route_concept' | 'situation' | 'ifaf_rule' | 'coverage_read';
  difficulty: 1 | 2 | 3;
  question: string;
  options: [string, string, string, string];
  correctIndex: 0 | 1 | 2 | 3;
  coachNote: string;
  diagram: {
    showEndzone: boolean;
    showNoRunZone: boolean;
    showRushLine: boolean;
    losY: number;
    offensePlayers: QuizPlayerNode[];
    defensePlayers: QuizPlayerNode[];
    zones?: QuizZoneNode[];
    routes: QuizRouteNode[];
  };
}

export interface QuizBankFile {
  meta: {
    title: string;
    version: string;
    ruleset: string;
  };
  offense: QuizQuestion[];
  defense: QuizQuestion[];
}
