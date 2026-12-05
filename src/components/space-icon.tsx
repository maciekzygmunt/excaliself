import {
  BookOpen,
  Briefcase,
  Building2,
  Camera,
  ChartColumn,
  Code,
  FlaskConical,
  Globe,
  Heart,
  House,
  Lightbulb,
  type LucideIcon,
  Megaphone,
  Music,
  Palette,
  PenTool,
  Rocket,
  Star,
  Target,
  Users,
  Zap,
} from "lucide-react"
import { type SpaceIcon, TEAM_SPACE } from "@/features/spaces/space-ids"

export const SPACE_ICON_COMPONENTS: Record<SpaceIcon, LucideIcon> = {
  users: Users,
  building: Building2,
  briefcase: Briefcase,
  rocket: Rocket,
  palette: Palette,
  pen: PenTool,
  code: Code,
  flask: FlaskConical,
  lightbulb: Lightbulb,
  target: Target,
  megaphone: Megaphone,
  chart: ChartColumn,
  book: BookOpen,
  camera: Camera,
  music: Music,
  heart: Heart,
  globe: Globe,
  home: House,
  star: Star,
  zap: Zap,
}

/** The icon key a space shows: its own, else people for Team and a building for the rest. */
export const spaceIconKey = (space: {
  id: string
  icon: SpaceIcon | null
}): SpaceIcon => space.icon ?? (space.id === TEAM_SPACE ? "users" : "building")

export const spaceIcon = (space: { id: string; icon: SpaceIcon | null }) =>
  SPACE_ICON_COMPONENTS[spaceIconKey(space)]
