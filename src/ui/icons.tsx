/** Icons by the names used in nav.ts, so only these are bundled. */
import { Activity, ArrowLeftRight, BadgeCheck, ChartNoAxesColumn, Circle, CircleCheck, EyeOff, FileInput, FolderCheck, Globe, House, IdCard, KeyRound,
  Landmark, MessageCircleQuestionMark, MessageSquareWarning, Package, Percent, ScanFace, ScrollText, ShieldCheck, SlidersHorizontal, Smartphone, Tag, TriangleAlert, UserRound, Users, type LucideIcon } from "lucide-react";

const ICONS: Record<string, LucideIcon> = { Activity, ArrowLeftRight, BadgeCheck, ChartNoAxesColumn, CircleCheck, EyeOff, FileInput, FolderCheck, Globe, House, IdCard, KeyRound,
  Landmark, MessageCircleQuestionMark, MessageSquareWarning, Package, Percent, ScanFace, ScrollText, ShieldCheck, SlidersHorizontal, Smartphone, Tag, TriangleAlert, UserRound, Users };
export const iconNames = Object.keys(ICONS);

export default function Icon({ name, size = 18 }: { name: string; size?: number }) {
  const I = ICONS[name] ?? Circle;
  return <I size={size} strokeWidth={1.8} aria-hidden="true" />;
}
