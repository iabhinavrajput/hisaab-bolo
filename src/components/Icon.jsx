// One icon set for the whole app (Lucide: thin outline icons). Only the icons named here go into the build.
import {
  Mic, ChartColumn, HardHat, IndianRupee, MessageCircle, Flag, House, Smartphone, Settings, Volume2, TriangleAlert,
  Hourglass, Check, X, Ban, ChevronLeft, ChevronRight, Scissors, Banknote, HandCoins, Hammer, CalendarDays, Table2, Sparkles,
  CircleHelp, UserPlus, Undo2, RefreshCw, Link, FileText, Printer, ArrowLeft, Play, ArrowRight, Square, Briefcase, Plus,
  UserX, RotateCcw, CircleCheck, User,
} from 'lucide-react';

const ICONS = {
  mic: Mic, report: ChartColumn, worker: HardHat, rupee: IndianRupee, chat: MessageCircle, flag: Flag,
  home: House, phone: Smartphone, gear: Settings, speak: Volume2, warn: TriangleAlert, wait: Hourglass,
  check: Check, cross: X, closed: Ban, prev: ChevronLeft, next: ChevronRight, cut: Scissors, cash: Banknote,
  coins: HandCoins, wage: Hammer, calendar: CalendarDays, table: Table2, ai: Sparkles, question: CircleHelp,
  addUser: UserPlus, undo: Undo2, renew: RefreshCw, link: Link, doc: FileText, print: Printer,
  back: ArrowLeft, play: Play, to: ArrowRight, square: Square, boss: Briefcase, plus: Plus, removeUser: UserX,
  reset: RotateCcw, clear: CircleCheck, person: User,
};

export default function Icon({ name, className = '', title, strokeWidth = 1.8 }) {
  const C = ICONS[name];
  if (!C) return null;
  return <C className={`ic ic-${name} ${className}`} strokeWidth={strokeWidth} aria-hidden={title ? undefined : true} aria-label={title} />;
}

// a day's attendance as an icon (half day stays "½": there is no better picture for it)
export function StatusIcon({ status }) {
  if (status === 'full') return <Icon name="check" strokeWidth={2.6} />;
  if (status === 'absent') return <Icon name="cross" strokeWidth={2.6} />;
  if (status === 'closed') return <Icon name="closed" strokeWidth={2.2} />;
  if (status === 'half') return <b className="half-mark">½</b>;
  return null;
}

// an icon drawn inside another SVG (the paid ring)
export function SvgIcon({ name, x, y, size, className = '' }) {
  const C = ICONS[name];
  return <C x={x} y={y} width={size} height={size} strokeWidth={2.6} className={className} aria-hidden="true" />;
}
