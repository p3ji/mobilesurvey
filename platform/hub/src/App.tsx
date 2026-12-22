/**
 * mobilesurvey hub — module selector home screen + Collector sub-view.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { LanguageSwitch, useUiLanguage, uiText } from '@mobilesurvey/ui-locale';
import {
  Accessibility,
  BarChart3,
  Building2,
  FileInput,
  FlaskConical,
  GraduationCap,
  Headphones,
  Database,
  Languages,
  LayoutDashboard,
  Layers,
  Library,
  BookOpen,
  PenLine,
  ShieldCheck,
  Smartphone,
  TrendingUp,
} from 'lucide-react';
import logo from './assets/brand-light.svg';
import {
  lfsInstrument,
  demoInstrument,
  fsepInstrument,
  BUNDLED_SURVEYS,
  redactResponses,
  piiVariableNames,
  surveyCollectsData,
  createLocalSurvey,
  listLocalSurveys,
  countLocalResponses,
  cloneLocalSurvey,
  LOCAL_SURVEYS_CHANGE_EVENT,
  type Instrument,
  type LocalSurveyRecord,
} from '@mobilesurvey/instrument-schema';
import { CustomSolutionModal } from './CustomSolutionModal.js';
import { migrate, type MigrateResult } from '@mobilesurvey/questionnaire-migrator';
import { compile } from '@mobilesurvey/expression-engine';
import { draftRuleFromDisposition, walkQuestions } from '@mobilesurvey/validation-engine';
import type {
  CheckKind,
  ConfrontationMapping,
  Disposition,
  DispositionAction,
  LlmRuleDraftCandidate,
  ReferenceDataset,
  RuleDraft,
  ValidationRun,
  ValidatorRule,
  VariableAnnotation,
} from '@mobilesurvey/validation-engine';
import { draftRulesFromAnnotation, explainFlag, llmConfigured } from './validatorLlm.js';
import { CorpusSearch } from './CorpusSearch.js';
import { CorpusGraphExplorer } from './CorpusGraphExplorer.js';
import { SearcherAbout } from './SearcherAbout.js';
import { PrivacyPolicyView } from './PrivacyPolicyView.js';
import { DataCartView } from './DataCartView.js';
import { useDataCart } from './useDataCart.js';
import { ResearcherPage } from './ResearcherPage.js';
import { CognitiveLabView } from './CognitiveLabView.js';
import { UpdatesSignup } from './UpdatesSignup.js';
import { SurveyDistributeModal } from './SurveyDistributeModal.js';
import type { CorpusGraphFocus } from './CorpusLineage.js';
import {
  corpusSource,
  createSurvey,
  deleteSurvey,
  DESIGNER_URL,
  RUNTIME_URL,
  STATCAN_ASSISTANT_URL,
  designerLink,
  fetchCases,
  fetchInterviewers,
  fetchResponses,
  fetchSurveyInstrument,
  fetchSurveyParadata,
  listSurveys,
  pingApi,
  recordCaseOutcome,
  respondentLink,
  assignCaseToInterviewer,
  setSurveyConfig,
  signedAttachmentUrl,
  upsertSurvey,
  type CaseDetail,
  type CaseStatus,
  type InterviewerRow,
  type ResponseRow,
  type SurveyParadataRow,
  type SurveySummary,
} from './api.js';
import { logAudit } from './audit.js';
import {
  deleteConfrontationMapping,
  deleteReferenceDataset,
  executeValidationRun,
  fetchAnnotations,
  fetchFlagRowsForRun,
  fetchReferenceDatasetsWithMappings,
  fetchRules,
  fetchRunsForSurvey,
  saveAnnotation,
  saveConfrontationMapping,
  saveDisposition,
  saveRule,
  setRuleActive,
  uploadReferenceDataset,
  validatorConfigured,
  type FlagRow,
  type FlagStatus,
} from './validatorApi.js';

// ── helpers ───────────────────────────────────────────────────────────────────

function isLocalhost(): boolean {
  if (typeof window === 'undefined') return false;
  const h = window.location.hostname;
  return h === 'localhost' || h === '127.0.0.1';
}

function countQuestions(instrument: Instrument): number {
  let n = 0;
  const visit = (node: { type?: string; children?: unknown[]; then?: unknown[]; else?: unknown[] }) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'question') n += 1;
    for (const arr of [node.children, node.then, node.else]) {
      if (Array.isArray(arr)) for (const c of arr) visit(c as never);
    }
  };
  visit(instrument.sequence as never);
  return n;
}

const DEMO_SURVEYS: SurveySummary[] = [
  {
    id: 'lfs',
    title: 'Household & Employment Survey',
    requiresAccessCode: true,
    status: 'published',
    questionCount: countQuestions(lfsInstrument),
    updatedAt: 0,
    responseCount: 0,
  },
  {
    id: 'fsep',
    title: 'Federal Science Expenditures and Personnel (Demo)',
    requiresAccessCode: false,
    status: 'published',
    questionCount: countQuestions(fsepInstrument),
    updatedAt: 0,
    responseCount: 0,
  },
  {
    id: 'demo',
    title: 'Feature Demo Survey',
    requiresAccessCode: false,
    status: 'published',
    questionCount: countQuestions(demoInstrument),
    updatedAt: 0,
    responseCount: 0,
  },
];

// ── Module definitions ────────────────────────────────────────────────────────

type HubView = 'home' | 'collector' | 'searcher' | 'researcher' | 'trainer' | 'migrator' | 'analyzer' | 'interviewer' | 'supervisor' | 'validator' | 'coglab' | 'privacy';

const VALID_HUB_VIEWS = new Set<HubView>([
  'home',
  'collector',
  'searcher',
  'researcher',
  'trainer',
  'migrator',
  'analyzer',
  'interviewer',
  'supervisor',
  'validator',
  'coglab',
  'privacy',
]);

function isValidHubView(val: string): val is HubView {
  return VALID_HUB_VIEWS.has(val as HubView);
}

function getViewFromUrl(): HubView {
  if (typeof window === 'undefined') return 'home';

  // 1. Check window.location.hash: #searcher, #/searcher, #searcher?q=..., #collector, #privacy
  const rawHash = window.location.hash.replace(/^#[/]?/, '');
  const hashPart = rawHash.split('?')[0] ?? '';
  const viewFromHash = (hashPart.split('&')[0] ?? '').trim().toLowerCase();
  if (viewFromHash === 'about') return 'searcher'; // Preserve links to the former standalone page.
  if (viewFromHash === 'tester' || viewFromHash === 'cognitive-lab') return 'coglab';
  if (viewFromHash === 'privacy' || viewFromHash === 'privacy-policy') return 'privacy';
  if (isValidHubView(viewFromHash)) return viewFromHash;

  // 2. Check window.location.search: ?view=searcher
  const searchParams = new URLSearchParams(window.location.search);
  const viewParam = searchParams.get('view')?.toLowerCase();
  if (viewParam === 'about') return 'searcher';
  if (viewParam === 'tester' || viewParam === 'cognitive-lab') return 'coglab';
  if (viewParam === 'privacy' || viewParam === 'privacy-policy') return 'privacy';
  if (viewParam && isValidHubView(viewParam)) return viewParam;

  // 3. If there is a direct search query (?q=...) or searcher hash, default to searcher
  if (searchParams.has('q') || (rawHash.startsWith('searcher') && rawHash.includes('?'))) {
    return 'searcher';
  }

  return 'home';
}

interface ModuleDef {
  id: string;
  icon: ReactNode;
  name: string;
  tagline: string;
  description: string;
  status: 'live' | 'coming-soon';
  tag?: string;
  href?: string;
  action?: () => void;
}

// ── Collection dashboard ──────────────────────────────────────────────────────

/** Group responses by day and return cumulative chart points. */
function buildChartPoints(rows: ResponseRow[]): { x: number; y: number; label: string }[] {
  if (rows.length === 0) return [];
  const byDay = new Map<string, number>();
  for (const r of rows) {
    const day = r.submittedAt.slice(0, 10);
    byDay.set(day, (byDay.get(day) ?? 0) + 1);
  }
  const sorted = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b));
  let cum = 0;
  return sorted.map(([day, count]) => {
    cum += count;
    return { x: new Date(day + 'T12:00:00').getTime(), y: cum, label: day };
  });
}

type FieldType = 'numeric' | 'boolean' | 'categorical';
interface FieldAnalysis {
  key: string; label: string; type: FieldType; values: unknown[];
  avg?: number; min?: number; max?: number; bins?: number[];
  pctTrue?: number;
  freqs?: [string, number][];
}

function slugToLabel(key: string): string {
  return key.replace(/@.*$/, '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) || key;
}

function detectFields(rows: ResponseRow[]): FieldAnalysis[] {
  if (rows.length === 0) return [];
  const raw = new Map<string, unknown[]>();
  for (const row of rows) {
    for (const [k, v] of Object.entries(row.answersJson ?? {})) {
      if (!raw.has(k)) raw.set(k, []);
      if (v !== null && v !== undefined && v !== '') raw.get(k)!.push(v);
    }
  }
  const scored: (FieldAnalysis & { score: number })[] = [];
  for (const [key, vals] of raw.entries()) {
    if (vals.length === 0) continue;
    const label = slugToLabel(key);
    const nums = vals.filter((v) => typeof v === 'number') as number[];
    const bools = vals.filter((v) => typeof v === 'boolean') as boolean[];
    const strs = vals.filter((v) => typeof v === 'string') as string[];
    if (nums.length / vals.length > 0.8) {
      const avg = nums.reduce((a, b) => a + b, 0) / nums.length;
      const min = Math.min(...nums), max = Math.max(...nums);
      const buckets = 10, binSize = (max - min) / buckets || 1;
      const bins = Array(buckets).fill(0);
      for (const n of nums) bins[Math.min(buckets - 1, Math.floor((n - min) / binSize))]++;
      scored.push({ key, label, type: 'numeric', values: vals, avg, min, max, bins, score: vals.length * 3 });
    } else if (bools.length / vals.length > 0.8) {
      const pctTrue = (bools.filter((v) => v).length / bools.length) * 100;
      scored.push({ key, label, type: 'boolean', values: vals, pctTrue, score: vals.length * 2 });
    } else if (strs.length > 0) {
      const dist = new Map<string, number>();
      for (const s of strs) dist.set(s, (dist.get(s) ?? 0) + 1);
      const d = dist.size;
      if (d > 1 && d <= 12) {
        const freqs = [...dist.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
        scored.push({ key, label, type: 'categorical', values: vals, freqs, score: vals.length + (10 - d) });
      }
    }
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, 3);
}

function ResponseChart({ rows }: { rows: ResponseRow[] }) {
  const language = useUiLanguage();
  const pts = buildChartPoints(rows);
  if (pts.length === 0) return null;
  const W = 480, H = 110, PL = 28, PR = 8, PT = 8, PB = 22;
  const plotW = W - PL - PR, plotH = H - PT - PB;
  const xs = pts.map((p) => p.x);
  const minX = Math.min(...xs), maxX = Math.max(...xs), rangeX = maxX - minX || 1;
  const maxY = Math.max(...pts.map((p) => p.y));
  const px = (x: number) => PL + ((x - minX) / rangeX) * plotW;
  const py = (y: number) => PT + plotH - (y / maxY) * plotH;
  const linePts = pts.map((p) => `${px(p.x)},${py(p.y)}`).join(' ');
  const area = pts.length > 1
    ? `M${px(minX)},${PT + plotH} ${pts.map((p) => `L${px(p.x)},${py(p.y)}`).join(' ')} L${px(maxX)},${PT + plotH}Z`
    : '';
  return (
    <div className="dash__chart">
      <svg viewBox={`0 0 ${W} ${H}`} className="dash__svg" aria-hidden="true">
        <defs>
          <linearGradient id="dash-area-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--brand)" stopOpacity="0.18" />
            <stop offset="100%" stopColor="var(--brand)" stopOpacity="0.01" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <line key={f} x1={PL} y1={py(maxY * f)} x2={W - PR} y2={py(maxY * f)}
            stroke="currentColor" strokeOpacity="0.07" strokeWidth="1" />
        ))}
        {[0, Math.round(maxY / 2), maxY].filter((v, i, a) => a.indexOf(v) === i).map((v) => (
          <text key={v} x={PL - 4} y={py(v) + 3} textAnchor="end" fontSize="9"
            fill="currentColor" fillOpacity="0.45">{v}</text>
        ))}
        {area && <path d={area} fill="url(#dash-area-grad)" />}
        {pts.length > 1 && (
          <polyline points={linePts} fill="none" stroke="var(--brand)"
            strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        )}
        {pts.map((p, i) => <circle key={i} cx={px(p.x)} cy={py(p.y)} r="3.5" fill="var(--brand)" />)}
        <text x={px(minX)} y={H - 4} textAnchor="middle" fontSize="9" fill="currentColor" fillOpacity="0.45">
          {pts[0]?.label.slice(5)}
        </text>
        {maxX !== minX && (
          <text x={px(maxX)} y={H - 4} textAnchor="middle" fontSize="9" fill="currentColor" fillOpacity="0.45">
            {pts[pts.length - 1]?.label.slice(5)}
          </text>
        )}
      </svg>
      <p className="dash__chart-caption">{uiText(language, 'Cumulative submissions over time', 'Réponses soumises cumulées au fil du temps')}</p>
    </div>
  );
}

function FieldCard({ field }: { field: FieldAnalysis }) {
  const language = useUiLanguage();
  const n = field.values.length;
  if (field.type === 'numeric') {
    const maxBin = Math.max(...(field.bins ?? [1]));
    return (
      <div className="dash__field">
        <span className="dash__field-name">{field.label}</span>
        <span className="dash__field-value">{field.avg!.toFixed(1)}</span>
        <span className="dash__field-sub">{uiText(language, 'avg', 'moy.')} · {uiText(language, 'range', 'plage')} {field.min}–{field.max} · n={n}</span>
        <div className="dash__hist">
          {(field.bins ?? []).map((b, i) => (
            <div key={i} className={`dash__hist-bar${b === maxBin ? ' dash__hist-bar--peak' : ''}`}
              style={{ height: `${Math.max(3, (b / maxBin) * 36)}px` }} />
          ))}
        </div>
      </div>
    );
  }
  if (field.type === 'boolean') {
    const pct = Math.round(field.pctTrue!);
    return (
      <div className="dash__field">
        <span className="dash__field-name">{field.label}</span>
        <span className="dash__field-value">{pct}%</span>
        <span className="dash__field-sub">{uiText(language, 'answered yes', 'ont répondu oui')} · n={n}</span>
        <div className="dash__bool-bar"><div className="dash__bool-fill" style={{ width: `${pct}%` }} /></div>
      </div>
    );
  }
  const maxCount = Math.max(...(field.freqs ?? []).map(([, c]) => c), 1);
  return (
    <div className="dash__field">
      <span className="dash__field-name">{field.label}</span>
      <span className="dash__field-sub">n={n}</span>
      <div className="dash__bars">
        {(field.freqs ?? []).map(([lbl, count]) => (
          <div key={lbl} className="dash__bar-row">
            <span className="dash__bar-label" title={lbl}>{lbl}</span>
            <div className="dash__bar-track">
              <div className="dash__bar-fill" style={{ width: `${(count / maxCount) * 100}%` }} />
            </div>
            <span className="dash__bar-count">{count}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Question completion funnel ────────────────────────────────────────────────

interface FunnelItem { id: string; varName: string; label: string; num: number; }

function flattenQuestionsForFunnel(instrument: Instrument): FunnelItem[] {
  const vars = new Map(instrument.variables.map((v) => [v.name, v]));
  const results: FunnelItem[] = [];
  let n = 0;
  function walk(node: { type?: string; id?: string; variableRef?: string; children?: unknown[]; then?: unknown[]; else?: unknown[]; body?: unknown[] }) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'question') {
      const variable = node.variableRef ? vars.get(node.variableRef) : undefined;
      if (variable) {
        n++;
        const lbl = variable.label as Record<string, string> | undefined;
        results.push({ id: node.id ?? '', varName: variable.name, num: n,
          label: lbl ? (lbl.en ?? lbl.fr ?? Object.values(lbl)[0] ?? variable.name) : variable.name });
      }
    }
    for (const arr of [node.children, node.then, node.else, node.body]) {
      if (Array.isArray(arr)) for (const c of arr) walk(c as never);
    }
  }
  walk(instrument.sequence as never);
  return results;
}

function CompletionFunnel({ instrument, rows }: { instrument: Instrument; rows: ResponseRow[] }) {
  const language = useUiLanguage();
  const items = flattenQuestionsForFunnel(instrument);
  if (items.length === 0 || rows.length === 0) return null;
  const total = rows.length;
  return (
    <div className="dash__section">
      <h4 className="dash__section-title">{uiText(language, 'Question completion', 'Taux de réponse par question')}</h4>
      <div className="dash__funnel">
        {items.map((item) => {
          const key = item.varName + '@';
          const answered = rows.filter((r) => r.answersJson[key] !== undefined && r.answersJson[key] !== null && r.answersJson[key] !== '').length;
          const pct = Math.round((answered / total) * 100);
          const color = pct >= 80 ? '#22c55e' : pct >= 50 ? '#f59e0b' : '#ef4444';
          return (
            <div key={item.id} className="dash__funnel-row">
              <span className="dash__funnel-num">Q{item.num}</span>
              <span className="dash__funnel-label" title={item.label}>{item.label}</span>
              <div className="dash__funnel-track">
                <div className="dash__funnel-fill" style={{ width: `${pct}%`, background: color }} />
              </div>
              <span className="dash__funnel-pct" style={{ color }}>{pct}%</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Demo survey analyzer ──────────────────────────────────────────────────────

const FREQ_LABELS: Record<string, string> = {
  daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', rarely: 'Rarely',
};
const TOPIC_LABELS: Record<string, string> = {
  design: 'Design tools', logic: 'Skip logic', i18n: 'Translations',
  analytics: 'Analytics', accessibility: 'Accessibility', offline: 'Offline support', export: 'Data export',
};
const FEATURE_LABELS: Record<string, string> = {
  preview: 'Live preview', flow: 'Flowchart', pdf: 'PDF export',
  reuse: 'Question reuse', resume: 'Resume later',
};
const PIE_COLORS = ['#1f5fae', '#4a90d9', '#7bbff0', '#b8daf7', '#daeef8'];

function PieChart({ title, data }: { title: string; data: [string, number][] }) {
  if (data.length === 0) return (
    <div className="dash__field"><span className="dash__field-name">{title}</span>
      <span className="dash__empty" style={{ marginTop: 8 }}>No responses yet.</span></div>
  );
  const total = data.reduce((s, [, n]) => s + n, 0);
  const CX = 60, CY = 62, R = 52;
  let cumAngle = -Math.PI / 2;
  const slices = data.map(([label, count], i) => {
    const angle = (count / total) * 2 * Math.PI;
    const sa = cumAngle; cumAngle += angle;
    const ea = cumAngle;
    const x1 = CX + R * Math.cos(sa), y1 = CY + R * Math.sin(sa);
    const x2 = CX + R * Math.cos(ea), y2 = CY + R * Math.sin(ea);
    const large = angle > Math.PI ? 1 : 0;
    const d = data.length === 1
      ? `M ${CX} ${CY - R} A ${R} ${R} 0 1 1 ${CX - 0.01} ${CY - R} Z`
      : `M ${CX} ${CY} L ${x1} ${y1} A ${R} ${R} 0 ${large} 1 ${x2} ${y2} Z`;
    return { d, color: PIE_COLORS[i % PIE_COLORS.length], label, count };
  });
  return (
    <div className="dash__field">
      <span className="dash__field-name">{title}</span>
      <svg viewBox="0 0 220 130" className="dash__pie-svg">
        {slices.map((s, i) => (
          <path key={i} d={s.d} fill={s.color} stroke="white" strokeWidth="1.5" />
        ))}
        {slices.map((s, i) => (
          <g key={i} transform={`translate(132, ${12 + i * 22})`}>
            <rect width="10" height="10" rx="2" fill={s.color} />
            <text x="14" y="9" fontSize="10" fill="var(--ink)">
              {s.label}{' '}
              <tspan fill="var(--ink-soft)">({s.count})</tspan>
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}

function WordCloud({ title, data }: { title: string; data: [string, number][] }) {
  if (data.length === 0) return (
    <div className="dash__field"><span className="dash__field-name">{title}</span>
      <span className="dash__empty" style={{ marginTop: 8 }}>No responses yet.</span></div>
  );
  const maxN = Math.max(...data.map(([, n]) => n));
  return (
    <div className="dash__field">
      <span className="dash__field-name">{title}</span>
      <div className="dash__wordcloud">
        {data.map(([word, count]) => {
          const t = count / maxN;
          return (
            <span key={word} className="dash__wc-word" style={{
              fontSize: Math.round(12 + t * 14),
              fontWeight: t > 0.6 ? 700 : t > 0.3 ? 600 : 400,
              opacity: 0.4 + t * 0.6,
            }}>{word}</span>
          );
        })}
      </div>
    </div>
  );
}

function HBarChart({ title, data }: { title: string; data: [string, number][] }) {
  if (data.length === 0) return (
    <div className="dash__field"><span className="dash__field-name">{title}</span>
      <span className="dash__empty" style={{ marginTop: 8 }}>No responses yet.</span></div>
  );
  const maxN = Math.max(...data.map(([, n]) => n), 1);
  return (
    <div className="dash__field">
      <span className="dash__field-name">{title}</span>
      <div className="dash__hbars">
        {data.map(([label, count]) => (
          <div key={label} className="dash__hbar-row">
            <span className="dash__hbar-label" title={label}>{label}</span>
            <div className="dash__bar-track">
              <div className="dash__bar-fill" style={{ width: `${(count / maxN) * 100}%` }} />
            </div>
            <span className="dash__bar-count">{count}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function DemoAnalyzer({ rows }: { rows: ResponseRow[] }) {
  // Q3 — usage frequency
  const freqMap = new Map<string, number>();
  for (const r of rows) {
    const v = r.answersJson['freq@'];
    if (typeof v === 'string') freqMap.set(v, (freqMap.get(v) ?? 0) + 1);
  }
  const freqData: [string, number][] = [...freqMap.entries()]
    .map(([c, n]): [string, number] => [FREQ_LABELS[c] ?? c, n])
    .sort((a, b) => b[1] - a[1]);

  // Q6 — topic of interest
  const topicMap = new Map<string, number>();
  for (const r of rows) {
    const v = r.answersJson['topic@'];
    if (typeof v === 'string') topicMap.set(v, (topicMap.get(v) ?? 0) + 1);
  }
  const topicData: [string, number][] = [...topicMap.entries()]
    .map(([c, n]): [string, number] => [TOPIC_LABELS[c] ?? c, n])
    .sort((a, b) => b[1] - a[1]);

  // Q7 — features tried (markAll → feat_<code>@ keys)
  const featureData: [string, number][] = (['preview', 'flow', 'pdf', 'reuse', 'resume'] as const)
    .map((code): [string, number] => {
      const count = rows.filter((r) => r.answersJson[`feat_${code}@`] === 1).length;
      return [FEATURE_LABELS[code] ?? code, count];
    })
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1]);

  return (
    <div className="dash__section">
      <h4 className="dash__section-title">Analyzer preview</h4>
      <div className="dash__fields dash__fields--wide">
        <PieChart title="Q3 — Usage frequency" data={freqData} />
        <WordCloud title="Q6 — Topic of interest" data={topicData} />
        <HBarChart title="Q7 — Features tried" data={featureData} />
      </div>
    </div>
  );
}

/** Photo answers for a submission: `[instanceKey, attachmentRef]` per photo-domain variable. */
function photoAnswers(instrument: Instrument | null, answers: Record<string, unknown>): Array<[string, string]> {
  if (!instrument) return [];
  const photoVars = new Set<string>();
  const walk = (nodes: Instrument['sequence']['children']): void => {
    for (const n of nodes) {
      if (n.type === 'question' && n.responseDomain.type === 'photo') photoVars.add(n.variableRef);
      if (n.type === 'sequence' || n.type === 'loop') walk(n.children);
      if (n.type === 'ifThenElse') { walk(n.then); walk(n.else ?? []); }
    }
  };
  walk(instrument.sequence.children);
  if (photoVars.size === 0) return [];
  return Object.entries(answers).filter(
    (e): e is [string, string] =>
      typeof e[1] === 'string' && e[1] !== '' && photoVars.has(e[0].split('@')[0] ?? ''),
  );
}

/** Thumbnail for a stored attachment ref, resolved through a short-lived signed URL. */
function AttachmentThumb({ refPath }: { refPath: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    signedAttachmentUrl(refPath).then((u) => { if (active) { setUrl(u); setFailed(u === null); } });
    return () => { active = false; };
  }, [refPath]);
  if (failed) return <code style={{ fontSize: 11 }}>{refPath} (no signed-URL access)</code>;
  if (!url) return <span style={{ fontSize: 11, color: 'var(--ink-soft)' }}>loading photo…</span>;
  return (
    <a href={url} target="_blank" rel="noreferrer">
      <img src={url} alt={`Attachment ${refPath}`} style={{ maxHeight: 96, borderRadius: 6, border: '1px solid var(--line)' }} />
    </a>
  );
}

function SubmissionRow({ row, events, instrument }: { row: ResponseRow; events: SurveyParadataRow[]; instrument: Instrument | null }) {
  const language = useUiLanguage();
  const dur = row.durationMs != null ? `${Math.round(row.durationMs / 1000)}s` : '—';
  const ts = new Date(row.submittedAt).toLocaleString(undefined, {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });
  const photos = photoAnswers(instrument, row.answersJson);
  return (
    <details className="dash__submission">
      <summary>
        <span className="dash__sub-id">{row.respondentId.slice(0, 14)}</span>
        <span className="dash__sub-ts">{ts}</span>
        <span className="dash__sub-dur">{dur}</span>
        <span className={`badge badge--${row.completed ? 'published' : 'draft'}`} style={{ marginLeft: 'auto' }}>
          {row.completed ? uiText(language, 'Complete', 'Complète') : uiText(language, 'Partial', 'Partielle')}
        </span>
      </summary>
      {photos.length > 0 && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', padding: '6px 0' }}>
          {photos.map(([key, ref]) => (
            <AttachmentThumb key={key} refPath={ref} />
          ))}
        </div>
      )}
      <div className="dash__sub-events">
        {events.length === 0 ? (
          <p style={{ color: 'var(--ink-soft)', fontSize: 12, margin: '4px 0' }}>{uiText(language, 'No paradata recorded.', 'Aucune paradonnée enregistrée.')}</p>
        ) : (
          <table className="dash__event-table">
            <tbody>
              {events.map((e, i) => (
                <tr key={i}>
                  <td className="dash__event-ts">{new Date(e.ts).toLocaleTimeString()}</td>
                  <td className="dash__event-type">{e.type}</td>
                  <td className="dash__event-payload">
                    {e.payloadJson ? JSON.stringify(e.payloadJson) : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </details>
  );
}

function CollectionDashboard({ surveyId }: { surveyId: string }) {
  const language = useUiLanguage();
  const l = (en: string, fr: string) => uiText(language, en, fr);
  const [rows, setRows] = useState<ResponseRow[] | null>(null);
  const [paradata, setParadata] = useState<SurveyParadataRow[] | null>(null);
  const [instrument, setInstrument] = useState<Instrument | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([fetchResponses(surveyId), fetchSurveyParadata(surveyId), fetchSurveyInstrument(surveyId)])
      .then(([r, p, inst]) => { setRows(r); setParadata(p); setInstrument(inst); })
      .catch(() => { setRows([]); setParadata([]); })
      .finally(() => setLoading(false));
  }, [surveyId]);

  if (loading) return <p className="dash__empty">{l('Loading…', 'Chargement…')}</p>;
  const r = rows ?? [], p = paradata ?? [];

  const total = r.length;
  const durations = r.filter((x) => x.durationMs != null).map((x) => x.durationMs!);
  const avgDurationSec = durations.length
    ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length / 1000) : null;
  const completionPct = total > 0
    ? Math.round(r.filter((x) => x.completed).length / total * 100) : null;

  const analyzerFields = detectFields(r);

  const byRespondent = new Map<string, SurveyParadataRow[]>();
  for (const e of p) {
    if (!e.respondentId) continue;
    if (!byRespondent.has(e.respondentId)) byRespondent.set(e.respondentId, []);
    byRespondent.get(e.respondentId)!.push(e);
  }

  const buildResponsesCsv = (rowsToExport: ResponseRow[]) => {
    const allKeys = new Set<string>();
    for (const row of rowsToExport) for (const k of Object.keys(row.answersJson)) allKeys.add(k);
    const answerCols = [...allKeys].sort();
    const header = ['respondent_id', 'submitted_at', 'duration_ms', 'completed', 'instrument_version', 'instrument_sha256', ...answerCols];
    const csvRows = rowsToExport.map((row) => [
      row.respondentId, row.submittedAt, row.durationMs ?? '', String(row.completed),
      row.instrumentVersion ?? '', row.instrumentSha256 ?? '',
      ...answerCols.map((k) => row.answersJson[k] ?? ''),
    ]);
    return [header, ...csvRows]
      .map((row) => row.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))
      .join('\n');
  };

  const exportResponsesCsv = () => {
    if (!r.length) return;
    const csv = buildResponsesCsv(r);
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `responses-${surveyId}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    logAudit('responses.export', 'responses', surveyId, { count: r.length });
  };

  const exportRedactedCsv = () => {
    if (!r.length || !instrument) return;
    const redacted = r.map((row) => ({
      ...row,
      answersJson: redactResponses(row.answersJson, instrument),
    }));
    const csv = buildResponsesCsv(redacted);
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `responses-${surveyId}-redacted-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    logAudit('responses.export_redacted', 'responses', surveyId, {
      count: r.length,
      piiFields: [...piiVariableNames(instrument)],
    });
  };

  const exportCSV = () => {
    if (!p.length) return;
    const header = ['id', 'session_key', 'respondent_id', 'ts', 'type', 'payload_json'];
    const body = p.map((e) => [
      String(e.id), e.sessionKey ?? '', e.respondentId ?? '',
      e.ts, e.type, e.payloadJson ? JSON.stringify(e.payloadJson) : '',
    ]);
    const csv = [header, ...body]
      .map((row) => row.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `paradata-${surveyId}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="dash">
      <div className="dash__kpis">
        <div className="dash__kpi">
          <span className="dash__kpi-value">{total}</span>
          <span className="dash__kpi-label">{l('Respondents', 'Répondants')}</span>
        </div>
        <div className="dash__kpi">
          <span className="dash__kpi-value">{avgDurationSec != null ? `${avgDurationSec}s` : '—'}</span>
          <span className="dash__kpi-label">{l('Avg duration', 'Durée moyenne')}</span>
        </div>
        <div className="dash__kpi">
          <span className="dash__kpi-value">{completionPct != null ? `${completionPct}%` : '—'}</span>
          <span className="dash__kpi-label">{l('Completion rate', 'Taux d’achèvement')}</span>
        </div>
      </div>

      <ResponseChart rows={r} />

      {instrument && <CompletionFunnel instrument={instrument} rows={r} />}

      {surveyId === 'demo' ? (
        <DemoAnalyzer rows={r} />
      ) : analyzerFields.length > 0 && (
        <div className="dash__section">
          <h4 className="dash__section-title">{l('Analyzer preview', 'Aperçu d’Analyzer')}</h4>
          <div className="dash__fields">
            {analyzerFields.map((f) => <FieldCard key={f.key} field={f} />)}
          </div>
        </div>
      )}

      <div className="dash__section">
        <div className="dash__section-head">
          <h4 className="dash__section-title">{l('Recent submissions', 'Réponses récemment soumises')}</h4>
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="btn" style={{ fontSize: 12, padding: '4px 10px' }}
              onClick={exportResponsesCsv} disabled={r.length === 0}>
              ↓ {l('Responses CSV', 'Réponses CSV')}
            </button>
            <button type="button" className="btn" style={{ fontSize: 12, padding: '4px 10px' }}
              title={l('Replace PII-tagged variable values with [REDACTED]', 'Remplacer les valeurs des variables marquées comme renseignements personnels par [REDACTED]')}
              onClick={exportRedactedCsv} disabled={r.length === 0 || !instrument}>
              ↓ {l('Redacted CSV', 'CSV caviardé')}
            </button>
            <button type="button" className="btn" style={{ fontSize: 12, padding: '4px 10px' }}
              onClick={exportCSV} disabled={p.length === 0}>
              ↓ {l('Paradata CSV', 'Paradonnées CSV')}
            </button>
          </div>
        </div>
        {total === 0 ? (
          <p className="dash__empty">{l('No submissions yet.', 'Aucune réponse soumise pour le moment.')}</p>
        ) : (
          <div className="dash__submissions">
            {r.slice(0, 10).map((row) => (
              <SubmissionRow key={row.id} row={row} events={byRespondent.get(row.respondentId) ?? []} instrument={instrument} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Survey card ───────────────────────────────────────────────────────────────

function SurveyCard({
  survey,
  isLive,
  onChange,
  readOnly,
  onClone,
  isLocal,
  extraActions,
}: {
  survey: SurveySummary;
  isLive?: boolean;
  onChange: () => void;
  readOnly?: boolean;
  onClone?: () => void;
  /** Survey lives only in this browser (My Surveys). */
  isLocal?: boolean;
  extraActions?: ReactNode;
}) {
  const language = useUiLanguage();
  const l = (en: string, fr: string) => uiText(language, en, fr);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showResponses, setShowResponses] = useState(false);
  const [showDistribute, setShowDistribute] = useState(false);
  const link = respondentLink(survey.id);

  const patch = async (config: Parameters<typeof setSurveyConfig>[1]) => {
    setBusy(true);
    try {
      await setSurveyConfig(survey.id, config);
      if (config.status === 'published') logAudit('survey.publish', 'survey', survey.id);
      else if (config.status === 'draft') logAudit('survey.unpublish', 'survey', survey.id);
      onChange();
    } finally { setBusy(false); }
  };

  const copyLink = () => {
    navigator.clipboard.writeText(link).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const remove = async () => {
    if (!confirm(l(`Delete "${survey.title}"? This cannot be undone.`, `Supprimer « ${survey.title} »? Cette action est irréversible.`))) return;
    setBusy(true);
    try {
      await deleteSurvey(survey.id);
      logAudit('survey.delete', 'survey', survey.id, { title: survey.title });
      onChange();
    } finally { setBusy(false); }
  };

  return (
    <div className={`card${isLive ? ' card--live' : ''}${isLocal ? ' card--local' : ''}${showResponses ? ' card--expanded' : ''}`}>
      <div className="card__head">
        <h3 className="card__title">{survey.title}</h3>
        <div className="card__badges">
          {isLocal && (
            <span className="badge badge--local" title={l('Stored privately in this browser — never sent to a server', 'Enregistrée dans ce navigateur seulement — jamais envoyée à un serveur')}>
              🔒 {l('This device', 'Cet appareil')}
            </span>
          )}
          {isLive && <span className="badge badge--live">● {l('Live', 'En ligne')}</span>}
          <span className={`badge badge--${survey.status}`}>{survey.status === 'published' ? l('published', 'publiée') : l('draft', 'brouillon')}</span>
        </div>
      </div>

      <div className="card__meta">
        <span>{survey.questionCount} {l('questions', 'questions')}</span>
        <span>·</span>
        <span>{survey.requiresAccessCode ? l('🔒 access code', '🔒 code d’accès') : l('🌐 open', '🌐 accès libre')}</span>
        {survey.anonymized && (
          <>
            <span>·</span>
            <span>{l('🛡 anonymized', '🛡 anonymisée')}</span>
          </>
        )}
        <span>·</span>
        <span>{survey.responseCount} {language === 'fr' ? (survey.responseCount === 1 ? 'réponse' : 'réponses') : `response${survey.responseCount === 1 ? '' : 's'}`}</span>
      </div>

      {!readOnly && (
        <div className="card__row">
          <label className="toggle">
            <input type="checkbox" checked={survey.requiresAccessCode} disabled={busy}
              onChange={(e) => patch({ requiresAccessCode: e.target.checked })} />
            {l('Require access code', 'Exiger un code d’accès')}
          </label>
          <label className="toggle">
            <input type="checkbox" checked={survey.status === 'published'} disabled={busy}
              onChange={(e) => patch({ status: e.target.checked ? 'published' : 'draft' })} />
            {l('Published', 'Publiée')}
          </label>
        </div>
      )}

      <div className="card__link">
        <span className="card__link-label">{l('Respondent link', 'Lien pour les répondants')}</span>
        <code className="card__link-url">{link}</code>
        <div className="card__link-actions">
          <button type="button" onClick={copyLink}>{copied ? l('✓ Copied', '✓ Copié') : l('⎘ Copy', '⎘ Copier')}</button>
          <button type="button" onClick={() => setShowDistribute(true)}>🔗 {l('Distribute…', 'Diffuser…')}</button>
          <a className="btn-link" href={link} target="_blank" rel="noopener noreferrer">{l('Launch ↗', 'Ouvrir ↗')}</a>
        </div>
        {isLocal && (
          <span className="card__link-note">
            {l('Works in this browser only — responses are stored on this device.', 'Fonctionne uniquement dans ce navigateur — les réponses sont enregistrées sur cet appareil.')}
          </span>
        )}
      </div>

      <div className="card__actions">
        <a className="btn btn--primary" href={designerLink(survey.id)} target="_blank" rel="noopener noreferrer">
          ✎ {l('Edit in Designer', 'Modifier dans Designer')}
        </a>
        <button
          type="button"
          className="btn"
          onClick={() => setShowDistribute(true)}
        >
          🔗 {l('Share & Distribute', 'Partager et diffuser')}
        </button>
        {onClone && (
          <button
            type="button"
            className="btn btn--secondary"
            onClick={onClone}
            title={l('Clone this template to your local workspace', 'Copier ce modèle dans votre espace de travail local')}
          >
            📑 {l('Clone to Workspace', 'Copier dans l’espace de travail')}
          </button>
        )}
        {!readOnly && (
          <>
            <button type="button"
              className={`btn ${showResponses ? 'btn--active' : ''}`}
              onClick={() => setShowResponses((v) => !v)}>
              {showResponses ? l('▲ Hide responses', '▲ Masquer les réponses') : l(`▼ Responses (${survey.responseCount})`, `▼ Réponses (${survey.responseCount})`)}
            </button>
            {extraActions}
            <button type="button" className="btn btn--danger" onClick={remove} disabled={busy}>
              {l('Delete', 'Supprimer')}
            </button>
          </>
        )}
      </div>

      {showResponses && !readOnly && (
        <div className="card__responses">
          <CollectionDashboard surveyId={survey.id} />
        </div>
      )}

      {showDistribute && (
        <SurveyDistributeModal
          survey={survey}
          isOpen={showDistribute}
          onClose={() => setShowDistribute(false)}
          onSurveyUpdated={onChange}
          isDemoMode={readOnly}
        />
      )}
    </div>
  );
}

function localToSummary(s: LocalSurveyRecord): SurveySummary {
  return {
    id: s.id,
    title: s.title,
    requiresAccessCode: s.requiresAccessCode ?? false,
    anonymized: s.anonymized ?? false,
    status: s.status ?? 'draft',
    questionCount: s.questionCount,
    updatedAt: s.updatedAt,
    responseCount: countLocalResponses(s.id),
  };
}

function LocalSurveyCard({
  survey,
  onOpenSolutionModal,
  onChange,
}: {
  survey: LocalSurveyRecord;
  onOpenSolutionModal: (title: string, surveyId: string) => void;
  onChange: () => void;
}) {
  const language = useUiLanguage();
  const l = (en: string, fr: string) => uiText(language, en, fr);
  const duplicate = () => {
    cloneLocalSurvey(survey.id);
    onChange();
  };

  const exportJson = () => {
    const slug = (survey.title || 'survey').toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
    const blob = new Blob([JSON.stringify(survey.instrument, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug}.instrument.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <SurveyCard
      survey={localToSummary(survey)}
      isLocal
      onChange={onChange}
      extraActions={
        <>
          <button type="button" className="btn btn--subtle" onClick={exportJson} title={l('Download the questionnaire as JSON', 'Télécharger le questionnaire en JSON')}>
            ⬇ {l('Export', 'Exporter')}
          </button>
          <button type="button" className="btn btn--subtle" onClick={duplicate} title={l('Duplicate this survey', 'Dupliquer cette enquête')}>
            📑 {l('Copy', 'Copier')}
          </button>
          <button
            type="button"
            className="btn btn--highlight"
            onClick={() => onOpenSolutionModal(survey.title, survey.id)}
            title={l('Collect real data from many respondents with a hosted deployment', 'Recueillir des données réelles auprès de nombreux répondants grâce à un déploiement hébergé')}
          >
            ✉ {l('Host this for real…', 'Héberger cette enquête…')}
          </button>
        </>
      }
    />
  );
}

// ── Collector view ────────────────────────────────────────────────────────────

function CollectorView({ onBack, onPrivacy }: { onBack: () => void; onPrivacy?: () => void }) {
  const language = useUiLanguage();
  const l = (en: string, fr: string) => uiText(language, en, fr);
  const [localSurveys, setLocalSurveys] = useState<LocalSurveyRecord[]>(() => listLocalSurveys());
  const [surveys, setSurveys] = useState<SurveySummary[] | null>(null);
  const [online, setOnline] = useState<boolean | null>(null);
  const [demoMode, setDemoMode] = useState(false);
  const [creating, setCreating] = useState(false);

  // Custom solution modal state
  const [solutionModalOpen, setSolutionModalOpen] = useState(false);
  const [solutionSurveyTitle, setSolutionSurveyTitle] = useState('');
  const [solutionSurveyId, setSolutionSurveyId] = useState<string | null>(null);

  const refreshLocal = useCallback(() => {
    setLocalSurveys(listLocalSurveys());
  }, []);

  const refresh = useCallback(async () => {
    refreshLocal();
    try {
      setSurveys(await listSurveys());
      setOnline(true);
      setDemoMode(false);
    } catch {
      setOnline(false);
      if (!isLocalhost()) { setSurveys(DEMO_SURVEYS); setDemoMode(true); }
      else { setSurveys([]); setDemoMode(false); }
    }
  }, [refreshLocal]);

  useEffect(() => {
    pingApi().then((connected) => {
      setOnline(connected);
      if (connected) {
        // Seed only data-collecting bundled surveys; exploration-only demos never touch Supabase.
        for (const s of BUNDLED_SURVEYS.filter((b) => b.collectsData)) {
          upsertSurvey(s.id, s.title, s.instrument, {
            requiresAccessCode: s.requiresAccessCode, status: 'published',
          }).catch(() => { /* best-effort */ });
        }
      }
    });
    refresh();

    const handleLocalChange = () => refreshLocal();
    // Custom event covers this tab; `storage` covers saves made in the Designer / Respondent tabs.
    const handleStorage = (e: StorageEvent) => {
      if (!e.key || e.key.startsWith('mobilesurvey')) refreshLocal();
    };
    window.addEventListener(LOCAL_SURVEYS_CHANGE_EVENT, handleLocalChange);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(LOCAL_SURVEYS_CHANGE_EVENT, handleLocalChange);
      window.removeEventListener('storage', handleStorage);
    };
  }, [refresh, refreshLocal]);

  const newSurvey = async () => {
    const title = prompt(l('Name your new survey', 'Nommez votre nouvelle enquête'), l('Untitled survey', 'Enquête sans titre'));
    if (!title) return;
    setCreating(true);
    try {
      const record = createLocalSurvey(title);
      refreshLocal();
      logAudit('survey.create', 'survey', record.id, { title, local: true });
      window.open(designerLink(record.id), '_blank', 'noopener');
    } finally {
      setCreating(false);
    }
  };

  const cloneToWorkspace = (surveyId: string, title: string) => {
    const cloned = cloneLocalSurvey(surveyId, `${title} ${l('(My Copy)', '(Ma copie)')}`);
    if (cloned) {
      refreshLocal();
      window.open(designerLink(cloned.id), '_blank', 'noopener');
    }
  };

  // Exploration-only bundled surveys are never in Supabase — surface them as read-only demo cards.
  const explorationDemos: SurveySummary[] = BUNDLED_SURVEYS
    .filter((b) => !b.collectsData)
    .map((b) => ({
      id: b.id,
      title: b.title,
      requiresAccessCode: b.requiresAccessCode,
      status: 'published' as const,
      questionCount: countQuestions(b.instrument),
      updatedAt: 0,
      responseCount: 0,
    }));
  const explorationIds = new Set(explorationDemos.map((s) => s.id));
  // Drop stale exploration-only rows and legacy visitor-created rows (`s-*`, from before
  // authoring went local) from the backend list — visitor surveys now live in My Surveys only.
  const backendSurveys = (surveys ?? []).filter((s) => !explorationIds.has(s.id) && !s.id.startsWith('s-'));
  // Separate live (published + no code) from designer demos.
  const liveSurveys = backendSurveys.filter((s) => s.status === 'published' && !s.requiresAccessCode);
  const demoSurveys = [
    ...backendSurveys.filter((s) => !(s.status === 'published' && !s.requiresAccessCode)),
    ...explorationDemos,
  ];

  return (
    <div className="hub">
      <header className="hub__header">
        <div className="hub__brand">
          <button type="button" className="hub__back" onClick={onBack}>
            <img src={logo} alt={l('Back to home', 'Retour à l’accueil')} className="hub__back-logo" />
          </button>
          <strong>Collector</strong>
          <span className="hub__sub">{l('Design surveys and test collection', 'Concevez des enquêtes et testez la collecte')}</span>
        </div>
        <div className="hub__header-right">
          {demoMode ? (
            <span className="hub__conn hub__conn--demo">● {l('Demo mode', 'Mode démo')}</span>
          ) : (
            <span className={online === false ? 'hub__conn hub__conn--off' : 'hub__conn hub__conn--on'}>
              {online === false ? l('● Offline', '● Hors ligne') : l('● Supabase connected', '● Supabase connecté')}
            </span>
          )}
          <button type="button" className="btn btn--primary" onClick={newSurvey} disabled={creating}>
            + {l('New survey', 'Nouvelle enquête')}
          </button>
        </div>
      </header>

      <main className="hub__main">
        {/* Live Showcase / Bundled Surveys */}
        <section className="hub__section">
          <h2 className="hub__section-title">
            ● {l('Live collection showcase', 'Démonstration de collecte en direct')}
            <span className="hub__section-sub">{l('Official demonstration surveys with sample responses and live analytics', 'Enquêtes de démonstration avec exemples de réponses et analyses en direct')}</span>
          </h2>
          {liveSurveys.length === 0 ? (
            <p className="hub__empty">{l('No showcase surveys available.', 'Aucune enquête de démonstration disponible.')}</p>
          ) : (
            <div className="hub__grid">
              {liveSurveys.map((s) => (
                <SurveyCard
                  key={s.id}
                  survey={s}
                  isLive
                  onChange={refresh}
                  readOnly={demoMode}
                  onClone={() => cloneToWorkspace(s.id, s.title)}
                />
              ))}
            </div>
          )}
        </section>

        {/* Designer demo templates */}
        {demoSurveys.length > 0 && (
          <section className="hub__section">
            <h2 className="hub__section-title">
              {l('Designer demos', 'Démonstrations de Designer')}
              <span className="hub__section-sub">{l('Complex skip logic, rosters, and tables — clone one into My Surveys to start building', 'Enchaînements complexes, listes de membres et tableaux — copiez une enquête dans Mes enquêtes pour commencer.')}</span>
            </h2>
            <div className="hub__grid">
              {demoSurveys.map((s) => (
                <SurveyCard
                  key={s.id}
                  survey={s}
                  onChange={refresh}
                  readOnly={demoMode || explorationIds.has(s.id)}
                  onClone={() => cloneToWorkspace(s.id, s.title)}
                />
              ))}
            </div>
          </section>
        )}

        {/* My Surveys — visitor-authored, stored in this browser only */}
        <section className="hub__section" id="my-surveys">
          <div className="hub__workspace-header">
            <div>
              <h2 className="hub__section-title">
                🔒 {l('My Surveys', 'Mes enquêtes')}
                <span className="hub__section-sub">
                  {l('Surveys you created or cloned · saved in this browser only, never uploaded', 'Enquêtes créées ou copiées · enregistrées uniquement dans ce navigateur, sans téléversement')}
                </span>
              </h2>
            </div>
            <button type="button" className="btn btn--primary" onClick={newSurvey} disabled={creating}>
              + {l('New survey', 'Nouvelle enquête')}
            </button>
          </div>

          {localSurveys.length === 0 ? (
            <div className="hub__notice" style={{ textAlign: 'left', lineHeight: '1.6' }}>
              {language === 'fr' ? <><strong>Aucune enquête pour le moment.</strong> Créez une enquête ou utilisez « Copier dans l’espace de travail » sur une démonstration ci-dessus. Vous pouvez la modifier, la publier, définir des codes d’accès, la diffuser, soumettre des réponses d’essai et consulter le tableau de bord des réponses. Tout reste sur cet appareil.</> : <><strong>No surveys yet.</strong> Create a new survey, or use “Clone to Workspace” on a demo above. Everything works here — editing, publishing, access codes, distribution, test responses and the response dashboard — and it all stays on this device.</>}
            </div>
          ) : (
            <div className="hub__grid">
              {localSurveys.map((s) => (
                <LocalSurveyCard
                  key={s.id}
                  survey={s}
                  onOpenSolutionModal={(title, id) => {
                    setSolutionSurveyTitle(title);
                    setSolutionSurveyId(id);
                    setSolutionModalOpen(true);
                  }}
                  onChange={refreshLocal}
                />
              ))}
            </div>
          )}

          <div className="hub__notice" style={{ textAlign: 'left', lineHeight: '1.6', marginTop: 16 }}>
            {language === 'fr' ? <><strong>Vous devez recueillir des données réelles auprès de nombreux répondants?</strong> Cette démonstration conserve votre travail dans votre navigateur. Pour un déploiement hébergé — espace de travail partagé, base de données centrale, ITAO ou intégrations personnalisées — </> : <><strong>Need to collect real data from many respondents?</strong> This demo keeps your work in your browser. For a hosted deployment — shared team workspace, central database, CATI, or custom integrations — </>}
            <button
              type="button"
              className="btn-link"
              onClick={() => {
                setSolutionSurveyTitle('');
                setSolutionSurveyId(null);
                setSolutionModalOpen(true);
              }}
            >
              {l('get in touch', 'communiquez avec nous')}
            </button>
            .
          </div>
        </section>
      </main>

      <CustomSolutionModal
        isOpen={solutionModalOpen}
        onClose={() => setSolutionModalOpen(false)}
        surveyTitle={solutionSurveyTitle}
        onOpenPrivacy={onPrivacy}
        onTestSandbox={
          solutionSurveyId
            ? () => {
                window.open(`${DESIGNER_URL}/?survey=${encodeURIComponent(solutionSurveyId)}&render=1`, '_blank', 'noopener');
              }
            : undefined
        }
      />
    </div>
  );
}

// ── Searcher view ─────────────────────────────────────────────────────────────

type SearchScope = 'search' | 'graph' | 'about' | 'cart';

function parseSearcherParams(): {
  scope: SearchScope;
  query: string;
  survey: string;
  conceptId?: string | null;
  initialGraphTab?: 'surveys' | 'concepts' | 'lineage' | null;
} {
  if (typeof window === 'undefined') return { scope: 'search', query: '', survey: 'all' };

  const searchParams = new URLSearchParams(window.location.search);
  let hashQuery = '';
  const hash = window.location.hash.replace(/^#[/]?/, '');
  const qIndex = hash.indexOf('?');
  const hashView = (qIndex === -1 ? hash : hash.slice(0, qIndex)).toLowerCase();
  if (qIndex !== -1) {
    hashQuery = hash.slice(qIndex + 1);
  }
  const hashParams = new URLSearchParams(hashQuery);

  const query = hashParams.get('q') ?? searchParams.get('q') ?? '';
  const survey = hashParams.get('survey') ?? searchParams.get('survey') ?? 'all';
  const rawScope = hashParams.get('scope') ?? searchParams.get('scope');
  const legacyAboutView = searchParams.get('view') === 'about' && hashView !== 'searcher';
  const scope: SearchScope = hashView === 'about' || legacyAboutView || rawScope === 'about'
    ? 'about'
    : rawScope === 'graph' || rawScope === 'concepts'
      ? 'graph'
      : rawScope === 'cart' || hashView === 'cart'
        ? 'cart'
        : 'search';

  const conceptId = hashParams.get('concept') ?? searchParams.get('concept') ?? null;
  const initialGraphTab = rawScope === 'concepts'
    ? 'concepts'
    : ((hashParams.get('tab') ?? searchParams.get('tab')) as 'surveys' | 'concepts' | 'lineage' | null);

  return { scope, query, survey, conceptId, initialGraphTab };
}

function SearcherView({ onBack, onResearcher }: { onBack: () => void; onResearcher: () => void }) {
  const language = useUiLanguage();
  const l = (en: string, fr: string) => uiText(language, en, fr);
  const corpus = useMemo(() => corpusSource(), []);
  const initialParams = useMemo(() => parseSearcherParams(), []);
  const [scope, setScope] = useState<SearchScope>(initialParams.scope);
  const [corpusQuery, setCorpusQuery] = useState(initialParams.query);
  const [corpusSurvey, setCorpusSurvey] = useState(initialParams.survey);
  const [conceptId, setConceptId] = useState<string | null>(initialParams.conceptId ?? null);
  const [graphFocus, setGraphFocus] = useState<CorpusGraphFocus | null>(null);
  const [graphTab, setGraphTab] = useState<'surveys' | 'concepts' | 'lineage' | null>(
    initialParams.initialGraphTab ?? null
  );
  const { count: cartCount } = useDataCart();

  useEffect(() => {
    const openLegacyAboutLink = () => {
      const hashView = window.location.hash.replace(/^#[/]?/, '').split('?')[0]?.toLowerCase();
      if (hashView === 'about') setScope('about');
    };
    window.addEventListener('hashchange', openLegacyAboutLink);
    return () => window.removeEventListener('hashchange', openLegacyAboutLink);
  }, []);

  // Sync state changes back to the URL hash so searches can be copied, bookmarked, and shared
  useEffect(() => {
    const params = new URLSearchParams();
    if (corpusQuery) params.set('q', corpusQuery);
    if (corpusSurvey && corpusSurvey !== 'all') params.set('survey', corpusSurvey);
    if (scope !== 'search') params.set('scope', scope);
    const qs = params.toString();
    const newHash = qs ? `#searcher?${qs}` : '#searcher';
    if (window.location.hash !== newHash) {
      window.history.replaceState(null, '', newHash);
    }
  }, [corpusQuery, corpusSurvey, scope]);

  return (
    <div className="hub">
      <header className="hub__header">
        <div className="hub__brand">
          <button type="button" className="hub__back" onClick={onBack}>
            <img src={logo} alt={l('Back to home', 'Retour à l’accueil')} className="hub__back-logo" />
          </button>
          <strong>Searcher</strong>
          <span className="hub__sub">{l('Explore Statistics Canada survey metadata', 'Explorez les métadonnées d’enquête de Statistique Canada')}</span>
        </div>
      </header>

      <main className="hub__main sr-main">
        <div className="sr-scopes" role="tablist" aria-label={l('Statistics Canada metadata views', 'Vues des métadonnées de Statistique Canada')}>
          <button
            type="button"
            role="tab"
            id="searcher-search-tab"
            aria-controls="searcher-panel"
            aria-selected={scope === 'search'}
            className={`sr-scope ${scope === 'search' ? 'sr-scope--active' : ''}`}
            onClick={() => setScope('search')}
          >
            {l('Search', 'Rechercher')}
          </button>
          <button
            type="button"
            role="tab"
            id="searcher-graph-tab"
            aria-controls="searcher-panel"
            aria-selected={scope === 'graph'}
            className={`sr-scope ${scope === 'graph' ? 'sr-scope--active' : ''}`}
            onClick={() => {
              setGraphFocus(null);
              setConceptId(null);
              setGraphTab(null);
              setScope('graph');
            }}
          >
            {l('Knowledge Graph', 'Graphe de connaissances')}
          </button>
          <button
            type="button"
            role="tab"
            id="searcher-about-tab"
            aria-controls="searcher-panel"
            aria-selected={scope === 'about'}
            className={`sr-scope ${scope === 'about' ? 'sr-scope--active' : ''}`}
            onClick={() => setScope('about')}
          >
            {l('About', 'À propos')}
          </button>
          <button
            type="button"
            role="tab"
            id="searcher-cart-tab"
            aria-controls="searcher-panel"
            aria-selected={scope === 'cart'}
            className={`sr-scope ${scope === 'cart' ? 'sr-scope--active' : ''}`}
            onClick={() => setScope('cart')}
          >
            {l('Data Cart', 'Panier de données')}
            {cartCount > 0 && <span className="sr-cart-badge">{cartCount}</span>}
          </button>
        </div>

        <div id="searcher-panel" role="tabpanel" aria-labelledby={`searcher-${scope}-tab`}>
          {scope === 'about' ? (
            <SearcherAbout source={corpus} onExplore={() => setScope('search')} onResearcher={onResearcher} />
          ) : scope === 'cart' ? (
            <DataCartView
              onSearch={() => setScope('search')}
              onExploreProgram={(survey) => {
                setCorpusSurvey(survey);
                setScope('search');
              }}
            />
          ) : corpus === null ? (
            <div className="cs-error">
              <strong>{l('Statistics Canada metadata search is unavailable in this deployment.', 'La recherche dans les métadonnées de Statistique Canada n’est pas disponible ici.')}</strong>
            </div>
          ) : scope === 'search' ? (
            <CorpusSearch
              source={corpus}
              initialQuery={corpusQuery}
              initialSurvey={corpusSurvey}
              onSearchStateChange={(query, survey) => {
                setCorpusQuery(query);
                setCorpusSurvey(survey);
              }}
              onOpenConcept={(id) => {
                setConceptId(id);
                setGraphTab('concepts');
                setScope('graph');
              }}
              onOpenGraph={(focus) => {
                setGraphFocus(focus);
                setGraphTab('lineage');
                setScope('graph');
              }}
            />
          ) : (
            <CorpusGraphExplorer
              source={corpus}
              initialGraphFocus={graphFocus}
              initialConceptId={conceptId}
              initialTab={graphTab ?? undefined}
              onSelectSearch={(q, survey) => {
                setCorpusQuery(q);
                setCorpusSurvey(survey ?? 'all');
                setScope('search');
              }}
            />
          )}
        </div>
      </main>
    </div>
  );
}

// ── Demo survey picker ────────────────────────────────────────────────────────

const DEMO_OPTIONS = [
  { id: 'lfs',   label: 'Household & Employment Survey',                         live: false },
  { id: 'fsep',  label: 'Federal Science Expenditures and Personnel (Demo)',     live: false },
  { id: 'demo',  label: 'Feature Demo Survey',                                   live: true  },
];

function DemoSurveyPicker() {
  const [selected, setSelected] = useState('demo');
  const language = useUiLanguage();
  const l = (en: string, fr: string) => uiText(language, en, fr);
  const demoNames: Record<string, string> = {
    lfs: 'Enquête sur les ménages et l’emploi',
    fsep: 'Dépenses et personnel scientifiques fédéraux (démo)',
    demo: 'Enquête de démonstration des fonctions',
  };
  return (
    <div className="demo-picker">
      <div className="demo-picker__head">
        <h2 className="demo-picker__title">{l('Try a demo survey', 'Essayer une enquête de démonstration')}</h2>
        <p className="demo-picker__sub">
          {language === 'fr' ? <>Choisissez un exemple à explorer dans Designer. Seule l’<strong>enquête de démonstration des fonctions</strong> enregistre les réponses dans Collector; les autres servent à l’exploration.</> : <>Choose an example to explore in the Designer. Only the <strong>Feature Demo Survey</strong> saves responses to Collector; the other examples are for exploration.</>}
        </p>
      </div>
      <div className="demo-picker__options">
        {DEMO_OPTIONS.map((s) => (
          <label
            key={s.id}
            className={`demo-picker__option${selected === s.id ? ' demo-picker__option--selected' : ''}`}
          >
            <input
              type="radio"
              name="demo-survey"
              value={s.id}
              checked={selected === s.id}
              onChange={() => setSelected(s.id)}
            />
            <span className="demo-picker__option-label">{language === 'fr' ? demoNames[s.id] : s.label}</span>
            {s.live && <span className="badge badge--live">● {l('Live', 'En ligne')}</span>}
          </label>
        ))}
      </div>
      <div className="demo-picker__actions">
        <button
          type="button"
          className="btn btn--primary"
          onClick={() => window.open(`${DESIGNER_URL}/?survey=${selected}&mode=pro`, '_blank', 'noopener')}
        >
          {l('Open in Pro Mode', 'Ouvrir en mode Pro')}
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => window.open(`${DESIGNER_URL}/?survey=${selected}&mode=easy`, '_blank', 'noopener')}
        >
          {l('Open in Easy Mode', 'Ouvrir en mode simplifié')}
        </button>
      </div>
    </div>
  );
}

// ── Module tile ───────────────────────────────────────────────────────────────

function ModuleTile({ mod }: { mod: ModuleDef }) {
  const language = useUiLanguage();
  if (mod.status === 'coming-soon') {
    const soonBody = (
      <>
        <span className="module-tile__icon" aria-hidden="true">{mod.icon}</span>
        <div className="module-tile__body">
          <div className="module-tile__head">
            <span className="module-tile__name">{mod.name}</span>
            <span className="module-tile__badge">{uiText(language, 'Coming soon', 'À venir')}</span>
          </div>
          <p className="module-tile__tagline">{mod.tagline}</p>
          <p className="module-tile__desc">{mod.description}</p>
        </div>
      </>
    );
    if (mod.href) {
      return (
        <a href={mod.href} className="module-tile module-tile--soon" target="_blank" rel="noopener noreferrer">
          {soonBody}
        </a>
      );
    }
    return (
      <button
        type="button"
        className="module-tile module-tile--soon"
        disabled
      >
        {soonBody}
      </button>
    );
  }

  const tileBody = (
    <>
      <span className="module-tile__icon" aria-hidden="true">{mod.icon}</span>
      <div className="module-tile__body">
        <div className="module-tile__head">
          <span className="module-tile__name">{mod.name}</span>
          {mod.tag && (
            <span className="module-tile__badge module-tile__badge--tag">{mod.tag}</span>
          )}
        </div>
        <p className="module-tile__tagline">{mod.tagline}</p>
        <p className="module-tile__desc">{mod.description}</p>
      </div>
    </>
  );

  if (mod.href) {
    const isExternal = mod.href.startsWith('http') || mod.href.startsWith('/');
    return (
      <a
        href={mod.href}
        className="module-tile"
        target={isExternal ? '_blank' : undefined}
        rel={isExternal ? 'noopener' : undefined}
        onClick={(e) => {
          if (!isExternal && mod.action) {
            e.preventDefault();
            mod.action();
          }
        }}
      >
        {tileBody}
      </a>
    );
  }

  return (
    <button
      type="button"
      className="module-tile"
      onClick={mod.action}
    >
      {tileBody}
    </button>
  );
}

// ── Migrator view ─────────────────────────────────────────────────────────────

function MigratorView({ onBack }: { onBack: () => void }) {
  const language = useUiLanguage();
  const l = (en: string, fr: string) => uiText(language, en, fr);
  const [rawText, setRawText] = useState('');
  const [titleInput, setTitleInput] = useState('');
  const [agencyInput, setAgencyInput] = useState('');
  const [result, setResult] = useState<MigrateResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'done' | 'error'>('idle');
  const fileRef = useRef<HTMLInputElement>(null);

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
      setExtracting(true);
      file
        .arrayBuffer()
        .then((buf) => import('./pdf.js').then((m) => m.extractPdfText(buf)))
        .then((text) => setRawText(text))
        .catch((err) => alert(`Could not read PDF: ${err instanceof Error ? err.message : String(err)}`))
        .finally(() => setExtracting(false));
      return;
    }

    const reader = new FileReader();
    reader.onload = (ev) => {
      const text = ev.target?.result;
      if (typeof text === 'string') setRawText(text);
    };
    reader.readAsText(file);
  }

  function handleConvert() {
    if (!rawText.trim()) return;
    setBusy(true);
    setResult(null);
    setSaveState('idle');
    // Run in a timeout so the UI can render the busy state first
    setTimeout(() => {
      try {
        const r = migrate(rawText, {
          title: titleInput.trim() || undefined,
          agency: agencyInput.trim() || undefined,
        });
        setResult(r);
        if (!titleInput.trim() && r.instrument.metadata.title.en) {
          setTitleInput(r.instrument.metadata.title.en);
        }
      } catch (err) {
        alert(`Conversion error: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setBusy(false);
      }
    }, 0);
  }

  async function handleSave() {
    if (!result) return;
    setSaveState('saving');
    try {
      const finalTitle = titleInput.trim() || result.instrument.metadata.title.en || 'Migrated Survey';
      const updatedInstrument = {
        ...result.instrument,
        metadata: {
          ...result.instrument.metadata,
          title: { en: finalTitle },
        },
      };
      const id = await createSurvey(finalTitle, updatedInstrument);
      logAudit('survey.create', 'survey', id, { title: finalTitle, source: 'migrator' });
      setSaveState('done');
      window.open(designerLink(id), '_blank', 'noopener');
    } catch {
      setSaveState('error');
    }
  }

  function handleDownload() {
    if (!result) return;
    const finalTitle = titleInput.trim() || result.instrument.metadata.title.en || 'migrated';
    const slug = finalTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40);
    const blob = new Blob([JSON.stringify(result.instrument, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug}.instrument.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // Gather question rows from all pages for the preview table
  const previewRows = useMemo(() => {
    if (!result) return [];
    const rows: { num: string; text: string; type: string; routed: boolean }[] = [];
    let qIdx = 0;
    for (const page of result.instrument.sequence.children) {
      if (page.type !== 'sequence') continue;
      for (const node of page.children) {
        if (node.type !== 'question') continue;
        qIdx++;
        const dom = node.responseDomain;
        rows.push({
          num: String(qIdx),
          text: node.text.en ?? '',
          type: dom.type === 'code'
            ? (dom.selection === 'multiple' ? 'Multiple choice' : 'Single choice')
            : dom.type === 'boolean'
              ? 'Yes / No'
              : dom.type === 'numeric'
                ? 'Numeric'
                : dom.type === 'datetime'
                  ? 'Date'
                  : 'Open text',
          routed: Boolean(node.visibleWhen),
        });
      }
    }
    return rows;
  }, [result]);

  return (
    <div className="hub">
      <header className="hub__header">
        <div className="hub__brand">
          <button type="button" className="hub__back" onClick={onBack}>
            <img src={logo} alt={l('Back to home', 'Retour à l’accueil')} className="hub__back-logo" />
          </button>
          <strong>Migrator</strong>
          <span className="hub__sub">{l('Turn a text questionnaire into a live survey', 'Transformez un questionnaire texte en enquête interactive')}</span>
        </div>
      </header>

      <main className="hub__main migr__main">
        <div className="migr__intro">
          <p>{language === 'fr' ? <>Collez un questionnaire en texte brut ci-dessous ou importez un fichier <code>.txt</code> ou <code>.pdf</code>. L’outil extrait les questions, déduit les types de réponse et convertit les indications de cheminement en logique de saut. Il produit un instrument JSON que vous pouvez ouvrir dans Designer. Les questionnaires électroniques de Statistique Canada sont également pris en charge.</> : <>Paste a plain-text questionnaire below, or upload a <code>.txt</code> or <code>.pdf</code> file. The engine extracts questions, infers response types, and converts routing hints into skip logic — producing an instrument JSON you can open directly in the Designer. Statistics Canada electronic questionnaires (with &ldquo;Flow condition&rdquo; routing, matrix grids and nested follow-ups) are detected and parsed natively.</>}</p>
        </div>

        <div className="migr__body">
          {/* ── Left: input ─────────────────────────────────────────────── */}
          <div className="migr__panel migr__panel--input">
            <div className="migr__field-row">
              <label className="migr__label" htmlFor="migr-title">{l('Survey title', 'Titre de l’enquête')}</label>
              <input
                id="migr-title"
                className="migr__text-input"
                type="text"
                placeholder={l('Auto-detected from text, or enter manually', 'Détecté automatiquement ou saisi manuellement')}
                value={titleInput}
                onChange={e => setTitleInput(e.target.value)}
              />
            </div>
            <div className="migr__field-row">
              <label className="migr__label" htmlFor="migr-agency">{l('Agency / organisation (optional)', 'Organisme (facultatif)')}</label>
              <input
                id="migr-agency"
                className="migr__text-input"
                type="text"
                placeholder="e.g. Statistics Canada"
                value={agencyInput}
                onChange={e => setAgencyInput(e.target.value)}
              />
            </div>

            <div className="migr__field-row migr__field-row--grow">
              <div className="migr__label-row">
              <label className="migr__label" htmlFor="migr-text">{l('Questionnaire text', 'Texte du questionnaire')}</label>
                <button
                  type="button"
                  className="btn"
                  style={{ fontSize: 12, padding: '3px 10px' }}
                  disabled={extracting}
                  onClick={() => fileRef.current?.click()}
                >
                  {extracting ? l('Reading PDF…', 'Lecture du PDF…') : l('⬆ Upload .txt / .pdf', '⬆ Importer .txt / .pdf')}
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".txt,.text,.pdf,text/plain,application/pdf"
                  style={{ display: 'none' }}
                  onChange={handleFile}
                />
              </div>
              <textarea
                id="migr-text"
                className="migr__textarea"
                placeholder={`Paste your questionnaire here. For example:\n\nSECTION A: Demographic Information\n\n1. What is your age?\n   (Enter number)\n\n2. What is your sex?\n   1. Male\n   2. Female\n   3. Other / prefer not to say\n\n3. Are you currently employed?\n   [ ] Yes → Skip to Q5\n   [ ] No\n\n4. How many months have you been unemployed?\n   (Enter number, 0–120)\n\n5. What is your highest level of education?\n   1. No formal schooling\n   2. Primary school\n   3. Secondary school\n   4. Post-secondary`}
                value={rawText}
                onChange={e => setRawText(e.target.value)}
                spellCheck={false}
              />
            </div>

            <div className="migr__convert-row">
              <button
                type="button"
                className="btn btn--primary"
                disabled={!rawText.trim() || busy}
                onClick={handleConvert}
              >
                {busy ? 'Converting…' : '⇄ Convert to survey'}
              </button>
              {rawText.trim() && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => { setRawText(''); setResult(null); setTitleInput(''); setSaveState('idle'); }}
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {/* ── Right: results ───────────────────────────────────────────── */}
          <div className="migr__panel migr__panel--results">
            {!result && !busy && (
              <div className="migr__empty">
                <span className="migr__empty-icon">⇄</span>
                <p>Converted survey will appear here.</p>
                <p className="migr__empty-hint">
                  Supported: numbered questions, option lists, section headers,<br />
                  Yes/No routing ("If Yes → Skip to Q5"), date / numeric hints,<br />
                  and Statistics Canada electronic questionnaires (PDF or text).
                </p>
              </div>
            )}

            {busy && (
              <div className="migr__empty">
                <span className="migr__empty-icon">⇄</span>
                <p>Parsing…</p>
              </div>
            )}

            {result && !busy && (
              <>
                {/* Stats bar */}
                <div className="migr__stats">
                  <span className="migr__stat">
                    <strong>{result.questionCount}</strong> question{result.questionCount === 1 ? '' : 's'}
                  </span>
                  <span className="migr__stat-sep">·</span>
                  <span className="migr__stat">
                    <strong>{result.sectionCount}</strong> section{result.sectionCount === 1 ? '' : 's'}
                  </span>
                  {result.format === 'statcan-eq' && (
                    <>
                      <span className="migr__stat-sep">·</span>
                      <span className="migr__stat">StatCan EQ format</span>
                    </>
                  )}
                  {result.sections.filter(s => s.title).map((s, i) => (
                    <span key={i} className="migr__stat-section">{s.title}</span>
                  ))}
                </div>

                {/* Warnings */}
                {result.warnings.length > 0 && (
                  <div className="migr__warnings">
                    <strong className="migr__warn-title">Notices</strong>
                    <ul className="migr__warn-list">
                      {result.warnings.map((w, i) => <li key={i}>{w}</li>)}
                    </ul>
                  </div>
                )}

                {/* Preview table */}
                <div className="migr__preview">
                  <table className="migr__table">
                    <thead>
                      <tr>
                        <th className="migr__th migr__th--num">#</th>
                        <th className="migr__th">Question</th>
                        <th className="migr__th migr__th--type">Type</th>
                      </tr>
                    </thead>
                    <tbody>
                      {previewRows.map((row, i) => (
                        <tr key={i} className="migr__tr">
                          <td className="migr__td migr__td--num">{row.num}</td>
                          <td className="migr__td migr__td--text" title={row.text}>{row.text}</td>
                          <td className="migr__td migr__td--type">
                            {row.type}
                            {row.routed && <span title="Has skip logic (visibleWhen)"> ⑂</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Actions */}
                <div className="migr__actions">
                  <button
                    type="button"
                    className="btn btn--primary"
                    onClick={handleSave}
                    disabled={saveState === 'saving'}
                  >
                    {saveState === 'saving' ? 'Saving…'
                      : saveState === 'done' ? '✓ Saved — opening Designer'
                      : '↗ Save to Collector & open in Designer'}
                  </button>
                  <button type="button" className="btn" onClick={handleDownload}>
                    ↓ Download JSON
                  </button>
                  {saveState === 'error' && (
                    <span className="migr__save-error">Save failed — check Supabase connection.</span>
                  )}
                </div>
              </>
            )}
          </div>
        </div>

        {/* Format hints */}
        <details className="migr__hints">
          <summary>Supported input formats</summary>
          <div className="migr__hints-body">
            <div className="migr__hint-col">
              <strong>Questions</strong>
              <pre className="migr__hint-pre">{`1. Question text
Q1. Question text
1) Question text
1.1. Sub-question`}</pre>
            </div>
            <div className="migr__hint-col">
              <strong>Options</strong>
              <pre className="migr__hint-pre">{`1. Option text
a. Option text
[ ] Option text
□ Option text
○ Option text`}</pre>
            </div>
            <div className="migr__hint-col">
              <strong>Routing</strong>
              <pre className="migr__hint-pre">{`[ ] Yes → Skip to Q5
[ ] Yes (Go to Q5)
If Yes, go to Q7
If male, skip to Q10`}</pre>
            </div>
            <div className="migr__hint-col">
              <strong>Type hints</strong>
              <pre className="migr__hint-pre">{`(Enter number)
(Select all that apply)
(Enter date)
(Open text)
_____ years`}</pre>
            </div>
            <div className="migr__hint-col">
              <strong>Sections</strong>
              <pre className="migr__hint-pre">{`SECTION A: Demographics
Section 1: Background
PART I: Employment
--- Demographics ---`}</pre>
            </div>
            <div className="migr__hint-col">
              <strong>StatCan EQ (auto-detected)</strong>
              <pre className="migr__hint-pre">{`1. Question text …
Option (bare lines)
Select all that apply.
Flow condition: If "X" is
selected in Q5, go to Q7.
Otherwise, go to Q8.`}</pre>
            </div>
          </div>
        </details>
      </main>
    </div>
  );
}

// ── Analyzer view ─────────────────────────────────────────────────────────────

function AnalyzerView({ onBack }: { onBack: () => void }) {
  const language = useUiLanguage();
  const l = (en: string, fr: string) => uiText(language, en, fr);
  const [surveys, setSurveys] = useState<SurveySummary[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    listSurveys()
      .then((list) => {
        setSurveys(list);
        const first = list.find((s) => s.responseCount > 0) ?? list[0];
        if (first) setSelected(first.id);
      })
      .catch(() => setSurveys([]));
  }, []);

  return (
    <div className="hub">
      <header className="hub__header">
        <div className="hub__brand">
          <button type="button" className="hub__back" onClick={onBack}>
            <img src={logo} alt={l('Back to home', 'Retour à l’accueil')} className="hub__back-logo" />
          </button>
          <strong>Analyzer</strong>
          <span className="hub__sub">{l('Response quality and completion metrics', 'Qualité des réponses et indicateurs de participation')}</span>
        </div>
      </header>
      <main className="hub__main">
        {surveys === null ? (
          <p className="hub__loading">{l('Loading surveys…', 'Chargement des enquêtes…')}</p>
        ) : surveys.length === 0 ? (
          <p className="hub__empty">{l('No surveys found. Create and collect responses in the Collector first.', 'Aucune enquête trouvée. Créez une enquête et recueillez des réponses dans Collector.')}</p>
        ) : (
          <>
            <div className="analyzer__tabs" role="tablist">
              {surveys.map((s) => (
                <button key={s.id} type="button" role="tab" aria-selected={selected === s.id}
                  className={`analyzer__tab${selected === s.id ? ' analyzer__tab--active' : ''}`}
                  onClick={() => setSelected(s.id)}>
                  <span className="analyzer__tab-title">{s.title}</span>
                  <span className="analyzer__tab-count">{s.responseCount}</span>
                </button>
              ))}
            </div>
            {selected && <CollectionDashboard surveyId={selected} />}
          </>
        )}
      </main>
    </div>
  );
}

// ── Training hub ──────────────────────────────────────────────────────────────

interface TrainingResource {
  id: string;
  title: string;
  titleFr: string;
  description: string;
  descriptionFr: string;
  duration: string;
  youtubeId?: string;
  /** Local versioned media asset, without extension. */
  asset?: string;
  /** Canonical watch URL for the existing overview. */
  url?: string;
}

const TRAINING_RESOURCES: TrainingResource[] = [
  {
    id: 'intro-video',
    title: 'Introduction to Modular Survey Tools',
    titleFr: 'Introduction aux outils d’enquête modulaires',
    description:
      'A video overview of the platform — what each module does, how surveys are created and published, and how collection data flows into the analytics dashboard.',
    descriptionFr:
      'Une vue d’ensemble de la plateforme : rôle des modules, création et publication des enquêtes, et circulation des données de collecte vers le tableau de bord.',
    duration: '~10 min',
    youtubeId: 'xxosyO_ZHQc',
    url: 'https://youtu.be/xxosyO_ZHQc',
  },
  {
    id: 'searcher-walkthrough',
    title: 'Searcher: find and trace survey metadata',
    titleFr: 'Searcher : trouver et retracer les métadonnées d’enquête',
    description: 'Find a variable, narrow by subject and survey cycle, inspect source evidence and concept history, then export selected metadata.',
    descriptionFr: 'Recherchez une variable, filtrez par sujet et cycle d’enquête, examinez les sources et l’historique des concepts, puis exportez les métadonnées sélectionnées.',
    duration: '3:34',
    asset: 'searcher',
  },
  {
    id: 'researcher-walkthrough',
    title: 'Researcher: follow published research back to survey data',
    titleFr: 'Researcher : relier la recherche publiée aux données d’enquête',
    description: 'Explore external publication trends, filter by verified attribution and cycle, inspect evidence, open related metadata, and interpret catalogue coverage.',
    descriptionFr: 'Explorez les tendances des publications externes, filtrez selon l’attribution vérifiée et le cycle, examinez les preuves, ouvrez les métadonnées connexes et interprétez la couverture du catalogue.',
    duration: '3:02',
    asset: 'researcher',
  },
  {
    id: 'designer-easy-walkthrough',
    title: 'Designer — Easy Mode: build your first questionnaire',
    titleFr: 'Designer — mode simple : créez votre premier questionnaire',
    description: 'Add and code a question, set response options, preview the questionnaire, and test routing and validation with an exploration-only demo.',
    descriptionFr: 'Ajoutez et codez une question, définissez les choix de réponse, prévisualisez le questionnaire et testez le cheminement et la validation avec une démonstration sans collecte.',
    duration: '2:55',
    asset: 'designer-easy',
  },
  {
    id: 'designer-pro-walkthrough',
    title: 'Designer — Pro Mode: author survey logic and variables',
    titleFr: 'Designer — mode Pro : concevez les variables et la logique d’enquête',
    description: 'Explore the instrument tree, variable roles, expressions, conditional routing, flowchart, and JSON specification using a demo instrument.',
    descriptionFr: 'Explorez l’arborescence de l’instrument, le rôle des variables, les expressions, le cheminement conditionnel, le diagramme et la spécification JSON à l’aide d’un instrument de démonstration.',
    duration: '3:12',
    asset: 'designer-pro',
  },
  {
    id: 'collector-walkthrough',
    title: 'Collector: manage survey distribution and monitoring',
    titleFr: 'Collector : gérer la diffusion et le suivi des enquêtes',
    description: 'Tour the survey dashboard, distribution options, response monitoring, and invitation planning in the read-only demonstration.',
    descriptionFr: 'Découvrez le tableau de bord des enquêtes, les options de diffusion, le suivi des réponses et la planification des invitations dans la démonstration en lecture seule.',
    duration: '3:35',
    asset: 'collector',
  },
];

const trainingAsset = (asset: string, extension: string) =>
  `${import.meta.env.BASE_URL}training/${asset}.${extension}`;

function TrainingView({ onBack }: { onBack: () => void }) {
  const language = useUiLanguage();
  const l = (en: string, fr: string) => uiText(language, en, fr);
  return (
    <div className="hub">
      <header className="hub__header">
        <button type="button" className="hub__back" onClick={onBack}>
          ← {l('Back', 'Retour')}
        </button>
        <div className="hub__brand">
          <img src={logo} alt="Modular Survey Tools" className="hub__logo" />
          <div className="hub__brand-text">
            <strong>{l('Training Hub', 'Centre de formation')}</strong>
            <span className="hub__sub">{l('Videos, guides, and resources', 'Vidéos, guides et ressources')}</span>
          </div>
        </div>
      </header>

      <main className="hub__main">
        <p className="train__intro">{l('Learn at your own pace with short walkthroughs of the live tools. New tutorials have English narration and captions.', 'Apprenez à votre rythme grâce à de courtes démonstrations des outils. Les nouveaux tutoriels offrent une narration et des sous-titres en anglais.')}</p>
        <div className="train__grid">
          {TRAINING_RESOURCES.map((r) => (
            <div key={r.id} className="train__card">
              {r.youtubeId && (
                <div className="train__video">
                  <iframe
                    src={`https://www.youtube-nocookie.com/embed/${r.youtubeId}`}
                    title={l(r.title, r.titleFr)}
                    loading="lazy"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                    referrerPolicy="strict-origin-when-cross-origin"
                    allowFullScreen
                  />
                </div>
              )}
              {r.asset && (
                <div className="train__video">
                  <video
                    controls
                    playsInline
                    preload="none"
                    poster={trainingAsset(r.asset, 'svg')}
                    aria-label={l(r.title, r.titleFr)}
                  >
                    <source src={trainingAsset(r.asset, 'mp4')} type="video/mp4" />
                    {l('Your browser does not support embedded video.', 'Votre navigateur ne prend pas en charge la vidéo intégrée.')}
                  </video>
                </div>
              )}
              <div className="train__card-body">
                <div className="train__card-meta">
                  <span className="train__badge train__badge--video">{l('Video', 'Vidéo')}</span>
                  <span className="train__duration">{r.duration}</span>
                </div>
                <h2 className="train__card-title">{l(r.title, r.titleFr)}</h2>
                <p className="train__card-desc">{l(r.description, r.descriptionFr)}</p>
                <a
                  className="train__watch-link"
                  href={r.asset ? trainingAsset(r.asset, 'mp4') : r.url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {r.youtubeId ? l('Watch on YouTube ↗', 'Regarder sur YouTube ↗') : l('Open video ↗', 'Ouvrir la vidéo ↗')}
                </a>
              </div>
            </div>
          ))}
        </div>

        <p className="train__coming-soon">
          {l('Written guides and additional worked examples — coming soon.', 'Des guides écrits et d’autres exemples pratiques — à venir.')}
        </p>
      </main>
    </div>
  );
}

// ── Validator ─────────────────────────────────────────────────────────────────
// See docs/validator-plan.md for the design this implements.

const SEVERITY_COLORS: Record<string, string> = { fatal: 'var(--danger)', query: 'var(--warn)' };
const STATUS_LABELS_VAL: Record<FlagStatus, string> = {
  open: 'Open',
  accepted: 'Accepted',
  corrected: 'Corrected',
  follow_up: 'Follow-up',
  suppressed: 'Suppressed',
};
const CHECK_KIND_LABELS: Record<CheckKind, string> = {
  metadata: 'Metadata',
  'instrument-edit': 'Edit',
  rule: 'Rule',
  stat: 'Statistical',
  confront: 'Confrontation',
  llm: 'AI-assisted',
};

function statusForAction(action: DispositionAction): FlagStatus {
  if (action === 'accept') return 'accepted';
  if (action === 'correct') return 'corrected';
  if (action === 'follow-up') return 'follow_up';
  return 'suppressed';
}

/** Supabase errors are plain PostgrestError objects, not Error instances -- `e instanceof
 * Error` misses them and `String(e)` collapses to "[object Object]". Handle both shapes. */
function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (e && typeof e === 'object' && 'message' in e && typeof (e as { message: unknown }).message === 'string') {
    return (e as { message: string }).message;
  }
  return String(e);
}

function RunSummaryStrip({ summary }: { summary: ValidationRun['summary'] }) {
  return (
    <div className="val__summary">
      <div className="val__summary-kpi">
        <span className="val__summary-value">{summary.responsesAnalyzed}</span>
        <span className="val__summary-label">Responses analyzed</span>
      </div>
      <div className="val__summary-kpi">
        <span className="val__summary-value" style={{ color: 'var(--danger)' }}>{summary.fatalCount}</span>
        <span className="val__summary-label">Fatal</span>
      </div>
      <div className="val__summary-kpi">
        <span className="val__summary-value" style={{ color: 'var(--warn)' }}>{summary.queryCount}</span>
        <span className="val__summary-label">Query</span>
      </div>
      {summary.missingness.length > 0 && (
        <div className="val__summary-note">
          ⚠ {summary.missingness.length} variable(s) with high item-nonresponse: {summary.missingness.map((m) => `${m.variableName} (${Math.round((1 - m.observedRate) * 100)}% blank)`).join(', ')}
        </div>
      )}
      {/* summary_json rows persisted before confrontationGaps existed won't have the field --
          default to [] so old runs (pre-V2) still render instead of crashing the panel. */}
      {(summary.confrontationGaps ?? []).length > 0 && (
        <div className="val__summary-note">
          🔗 {summary.confrontationGaps.length} reference-dataset coverage gap(s): {summary.confrontationGaps.slice(0, 5).map((g) => `"${g.keyValue}" in reference only`).join(', ')}
          {summary.confrontationGaps.length > 5 ? `, +${summary.confrontationGaps.length - 5} more` : ''}
        </div>
      )}
      {summary.skipped.length > 0 && (
        <details className="val__summary-skipped">
          <summary>{summary.skipped.length} check(s) skipped</summary>
          <ul>
            {summary.skipped.map((s, i) => <li key={i}>{s.checkId} — {s.reason}</li>)}
          </ul>
        </details>
      )}
    </div>
  );
}

function FlagDetailPanel({
  row,
  allFlags,
  instrument,
  annotation,
  onDisposition,
  onDraftRule,
  onClose,
}: {
  row: FlagRow;
  allFlags: FlagRow[];
  instrument: Instrument;
  annotation?: VariableAnnotation;
  onDisposition: (row: FlagRow, action: DispositionAction, reason: string, correctedValue?: unknown) => Promise<void>;
  onDraftRule: (draft: RuleDraft | LlmRuleDraftCandidate) => void;
  onClose: () => void;
}) {
  const [action, setAction] = useState<DispositionAction | null>(null);
  const [reason, setReason] = useState('');
  const [correctedText, setCorrectedText] = useState('');
  const [saving, setSaving] = useState(false);
  const [explanation, setExplanation] = useState<string | null>(null);
  const [explaining, setExplaining] = useState(false);
  const [explainError, setExplainError] = useState<string | null>(null);
  const { flag, status, disposition } = row;

  async function save() {
    if (!action || !reason.trim()) return;
    setSaving(true);
    try {
      let correctedValue: unknown;
      if (action === 'correct') {
        correctedValue = typeof flag.observed === 'number' ? Number(correctedText) : correctedText;
      }
      await onDisposition(row, action, reason.trim(), correctedValue);
      setAction(null);
      setReason('');
      setCorrectedText('');
    } finally {
      setSaving(false);
    }
  }

  async function handleExplain() {
    setExplaining(true);
    setExplainError(null);
    try {
      const similarPastDispositions = allFlags
        .filter((fr) => fr.flag.checkId === flag.checkId && fr.flag.id !== flag.id && fr.disposition)
        .map((fr) => ({ reason: fr.disposition!.reason, action: fr.disposition!.action }));
      setExplanation(await explainFlag(instrument, flag, annotation?.note, similarPastDispositions));
    } catch (e) {
      setExplainError(errorMessage(e));
    } finally {
      setExplaining(false);
    }
  }

  const ruleDraft = disposition ? draftRuleFromDisposition(flag, disposition, instrument) : null;

  return (
    <div className="val__detail">
      <div className="val__detail-head">
        <span className="val__badge" style={{ background: SEVERITY_COLORS[flag.severity] }}>{flag.severity}</span>
        <span className="val__detail-check">{flag.checkId}</span>
        <button type="button" className="hub__back" onClick={onClose}>✕</button>
      </div>
      <p className="val__detail-message">{flag.message}</p>
      <dl className="val__detail-fields">
        <dt>Variable</dt><dd>{flag.variableName ?? '—'}</dd>
        <dt>Observed</dt><dd>{flag.observed === undefined ? '—' : JSON.stringify(flag.observed)}</dd>
        {flag.expected && <><dt>Expected</dt><dd>{flag.expected}</dd></>}
        <dt>Respondent</dt><dd>{flag.respondentId}</dd>
        <dt>Score</dt><dd>{flag.score.toFixed(2)} (suspicion {flag.suspicion.toFixed(2)} × impact {flag.impact.toFixed(2)})</dd>
        <dt>Status</dt><dd>{STATUS_LABELS_VAL[status]}</dd>
      </dl>

      {annotation && (
        <p className="val__detail-annotation">
          📝 <strong>{annotation.variableName}</strong>: {annotation.note}
          <span className="val__detail-annotation-hint"> (edit in Variable annotations below)</span>
        </p>
      )}

      {disposition && (
        <p className="val__detail-prior">
          Previously <strong>{disposition.action}</strong> by {disposition.decidedBy}: “{disposition.reason}”
        </p>
      )}

      {ruleDraft && (
        <button type="button" className="btn" onClick={() => onDraftRule(ruleDraft)}>
          🔧 Generalize into a rule
        </button>
      )}

      {llmConfigured() && (
        <div className="val__detail-llm">
          <button type="button" className="btn" disabled={explaining} onClick={() => void handleExplain()}>
            {explaining ? '🤖 Thinking…' : '🤖 Explain this flag'}
          </button>
          {explainError && <p className="val__error">{explainError}</p>}
          {explanation && <p className="val__detail-explanation">{explanation}</p>}
        </div>
      )}

      {!action ? (
        <div className="val__detail-actions">
          <button type="button" className="btn" onClick={() => setAction('accept')}>Accept</button>
          <button type="button" className="btn" onClick={() => setAction('correct')}>Correct</button>
          <button type="button" className="btn" onClick={() => setAction('follow-up')}>Follow-up</button>
          <button type="button" className="btn" onClick={() => setAction('suppress')}>Suppress</button>
        </div>
      ) : (
        <div className="val__detail-form">
          {action === 'correct' && (
            <>
              <label className="cati__label">Corrected value</label>
              <input className="cati__select" value={correctedText} onChange={(e) => setCorrectedText(e.target.value)} />
            </>
          )}
          <label className="cati__label">Reason (required)</label>
          <textarea
            className="cati__textarea"
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Why is this the right disposition?"
          />
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="btn btn--primary" disabled={saving || !reason.trim()} onClick={() => void save()}>
              {saving ? 'Saving…' : `Save (${action})`}
            </button>
            <button type="button" className="btn" onClick={() => setAction(null)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** A generalized rule condition ready to drop into RulesManager's add-rule form — either
 * mechanically elicited from a disposition (source 'elicited') or LLM-drafted (source 'llm'). */
export interface RulePrefill {
  when: string;
  message: string;
  severity: 'fatal' | 'query';
  variableName?: string | null;
  source: 'elicited' | 'llm';
  sourceFlagId?: string;
  hint?: string;
}

function RulesManager({
  surveyId,
  rules,
  prefill,
  onPrefillConsumed,
  onRuleAdded,
  onRuleToggled,
}: {
  surveyId: string;
  rules: ValidatorRule[];
  prefill?: RulePrefill | null;
  onPrefillConsumed?: () => void;
  onRuleAdded: (r: ValidatorRule) => void;
  onRuleToggled: (r: ValidatorRule) => void;
}) {
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [when, setWhen] = useState('');
  const [message, setMessage] = useState('');
  const [severity, setSeverity] = useState<'fatal' | 'query'>('query');
  const [variableName, setVariableName] = useState('');
  const [source, setSource] = useState<ValidatorRule['source']>('authored');
  const [sourceFlagId, setSourceFlagId] = useState<string | undefined>(undefined);
  const [prefillHint, setPrefillHint] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!prefill) return;
    setWhen(prefill.when);
    setMessage(prefill.message);
    setSeverity(prefill.severity);
    setVariableName(prefill.variableName ?? '');
    setSource(prefill.source);
    setSourceFlagId(prefill.sourceFlagId);
    setPrefillHint(prefill.hint ?? null);
    setName(prefill.source === 'llm' ? 'LLM-drafted rule' : 'Generalized rule');
    setShowForm(true);
    onPrefillConsumed?.();
  }, [prefill, onPrefillConsumed]);

  async function submit() {
    setFormError(null);
    if (!name.trim() || !message.trim() || !when.trim()) {
      setFormError('Name, condition, and message are all required.');
      return;
    }
    const compiled = compile(when);
    if (!compiled.ok) {
      setFormError(`Expression error: ${compiled.error}`);
      return;
    }
    setSaving(true);
    try {
      const rule = await saveRule({
        surveyId, name: name.trim(), when: when.trim(), message: message.trim(),
        severity, variableName: variableName.trim() || null, source, sourceFlagId,
      });
      onRuleAdded(rule);
      setName(''); setWhen(''); setMessage(''); setVariableName('');
      setSource('authored'); setSourceFlagId(undefined); setPrefillHint(null);
      setShowForm(false);
    } catch (e) {
      setFormError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="val__rules dash__section">
      <div className="dash__section-head">
        <h4 className="dash__section-title">Validator rules</h4>
        <button
          type="button"
          className="btn"
          style={{ fontSize: 12, padding: '4px 10px' }}
          onClick={() => {
            if (showForm) { setSource('authored'); setSourceFlagId(undefined); setPrefillHint(null); }
            setShowForm((v) => !v);
          }}
        >
          {showForm ? 'Cancel' : '+ Add rule'}
        </button>
      </div>

      {showForm && (
        <div className="val__rule-form">
          {prefillHint && <p className="val__detail-annotation">💡 {prefillHint}</p>}
          {source !== 'authored' && (
            <p className="val__detail-annotation-hint">Source: {source === 'llm' ? 'LLM-drafted' : 'Generalized from a disposition'} — review before saving.</p>
          )}
          <label className="cati__label">Name</label>
          <input className="cati__select" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Revenue sanity check" />
          <label className="cati__label">Condition (fires when true)</label>
          <input className="cati__select" style={{ fontFamily: 'var(--mono)' }} value={when}
            onChange={(e) => setWhen(e.target.value)} placeholder="isAnswered($revenue) && $revenue > 1000000" />
          <label className="cati__label">Message</label>
          <input className="cati__select" value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Revenue exceeds $1M — please confirm." />
          <label className="cati__label">Severity</label>
          <select className="cati__select" value={severity} onChange={(e) => setSeverity(e.target.value as 'fatal' | 'query')}>
            <option value="query">Query (soft)</option>
            <option value="fatal">Fatal (hard)</option>
          </select>
          <label className="cati__label">Primary variable (optional)</label>
          <input className="cati__select" value={variableName} onChange={(e) => setVariableName(e.target.value)} placeholder="revenue" />
          {formError && <p className="val__error">{formError}</p>}
          <div>
            <button type="button" className="btn btn--primary" disabled={saving} onClick={() => void submit()}>
              {saving ? 'Saving…' : 'Save rule'}
            </button>
          </div>
        </div>
      )}

      {rules.length === 0 ? (
        <p className="dash__empty">No validator rules yet.</p>
      ) : (
        <div className="val__rule-list">
          {rules.map((r) => (
            <div key={r.id} className={`val__rule-row${r.active ? '' : ' val__rule-row--inactive'}`}>
              <span className="val__badge" style={{ background: SEVERITY_COLORS[r.severity] }}>{r.severity}</span>
              <span className="val__rule-name">{r.name}</span>
              <code className="val__rule-when">{r.when}</code>
              <span className="val__rule-source">{r.source}</span>
              <button type="button" className="btn" style={{ fontSize: 11, padding: '2px 8px' }}
                onClick={() => void setRuleActive(r.id, surveyId, !r.active).then(() => onRuleToggled({ ...r, active: !r.active }))}>
                {r.active ? 'Deactivate' : 'Activate'}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Reference datasets (V2 confrontation) ──────────────────────────────────────

/** Minimal RFC4180 CSV parser (quoted fields, embedded commas/quotes, CRLF) -- no external
 * dependency needed at the scale a reference-dataset upload is expected to be. */
function parseCsv(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const table: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQuotes = false; i += 1; continue;
      }
      field += c; i += 1; continue;
    }
    if (c === '"') { inQuotes = true; i += 1; continue; }
    if (c === ',') { row.push(field); field = ''; i += 1; continue; }
    if (c === '\r') { i += 1; continue; }
    if (c === '\n') { row.push(field); table.push(row); row = []; field = ''; i += 1; continue; }
    field += c; i += 1;
  }
  if (field.length > 0 || row.length > 0) { row.push(field); table.push(row); }
  const nonEmpty = table.filter((r) => r.length > 1 || (r.length === 1 && r[0] !== ''));
  const [headers, ...dataRows] = nonEmpty;
  if (!headers) return { headers: [], rows: [] };
  const rows = dataRows.map((r) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => { obj[h] = r[idx] ?? ''; });
    return obj;
  });
  return { headers, rows };
}

function ReferenceDatasetCard({
  dataset,
  mappings,
  onChanged,
}: {
  dataset: ReferenceDataset;
  mappings: ConfrontationMapping[];
  onChanged: () => void;
}) {
  const [showForm, setShowForm] = useState(false);
  const [surveyExpr, setSurveyExpr] = useState('');
  const [refColumn, setRefColumn] = useState(dataset.columns[0] ?? '');
  const [transform, setTransform] = useState('');
  const [tolerancePct, setTolerancePct] = useState('');
  const [toleranceAbs, setToleranceAbs] = useState('');
  const [severity, setSeverity] = useState<'fatal' | 'query'>('query');
  const [label, setLabel] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  async function submit() {
    setFormError(null);
    if (!surveyExpr.trim() || !label.trim()) { setFormError('Survey expression and label are required.'); return; }
    const compiledExpr = compile(surveyExpr);
    if (!compiledExpr.ok) { setFormError(`Survey expression error: ${compiledExpr.error}`); return; }
    if (transform.trim()) {
      const compiledTransform = compile(transform);
      if (!compiledTransform.ok) { setFormError(`Transform expression error: ${compiledTransform.error}`); return; }
    }
    setSaving(true);
    try {
      await saveConfrontationMapping({
        datasetId: dataset.id,
        surveyExpr: surveyExpr.trim(),
        refColumn,
        transform: transform.trim() || undefined,
        tolerancePct: tolerancePct.trim() ? Number(tolerancePct) : undefined,
        toleranceAbs: toleranceAbs.trim() ? Number(toleranceAbs) : undefined,
        severity,
        label: label.trim(),
      });
      setSurveyExpr(''); setTransform(''); setTolerancePct(''); setToleranceAbs(''); setLabel('');
      setShowForm(false);
      onChanged();
    } catch (e) {
      setFormError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  async function removeDataset() {
    setDeleting(true);
    try {
      await deleteReferenceDataset(dataset.id);
      onChanged();
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="val__dataset-card">
      <div className="val__dataset-head">
        <strong>{dataset.name}</strong>
        <span className="val__dataset-meta">{dataset.rows.length} rows · key: {dataset.keyVariable} ↔ {dataset.keyColumn}</span>
        <button type="button" className="btn btn--danger" style={{ fontSize: 11, padding: '2px 8px' }} disabled={deleting} onClick={() => void removeDataset()}>
          {deleting ? 'Deleting…' : 'Delete'}
        </button>
      </div>

      {mappings.length === 0 ? (
        <p className="dash__empty">No mappings yet.</p>
      ) : (
        <div className="val__mapping-list">
          {mappings.map((m) => (
            <div key={m.id} className="val__mapping-row">
              <span className="val__badge" style={{ background: SEVERITY_COLORS[m.severity] }}>{m.severity}</span>
              <span className="val__mapping-label">{m.label}</span>
              <code className="val__mapping-expr">{m.surveyExpr} ↔ {m.refColumn}{m.transform ? ` (${m.transform})` : ''}</code>
              <button
                type="button"
                className="btn"
                style={{ fontSize: 11, padding: '2px 8px' }}
                onClick={() => void deleteConfrontationMapping(m.id).then(onChanged)}
              >
                Remove
              </button>
            </div>
          ))}
        </div>
      )}

      <button type="button" className="btn" style={{ fontSize: 12, padding: '4px 10px' }} onClick={() => setShowForm((v) => !v)}>
        {showForm ? 'Cancel' : '+ Add mapping'}
      </button>

      {showForm && (
        <div className="val__mapping-form">
          <label className="cati__label">Label</label>
          <input className="cati__select" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Revenue vs. admin file" />
          <label className="cati__label">Survey expression</label>
          <input
            className="cati__select"
            style={{ fontFamily: 'var(--mono)' }}
            value={surveyExpr}
            onChange={(e) => setSurveyExpr(e.target.value)}
            placeholder="$revGross or $RD_TOT_TOT + $RSA_TOT_TOT"
          />
          <label className="cati__label">Reference column</label>
          <select className="cati__select" value={refColumn} onChange={(e) => setRefColumn(e.target.value)}>
            {dataset.columns.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <label className="cati__label">Transform (optional — use $ref for the raw reference value)</label>
          <input
            className="cati__select"
            style={{ fontFamily: 'var(--mono)' }}
            value={transform}
            onChange={(e) => setTransform(e.target.value)}
            placeholder="$ref / 1000"
          />
          <div style={{ display: 'flex', gap: 8 }}>
            <div>
              <label className="cati__label">Tolerance %</label>
              <input className="cati__select" type="number" value={tolerancePct} onChange={(e) => setTolerancePct(e.target.value)} placeholder="0.1" />
            </div>
            <div>
              <label className="cati__label">Tolerance (absolute)</label>
              <input className="cati__select" type="number" value={toleranceAbs} onChange={(e) => setToleranceAbs(e.target.value)} placeholder="500" />
            </div>
          </div>
          <label className="cati__label">Severity</label>
          <select className="cati__select" value={severity} onChange={(e) => setSeverity(e.target.value as 'fatal' | 'query')}>
            <option value="query">Query (soft)</option>
            <option value="fatal">Fatal (hard)</option>
          </select>
          {formError && <p className="val__error">{formError}</p>}
          <div>
            <button type="button" className="btn btn--primary" disabled={saving} onClick={() => void submit()}>
              {saving ? 'Saving…' : 'Save mapping'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function ReferenceDatasetsPanel({
  surveyId,
  instrument,
  datasets,
  onChanged,
}: {
  surveyId: string;
  instrument: Instrument;
  datasets: { dataset: ReferenceDataset; mappings: ConfrontationMapping[] }[];
  onChanged: () => void;
}) {
  const [parsed, setParsed] = useState<{ headers: string[]; rows: Record<string, string>[] } | null>(null);
  const [name, setName] = useState('');
  const [keyVariable, setKeyVariable] = useState('');
  const [keyColumn, setKeyColumn] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const collectedVarNames = useMemo(
    () => instrument.variables.filter((v) => v.kind === 'collected').map((v) => v.name),
    [instrument],
  );

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = parseCsv(String(reader.result ?? ''));
      setParsed(result);
      if (result.headers.length > 0) setKeyColumn(result.headers[0]!);
      if (!name.trim()) setName(file.name.replace(/\.csv$/i, ''));
    };
    reader.readAsText(file);
  }

  async function handleUpload() {
    if (!parsed || !name.trim() || !keyVariable || !keyColumn) return;
    setUploading(true);
    setUploadError(null);
    try {
      await uploadReferenceDataset({
        surveyId, name: name.trim(), keyVariable, keyColumn, columns: parsed.headers, rows: parsed.rows,
      });
      setParsed(null); setName(''); setKeyVariable(''); setKeyColumn('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      onChanged();
    } catch (e) {
      setUploadError(errorMessage(e));
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="val__confront dash__section">
      <div className="dash__section-head">
        <h4 className="dash__section-title">Reference datasets (confrontation)</h4>
      </div>
      <p className="dash__empty" style={{ marginBottom: 6 }}>
        Upload a CSV to confront survey values against an external source — exact-match join only; entity resolution is out of scope.
      </p>

      <div className="val__confront-upload">
        <input ref={fileInputRef} type="file" accept=".csv,text/csv" onChange={handleFile} />
        {parsed && (
          <div className="val__confront-upload-form">
            <label className="cati__label">Dataset name</label>
            <input className="cati__select" value={name} onChange={(e) => setName(e.target.value)} />
            <label className="cati__label">Survey key variable</label>
            <select className="cati__select" value={keyVariable} onChange={(e) => setKeyVariable(e.target.value)}>
              <option value="">— select —</option>
              {collectedVarNames.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
            <label className="cati__label">Reference key column</label>
            <select className="cati__select" value={keyColumn} onChange={(e) => setKeyColumn(e.target.value)}>
              {parsed.headers.map((h) => <option key={h} value={h}>{h}</option>)}
            </select>
            <p className="dash__empty">{parsed.rows.length} rows · columns: {parsed.headers.join(', ')}</p>
            {uploadError && <p className="val__error">{uploadError}</p>}
            <button type="button" className="btn btn--primary" disabled={uploading || !name.trim() || !keyVariable} onClick={() => void handleUpload()}>
              {uploading ? 'Uploading…' : 'Upload dataset'}
            </button>
          </div>
        )}
      </div>

      {datasets.length === 0 ? (
        <p className="dash__empty">No reference datasets uploaded yet.</p>
      ) : (
        <div className="val__dataset-list">
          {datasets.map(({ dataset, mappings }) => (
            <ReferenceDatasetCard key={dataset.id} dataset={dataset} mappings={mappings} onChanged={onChanged} />
          ))}
        </div>
      )}
    </div>
  );
}

/** Variable names an annotation/flag can attach to: scalar questions by variableRef; grid/
 * markAll/table questions by variablePrefix (same grouping editRerun.ts uses for their flags). */
function annotatableVariableNames(instrument: Instrument): string[] {
  const names = new Set<string>();
  walkQuestions(instrument, (q) => {
    const rd = q.responseDomain;
    if (rd.type === 'grid' || rd.type === 'markAll' || rd.type === 'table') names.add(rd.variablePrefix);
    else names.add(q.variableRef);
  });
  return [...names].sort();
}

function AnnotationRow({
  name,
  existing,
  surveyId,
  instrument,
  observedSamples,
  onSaved,
  onDraftRule,
}: {
  name: string;
  existing: VariableAnnotation | undefined;
  surveyId: string;
  instrument: Instrument;
  observedSamples: unknown[];
  onSaved: (a: VariableAnnotation) => void;
  onDraftRule: (draft: RulePrefill) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [llmDrafts, setLlmDrafts] = useState<LlmRuleDraftCandidate[] | null>(null);
  const [llmLoading, setLlmLoading] = useState(false);
  const [llmError, setLlmError] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setSaveError(null);
    try {
      const annotation: VariableAnnotation = {
        surveyId, variableName: name, note: draft.trim(), author: 'analyst', updatedAt: new Date().toISOString(),
      };
      await saveAnnotation(annotation);
      onSaved(annotation);
      setEditing(false);
    } catch (e) {
      setSaveError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  async function handleDraftRules() {
    if (!existing?.note) return;
    setLlmLoading(true);
    setLlmError(null);
    setLlmDrafts(null);
    try {
      setLlmDrafts(await draftRulesFromAnnotation(instrument, name, existing.note, observedSamples));
    } catch (e) {
      setLlmError(errorMessage(e));
    } finally {
      setLlmLoading(false);
    }
  }

  return (
    <div className="val__annotation-row">
      <code className="val__annotation-name">{name}</code>
      {editing ? (
        <div className="val__annotation-edit">
          <textarea
            className="cati__textarea"
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="e.g. Values rarely drop >30% YoY unless a program sunsets."
          />
          {saveError && <p className="val__error" style={{ margin: 0 }}>{saveError}</p>}
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="btn btn--primary" disabled={saving} onClick={() => void save()}>
              {saving ? 'Saving…' : 'Save'}
            </button>
            <button type="button" className="btn" onClick={() => { setEditing(false); setSaveError(null); }}>Cancel</button>
          </div>
        </div>
      ) : (
        <>
          <span className="val__annotation-note">{existing?.note || '—'}</span>
          <button
            type="button"
            className="btn"
            style={{ fontSize: 11, padding: '2px 8px' }}
            onClick={() => { setEditing(true); setDraft(existing?.note ?? ''); setSaveError(null); }}
          >
            {existing ? 'Edit' : '+ Add note'}
          </button>
          {llmConfigured() && existing?.note && (
            <button type="button" className="btn" style={{ fontSize: 11, padding: '2px 8px' }} disabled={llmLoading} onClick={() => void handleDraftRules()}>
              {llmLoading ? '🤖 Thinking…' : '🤖 Draft rules'}
            </button>
          )}
        </>
      )}
      {llmError && <p className="val__error" style={{ margin: 0 }}>{llmError}</p>}
      {llmDrafts && (
        llmDrafts.length === 0 ? (
          <p className="dash__empty" style={{ margin: 0 }}>No usable drafts came back (nothing compiled against known variables).</p>
        ) : (
          <div className="val__llm-drafts">
            {llmDrafts.map((d, i) => (
              <div key={i} className="val__llm-draft">
                <span className="val__badge" style={{ background: SEVERITY_COLORS[d.severity] }}>{d.severity}</span>
                <code className="val__mapping-expr">{d.when}</code>
                <button
                  type="button"
                  className="btn"
                  style={{ fontSize: 11, padding: '2px 8px' }}
                  onClick={() => onDraftRule({ when: d.when, message: d.message, severity: d.severity, variableName: name, source: 'llm' })}
                >
                  Use this draft
                </button>
              </div>
            ))}
          </div>
        )
      )}
    </div>
  );
}

function AnnotationsPanel({
  surveyId,
  instrument,
  annotations,
  observedSamplesByVariable,
  onSaved,
  onDraftRule,
}: {
  surveyId: string;
  instrument: Instrument;
  annotations: VariableAnnotation[];
  observedSamplesByVariable: Map<string, unknown[]>;
  onSaved: (a: VariableAnnotation) => void;
  onDraftRule: (draft: RulePrefill) => void;
}) {
  const names = useMemo(() => annotatableVariableNames(instrument), [instrument]);
  const byName = new Map(annotations.map((a) => [a.variableName, a]));

  return (
    <div className="val__annotations dash__section">
      <div className="dash__section-head">
        <h4 className="dash__section-title">Variable annotations</h4>
      </div>
      <p className="dash__empty" style={{ marginBottom: 6 }}>
        Free-text domain knowledge attached to a variable — shown alongside flags on that variable during review.
      </p>
      <div className="val__annotation-list">
        {names.map((name) => (
          <AnnotationRow
            key={name}
            name={name}
            existing={byName.get(name)}
            surveyId={surveyId}
            instrument={instrument}
            observedSamples={observedSamplesByVariable.get(name) ?? []}
            onSaved={onSaved}
            onDraftRule={onDraftRule}
          />
        ))}
      </div>
    </div>
  );
}

function ValidatorView({ onBack }: { onBack: () => void }) {
  const language = useUiLanguage();
  const l = (en: string, fr: string) => uiText(language, en, fr);
  const [surveys, setSurveys] = useState<SurveySummary[] | null>(null);
  const [selectedSurveyId, setSelectedSurveyId] = useState<string | null>(null);
  const [instrument, setInstrument] = useState<Instrument | null>(null);
  const [run, setRun] = useState<ValidationRun | null>(null);
  const [runHistory, setRunHistory] = useState<ValidationRun[]>([]);
  const [flagRows, setFlagRows] = useState<FlagRow[]>([]);
  const [rules, setRules] = useState<ValidatorRule[]>([]);
  const [annotations, setAnnotations] = useState<VariableAnnotation[]>([]);
  const [referenceDatasets, setReferenceDatasets] = useState<{ dataset: ReferenceDataset; mappings: ConfrontationMapping[] }[]>([]);
  const [ruleDraftPrefill, setRuleDraftPrefill] = useState<RulePrefill | null>(null);
  const [running, setRunning] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedFlagId, setSelectedFlagId] = useState<string | null>(null);
  const [filterSeverity, setFilterSeverity] = useState<'all' | 'fatal' | 'query'>('all');
  const [filterStatus, setFilterStatus] = useState<'all' | FlagStatus>('open');
  const [filterKind, setFilterKind] = useState<'all' | CheckKind>('all');

  useEffect(() => {
    if (!validatorConfigured()) { setSurveys([]); return; }
    listSurveys()
      .then((list) => {
        const collecting = list.filter((s) => surveyCollectsData(s.id));
        setSurveys(collecting);
        if (collecting.length > 0) setSelectedSurveyId(collecting[0]!.id);
      })
      .catch(() => setSurveys([]));
  }, []);

  const loadRun = useCallback(async (runId: string, meta?: ValidationRun) => {
    const rows = await fetchFlagRowsForRun(runId);
    setFlagRows(rows);
    setRun(meta ?? null);
    setSelectedFlagId(null);
  }, []);

  useEffect(() => {
    if (!selectedSurveyId) return;
    setInstrument(null);
    setRun(null);
    setFlagRows([]);
    setError(null);
    setLoading(true);
    // Instrument load is critical (blocks "Run validation" if it fails). Runs/rules are
    // allowed to fail soft: a fresh Supabase project won't have the Validator tables until
    // DEPLOYMENT.md §9b's SQL is applied, but the survey/instrument picker should still work.
    fetchSurveyInstrument(selectedSurveyId)
      .then(setInstrument)
      .catch((e) => setError(errorMessage(e)))
      .finally(() => setLoading(false));
    Promise.all([
      fetchRunsForSurvey(selectedSurveyId),
      fetchRules(selectedSurveyId),
      fetchAnnotations(selectedSurveyId),
      fetchReferenceDatasetsWithMappings(selectedSurveyId),
    ])
      .then(async ([runs, ruleList, annotationList, datasets]) => {
        setRunHistory(runs);
        setRules(ruleList);
        setAnnotations(annotationList);
        setReferenceDatasets(datasets);
        if (runs.length > 0) await loadRun(runs[0]!.id, runs[0]!);
      })
      .catch(() => {
        setRunHistory([]);
        setRules([]);
        setAnnotations([]);
        setReferenceDatasets([]);
      });
  }, [selectedSurveyId, loadRun]);

  const refreshReferenceDatasets = useCallback(async () => {
    if (!selectedSurveyId) return;
    try {
      setReferenceDatasets(await fetchReferenceDatasetsWithMappings(selectedSurveyId));
    } catch {
      // Table may not exist yet (pre-migration) -- leave the current (possibly empty) list as-is.
    }
  }, [selectedSurveyId]);

  async function handleRunValidation() {
    if (!instrument || !selectedSurveyId) return;
    setRunning(true);
    setError(null);
    try {
      const result = await executeValidationRun(instrument, selectedSurveyId);
      setRun(result.run);
      setRunHistory((prev) => [result.run, ...prev]);
      await loadRun(result.run.id, result.run);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setRunning(false);
    }
  }

  async function handleDisposition(
    row: FlagRow,
    action: DispositionAction,
    reason: string,
    correctedValue?: unknown,
  ) {
    if (!selectedSurveyId) return;
    const disposition: Disposition = {
      flagId: row.flag.id,
      action,
      reason,
      correctedValue,
      decidedBy: 'analyst',
      decidedAt: new Date().toISOString(),
    };
    await saveDisposition(selectedSurveyId, row.flag, disposition);
    setFlagRows((prev) =>
      prev.map((fr) => (fr.flag.id === row.flag.id ? { ...fr, status: statusForAction(action), disposition } : fr)),
    );
  }

  const filteredRows = flagRows.filter((fr) => {
    if (filterSeverity !== 'all' && fr.flag.severity !== filterSeverity) return false;
    if (filterStatus !== 'all' && fr.status !== filterStatus) return false;
    if (filterKind !== 'all' && fr.flag.checkKind !== filterKind) return false;
    return true;
  });
  const selectedRow = flagRows.find((fr) => fr.flag.id === selectedFlagId) ?? null;

  // Best-effort value profile for LLM rule-drafting context: only sees previously-flagged
  // values from the current run (not the full response distribution), since ValidatorView
  // doesn't otherwise hold raw responses in state. Good enough for an advisory illustration.
  const observedSamplesByVariable = useMemo(() => {
    const map = new Map<string, unknown[]>();
    for (const fr of flagRows) {
      if (!fr.flag.variableName) continue;
      const arr = map.get(fr.flag.variableName) ?? [];
      arr.push(fr.flag.observed);
      map.set(fr.flag.variableName, arr);
    }
    return map;
  }, [flagRows]);

  return (
    <div className="hub">
      <header className="hub__header">
        <button type="button" className="hub__back" onClick={onBack}>← {l('Home', 'Accueil')}</button>
        <div className="hub__brand">
          <strong>Validator</strong>
          <span className="hub__sub">{l('Flag, confront, and correct collected data', 'Détectez, confrontez et corrigez les données recueillies')}</span>
        </div>
      </header>
      <main className="hub__main">
        {surveys === null ? (
          <p className="hub__loading">{l('Loading surveys…', 'Chargement des enquêtes…')}</p>
        ) : !validatorConfigured() ? (
          <p className="hub__empty">Validator requires Supabase to be configured (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY).</p>
        ) : surveys.length === 0 ? (
          <p className="hub__empty">{l('No surveys are collecting data yet. Publish a survey in the Collector first.', 'Aucune enquête ne recueille encore de données. Publiez d’abord une enquête dans Collector.')}</p>
        ) : (
          <>
            <div className="val__toolbar">
              <select
                className="cati__select"
                value={selectedSurveyId ?? ''}
                onChange={(e) => setSelectedSurveyId(e.target.value)}
              >
                {surveys.map((s) => (
                  <option key={s.id} value={s.id}>{s.title} ({s.responseCount})</option>
                ))}
              </select>
              <button type="button" className="btn btn--primary" disabled={running || !instrument} onClick={() => void handleRunValidation()}>
                {running ? l('Running…', 'Exécution…') : l('▶ Run validation', '▶ Lancer la validation')}
              </button>
              {runHistory.length > 1 && (
                <select
                  className="cati__select"
                  value={run?.id ?? ''}
                  onChange={(e) => void loadRun(e.target.value, runHistory.find((r) => r.id === e.target.value))}
                >
                  {runHistory.map((r) => (
                    <option key={r.id} value={r.id}>
                      {new Date(r.startedAt).toLocaleString()} — {r.summary.flagCount} flags
                    </option>
                  ))}
                </select>
              )}
            </div>

            {error && <p className="val__error">{error}</p>}
            {loading && <p className="hub__loading">Loading…</p>}

            {run ? (
              <>
                <RunSummaryStrip summary={run.summary} />
                <div className="val__body">
                  <div className="val__queue-col">
                    <div className="val__filters">
                      <select className="cati__select" value={filterSeverity} onChange={(e) => setFilterSeverity(e.target.value as typeof filterSeverity)}>
                        <option value="all">All severities</option>
                        <option value="fatal">Fatal only</option>
                        <option value="query">Query only</option>
                      </select>
                      <select className="cati__select" value={filterStatus} onChange={(e) => setFilterStatus(e.target.value as typeof filterStatus)}>
                        <option value="all">All statuses</option>
                        {(Object.keys(STATUS_LABELS_VAL) as FlagStatus[]).map((s) => (
                          <option key={s} value={s}>{STATUS_LABELS_VAL[s]}</option>
                        ))}
                      </select>
                      <select className="cati__select" value={filterKind} onChange={(e) => setFilterKind(e.target.value as typeof filterKind)}>
                        <option value="all">All check kinds</option>
                        {(Object.keys(CHECK_KIND_LABELS) as CheckKind[]).map((k) => (
                          <option key={k} value={k}>{CHECK_KIND_LABELS[k]}</option>
                        ))}
                      </select>
                    </div>
                    {filteredRows.length === 0 ? (
                      <p className="dash__empty">No flags match these filters.</p>
                    ) : (
                      <div className="val__queue">
                        {filteredRows.map((fr) => (
                          <button
                            key={fr.flag.id}
                            type="button"
                            className={`val__queue-row${selectedFlagId === fr.flag.id ? ' val__queue-row--selected' : ''}`}
                            onClick={() => setSelectedFlagId(fr.flag.id)}
                          >
                            <span className="val__badge" style={{ background: SEVERITY_COLORS[fr.flag.severity] }}>{fr.flag.severity}</span>
                            <span className="val__queue-score">{fr.flag.score.toFixed(2)}</span>
                            <span className="val__queue-var">{fr.flag.variableName ?? fr.flag.respondentId}</span>
                            <span className="val__queue-msg">{fr.flag.message}</span>
                            <span className="val__queue-status">{STATUS_LABELS_VAL[fr.status]}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  {selectedRow && instrument && (
                    <FlagDetailPanel
                      row={selectedRow}
                      allFlags={flagRows}
                      instrument={instrument}
                      annotation={selectedRow.flag.variableName ? annotations.find((a) => a.variableName === selectedRow.flag.variableName) : undefined}
                      onDisposition={handleDisposition}
                      onDraftRule={(d) => setRuleDraftPrefill(
                        'hint' in d
                          ? { when: d.when, message: d.message, severity: d.severity, variableName: d.variableName, source: 'elicited', sourceFlagId: selectedRow.flag.id, hint: d.hint }
                          : { when: d.when, message: d.message, severity: d.severity, source: 'llm' },
                      )}
                      onClose={() => setSelectedFlagId(null)}
                    />
                  )}
                </div>
              </>
            ) : !loading && (
              <p className="dash__empty">No validation runs yet for this survey — click "Run validation" to start.</p>
            )}

            {selectedSurveyId && (
              <RulesManager
                surveyId={selectedSurveyId}
                rules={rules}
                prefill={ruleDraftPrefill}
                onPrefillConsumed={() => setRuleDraftPrefill(null)}
                onRuleAdded={(r) => setRules((prev) => [r, ...prev])}
                onRuleToggled={(r) => setRules((prev) => prev.map((x) => (x.id === r.id ? r : x)))}
              />
            )}

            {selectedSurveyId && instrument && (
              <AnnotationsPanel
                surveyId={selectedSurveyId}
                instrument={instrument}
                annotations={annotations}
                observedSamplesByVariable={observedSamplesByVariable}
                onSaved={(a) => setAnnotations((prev) => [...prev.filter((x) => x.variableName !== a.variableName), a])}
                onDraftRule={setRuleDraftPrefill}
              />
            )}

            {selectedSurveyId && instrument && (
              <ReferenceDatasetsPanel
                surveyId={selectedSurveyId}
                instrument={instrument}
                datasets={referenceDatasets}
                onChanged={() => void refreshReferenceDatasets()}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}

// ── Home page ─────────────────────────────────────────────────────────────────

const HOME_GROUPS = [
  {
    id: 'discover',
    title: 'Discover & learn',
    titleFr: 'Découvrir et apprendre',
    summary: 'Find survey metadata, follow research, and learn the platform.',
    summaryFr: 'Explorez les métadonnées d’enquête, les recherches et la plateforme.',
    moduleIds: ['searcher', 'researcher', 'statcan-assistant', 'trainer'],
  },
  {
    id: 'design',
    title: 'Build a survey',
    titleFr: 'Créer une enquête',
    summary: 'Start from scratch, import a questionnaire, or explore an example.',
    summaryFr: 'Partez de zéro, importez un questionnaire ou explorez un exemple.',
    moduleIds: ['designer-easy', 'designer-pro', 'designer-business', 'migrator'],
  },
  {
    id: 'collect',
    title: 'Collect responses',
    titleFr: 'Recueillir les réponses',
    summary: 'Publish a survey, share its link, and follow collection.',
    summaryFr: 'Publiez une enquête, partagez son lien et suivez la collecte.',
    moduleIds: ['collector', 'sensor'],
  },
  {
    id: 'review',
    title: 'Review & improve data',
    titleFr: 'Examiner et améliorer les données',
    summary: 'Explore results and resolve data quality issues.',
    summaryFr: 'Explorez les résultats et résolvez les problèmes de qualité des données.',
    moduleIds: ['coglab', 'analyzer', 'validator'],
  },
];

const HOME_MODULES_FR: Record<string, Pick<ModuleDef, 'name' | 'tagline' | 'description'> & { tag?: string }> = {
  'designer-pro': { name: 'Designer — Pro', tagline: 'Conception complète de questionnaires', description: 'Créez un questionnaire à partir de zéro ou chargez une démo. Modifiez la structure, le routage conditionnel, les variables et les expressions; visualisez le flux.' },
  'designer-easy': { name: 'Designer — Mode simplifié', tagline: 'Créez un questionnaire question par question', description: 'Concentrez-vous sur les questions, les catégories et la logique simple pour préparer rapidement un questionnaire.' },
  collector: { name: 'Collector', tagline: 'Gérez les enquêtes et suivez la participation', description: 'Publiez des enquêtes, partagez leurs liens, suivez la collecte et consultez les réponses reçues.' },
  searcher: { name: 'Searcher', tagline: 'Explorez les métadonnées d’enquête de Statistique Canada', description: 'Recherchez des variables et des questions, suivez les concepts d’un cycle à l’autre et examinez le graphe de connaissances.' },
  'statcan-assistant': { name: 'StatCan Assistant', tag: 'En construction', tagline: 'Assistant de données officielles de Statistique Canada', description: 'Posez des questions en langage naturel pour explorer, visualiser et exporter des tableaux vérifiés de Statistique Canada (EPA, IPC, population) avec contrôle de qualité Gate 0 et traçabilité complète.' },
  researcher: { name: 'Researcher', tag: 'Catalogue pilote', tagline: 'Découvrez les travaux qui utilisent les données d’enquête', description: 'Parcourez des publications évaluées provenant de l’extérieur de Statistique Canada, reliées aux enquêtes et cycles analysés.' },
  migrator: { name: 'Migrator', tag: 'En essai', tagline: 'Transformez un document Word ou texte en enquête', description: 'Collez ou importez un questionnaire. L’outil extrait les questions, déduit les types de réponse et convertit les indications de cheminement en logique de saut.' },
  trainer: { name: 'Centre de formation', tagline: 'Vidéos et guides pour démarrer', description: 'Regardez une introduction, puis explorez cinq tutoriels pratiques sur la découverte, la conception de questionnaires et la gestion de la collecte.' },
  interviewer: { name: 'Mode intervieweur', tagline: 'Gestion des cas d’interview téléphonique', description: 'Consultez les cas attribués, lancez les interviews et consignez les résultats et les rappels.' },
  supervisor: { name: 'Tableau de bord du superviseur', tagline: 'Suivez les progrès des intervieweurs', description: 'Consultez les taux de réponse et répartissez les cas dans votre équipe.' },
  'designer-business': { name: 'Designer — Enquête auprès des entreprises', tag: 'En essai', tagline: 'Formulaires structurés pour les données d’entreprise', description: 'Concevez des tableaux numériques avec totaux en direct, saisie depuis Excel et contrôles d’équilibre.' },
  analyzer: { name: 'Analyzer', tag: 'En essai', tagline: 'Graphiques et tableaux pour les données recueillies', description: 'Suivez la participation et explorez les distributions de réponses. Exportez les réponses ou les paradonnées en CSV.' },
  validator: { name: 'Validator', tag: 'En essai', tagline: 'Détectez et corrigez les problèmes de qualité', description: 'Appliquez des contrôles issus des métadonnées et des règles d’analyste; examinez les valeurs aberrantes et priorisez les corrections.' },
  coglab: { name: 'Laboratoire cognitif', tag: 'Prototype — À tester et déployer', tagline: 'Prosodie vocale, mouvements d’interface et diagnostic (contactez-nous pour tester et déployer)', description: 'Prototype interactif de test cognitif : analyse la hauteur tonale (F0), le volume, les pauses et les oscillations du curseur. Contactez-nous pour aider à tester et déployer le prototype sur vos questionnaires.' },
  tester: { name: 'Testeur de questionnaires', tagline: 'Repérez les erreurs de cheminement', description: 'Parcourez automatiquement tous les chemins d’une enquête pour détecter les impasses et les écarts entre conception et affichage.' },
  sensor: { name: 'Collecte par capteurs', tag: 'En essai', tagline: 'Questions GPS et photo avec consentement', description: 'Recueillez des coordonnées ou des photos avec le consentement du répondant et des contrôles de confidentialité.' },
  remine: { name: 'Remine', tagline: 'Exploration automatisée de tableaux de données', description: 'Repérez les écarts persistants, les renversements de tendance et les seuils franchis dans les tableaux de données.' },
  'a11y-auditor': { name: 'Auditeur d’accessibilité', tagline: 'Évaluation des enquêtes selon les WCAG 2.2', description: 'Vérifiez automatiquement les cibles tactiles, la visibilité du focus et les autres exigences d’accessibilité des enquêtes.' },
  'survey-translator': { name: 'Traducteur de questionnaires', tagline: 'Traduction adaptée à la terminologie statistique', description: 'Préparez une version bilingue des questionnaires en reprenant la terminologie statistique canadienne.' },
  'related-data': { name: 'Chercheur de données connexes', tagline: 'Trouvez des enquêtes et données hors Statistique Canada à combiner', description: 'Étend la base de recherche aux enquêtes et autres sources de données de ouvert.canada.ca afin de repérer des synergies et des possibilités de combinaison. Des essais évaluent si les modèles d’IA Jev, un nouveau modèle de classification, améliorent l’efficacité de la recherche.' },
  'open-stats-lab': { name: 'Open Stats Lab', tagline: 'Résultats de l’expérience de visibilité en ligne', description: 'Expériences sur la visibilité des statistiques officielles en ligne. Premier résultat publié : l’expérience de visibilité (ouvre le rapport complet).' },
};

function HomePage({ onNavigate }: { onNavigate: (v: HubView) => void }) {
  const language = useUiLanguage();
  const l = (en: string, fr: string) => uiText(language, en, fr);
  useEffect(() => {
    const root = document.querySelector<HTMLElement>('.hub--landing');
    if (!root || !('IntersectionObserver' in window)) return;
    if (!window.matchMedia('(prefers-reduced-motion: no-preference) and (update: fast)').matches) return;

    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-revealed');
        observer.unobserve(entry.target);
      });
    }, { rootMargin: '0px 0px -10% 0px', threshold: 0.12 });
    const revealOnFocus = (event: FocusEvent) => {
      (event.target as Element | null)?.closest('.home-reveal')?.classList.add('is-revealed');
    };
    const settleHero = () => {
      if (window.scrollY <= 40) return;
      root.classList.add('has-scrolled');
      window.removeEventListener('scroll', settleHero);
    };
    root.classList.add('scroll-reveal-ready');
    root.querySelectorAll('.home-reveal').forEach((element) => observer.observe(element));
    root.addEventListener('focusin', revealOnFocus);
    window.addEventListener('scroll', settleHero, { passive: true });
    settleHero();
    return () => {
      observer.disconnect();
      root.removeEventListener('focusin', revealOnFocus);
      window.removeEventListener('scroll', settleHero);
      root.classList.remove('scroll-reveal-ready', 'has-scrolled');
    };
  }, []);
  const modules = useMemo((): ModuleDef[] => ([
    {
      id: 'designer-pro',
      icon: <Layers size={22} />,
      name: 'Designer — Pro',
      tagline: 'Full-featured instrument authoring',
      description: 'Opens a blank instrument. Use "Try a demo survey" above to load an example. Tree editing, conditional routing, variables, expressions, and flowchart view.',
      status: 'live',
      href: `${DESIGNER_URL}/?mode=pro`,
      action: () => window.open(`${DESIGNER_URL}/?mode=pro`, '_blank', 'noopener'),
    },
    {
      id: 'designer-easy',
      icon: <PenLine size={22} />,
      name: 'Designer — Easy Mode',
      tagline: 'Build a questionnaire question by question',
      description: 'Opens a blank instrument. Use "Try a demo survey" above to load an example. Focused on questions, categories, and simple logic — good for quick questionnaire drafting.',
      status: 'live',
      href: `${DESIGNER_URL}/?mode=easy`,
      action: () => window.open(`${DESIGNER_URL}/?mode=easy`, '_blank', 'noopener'),
    },
    {
      id: 'collector',
      icon: <LayoutDashboard size={22} />,
      name: 'Collector',
      tagline: 'Manage live surveys and track who\'s responding',
      description: 'Create and publish surveys, share respondent links, track collection status, and view the response dashboard for each active survey.',
      status: 'live',
      href: '#collector',
      action: () => onNavigate('collector'),
    },
    {
      id: 'searcher',
      icon: <Library size={22} />,
      name: 'Searcher',
      tagline: 'Explore Statistics Canada survey metadata',
      description: 'Search published variables and questions, trace concepts across cycles, and inspect the knowledge graph.',
      status: 'live',
      href: '#searcher',
      action: () => onNavigate('searcher'),
    },
    {
      id: 'researcher',
      icon: <BookOpen size={22} />,
      name: 'Researcher',
      tag: 'Pilot catalogue',
      tagline: 'Trace published uses of survey data',
      description: 'Explore reviewed publications from outside Statistics Canada, linked to the surveys and cycles they analyze.',
      status: 'live',
      href: '#researcher',
      action: () => onNavigate('researcher'),
    },
    {
      id: 'statcan-assistant',
      icon: <Database size={22} />,
      name: 'StatCan Assistant',
      tag: 'Under construction',
      tagline: 'Official Statistics Canada data queries and charts',
      description: 'Ask questions in plain language to search, chart, and export verified tables from Statistics Canada (LFS, CPI, Population) with Gate 0 quality checks and full data provenance.',
      status: 'live',
      href: STATCAN_ASSISTANT_URL,
      action: () => window.open(STATCAN_ASSISTANT_URL, '_blank', 'noopener'),
    },
    {
      id: 'migrator',
      icon: <FileInput size={22} />,
      name: 'Migrator',
      tag: 'Testing',
      tagline: 'Turn a Word doc or text file into a live survey',
      description: 'Paste or upload any plain-text questionnaire. The engine extracts questions, infers response types, and converts routing hints into skip logic.',
      status: 'live',
      href: '#migrator',
      action: () => onNavigate('migrator'),
    },
    {
      id: 'trainer',
      icon: <GraduationCap size={22} />,
      name: 'Training Hub',
      tagline: 'Videos and guides to get you started fast',
      description: 'Start with the platform overview, then explore five practical walkthroughs of discovery, questionnaire design, and collection management.',
      status: 'live',
      href: '#trainer',
      action: () => onNavigate('trainer'),
    },
    {
      id: 'interviewer',
      icon: <Headphones size={22} />,
      name: 'Interviewer Mode',
      tagline: 'CATI case queue with call-back scheduling',
      description: 'View assigned cases, launch telephone interviews, and record call outcomes (complete, call-back, refused, non-contact). Schedules call-backs with date, time, and notes.',
      status: 'coming-soon',
    },
    {
      id: 'supervisor',
      icon: <Layers size={22} />,
      name: 'Supervisor Dashboard',
      tagline: 'Monitor interviewer progress and assign cases',
      description: 'See completion rates and outcome breakdowns by interviewer. Assign or reassign cases to balance workloads across your field team.',
      status: 'coming-soon',
    },
    {
      id: 'designer-business',
      icon: <Building2 size={22} />,
      name: 'Designer — Business Collection',
      tag: 'Testing',
      tagline: 'Structured forms for business data collection',
      description: "A form-first designer for establishment surveys — numeric data tables with live totals, paste-from-Excel entry, balance edits across sections, and a demo modeled on Statistics Canada's Federal Science Expenditures and Personnel (FSEP) questionnaire.",
      status: 'live',
      href: `${DESIGNER_URL}/?survey=fsep&mode=pro`,
      action: () => window.open(`${DESIGNER_URL}/?survey=fsep&mode=pro`, '_blank', 'noopener'),
    },
    {
      id: 'analyzer',
      icon: <BarChart3 size={22} />,
      name: 'Analyzer',
      tag: 'Testing',
      tagline: 'Charts and tables for your collected data',
      description: 'Completion funnels, frequency distributions, and field-level charts built from live responses. Export responses or paradata as CSV.',
      status: 'live',
      href: '#analyzer',
      action: () => onNavigate('analyzer'),
    },
    {
      id: 'validator',
      icon: <ShieldCheck size={22} />,
      name: 'Validator',
      tag: 'Testing',
      tagline: 'Flag, confront, and correct collected data',
      description: 'Post-collection data editing: metadata-derived checks, re-run of collection-time edits, robust statistical outliers, and analyst-authored rules — scored and prioritized into one triage queue.',
      status: 'live',
      href: '#validator',
      action: () => onNavigate('validator'),
    },
    {
      id: 'coglab',
      icon: <Headphones size={22} />,
      name: 'Cognitive Testing Lab',
      tag: 'Prototype — Contact to test & deploy',
      tagline: 'Voice prosody & 4-construct diagnostics (Contact to help test and deploy)',
      description: 'Interactive prototype for multimodal cognitive testing: transcribes interviews, analyzes pitch shifts (F0), volume drops, pauses, and cursor oscillations. Contact us to help test and deploy on your questionnaires.',
      status: 'live',
      href: '#coglab',
      action: () => onNavigate('coglab'),
    },
    {
      id: 'tester',
      icon: <FlaskConical size={22} />,
      name: 'Questionnaire Tester',
      tagline: 'Catch routing errors before respondents do',
      description: 'Walks every path through a web survey automatically — catching dead ends, routing errors, and gaps between the designed instrument and the rendered form. Works on any survey platform.',
      status: 'coming-soon',
    },
    {
      id: 'sensor',
      icon: <Smartphone size={22} />,
      name: 'Sensor Data Collection',
      tag: 'Testing',
      tagline: 'Consent-gated GPS and camera questions',
      description: 'Location and photo question types with per-sensor respondent consent: coordinates rounded to an authored precision, photos EXIF-stripped client-side, and optional ML-assisted coding the respondent always confirms (e.g. food items for nutritional studies). Try the last page of the Feature Demo Survey.',
      status: 'live',
      href: `${RUNTIME_URL}/?survey=demo`,
      action: () => window.open(`${RUNTIME_URL}/?survey=demo`, '_blank', 'noopener'),
    },
    {
      id: 'remine',
      icon: <TrendingUp size={22} />,
      name: 'Remine',
      tagline: 'Automated tabular data mining & briefs',
      description: 'Mines StatCan multi-dimensional cubes (WDS API) and survey response cross-tabs for unwritten findings — persistent gaps, trend reversals, and benchmark crossings — under a zero-hallucination token contract.',
      status: 'coming-soon',
    },
    {
      id: 'a11y-auditor',
      icon: <Accessibility size={22} />,
      name: 'Accessibility Auditor',
      tagline: 'WCAG 2.2 AA/AAA compliance test for surveys',
      description: 'Automated testing tailored for survey UX: validates 24×24px touch targets, sticky progress-bar focus visibility, cognitive-free access gates, roster redundant entry avoidance, and keyboard dragging alternatives.',
      status: 'coming-soon',
    },
    {
      id: 'survey-translator',
      icon: <Languages size={22} />,
      name: 'StatCan Survey Translator',
      tagline: 'LoRA fine-tuned model for statistical language',
      description: 'Parameter-efficient translation calibrated on 438,000+ StatCan variables: masters official Canadian statistical terminology, question stems, NAICS/NOC classifications, and bilingual DDI schemes.',
      status: 'coming-soon',
    },
    {
      id: 'related-data',
      icon: <Database size={22} />,
      name: 'Related Data Searcher',
      tagline: 'Find non-StatCan surveys and data to combine',
      description: 'Expands the search database to surveys and other data sources on open.canada.ca (including non-Statistics Canada surveys) to reveal synergies and opportunities for data combination. Experiments are under way to test whether Jev AI models, a new classification model, improve search efficiency.',
      status: 'coming-soon',
    },
    {
      id: 'open-stats-lab',
      icon: <FlaskConical size={22} />,
      name: 'Open Stats Lab',
      tagline: 'Results of the search visibility experiment',
      description: 'Experiments on how official statistics surface online. First published: the results of the visibility experiment (opens the full report).',
      status: 'coming-soon',
      href: 'https://civik.peji.ca/stats/report/',
    },
  ] satisfies ModuleDef[]).map((module) => language === 'fr' ? { ...module, ...HOME_MODULES_FR[module.id] } : module), [onNavigate, language]);

  return (
    <div className="hub hub--landing">
      <header className="hub__header hub__header--home">
        <a className="home-brand" href="#top" aria-label={l('Modular Survey Tools home', 'Accueil de Modular Survey Tools')}>
          <span className="home-brand__mark" aria-hidden="true"><span /><span /><span /><span /></span>
          <span className="home-brand__text"><strong>modular<span>survey</span></strong><small>TOOLS</small></span>
        </a>
        <nav className="home-nav" aria-label={l('Main navigation', 'Navigation principale')}>
          <a href="#discover">{l('Discover', 'Découvrir')}</a>
          <a href="#design">{l('Design', 'Concevoir')}</a>
          <a href="#collect">{l('Collect', 'Collecter')}</a>
          <a href="#review">{l('Review', 'Examiner')}</a>
        </nav>
        <LanguageSwitch />
        <a className="home-header-cta" href="#try-demo">{l('Try a demo', 'Essayer une démo')} <span aria-hidden="true">↗</span></a>
      </header>

      <main className="hub__main hub__main--home" id="top">
        <section className="home-hero" aria-labelledby="home-hero-title">
          <div className="home-hero__content">
            <span className="home-eyebrow"><span className="home-eyebrow__dot" /> {l('Open-source survey platform', 'Plateforme d’enquête à code source ouvert')}</span>
            <h1 id="home-hero-title">{language === 'fr' ? <>Moins de tâches manuelles.<br />Plus de place pour <em>l’analyse.</em></> : <>Less manual work.<br />More room for <em>insight.</em></>}</h1>
            <p>{l('Connected tools streamline the statistical workflow—from survey design and collection to validation, discovery, and analysis—so teams can spend more time learning from the data.', 'Des outils connectés simplifient le travail statistique, de la conception et de la collecte à la validation, à la découverte et à l’analyse, pour vous laisser plus de temps pour comprendre les données.')}</p>
            <div className="home-hero__actions">
              <a className="home-hero__primary" href="#try-demo">{l('Explore a demo', 'Explorer une démo')} <span aria-hidden="true">↗</span></a>
              <a className="home-hero__secondary" href="#tool-paths">{l('Browse all tools', 'Voir tous les outils')} <span aria-hidden="true">↓</span></a>
            </div>
          </div>
          <div className="home-hero__visual" aria-label="Explore the workflow">
            <div className="home-visual__orbit home-visual__orbit--outer" aria-hidden="true" />
            <div className="home-visual__orbit home-visual__orbit--inner" aria-hidden="true" />
            <div className="home-visual__center" aria-hidden="true">
              <svg className="home-visual__glyph" viewBox="0 0 40 40" fill="none" aria-hidden="true" focusable="false">
                <path d="M20 4v32M4 20h32M8.7 8.7l22.6 22.6M31.3 8.7 8.7 31.3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
              <strong>{language === 'fr' ? <>Un flux de travail<br />connecté</> : <>One connected<br />workflow</>}</strong>
            </div>
            <a className="home-visual__node home-visual__node--discover" href="#discover"><Library size={20} aria-hidden="true" /><span>{l('Discover', 'Découvrir')}</span></a>
            <a className="home-visual__node home-visual__node--design" href="#design"><PenLine size={20} aria-hidden="true" /><span>{l('Design', 'Concevoir')}</span></a>
            <a className="home-visual__node home-visual__node--collect" href="#collect"><LayoutDashboard size={20} aria-hidden="true" /><span>{l('Collect', 'Collecter')}</span></a>
            <a className="home-visual__node home-visual__node--review" href="#review"><BarChart3 size={20} aria-hidden="true" /><span>{l('Review', 'Examiner')}</span></a>
            <span className="home-visual__spark home-visual__spark--one" aria-hidden="true" />
            <span className="home-visual__spark home-visual__spark--two" aria-hidden="true" />
            <span className="home-visual__spark home-visual__spark--three" aria-hidden="true" />
            <span className="home-visual__spark home-visual__spark--four" aria-hidden="true" />
          </div>
        </section>

        <div className="home-section-kicker"><span>{l('01 / FIND YOUR WAY', '01 / TROUVER SA VOIE')}</span><span>{l('Choose a starting point', 'Choisissez un point de départ')}</span></div>
        <nav className="tool-paths" id="tool-paths" aria-label={l('Browse tools by task', 'Parcourir les outils par tâche')}>
          {HOME_GROUPS.map((group, index) => (
            <a className="tool-paths__link home-reveal" href={`#${group.id}`} key={group.id}>
              <span className="tool-paths__number">0{index + 1}</span>
              <span className="tool-paths__title">{l(group.title, group.titleFr)}</span>
              <span className="tool-paths__count">{group.moduleIds.length} {l('tools', 'outils')}</span>
              <span className="tool-paths__arrow" aria-hidden="true">↗</span>
            </a>
          ))}
        </nav>

        <div id="try-demo" className="home-demo-wrap home-reveal"><DemoSurveyPicker /></div>

        <div className="home-section-kicker home-section-kicker--tools"><span>{l('02 / THE TOOLKIT', '02 / LES OUTILS')}</span><span>{l('Built for the full survey lifecycle', 'Pour tout le cycle de vie des enquêtes')}</span></div>
        <div className="tool-sections">
          {HOME_GROUPS.map((group, index) => (
            <section className="tool-section home-reveal" id={group.id} key={group.id} aria-labelledby={`${group.id}-title`}>
              <div className="tool-section__heading">
                <span className="tool-section__number">0{index + 1}</span>
                <div>
                  <h2 id={`${group.id}-title`}>{l(group.title, group.titleFr)}</h2>
                  <p>{l(group.summary, group.summaryFr)}</p>
                </div>
              </div>
              <div className={`module-grid${group.id === 'discover' ? '' : ' module-grid--paired'}`}>
                {group.moduleIds.map((id) => {
                  const mod = modules.find((item) => item.id === id);
                  return mod ? <ModuleTile key={mod.id} mod={mod} /> : null;
                })}
              </div>
            </section>
          ))}
        </div>

        <details className="roadmap">
          <summary>{l('On the roadmap', 'À venir')} <span>{modules.filter(m => m.status === 'coming-soon').length} {l('planned tools', 'outils prévus')}</span></summary>
          <div className="module-grid module-grid--roadmap">
            {modules.filter(m => m.status === 'coming-soon').map((m) => <ModuleTile key={m.id} mod={m} />)}
          </div>
        </details>
      </main>

      <footer className="hub__footer">
        <div className="hub__footer-content">
          <div className="hub__footer-brand">
            <span className="hub__footer-title">Modular Survey Tools</span>
            <span className="hub__footer-copy">© 2026 Peji. {l('Open-source under MIT License.', 'Code source ouvert sous licence MIT.')}</span>
          </div>
          <nav className="hub__footer-links" aria-label={l('Footer navigation', 'Navigation de bas de page')}>
            <a
              href="#privacy"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('privacy');
              }}
            >
              {l('Privacy & Demonstration Notice', 'Confidentialité et avis sur la démonstration')}
            </a>
            <a href="mailto:contact@peji.ca?subject=Modular%20Survey%20Tools%20-%20suggestion%20or%20collaboration">
              {l('Make a suggestion or let’s work together', 'Faire une suggestion ou collaborer avec nous')}
            </a>
            <a href="https://peji.ca" target="_blank" rel="noopener noreferrer">{l('Made by Peji', 'Créé par Peji')} ↗</a>
            <UpdatesSignup />
          </nav>
        </div>
      </footer>
    </div>
  );
}

// ── CATI: Interviewer Mode ────────────────────────────────────────────────────

const STATUS_LABELS: Record<CaseStatus, string> = {
  new: 'New',
  in_progress: 'In Progress',
  complete: 'Complete',
  callback: 'Callback',
  refused: 'Refused',
  non_contact: 'Non-contact',
};
const STATUS_COLORS: Record<CaseStatus, string> = {
  new: '#3b82f6',
  in_progress: '#f59e0b',
  complete: '#10b981',
  callback: '#8b5cf6',
  refused: '#ef4444',
  non_contact: '#6b7280',
};
const STATUS_ORDER: Record<CaseStatus, number> = {
  callback: 0, new: 1, in_progress: 2, complete: 3, refused: 4, non_contact: 5,
};

function InterviewerView({ onBack }: { onBack: () => void }) {
  const language = useUiLanguage();
  const l = (en: string, fr: string) => uiText(language, en, fr);
  const [interviewers, setInterviewers] = useState<InterviewerRow[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [cases, setCases] = useState<CaseDetail[]>([]);
  const [surveyId, setSurveyId] = useState('lfs');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [outcomeStatus, setOutcomeStatus] = useState<CaseStatus>('new');
  const [callbackAt, setCallbackAt] = useState('');
  const [callbackNote, setCallbackNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchInterviewers()
      .then((rows) => {
        setInterviewers(rows);
        if (rows.length > 0) setSelectedId(rows[0]!.id);
      })
      .catch(() => setError('Local API not reachable — run: pnpm --filter @mobilesurvey/api dev'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!selectedId) return;
    setLoading(true);
    fetchCases(selectedId)
      .then(setCases)
      .catch(() => setError('Failed to load cases'))
      .finally(() => setLoading(false));
  }, [selectedId]);

  async function saveOutcome(caseId: string) {
    await recordCaseOutcome(caseId, {
      status: outcomeStatus,
      callbackAt: callbackAt ? new Date(callbackAt).getTime() : undefined,
      callbackNote: callbackNote || undefined,
    });
    setEditingId(null);
    const refreshed = await fetchCases(selectedId);
    setCases(refreshed);
  }

  function openInterview(c: CaseDetail) {
    const url = c.accessCode
      ? `${RUNTIME_URL}/?survey=${encodeURIComponent(surveyId)}&code=${encodeURIComponent(c.accessCode)}`
      : `${RUNTIME_URL}/?survey=${encodeURIComponent(surveyId)}`;
    window.open(url, '_blank', 'noopener');
  }

  const sortedCases = [...cases].sort(
    (a, b) => (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9),
  );

  return (
    <div className="hub">
      <header className="hub__header">
        <button onClick={onBack} className="hub__back">← {l('Home', 'Accueil')}</button>
        <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>{l('Interviewer Mode', 'Mode intervieweur')}</h1>
      </header>
      <main className="hub__main" style={{ maxWidth: 860, margin: '0 auto', padding: '24px 16px' }}>
        {error && <p className="cati__error">{error}</p>}

        <div className="cati__controls">
          <label className="cati__label">Interviewer</label>
          <select className="cati__select" value={selectedId} onChange={(e) => setSelectedId(e.target.value)}>
            {interviewers.map((i) => (
              <option key={i.id} value={i.id}>{i.name}</option>
            ))}
          </select>
          <label className="cati__label">Survey</label>
          <input
            className="cati__select"
            value={surveyId}
            onChange={(e) => setSurveyId(e.target.value)}
            placeholder="survey id (e.g. lfs)"
            style={{ minWidth: 120 }}
          />
        </div>

        {loading ? (
          <p className="cati__empty">Loading cases…</p>
        ) : sortedCases.length === 0 ? (
          <p className="cati__empty">No cases assigned to this interviewer.</p>
        ) : (
          <div className="cati__list">
            {sortedCases.map((c) => {
              const cbDate = c.callbackAt ? new Date(c.callbackAt) : null;
              const isEditing = editingId === c.id;
              const contact = (c.fields.contact_name as string | undefined) || c.id;
              const region = c.fields.region_code as string | undefined;
              return (
                <div key={c.id} className={`cati__case${c.status === 'callback' && cbDate ? ' cati__case--due' : ''}`}>
                  <div className="cati__case-header">
                    <span className="cati__case-id">{c.id}</span>
                    <span className="cati__badge" style={{ background: STATUS_COLORS[c.status] ?? '#6b7280' }}>
                      {STATUS_LABELS[c.status] ?? c.status}
                    </span>
                    <span className="cati__contact">{contact}{region ? ` · ${region}` : ''}</span>
                    {cbDate && (
                      <span className="cati__callback-time cati__callback-time--due">
                        Callback: {cbDate.toLocaleDateString()} {cbDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    )}
                  </div>
                  {c.callbackNote && <p className="cati__note">{c.callbackNote}</p>}
                  <div className="cati__actions">
                    <button className="cati__btn cati__btn--primary" onClick={() => openInterview(c)}>
                      ▶ Launch Interview
                    </button>
                    <button
                      className="cati__btn"
                      onClick={() => {
                        if (isEditing) { setEditingId(null); return; }
                        setEditingId(c.id);
                        setOutcomeStatus(c.status);
                        setCallbackAt(c.callbackAt ? new Date(c.callbackAt).toISOString().slice(0, 16) : '');
                        setCallbackNote(c.callbackNote ?? '');
                      }}
                    >
                      {isEditing ? 'Cancel' : 'Record Outcome'}
                    </button>
                  </div>
                  {isEditing && (
                    <div className="cati__outcome-form">
                      <label className="cati__label">Outcome</label>
                      <select
                        className="cati__select"
                        value={outcomeStatus}
                        onChange={(e) => setOutcomeStatus(e.target.value as CaseStatus)}
                      >
                        {(Object.keys(STATUS_LABELS) as CaseStatus[]).map((s) => (
                          <option key={s} value={s}>{STATUS_LABELS[s]}</option>
                        ))}
                      </select>
                      {outcomeStatus === 'callback' && (
                        <>
                          <label className="cati__label">Callback date / time</label>
                          <input
                            type="datetime-local"
                            className="cati__select"
                            value={callbackAt}
                            onChange={(e) => setCallbackAt(e.target.value)}
                          />
                          <label className="cati__label">Note</label>
                          <textarea
                            className="cati__textarea"
                            value={callbackNote}
                            rows={2}
                            placeholder="e.g. Call back after 6 pm"
                            onChange={(e) => setCallbackNote(e.target.value)}
                          />
                        </>
                      )}
                      <div>
                        <button className="cati__btn cati__btn--primary" onClick={() => void saveOutcome(c.id)}>
                          Save
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}

// ── CATI: Supervisor Dashboard ────────────────────────────────────────────────

function SupervisorView({ onBack }: { onBack: () => void }) {
  const language = useUiLanguage();
  const l = (en: string, fr: string) => uiText(language, en, fr);
  const [interviewers, setInterviewers] = useState<InterviewerRow[]>([]);
  const [cases, setCases] = useState<CaseDetail[]>([]);
  const [assignCaseId, setAssignCaseId] = useState('');
  const [assignIntId, setAssignIntId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const [ints, cs] = await Promise.all([fetchInterviewers(), fetchCases()]);
      setInterviewers(ints);
      setCases(cs);
    } catch {
      setError('Local API not reachable — run: pnpm --filter @mobilesurvey/api dev');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  async function doAssign() {
    if (!assignCaseId || !assignIntId) return;
    await assignCaseToInterviewer(assignCaseId, assignIntId);
    setAssignCaseId('');
    setAssignIntId('');
    void load();
  }

  const totals = useMemo(() => {
    const counts: Partial<Record<CaseStatus, number>> = {};
    for (const c of cases) counts[c.status] = (counts[c.status] ?? 0) + 1;
    return counts;
  }, [cases]);

  const byInterviewer = useMemo(() => {
    const m = new Map<string, { int: InterviewerRow; counts: Partial<Record<CaseStatus, number>> }>();
    for (const i of interviewers) m.set(i.id, { int: i, counts: {} });
    for (const c of cases) {
      if (c.interviewerId && m.has(c.interviewerId)) {
        const entry = m.get(c.interviewerId)!;
        entry.counts[c.status] = (entry.counts[c.status] ?? 0) + 1;
      }
    }
    return [...m.values()];
  }, [interviewers, cases]);

  const STAT_KEYS: CaseStatus[] = ['new', 'in_progress', 'complete', 'callback', 'refused', 'non_contact'];

  return (
    <div className="hub">
      <header className="hub__header">
        <button onClick={onBack} className="hub__back">← {l('Home', 'Accueil')}</button>
        <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>{l('Supervisor Dashboard', 'Tableau de bord du superviseur')}</h1>
      </header>
      <main className="hub__main" style={{ maxWidth: 960, margin: '0 auto', padding: '24px 16px' }}>
        {error && <p className="cati__error">{error}</p>}
        {loading ? (
          <p className="cati__empty">Loading…</p>
        ) : (
          <>
            {/* Summary stats */}
            <div className="cati__stats">
              <div className="cati__stat">
                <span className="cati__stat-val">{cases.length}</span>
                <span className="cati__stat-label">Total</span>
              </div>
              {STAT_KEYS.map((k) => (
                <div key={k} className="cati__stat">
                  <span className="cati__stat-val" style={{ color: STATUS_COLORS[k] }}>
                    {totals[k] ?? 0}
                  </span>
                  <span className="cati__stat-label">{STATUS_LABELS[k]}</span>
                </div>
              ))}
            </div>

            {/* Per-interviewer breakdown */}
            <h2 className="cati__section-title">Interviewers</h2>
            <table className="cati__table">
              <thead>
                <tr>
                  <th>Interviewer</th>
                  {STAT_KEYS.map((k) => <th key={k}>{STATUS_LABELS[k]}</th>)}
                  <th>Completion rate</th>
                </tr>
              </thead>
              <tbody>
                {byInterviewer.map(({ int, counts }) => {
                  const total = STAT_KEYS.reduce((s, k) => s + (counts[k] ?? 0), 0);
                  const done = counts.complete ?? 0;
                  const rate = total > 0 ? Math.round((done / total) * 100) : 0;
                  return (
                    <tr key={int.id}>
                      <td style={{ fontWeight: 500 }}>{int.name}</td>
                      {STAT_KEYS.map((k) => (
                        <td key={k} style={{ color: (counts[k] ?? 0) > 0 ? STATUS_COLORS[k] : undefined, fontWeight: (counts[k] ?? 0) > 0 ? 600 : undefined }}>
                          {counts[k] ?? 0}
                        </td>
                      ))}
                      <td>{rate}%</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {/* Case assignment */}
            <h2 className="cati__section-title">Assign Case</h2>
            <div className="cati__controls">
              <label className="cati__label">Case</label>
              <select
                className="cati__select"
                value={assignCaseId}
                onChange={(e) => setAssignCaseId(e.target.value)}
                style={{ minWidth: 220 }}
              >
                <option value="">Select a case…</option>
                {cases.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.id} — {(c.fields.contact_name as string | undefined) ?? '?'} [{STATUS_LABELS[c.status] ?? c.status}]
                  </option>
                ))}
              </select>
              <label className="cati__label">Interviewer</label>
              <select
                className="cati__select"
                value={assignIntId}
                onChange={(e) => setAssignIntId(e.target.value)}
              >
                <option value="">Select interviewer…</option>
                {interviewers.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
              </select>
              <button
                className="cati__btn cati__btn--primary"
                disabled={!assignCaseId || !assignIntId}
                onClick={() => void doAssign()}
              >
                Assign
              </button>
            </div>
          </>
        )}
      </main>
    </div>
  );
}

// ── Root ──────────────────────────────────────────────────────────────────────

export function App() {
  const [view, setViewState] = useState<HubView>(() => getViewFromUrl());
  const language = useUiLanguage();

  useEffect(() => { document.documentElement.lang = language === 'fr' ? 'fr-CA' : 'en-CA'; }, [language]);

  const setView = useCallback((nextView: HubView) => {
    setViewState(nextView);
    if (typeof window === 'undefined') return;
    const rawHash = window.location.hash.replace(/^#[/]?/, '');
    const hashPart = rawHash.split('?')[0] ?? '';
    const currentHashView = (hashPart.split('&')[0] ?? '').trim().toLowerCase();
    if (nextView === 'home') {
      if (window.location.hash || window.location.search.includes('view=')) {
        const searchParams = new URLSearchParams(window.location.search);
        searchParams.delete('view');
        searchParams.delete('q');
        searchParams.delete('survey');
        searchParams.delete('scope');
        const qs = searchParams.toString();
        const nextUrl = window.location.pathname + (qs ? `?${qs}` : '');
        window.history.pushState(null, '', nextUrl);
      }
    } else if (currentHashView !== nextView) {
      window.history.pushState(null, '', `#${nextView}`);
    }
  }, []);

  useEffect(() => {
    const onLocationChange = () => {
      setViewState(getViewFromUrl());
    };
    window.addEventListener('popstate', onLocationChange);
    window.addEventListener('hashchange', onLocationChange);
    return () => {
      window.removeEventListener('popstate', onLocationChange);
      window.removeEventListener('hashchange', onLocationChange);
    };
  }, []);

  if (view === 'home') return <HomePage onNavigate={setView} />;
  const page = view === 'collector' ? <CollectorView onBack={() => setView('home')} onPrivacy={() => setView('privacy')} />
    : view === 'searcher' ? <SearcherView onBack={() => setView('home')} onResearcher={() => setView('researcher')} />
    : view === 'researcher' ? <ResearcherPage onHome={() => setView('home')} onSearcher={() => setView('searcher')} />
    : view === 'trainer' ? <TrainingView onBack={() => setView('home')} />
    : view === 'migrator' ? <MigratorView onBack={() => setView('home')} />
    : view === 'analyzer' ? <AnalyzerView onBack={() => setView('home')} />
    : view === 'interviewer' ? <InterviewerView onBack={() => setView('home')} />
    : view === 'supervisor' ? <SupervisorView onBack={() => setView('home')} />
    : view === 'validator' ? <ValidatorView onBack={() => setView('home')} />
    : view === 'coglab' ? <CognitiveLabView onBack={() => setView('home')} />
    : <PrivacyPolicyView onBack={() => setView('home')} />;
  return <><div className="hub-language-bar"><LanguageSwitch /></div>{page}</>;
}
